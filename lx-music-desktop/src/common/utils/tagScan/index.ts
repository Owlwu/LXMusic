import iconv from 'iconv-lite'
import path from 'node:path'
import { activeMarker, readFlac } from './flac.js'

export interface Track {
  file: string
  title: string
  artists: string[]
  album: string
  error?: string
  snapshot?: { hash: string, repaired: string[], artistCount: number, hasTitle: boolean, hasAlbum: boolean }
}

export interface Strategy {
  id: string
  version: number
  detect: (text: string) => boolean
  signal?: (text: string) => string | undefined
  repair: (text: string) => string[]
  reviewOnly?: boolean
  strongPattern?: (original: string, text: string) => boolean
  evidence?: (original: string, text: string) => string[]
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
  signal: text => {
    if (encoding === 'gbk' && kanaBytes.test(text)) return '连续假名字节特征'
    if (encoding === 'utf8' && looksUtf8(text)) return '疑似 UTF-8 字节被误读'
  },
  strongPattern: (original, text) => encoding === 'gbk' &&
    new Set(original.match(/(?:[¤¥][\xa1-\xf6]){3,}/g)).size >= 2 &&
    new Set(text.match(/[ぁ-んァ-ヶ]{3,}/g)).size >= 2,
  evidence: (original, text) => {
    if (encoding === 'gbk' && kanaBytes.test(original) && /[ぁ-んァ-ヶ]{3}/.test(text)) return ['恢复连续假名']
    if (encoding === 'utf8' && /[^\x20-\x7e].*[^\x20-\x7e]/u.test(text)) return ['多组有效 UTF-8 字节']
    return []
  },
  verify: (original, candidate) => iconv.encode(candidate, encoding).toString('latin1') === original,
})

// 部分旧解码器将 Windows-1252 未定义的字节保留为 C1。不能直接 encode，
// 否则这些位置会变成问号。只有扩展符号与未定义位置同时出现才尝试此路径。
const winChars = Array.from({ length: 256 }, (_, byte) => {
  const ch = iconv.decode(Buffer.from([byte]), 'windows-1252')
  return ch === '\uFFFD' ? String.fromCharCode(byte) : ch
})
const winBytes = new Map(winChars.map((ch, byte) => [ch, byte]))
const mixedBytes = (text: string) => {
  if (!/[\x81\x8D\x8F\x90\x9D]/.test(text) || !/[\u0100-\uFFFF]/.test(text)) return null
  const bytes = []
  for (const ch of text) {
    const byte = winBytes.get(ch)
    if (byte == null) return null
    bytes.push(byte)
  }
  return Buffer.from(bytes)
}

const mixedStrategy = (encoding: 'gbk' | 'shift_jis'): Strategy => ({
  id: 'win1252-mixed-' + encoding.replace('_', '-'),
  version: 1,
  detect: original => mixedBytes(original) != null,
  repair: original => {
    const bytes = mixedBytes(original)
    return bytes ? [iconv.decode(bytes, encoding)] : []
  },
  verify: (original, candidate) => {
    const bytes = mixedBytes(original)
    return !!bytes && iconv.encode(candidate, encoding).equals(bytes) &&
      Array.from(bytes, byte => winChars[byte]).join('') === original
  },
  evidence: () => ['Windows-1252 扩展符号与保留控制字节共存'],
  reviewOnly: true,
})

export const strategies: Strategy[] = [
  latinStrategy('gbk'), latinStrategy('utf8'),
  mixedStrategy('gbk'), mixedStrategy('shift_jis'),
]
export const ruleVersion = 3
type Field = 'title' | 'artist' | 'album'
type Status = 'normal' | 'high' | 'review' | 'suspect' | 'loss' | 'error'
interface Candidate {
  text: string
  score: number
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
  // 仅豁免正文之间的 LF / CRLF，其他控制字符仍独立检测。保留原文。
  const formatted = text.includes('\n') && text.split(/\r?\n/).every(line => line.trim().length > 0)
  if (/\p{Cc}/u.test(formatted ? text.replace(/\r?\n/g, '') : text)) reasons.push('含控制字符')
  for (const strategy of strategies) {
    const signal = strategy.signal?.(text)
    if (signal) reasons.push(signal)
  }
  if ((/[\x80-\xff]{4}/.test(text) && !/^[\p{L}\p{M} .'-]+$/u.test(text)) || (/[\x80-\xff]{6}/.test(text) && !/^[\p{Ll}]+$/u.test(text))) reasons.push('连续扩展字符')
  return reasons
}

const validCandidate = (strategy: Strategy, original: string, text: string) =>
  !!text.trim() && text !== original && !illegal.test(text) && strategy.verify(original, text) &&
  !kanaBytes.test(text) && !looksUtf8(text)

const scoreCandidate = (strategy: Strategy, original: string, text: string, filename: string, evidence?: Set<string>): Candidate => {
  const reasons = strategy.evidence?.(original, text) ?? []
  let score = strategy.strongPattern?.(original, text) ? 4 : reasons.length ? 2 : 0
  if (score === 4) reasons.push('多段不同字节序列与还原结果对应')
  if (text.length >= 2 && filename.includes(text)) {
    reasons.push('与文件名相符')
    score += 2
  }
  if (evidence?.has(strategy.id)) {
    reasons.push('同专辑有独立证据')
    score++
  }
  return { text, strategy: strategy.id, version: strategy.version, reasons, score }
}

// 文件名或可逆性单独不足以升为高可信。长串假名要求多个独立字节段。
const strong = (original: string, candidates: Candidate[]) => {
  if (candidates.length !== 1) return false
  const best = candidates[0]
  if (strategies.find(strategy => strategy.id === best.strategy)?.reviewOnly) return false
  return original.length >= 6 && Array.from(best.text).length >= 4 && best.score >= 4
}

const evaluate = (original: string, filename: string, evidence?: Set<string>): Candidate[] => {
  const options: Candidate[] = []
  for (const strategy of strategies) {
    if (!strategy.detect(original)) continue
    for (const text of strategy.repair(original)) {
      if (validCandidate(strategy, original, text)) options.push(scoreCandidate(strategy, original, text, filename, evidence))
    }
  }
  return options.sort((a, b) => b.score - a.score)
}

const fields = (track: Track): Array<[Field, string]> => [
  ['album', track.album],
  ['title', track.title],
  ...track.artists.map((artist): [Field, string] => ['artist', artist]),
]
const group = (track: Track) => JSON.stringify([path.dirname(track.file), track.album])

// 只收集独立强证据。短标签不能反过来强化自己的候选。
const collectEvidence = (tracks: Track[]) => {
  const groups = new Map<string, Set<string>>()
  for (const track of tracks) {
    if (!track.album) continue
    const key = group(track)
    const filename = path.parse(track.file).name
    for (const [, value] of fields(track)) {
      if (!detect(value).length) continue
      const options = evaluate(value, filename)
      if (!strong(value, options)) continue
      if (!groups.has(key)) groups.set(key, new Set())
      groups.get(key)?.add(options[0].strategy)
    }
  }
  return groups
}

export const analyze = (tracks: Track[]) => {
  const groups = collectEvidence(tracks)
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
          else if (!short && strong(original, candidates)) status = 'high'
          else status = 'review'
          if (candidates.length > 1) reasons.push('存在多个可逆候选，请人工确认')
        }
        findings.push({ field, original, status, reasons, candidates: status === 'normal' ? [] : candidates })
      }
    }
    return { file: track.file, findings, snapshot: track.snapshot }
  })
}

export const readTrack = async(file: string): Promise<Track> => {
  if (/\.flac$/i.test(file)) {
    try {
      const parsed = await readFlac(file)
      const { title, artist, album } = parsed.values
      if (title.length <= 1 && album.length <= 1) {
        const marker = activeMarker(parsed)
        return {
          file,
          title: title[0] ?? '',
          album: album[0] ?? '',
          artists: artist.length ? artist : [''],
          snapshot: parsed.marker !== undefined && !marker ? undefined : {
            hash: parsed.hash,
            repaired: marker?.fields.map((item: { field: string, index: number }) => item.field + item.index) ?? [],
            artistCount: artist.length,
            hasTitle: !!title.length,
            hasAlbum: !!album.length,
          },
        }
      }
    } catch {
      // 不满足安全写入条件的文件仍可使用通用解析器只读预览。
    }
  }
  const { parseFile } = await import('music-metadata')
  const { common } = await parseFile(file, { skipCovers: true, duration: false })
  return {
    file,
    title: common.title ?? '',
    artists: common.artists?.length ? common.artists : [common.artist ?? ''],
    album: common.album ?? '',
  }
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
