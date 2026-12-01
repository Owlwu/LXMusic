import {
  play as lrcPlay,
  setLyric as lrcSetLyric,
  pause as lrcPause,
  seekPaused,
  setPlaybackRate as lrcSetPlaybackRate,
  toggleTranslation as lrcToggleTranslation,
  toggleRoma as lrcToggleRoma,
  init as lrcInit,
} from '@/plugins/lyric'
import {
  playDesktopLyric,
  setDesktopLyric,
  pauseDesktopLyric,
  setDesktopLyricPlaybackRate,
  toggleDesktopLyricTranslation,
  toggleDesktopLyricRoma,
} from '@/core/desktopLyric'
import { getPosition } from '@/plugins/player'
import playerState, { getCurrentLyricOffset } from '@/store/player/state'
import settingState from '@/store/setting/state'
import { updateNowPlayingTitles } from '@/plugins/player/utils'
import { getLyricOffset, saveLyricOffset } from '@/utils/data'

let lyricRevision = 0
let pendingOffsetSave = Promise.resolve()

/**
 * init lyric
 */
export const init = async() => {
  return lrcInit()
}

/**
 * set lyric
 * @param lyric lyric str
 * @param translation lyric translation
 */
const handleSetLyric = async(lyric: string, translation = '', romalrc = '') => {
  lrcSetLyric(lyric, translation, romalrc)
  await setDesktopLyric(lyric, translation, romalrc)
  if (settingState.setting['player.isShowBluetoothFullLyric']) {
    void updateNowPlayingTitles({
      lyric,
    })
  }
}

/**
 * play lyric
 * @param time play time
 */
export const handlePlay = (time: number) => {
  lrcPlay(time + getCurrentLyricOffset())
  void playDesktopLyric(time)
}

/**
 * pause lyric
 */
export const pause = () => {
  lrcPause()
  void pauseDesktopLyric()
}

/**
 * stop lyric
 */
export const stop = () => {
  lyricRevision++
  playerState.lyricOffset = null
  void handleSetLyric('')
  global.app_event.lyricOffsetUpdate()
}

/**
 * set playback rate
 * @param playbackRate playback rate
 */
export const setPlaybackRate = async(playbackRate: number) => {
  lrcSetPlaybackRate(playbackRate)
  await setDesktopLyricPlaybackRate(playbackRate)
  if (playerState.isPlay) {
    setTimeout(play)
  }
}

/**
 * toggle show translation
 * @param isShowTranslation is show translation
 */
export const toggleTranslation = async(isShowTranslation: boolean) => {
  lrcToggleTranslation(isShowTranslation)
  await toggleDesktopLyricTranslation(isShowTranslation)
  if (playerState.isPlay) play()
  else updatePausedLyricPosition(playerState.progress.nowPlayTime)
}

/**
 * toggle show roma lyric
 * @param isShowLyricRoma is show roma lyric
 */
export const toggleRoma = async(isShowLyricRoma: boolean) => {
  lrcToggleRoma(isShowLyricRoma)
  await toggleDesktopLyricRoma(isShowLyricRoma)
  if (playerState.isPlay) play()
  else updatePausedLyricPosition(playerState.progress.nowPlayTime)
}

export const updatePausedLyricPosition = (time: number) => {
  if (playerState.musicInfo.id && !playerState.isPlay) seekPaused(time * 1000 + getCurrentLyricOffset())
}

export const play = () => {
  const revision = lyricRevision
  void getPosition().then((position) => {
    if (!playerState.isPlay || lyricRevision !== revision) return
    handlePlay(position * 1000)
  })
}

export const adjustLyricOffset = async(id: string, delta: number | null) => {
  const offset = playerState.lyricOffset
  if (id !== playerState.musicInfo.id || id !== offset?.id) return
  const value = delta === null ? 0 : offset.value + delta
  if (value === offset.value) return

  playerState.lyricOffset = { id, value }
  global.app_event.lyricOffsetUpdate()
  if (playerState.isPlay) play()
  else updatePausedLyricPosition(playerState.progress.nowPlayTime)

  const save = pendingOffsetSave.then(async() => saveLyricOffset(id, value))
  pendingOffsetSave = save.catch(() => {})
  return save
}

export const setLyric = async() => {
  const { id, lrc, tlrc, rlrc } = playerState.musicInfo
  if (!id) return
  const revision = ++lyricRevision
  if (lrc && playerState.lyricOffset?.id !== id) {
    await pendingOffsetSave
    const value = await getLyricOffset(id).catch(() => null)
    if (revision !== lyricRevision || playerState.musicInfo.id !== id) return
    playerState.lyricOffset = { id, value: value !== null && Number.isSafeInteger(value) ? value : 0 }
    global.app_event.lyricOffsetUpdate()
  }
  await handleSetLyric(lrc ?? '', tlrc ?? '', rlrc ?? '')
  if (revision !== lyricRevision || playerState.musicInfo.id !== id) return

  if (playerState.isPlay) play()
  else updatePausedLyricPosition(playerState.progress.nowPlayTime)
}
