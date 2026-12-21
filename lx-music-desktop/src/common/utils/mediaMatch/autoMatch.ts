import { normalizeKey } from './normalize'
import { parseDurationSec } from './query'
import { splitSingers } from './score'

export const MIN_AUTO_SCORE = 0.9

type AutoCandidate = Pick<LX.MediaMatch.LyricsCandidate, 'name' | 'singer' | 'durationSec' | 'score'> & { instrumental?: boolean }

// 仅限制自动选择。手动搜索可能使用别名，仍允许用户预览并选择。
export const canAutoMatch = (music: LX.Music.MusicInfo, candidate: AutoCandidate): boolean => {
  if (!Number.isFinite(candidate.score) || candidate.score < MIN_AUTO_SCORE || candidate.instrumental) return false
  const title = normalizeKey(music.name)
  const other = normalizeKey(candidate.name)
  if (!title || !other) return false
  const singers = splitSingers(music.singer).map(normalizeKey).filter(Boolean)
  if (!splitSingers(candidate.singer).some(singer => singers.includes(normalizeKey(singer)))) return false

  // 短歌名仅靠包含关系也可能拿到高分，且专辑加分可能掩盖版本时长差异。
  if (Math.min([...title].length, [...other].length) <= 4) {
    if (title !== other) return false
    const duration = parseDurationSec(music.interval)
    if (duration != null && candidate.durationSec != null && Math.abs(duration - candidate.durationSec) > 5) return false
  }
  return true
}
