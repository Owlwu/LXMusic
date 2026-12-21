import BackgroundTimer from 'react-native-background-timer'
import TrackPlayer, { State } from 'react-native-track-player'
import playerState from '@/store/player/state'
import { warn } from '@/utils/runtimeLog'

let timer: number | null = null
let generation = 0

export const cancelLocalStartup = () => {
  generation++
  if (timer != null) BackgroundTimer.clearTimeout(timer)
  timer = null
}

// 原生 prepare 可以早于轨道选定完成，独立检查是否在曲首卡住。
export const watchLocalStartup = (track: LX.Player.Track) => {
  cancelLocalStartup()
  const token = generation
  const isCurrent = () => token === generation && !global.lx.isPlayedStop &&
    !global.lx.gettingUrlId && playerState.playMusicInfo.musicInfo?.id === track.musicId &&
    global.lx.playerTrackId === track.id

  const check = async(retried: boolean) => {
    if (!isCurrent()) return
    const [state, position, duration, buffered] = await Promise.all([
      TrackPlayer.getState(), TrackPlayer.getPosition(),
      TrackPlayer.getDuration(), TrackPlayer.getBufferedPosition(),
    ])
    if (!isCurrent() || state !== State.Buffering || position !== 0 ||
      !(duration > 0 && buffered >= duration)) return

    warn('PLAYBACK', 'local startup stalled', { id: track.musicId, duration, buffered, retried })
    if (retried) {
      global.app_event.error()
      global.app_event.playerError()
      return
    }

    // Android LocalPlayback.stop 清除 prepared，下一次 play 会重新 prepare 当前轨道。
    // 这里保留当前轨道标识，用户主动停止则会使它失效。
    await TrackPlayer.stop()
    if (!isCurrent()) return
    await TrackPlayer.play()
    if (isCurrent()) schedule(true)
  }

  const schedule = (retried: boolean) => {
    timer = BackgroundTimer.setTimeout(() => {
      timer = null
      void check(retried).catch((err: unknown) => {
        warn('PLAYBACK', 'local startup check failed', { id: track.musicId, message: String(err) })
      })
    }, 5000)
  }
  schedule(false)
}
