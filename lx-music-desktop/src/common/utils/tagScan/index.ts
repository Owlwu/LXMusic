import iconv from 'iconv-lite'
import path from 'node:path'

export interface Track {
  file: string
  title: string
  artists: string[]
  album: string
  error?: string
}

export interface Strategy {
  id: string
  version: number
  detect: (text: string) => boolean
  repair: (text: string) => string[]
  verify: (original: string, candidate: string) => boolean
}

const illegal = /[\p{Cc}\uFFFD]/u
const latinPair = /[\x80-\xff]{2}/
const kanaBytes = /(?:[¤¥][\xa1-\xf6]){3}/
const utfBytes = /(?:[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3})/
const looksUtf8 = (value: string) => utfBytes.test(value) &&
  !/[^\u0020-\u00ff]/.test(value) && !Buffer.from(value, 'latin1').toString('utf8').includes('\uFFFD')
const latinStrategy = (encoding: string): Strategy => ({
  id: 'latin1-' + encoding,
  version: 1,
  detect: text => !/[^\u0020-\u00ff]/.test(text) && (encoding === 'utf8' ? utfBytes : latinPair).test(text),
  repair: text => [iconv.decode(Buffer.from(text, 'latin1'), encoding)],
  verify: (original, candidate) => iconv.encode(candidate, encoding).toString('latin1') === original,
})

export const strategies: Strategy[] = [latinStrategy('gbk'), latinStrategy('utf8')]
export const ruleVersion = 1
type Field = 'title' | 'artist' | 'album'
type Status = 'normal' | 'high' | 'review' | 'suspect' | 'loss' | 'error'
interface Candidate {
  text: string
  strategy: string
  version: number
  reasons: string[]
}
export interface Finding {
  field: Field | 'file'
  original: string
  status: Status
  candidates: Candidate[]
  reasons: string[]
}

const detect = (text: string) => {
  const reasons: string[] = []
  if (text.includes('\uFFFD')) reasons.push('含替换字符，原始信息可能丢失')
  if (/\p{Cc}/u.test(text)) reasons.push('含控制字符')
  if (kanaBytes.test(text)) reasons.push('连续假名字节特征')
  if (looksUtf8(text)) reasons.push('疑似 UTF-8 字节被误读')
  if (/[\x80-\xff]{4}/.test(text)) reasons.push('连续扩展字符')
  return reasons
}

const evaluate = (original: string, filename: string, evidence?: Set<string>): Candidate[] => {
  const options: Candidate[] = []
  for (const strategy of strategies) {
    if (!strategy.detect(original)) continue
    for (const text of strategy.repair(original)) {
      if (!text.trim() || text === original || illegal.test(text) || !strategy.verify(original, text)) continue
      if (kanaBytes.test(text) || looksUtf8(text)) continue
      const reasons: string[] = []
      if (kanaBytes.test(original) && /[ぁ-んァ-ヶ]{3}/.test(text)) reasons.push('恢复连续假名')
      if (strategy.id === 'latin1-utf8' && /[^\x20-\x7e].*[^\x20-\x7e]/u.test(text)) reasons.push('多组有效 UTF-8 字节')
      if (text.length >= 2 && filename.includes(text)) reasons.push('与文件名相符')
      if (evidence?.has(strategy.id)) reasons.push('同专辑有独立证据')
      options.push({ text, strategy: strategy.id, version: strategy.version, reasons })
    }
  }
  return options.sort((a, b) => b.reasons.length - a.reasons.length)
}

const fields = (track: Track): Array<[Field, string]> => [
  ['album', track.album],
  ['title', track.title],
  ...track.artists.map((artist): [Field, string] => ['artist', artist]),
]
const group = (track: Track) => JSON.stringify([path.dirname(track.file), track.album])

// 只收集独立强证据。短标签不能反过来强化自己的候选。
export const analyze = (tracks: Track[]) => {
  const groups = new Map<string, Set<string>>()
  for (const track of tracks) {
    if (!track.album) continue
    const key = group(track)
    const filename = path.parse(track.file).name
    for (const [, value] of fields(track)) {
      if (!detect(value).length) continue
      const options = evaluate(value, filename)
      if (options.length !== 1 || !options[0].reasons.length) continue
      if (!groups.has(key)) groups.set(key, new Set())
      groups.get(key)?.add(options[0].strategy)
    }
  }
  return tracks.map(track => {
    const filename = path.parse(track.file).name
    const evidence = groups.get(group(track))
    const findings: Finding[] = []
    if (track.error) findings.push({ field: 'file', original: '', status: 'error', candidates: [], reasons: [track.error] })
    else {
      for (const [field, original] of fields(track)) {
        const reasons = detect(original)
        const short = !reasons.length && latinPair.test(original) && /^[\x80-\xff]{2,3}$/.test(original)
        const candidates = reasons.length || short ? evaluate(original, filename, short ? evidence : undefined) : []
        let status: Status = 'normal'
        if (original.includes('\uFFFD')) status = 'loss'
        else if (reasons.length || (short && evidence?.size === 1 && candidates.some(c => evidence.has(c.strategy)))) {
          if (!reasons.length) reasons.push('短字段与同专辑乱码特征相符')
          if (!candidates.length) status = 'suspect'
          else if (!short && candidates.length === 1 && candidates[0].reasons.length && candidates[0].text.length >= 2) status = 'high'
          else status = 'review'
        }
        findings.push({ field, original, status, reasons, candidates: status === 'normal' ? [] : candidates })
      }
    }
    return { file: track.file, findings }
  })
}

export const scanTracks = async(
  paths: string[],
  read: (file: string) => Promise<Track>,
  canceled: () => boolean,
  progress: (done: number) => void,
) => {
  const tracks: Track[] = []
  for (let i = 0; i < paths.length && !canceled(); i += 4) {
    tracks.push(...await Promise.all(paths.slice(i, i + 4).map(async file => {
      try {
        return await read(file)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        return { file, title: '', album: '', artists: [], error: code === 'ENOENT' ? '文件不存在' : '无法读取音频标签' }
      }
    })))
    progress(tracks.length)
  }
  return analyze(tracks)
}
