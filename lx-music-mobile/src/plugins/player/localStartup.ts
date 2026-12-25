import BackgroundTimer from 'react-native-background-timer'
import TrackPlayer, { State } from 'react-native-track-player'
import playerState from '@/store/player/state'
import { NativeModules } from 'react-native'
import { info, warn } from '@/utils/runtimeLog'

type OffloadAction = 'select' | 'retry' | 'confirm'
const offload = NativeModules?.TrackPlayerModule?.lxAudioOffload as
  ((action: OffloadAction, value: string) => Promise<string>) | undefined
let pendingId: string | null = null

export const selectAudioOffload = async(url: string, id: string) => {
  if (!offload) return
  try {
    const mode = await offload('select', url)
    info('PLAYBACK', 'audio offload selection', { id, mode })
  } catch (err) {
    warn('PLAYBACK', 'audio offload selection failed', { id, message: String(err) })
  }
}

export const confirmLocalStartup = () => {
  const id = pendingId
  cancelLocalStartup()
  if (!offload || !id || id !== global.lx.playerTrackId) return
  void offload('confirm', id).then(result => {
    info('PLAYBACK', 'audio offload fallback playing', { id, result })
  }).catch((err: unknown) => {
    warn('PLAYBACK', 'audio offload confirmation failed', { id, message: String(err) })
  })
}

let timer: number | null = null
let generation = 0

export const cancelLocalStartup = () => {
  pendingId = null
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
      pendingId = null
      global.app_event.error()
      global.app_event.playerError()
      return
    }

    if (offload) {
      // Playing 可能早于桥接 Promise 返回，由原生再次校验实际轨道和降级状态。
      const id = track.id as string
      pendingId = id
      try {
        const result = await offload('retry', id)
        info('PLAYBACK', 'local startup retry', { id: track.musicId, result })
        if (!isCurrent()) return
        if (!result.startsWith('fallback')) pendingId = null
        if (result === 'stale') return
        if (result !== 'unsupported') {
          schedule(true)
          return
        }
      } catch (err) {
        if (!isCurrent()) return
        pendingId = null
        warn('PLAYBACK', 'audio offload retry failed', { id: track.musicId, message: String(err) })
        global.app_event.error()
        global.app_event.playerError()
        return
      }
    }
    // 兼容尚未更新原生模块的安装包。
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
