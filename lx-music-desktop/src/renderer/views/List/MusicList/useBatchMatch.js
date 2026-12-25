import { reactive, ref } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { dialog } from '@renderer/plugins/Dialog'
import path from 'node:path'
import { defaultList, loveList, userLists, tempList } from '@renderer/store/list/state'
import { getListMusics, getListMusicsFromCache } from '@renderer/store/list/action'
import { collectScope, prepareMatching } from './batchScope'
import {
  coverMatchApply,
  coverMatchSearch,
  mediaMatchApplyLrc,
  mediaMatchGetFileState,
  mediaMatchGetLyric,
  mediaMatchSearch,
} from '@renderer/utils/ipc'
import { refreshPlayLyric, setMusicLyricSource } from '@renderer/core/music/lyricSource'
import { refreshPlayCover } from '@renderer/core/music/cover'
import {
  createBatchMatcher,
  toPlainCoverCandidate,
  toPlainLyricCandidate,
  toPlainMusicInfo,
} from '@common/utils/mediaMatch/batch'

const sleep = async(ms) => new Promise(resolve => {
  setTimeout(resolve, ms)
})

const createEmptyProgress = () => ({
  phase: 'idle',
  notice: '',
  canceling: false,
  current: 0,
  total: 0,
  name: '',
  lyric: 0,
  cover: 0,
  failed: 0,
  skipped: 0,
  processed: 0,
  canceled: false,
  none: false,
})

// 任务与页面生命周期分离，所有歌单和全局工具栏共享同一份状态。
export const isShowBatchMatch = ref(false)
export const isBatchRunning = ref(false)
export const batchProgress = reactive(createEmptyProgress())
const job = { matcher: null }

export const cancelBatchMatch = () => {
  if (!isBatchRunning.value || batchProgress.canceling) return
  batchProgress.canceling = true
  job.matcher?.cancel()
}

export const hideBatchMatch = () => {
  isShowBatchMatch.value = false
  if (!isBatchRunning.value) Object.assign(batchProgress, createEmptyProgress())
}

const updateProgress = (progress) => {
  Object.assign(batchProgress, progress)
}

const createMatcher = ({ songs, musics, lyric, cover }) => createBatchMatcher({
  getListMusics: async() => musics.map(toPlainMusicInfo).filter(Boolean),
  targets: { lyric, cover },
  getFileState: mediaMatchGetFileState,
  searchLyricCandidates: async(musicInfo) => {
    const result = await mediaMatchSearch({ musicInfo: toPlainMusicInfo(musicInfo), batch: true })
    return result?.candidates ?? []
  },
  getCandidateLyric: async(candidate) => {
    return await mediaMatchGetLyric({ candidate: toPlainLyricCandidate(candidate) })
  },
  applyLyric: async(musicInfo, candidate) => {
    return await mediaMatchApplyLrc({
      onlyIfMissing: true,
      musicInfo: toPlainMusicInfo(musicInfo),
      candidate: toPlainLyricCandidate(candidate),
    })
  },
  searchCoverCandidates: async(musicInfo) => {
    const result = await coverMatchSearch({ musicInfo: toPlainMusicInfo(musicInfo), batch: true })
    return result?.candidates ?? []
  },
  applyCover: async(musicInfo, candidate) => {
    return await coverMatchApply({
      onlyIfMissing: true,
      musicInfo: toPlainMusicInfo(musicInfo),
      candidate: toPlainCoverCandidate(candidate),
    })
  },
  onLyricApplied: async(musicInfo) => {
    // 写入列表 meta 也必须传普通对象：Proxy 里的 meta 会让 updateListMusics 的 IPC 克隆失败
    const plainMusicInfo = toPlainMusicInfo(musicInfo)
    for (const { id, song: original } of songs.get(path.normalize(plainMusicInfo.meta.filePath)) ?? []) {
      // 匹配期间用户可能已改动或移除歌曲，不能用扫描时的旧信息覆盖。
      const song = getListMusicsFromCache(id).find(item => item.id === original.id && item.meta.filePath === original.meta.filePath)
      if (!song) continue
      await setMusicLyricSource(toPlainMusicInfo(song), 'lrc', id)
    }
    await refreshPlayLyric(plainMusicInfo, 'lrc')
  },
  onCoverApplied: async(musicInfo) => {
    await refreshPlayCover(toPlainMusicInfo(musicInfo))
  },
  onProgress: updateProgress,
  onError: (err, context) => {
    console.log('[batchMatch]', context, err)
  },
  sleep,
  intervalMs: 200,
})

const runBatchMatch = async(options) => {
  const canceled = () => batchProgress.canceling
  try {
    let inaccessible = 0
    const songs = await collectScope({ ...options, canceled, onFolderError: () => { inaccessible++ } }, {
      getListMusics,
      getListIds: () => [defaultList, loveList, tempList, ...userLists].map(list => list.id),
    })
    if (canceled()) return
    batchProgress.total = songs.size
    const musics = await prepareMatching(songs, canceled, done => {
      batchProgress.current = done
    }, async files => await window.lx.worker.main.createLocalMusicInfos(files))
    if (canceled()) return
    if (inaccessible) batchProgress.notice += '无法访问 ' + inaccessible + ' 个目录。'
    if (musics.length < songs.size) batchProgress.notice += '无法读取 ' + (songs.size - musics.length) + ' 首。'
    if (!musics.length) {
      if (!batchProgress.notice) batchProgress.notice = '所选范围内没有本地歌曲。'
      return
    }
    job.matcher = createMatcher({ ...options, songs, musics })
    await job.matcher.run(options.listId)
  } catch (err) {
    console.log('[batchMatch]', err)
    batchProgress.notice += '补全失败，请检查文件权限或重新选择范围。'
  } finally {
    batchProgress.canceled = canceled()
    batchProgress.canceling = false
    batchProgress.phase = 'done'
    isBatchRunning.value = false
    job.matcher = null
  }
}

export default () => {
  const t = useI18n()
  const startBatchMatch = async(options) => {
    if (isBatchRunning.value) return false
    const targets = [options.lyric && '歌词', options.cover && '封面'].filter(Boolean).join('和')
    const confirm = await dialog.confirm({
      message: `将在后台检查「${options.label}」中的本地歌曲，联网匹配缺失的${targets}，仅将符合条件的结果写入同目录伴生文件。可在顶部工具栏查看进度或取消。是否继续？`,
      confirmButtonText: t('btn_confirm'),
      cancelButtonText: t('btn_cancel'),
    })
    if (!confirm || isBatchRunning.value) return false
    Object.assign(batchProgress, createEmptyProgress(), { phase: 'preparing' })
    isBatchRunning.value = true
    runBatchMatch(options)
    return true
  }
  return { isBatchRunning, startBatchMatch }
}
