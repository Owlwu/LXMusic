// 封面源勘察公共库（无 npm 依赖，Node 18+ 内置 fetch）
// 用途：统一请求计时/日志落盘/图片格式与像素嗅探/打分（一期 score.ts 的纯 JS 移植）
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROBE_DIR = path.dirname(fileURLToPath(import.meta.url))
export const COVER_DIR = path.resolve(PROBE_DIR, '..')
export const FIXTURE_DIR = path.join(COVER_DIR, 'fixtures')
export const TMP_DIR = path.join(os.tmpdir(), 'lx-cover-probe')

export const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
export const UA_SCOUT = 'LXMusicCoverScout/0.1 (+https://github.com/lyswhut/lx-music-desktop)'

export const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

const stamp = () => {
  const d = new Date()
  const pad = (n, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

/**
 * 同时写 stdout 和 probes/<name>.log 的日志器；可复跑（覆盖旧日志）。
 */
export function createLogger (name) {
  const logPath = path.join(PROBE_DIR, name)
  const stream = createWriteStream(logPath, { encoding: 'utf8' })
  let closed = false
  const write = (line) => {
    if (!closed) stream.write(line + '\n')
    process.stdout.write(line + '\n')
  }
  return {
    path: logPath,
    log: (...args) => write(args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')),
    title: (text) => write(`\n===== ${text} =====`),
    json: (value) => write(JSON.stringify(value, null, 2)),
    close: () => new Promise((resolve) => {
      closed = true
      stream.end(resolve)
    }),
  }
}

/** 固定宽度表格（对中日文按 2 列宽估算，够日志用） */
export function table (headers, rows) {
  const width = (s) => [...String(s)].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1), 0)
  const pad = (s, w) => String(s) + ' '.repeat(Math.max(0, w - width(s)))
  const widths = headers.map((h, i) => Math.max(width(h), ...rows.map(r => width(r[i] ?? ''))))
  return [
    headers.map((h, i) => pad(h, widths[i])).join(' | '),
    widths.map(w => '-'.repeat(w)).join('-|-'),
    ...rows.map(r => r.map((c, i) => pad(c ?? '', widths[i])).join(' | ')),
  ]
}

/**
 * 带超时与耗时的 fetch；任何异常都返回结构化结果而不是抛出。
 */
export async function request (url, { headers, redirect = 'follow', timeoutMs = 15000 } = {}) {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('aborted-by-timeout')), timeoutMs)
  try {
    const res = await fetch(url, { headers, redirect, signal: controller.signal })
    const buf = Buffer.from(await res.arrayBuffer())
    return {
      ok: res.ok,
      status: res.status,
      headers: Object.fromEntries(res.headers),
      contentType: res.headers.get('content-type') ?? '',
      buf,
      text: buf.toString('utf8'),
      ms: Date.now() - started,
      finalUrl: res.url,
      redirected: res.redirected,
      error: null,
    }
  } catch (err) {
    const aborted = err?.message === 'aborted-by-timeout'
    return {
      ok: false,
      status: 0,
      headers: {},
      contentType: '',
      buf: Buffer.alloc(0),
      text: '',
      ms: Date.now() - started,
      finalUrl: url,
      redirected: false,
      error: err.cause?.code ?? (aborted ? 'TIMEOUT' : (err.name || 'ERROR')),
      errorMessage: err.message,
    }
  } finally {
    clearTimeout(timer)
  }
}

export const sha1 = (buf) => createHash('sha1').update(buf).digest('hex')

/**
 * 从文件头嗅探真实格式与像素（不依赖图片解码库）。
 * 返回 { format, width, height }；无法解析尺寸时 width/height 为 null。
 */
export function sniffImage (buf) {
  if (!buf || buf.length < 16) return { format: 'empty', width: null, height: null }

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }

  // JPEG: 逐段找 SOFn
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset++; continue }
      const marker = buf[offset + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      if (marker === 0xda) break // SOS 之后不再有 SOF
      const length = buf.readUInt16BE(offset + 2)
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) {
        return {
          format: marker === 0xc2 ? 'jpeg(progressive)' : 'jpeg',
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        }
      }
      if (length < 2) break
      offset += 2 + length
    }
    return { format: 'jpeg', width: null, height: null }
  }

  if (buf.slice(0, 3).toString('ascii') === 'GIF') {
    return { format: 'gif', width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  }

  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
    const kind = buf.slice(12, 16).toString('ascii')
    if (kind === 'VP8X') {
      return { format: 'webp', width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    }
    if (kind === 'VP8 ') {
      return { format: 'webp', width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    }
    if (kind === 'VP8L') {
      const bits = buf.readUInt32LE(21)
      return { format: 'webp(VP8L)', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    return { format: 'webp', width: null, height: null }
  }

  return { format: 'unknown', width: null, height: null }
}

/** 描述一张已下载图片：格式、像素、字节数、hash、耗时 */
export function describeImage (result) {
  const info = sniffImage(result.buf)
  return {
    status: result.status,
    contentType: result.contentType,
    bytes: result.buf.length,
    format: info.format,
    width: info.width,
    height: info.height,
    sha1: result.buf.length ? sha1(result.buf).slice(0, 16) : null,
    ms: result.ms,
    finalUrl: result.finalUrl,
    error: result.error,
  }
}

export async function saveTemp (name, buf) {
  await mkdir(TMP_DIR, { recursive: true })
  const filePath = path.join(TMP_DIR, name)
  await writeFile(filePath, buf)
  return filePath
}

// ---------- 一期 score.ts 的纯 JS 移植（用于候选质量评估，不改源码） ----------
const fullWidthRxp = /[\uFF01-\uFF5E]/g
const fullWidthSpaceRxp = /\u3000/g
export const toHalfWidth = (str) => (str ?? '').replace(fullWidthRxp, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(fullWidthSpaceRxp, ' ')
export const normalizeKey = (str) => toHalfWidth(str).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const bigramDice = (a, b) => {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const map = new Map()
  for (let i = 0; i < a.length - 1; i++) {
    const key = a.slice(i, i + 2)
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  let hit = 0
  for (let i = 0; i < b.length - 1; i++) {
    const key = b.slice(i, i + 2)
    const count = map.get(key) ?? 0
    if (count > 0) { hit++; map.set(key, count - 1) }
  }
  return (2 * hit) / (a.length - 1 + b.length - 1)
}

const nameSimilarity = (a, b) => {
  const left = normalizeKey(a)
  const right = normalizeKey(b)
  if (!left || !right) return 0
  if (left === right) return 1
  if (left.includes(right) || right.includes(left)) return 0.85
  return bigramDice(left, right) * 0.8
}

export const titleScore = (queryName, candidateName) => nameSimilarity(queryName, candidateName)

const splitSingers = (singer) => (singer ?? '').split(/[、,，/&;；]+/).map(s => s.trim()).filter(Boolean)

export const artistScore = (querySinger, candidateSinger) => {
  const querySingers = splitSingers(querySinger)
  const candidateSingers = splitSingers(candidateSinger)
  if (!querySingers.length || !candidateSingers.length) return 0.5
  let max = 0
  for (const q of querySingers) for (const c of candidateSingers) max = Math.max(max, nameSimilarity(q, c))
  return max
}

export const durationScore = (queryDurationSec, candidateDurationSec) => {
  if (queryDurationSec == null || candidateDurationSec == null) return 0.5
  const diff = Math.abs(queryDurationSec - candidateDurationSec)
  if (diff <= 2) return 1
  if (diff <= 5) return 0.8
  if (diff <= 10) return 0.5
  return 0.1
}

export const hasInstrumentalMark = (str) => /off\s*vocal|instrumental|\binst(?![a-z])|カラオケ|纯音乐/i.test(str ?? '')

/** 与一期同一权重：0.5*标题 + 0.3*歌手 + 0.2*时长；候选带伴奏标记且查询不带时 *0.5 */
export function scoreCandidate (query, candidate) {
  let score = 0.5 * titleScore(query.name, candidate.name) +
    0.3 * artistScore(query.singer, candidate.singer) +
    0.2 * durationScore(query.durationSec, candidate.durationSec)
  if (!hasInstrumentalMark(query.name) && hasInstrumentalMark(candidate.name)) score *= 0.5
  return Math.round(score * 10000) / 10000
}
