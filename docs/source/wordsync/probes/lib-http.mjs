// 共享的 HTTP / 日志小工具（无 npm 依赖，Node 内置 fetch）
// 用法：import { get, postJson, log, b64len, printableRatio, sleep } from './lib-http.mjs'

export const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

export const REFERER_QQ = 'https://y.qq.com/'

export const sleep = ms => new Promise(r => setTimeout(r, ms))

let t0 = Date.now()
export const log = (...args) => {
  const ts = ((Date.now() - t0) / 1000).toFixed(2).padStart(7)
  console.log(`[+${ts}s]`, ...args)
}
export const resetClock = () => { t0 = Date.now() }

/**
 * GET，返回 { status, ct, ms, text }
 */
export async function get(url, { headers = {}, timeout = 15000 } = {}) {
  const start = Date.now()
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) })
    const text = await res.text()
    return {
      ok: res.ok,
      status: res.status,
      ct: res.headers.get('content-type'),
      len: text.length,
      ms: Date.now() - start,
      text,
      headers: pickHeaders(res.headers),
    }
  } catch (err) {
    return { ok: false, status: 0, ct: null, len: 0, ms: Date.now() - start, text: '', error: String(err?.message ?? err) }
  }
}

/**
 * POST JSON，返回同 get
 */
export async function postJson(url, body, { headers = {}, timeout = 15000 } = {}) {
  const start = Date.now()
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    const text = await res.text()
    return {
      ok: res.ok,
      status: res.status,
      ct: res.headers.get('content-type'),
      len: text.length,
      ms: Date.now() - start,
      text,
      headers: pickHeaders(res.headers),
    }
  } catch (err) {
    return { ok: false, status: 0, ct: null, len: 0, ms: Date.now() - start, text: '', error: String(err?.message ?? err) }
  }
}

const INTERESTING_HEADERS = [
  'retry-after',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'ratelimit-limit',
  'x-rate-limit-limit',
  'set-cookie',
  'location',
]

function pickHeaders(h) {
  const out = {}
  for (const k of INTERESTING_HEADERS) {
    const v = h.get(k)
    if (v != null) out[k] = k === 'set-cookie' ? '<set-cookie omitted>' : v
  }
  return out
}

/** 只用于日志：base64 字符串长度 + 前 24 字符（不打印全文） */
export const b64len = s => (typeof s === 'string' ? `${s.length} chars` : '<not string>')

/** 可打印字符占比，用来判断"是不是解出了明文" */
export function printableRatio(text) {
  if (!text) return 0
  let ok = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)
    if ((c >= 0x20 && c < 0x7f) || c === 0x0a || c === 0x0d || c === 0x09 || c > 0x7f) ok++
  }
  return ok / [...text].length
}

/** 判断字符串看起来像 base64（只用于探测日志判断分支） */
export const looksBase64 = s =>
  typeof s === 'string' && s.length > 16 && /^[A-Za-z0-9+/\r\n=]+$/.test(s.slice(0, 200))

/** 安全的 JSON 解析 */
export function tryJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, value: null }
  }
}

/** 摘要一行：把长文本压成日志友好的形状 */
export const brief = (s, n = 120) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)
