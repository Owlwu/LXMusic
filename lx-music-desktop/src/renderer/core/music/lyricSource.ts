import path from 'node:path'
import { toRaw } from '@common/utils/vueTools'
import { getPreferredLyricSource, resolveLyricSource } from '@common/utils/mediaMatch/source'
import { getLyricInfo } from '@renderer/core/music'
import { setMusicInfo } from '@renderer/store/player/action'
import { playMusicInfo } from '@renderer/store/player/state'
import { updateListMusics } from '@renderer/store/list/action'
import { appSetting } from '@renderer/store/setting'

/**
 * 持久化单曲歌词来源（写入列表 meta；只改数据，不写文件）
 */
export const setMusicLyricSource = async(
  musicInfo: LX.Music.MusicInfo,
  source: LX.MediaMatch.LyricSource,
  listId?: string | null,
): Promise<void> => {
  musicInfo.meta.lyricSource = source
  const targetListId = listId ?? playMusicInfo.listId
  if (!targetListId) return
  try {
    await updateListMusics([{ id: targetListId, musicInfo: toRaw(musicInfo) }])
  } catch (err) {
    console.log(err)
  }
}

/**
 * 当前播放歌曲的歌词来源状态（含自动回退后的实际来源）
 */
export const getFileLyricSourceInfo = async(musicInfo: LX.Music.MusicInfo): Promise<{
  preferred: LX.MediaMatch.LyricSource
  actual: LX.MediaMatch.LyricSource | null
  hasEmbedded: boolean
  hasLrc: boolean
}> => {
  const fileLyric = await window.lx.worker.main.getMusicFileLyric(musicInfo.meta.filePath)
  const hasEmbedded = !!fileLyric?.embedded?.lyric
  const hasLrc = !!fileLyric?.lrc?.lyric
  const preferred = getPreferredLyricSource(musicInfo.meta.lyricSource, appSetting['player.lyricSource'])
  return {
    preferred,
    actual: resolveLyricSource(hasEmbedded, hasLrc, preferred),
    hasEmbedded,
    hasLrc,
  }
}

let lyricRequest = 0

// 文件夹扫描、歌单和播放队列可能持有同一文件的不同副本。
const sameFile = (a: LX.Music.MusicInfo, b: LX.Music.MusicInfo) => {
  if (!a.meta.filePath || !b.meta.filePath) return a.id === b.id
  return path.normalize(a.meta.filePath) === path.normalize(b.meta.filePath)
}

// 初次播放和恢复播放不传参数，修改歌词后传入目标曲目并绕过旧缓存。
export const refreshPlayLyric = async(musicInfo?: LX.Music.MusicInfo, source?: LX.MediaMatch.LyricSource): Promise<void> => {
  const current = playMusicInfo.musicInfo
  if (!current || (musicInfo && !sameFile(current, musicInfo))) return
  if (source) current.meta.lyricSource = source

  const request = ++lyricRequest
  const lyricInfo = await getLyricInfo({ musicInfo: current, isRefresh: !!musicInfo })
  if (request !== lyricRequest || !playMusicInfo.musicInfo || !sameFile(current, playMusicInfo.musicInfo)) return
  setMusicInfo({
    lrc: lyricInfo.lyric,
    tlrc: lyricInfo.tlyric ?? '',
    lxlrc: lyricInfo.lxlyric ?? '',
    rlrc: lyricInfo.rlyric ?? '',
    rawlrc: lyricInfo.rawlrcInfo.lyric,
  })
  window.app_event.lyricUpdated()
}
