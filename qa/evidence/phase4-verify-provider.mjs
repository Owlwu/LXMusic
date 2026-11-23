/**
 * Phase 4 独立 QA — A1：两端网易云歌词 provider 运行时验证（stub 网络层）。
 *
 * 角色：独立 QA，不参与实现、不改产品代码。本脚本只读产品源码：
 *   - 把两端真实的 netease provider 及其依赖的纯函数模块复制到临时目录，
 *     仅把 `@common/...`、`@/...`、`react-native-background-timer` 与无扩展名相对导入
 *     改写成指向本地文件的带 `.ts` 导入；
 *   - 用独立实现的 stub request / httpFetch / BackgroundTimer / log 驱动真实 provider，
 *     夹具与断言均为 QA 自建（不复用开发测试 tests/lyrics-translation.test.* 的断言）。
 * 覆盖：搜索字段映射/HTML 实体/同 id 去重/空 id/空歌名、关键词变体上限 2 与回退、
 *   code!=200/HTTP 非 200/网络异常/4MB 上限/超时与请求头、无 Cookie、日志不含歌词与 URL、
 *   取词 lrc/tlyric/romalrc/yromalrc 映射、nolyric/uncollected/只有翻译/占位/过短、
 *   romalrc→yromalrc 回退、桌面取词缓存、abort 语义、串行间隔 >=300ms。
 *
 * 运行：node docs/qa/evidence/phase4-verify-provider.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

let passed = 0
let failed = 0
const failures = []
const ok = (name, cond, detail) => {
  if (cond) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    failures.push(name)
    console.log(`  FAIL ${name}${detail === undefined ? '' : `\n       ${detail}`}`)
  }
}
const eq = (name, actual, expected) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    failures.push(name)
    console.log(`  FAIL ${name}\n       actual   = ${a}\n       expected = ${b}`)
  }
}
const section = title => console.log(`\n== ${title} ==`)
const expectThrows = async (name, fn, rxp) => {
  try {
    await fn()
    failed++
    failures.push(name)
    console.log(`  FAIL ${name} (no throw)`)
  } catch (err) {
    const message = err?.message ?? String(err)
    if (!rxp || rxp.test(message)) {
      passed++
      console.log(`  ok   ${name}`)
    } else {
      failed++
      failures.push(name)
      console.log(`  FAIL ${name}\n       error = ${message}\n       expected = ${rxp}`)
    }
  }
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const desktopSrc = path.join(root, 'lx-music-desktop', 'src')
const mobileSrc = path.join(root, 'lx-music-mobile', 'src')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-phase4-qa-provider-'))
const desktopDir = path.join(tmpRoot, 'desktop')
const mobileDir = path.join(tmpRoot, 'mobile')
fs.mkdirSync(desktopDir, { recursive: true })
fs.mkdirSync(mobileDir, { recursive: true })

const relImportFix = code => code.replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.ts'")

// ---------------------------------------------------------------------------
// 桌面：复制真实源码 + stub
// ---------------------------------------------------------------------------
const copyDesktop = (relPath, destName = path.basename(relPath)) => {
  let code = fs.readFileSync(path.join(desktopSrc, relPath), 'utf8')
  code = code
    .replace(/(['"])@common\/utils\/request\1/g, "'./request.ts'")
    .replace(/(['"])@common\/utils\1/g, "'./log.ts'")
    .replace(/(['"])@common\/utils\/mediaMatch\/([A-Za-z0-9_]+)\1/g, "'./$2.ts'")
  code = relImportFix(code)
  fs.writeFileSync(path.join(desktopDir, destName), code, 'utf8')
}
copyDesktop('common/utils/mediaMatch/lrcText.ts')
copyDesktop('common/utils/mediaMatch/normalize.ts')
copyDesktop('common/utils/mediaMatch/qqParse.ts')
copyDesktop('main/modules/mediaMatch/providers/netease.ts')

fs.writeFileSync(path.join(desktopDir, 'request.ts'), `
export const state = { requests: [], handler: null }
export const resetState = () => { state.requests.length = 0 }
export const request = async (url, options = {}) => {
  state.requests.push({ url, options, at: Date.now() })
  if (!state.handler) throw new Error('request handler not set')
  return await state.handler(url, options)
}
`, 'utf8')
fs.writeFileSync(path.join(desktopDir, 'log.ts'), `
export const state = { logs: [] }
export const resetState = () => { state.logs.length = 0 }
export const log = {
  debug: (...args) => { state.logs.push(args) },
  info: (...args) => { state.logs.push(args) },
  warn: (...args) => { state.logs.push(args) },
}
`, 'utf8')

// ---------------------------------------------------------------------------
// 移动：复制真实源码 + stub
// ---------------------------------------------------------------------------
const copyMobile = (relPath, destName = path.basename(relPath)) => {
  let code = fs.readFileSync(path.join(mobileSrc, relPath), 'utf8')
  code = code
    .replace(/from 'react-native-background-timer'/g, "from './backgroundTimer.ts'")
    .replace(/(['"])@\/utils\/request\1/g, "'./request.ts'")
    .replace(/(['"])@\/utils\/log\1/g, "'./log.ts'")
    .replace(/(['"])@\/utils\/mediaMatch\/([A-Za-z0-9_]+)\1/g, "'./$2.ts'")
    .replace(/(['"])\.\.\/validateLyric\1/g, "'./validateLyric.ts'")
  code = relImportFix(code)
  fs.writeFileSync(path.join(mobileDir, destName), code, 'utf8')
}
copyMobile('utils/mediaMatch/lrcText.ts')
copyMobile('utils/mediaMatch/normalize.ts')
copyMobile('utils/mediaMatch/query.ts')
copyMobile('core/mediaMatch/validateLyric.ts')
copyMobile('core/mediaMatch/providers/netease.ts')

fs.writeFileSync(path.join(mobileDir, 'backgroundTimer.ts'), `
export default {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
}
`, 'utf8')
fs.writeFileSync(path.join(mobileDir, 'request.ts'), `
export const state = { requests: [], handler: null, canceled: 0 }
export const resetState = () => { state.requests.length = 0; state.canceled = 0 }
export const httpFetch = (url, options = {}) => {
  state.requests.push({ url, options, at: Date.now() })
  const request = { promise: null, cancelHttp() { state.canceled++; request.canceled = true } }
  if (!state.handler) request.promise = Promise.reject(new Error('httpFetch handler not set'))
  else {
    try { request.promise = Promise.resolve(state.handler(url, options)) }
    catch (err) { request.promise = Promise.reject(err) }
  }
  return request
}
`, 'utf8')
fs.writeFileSync(path.join(mobileDir, 'log.ts'), `
export const state = { logs: [] }
export const resetState = () => { state.logs.length = 0 }
export const log = {
  info: (...args) => { state.logs.push(args) },
  warn: (...args) => { state.logs.push(args) },
  error: (...args) => { state.logs.push(args) },
  debug: (...args) => { state.logs.push(args) },
}
`, 'utf8')

const load = async file => import(pathToFileURL(path.join(tmpRoot, file)).href)
const desktopProvider = (await load('desktop/netease.ts')).default
const desktopRequest = await load('desktop/request.ts')
const desktopLog = await load('desktop/log.ts')
const mobileProvider = await load('mobile/netease.ts')
const mobileRequest = await load('mobile/request.ts')
const mobileLog = await load('mobile/log.ts')

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

// ---------------------------------------------------------------------------
// 夹具
// ---------------------------------------------------------------------------
const VARIANTS = ['Lemon 米津玄師', 'Lemon', 'lemon clean']
const makeQuery = variants => ({
  name: 'Lemon',
  singer: '米津玄師',
  albumName: 'STRAY SHEEP',
  durationSec: 255,
  fileStem: 'Lemon',
  variants,
})

const SEARCH_SONGS = [
  {
    id: 111,
    name: 'Lemon &amp; Live',
    artists: [{ name: '米津玄師' }, { name: 'DAOKO' }],
    album: { name: 'STRAY SHEEP' },
    duration: 255000,
  },
  { id: 111, name: 'Lemon duplicate', artists: [{ name: 'x' }], album: { name: 'dup' }, duration: 1000 },
  { id: '222', name: 'Lemon (Instrumental)', artists: [], album: {}, duration: 0 },
  { id: null, name: 'no id', artists: [], album: {}, duration: 125000 },
  { id: 333, name: '   ', artists: [], album: { name: '' }, duration: 0 },
]

const LRC_TEXT = '[ti:Lemon]\n[ar:米津玄師]\n[offset:0]\n[00:00.00]Lemon\n[00:25.50]夢ならばどれほどよかったでしょう\n[00:30.00]未だにあなたのことを夢にみる\n'
const TLYRIC_RAW = '[by:翻译君]\r\n[00:00.00]柠檬\r\n[00:25.50]如果这一切都是梦境该有多好\r\n[00:30.00]//\r\n[offset:100]\r\n[00:31.00]\r\n'
const TLYRIC_CLEAN = '[00:00.00]柠檬\n[00:25.50]如果这一切都是梦境该有多好'
const ROMA_RAW = '[00:00.00]remon\n[00:25.50]yume naraba dore hodo yokatta deshou\n[00:30.00]imada ni anata no koto o yume ni miru\n'
const ROMA_CLEAN = ROMA_RAW.trimEnd()
const YROMA_RAW = '[00:00.00]yroma0\n[00:25.50]yroma1\n[00:30.00]yroma2\n'
const YROMA_CLEAN = YROMA_RAW.trimEnd()

const desktopJson = obj => ({
  statusCode: 200,
  headers: {},
  raw: Buffer.from(JSON.stringify(obj), 'utf8'),
})
const mobileJson = obj => ({ statusCode: 200, body: JSON.stringify(obj) })

const desktopHandler = fn => { desktopRequest.state.handler = typeof fn === 'function' ? fn : async () => fn }
const mobileHandler = fn => { mobileRequest.state.handler = typeof fn === 'function' ? fn : async () => fn }

const hasCookieHeader = headers => {
  if (!headers) return false
  return Object.keys(headers).some(key => /cookie/i.test(key))
}

// ---------------------------------------------------------------------------
// A1-1 搜索：字段映射 / HTML 实体 / 去重 / 空值
// ---------------------------------------------------------------------------
section('A1-1 搜索字段映射（桌面 + 移动）')
desktopRequest.resetState()
desktopHandler(() => desktopJson({ code: 200, result: { songs: SEARCH_SONGS } }))
const dCandidates = await desktopProvider.search(makeQuery(VARIANTS))
eq('桌面：有效候选数（丢弃空 id / 空歌名 + 同 id 去重）', dCandidates.length, 2)
eq('桌面：候选 1 完整字段', dCandidates[0], {
  source: 'netease',
  id: '111',
  name: 'Lemon & Live',
  singer: '米津玄師 / DAOKO',
  albumName: 'STRAY SHEEP',
  durationSec: 255,
  hasSynced: null,
  instrumental: false,
  score: 0,
})
eq('桌面：候选 2 空歌手/专辑/无效时长 + 纯音乐标记', dCandidates[1], {
  source: 'netease',
  id: '222',
  name: 'Lemon (Instrumental)',
  singer: '',
  albumName: '',
  durationSec: null,
  hasSynced: null,
  instrumental: true,
  score: 0,
})
eq('桌面：只请求首个关键词即返回', desktopRequest.state.requests.length, 1)
eq('桌面：搜索 URL', desktopRequest.state.requests[0].url, 'https://music.163.com/api/search/get/web')
eq('桌面：搜索参数 limit/type/offset/csrf_token', {
  csrf_token: desktopRequest.state.requests[0].options.query.csrf_token,
  type: desktopRequest.state.requests[0].options.query.type,
  offset: desktopRequest.state.requests[0].options.query.offset,
  limit: desktopRequest.state.requests[0].options.query.limit,
  s: desktopRequest.state.requests[0].options.query.s,
}, { csrf_token: '', type: '1', offset: '0', limit: '10', s: VARIANTS[0] })
eq('桌面：超时 10s + needRaw + 关闭内建重试', {
  timeout: desktopRequest.state.requests[0].options.timeout,
  needRaw: desktopRequest.state.requests[0].options.needRaw,
  retryNum: desktopRequest.state.requests[0].options.retryNum,
}, { timeout: 10000, needRaw: true, retryNum: 0 })
eq('桌面：请求头 UA/Referer/Accept 且无 Cookie', {
  ua: desktopRequest.state.requests[0].options.headers['User-Agent'].startsWith('Mozilla/5.0'),
  referer: desktopRequest.state.requests[0].options.headers.Referer,
  accept: desktopRequest.state.requests[0].options.headers.Accept,
  cookie: hasCookieHeader(desktopRequest.state.requests[0].options.headers),
}, { ua: true, referer: 'https://music.163.com/', accept: 'application/json', cookie: false })

mobileRequest.resetState()
mobileHandler(() => mobileJson({ code: 200, result: { songs: SEARCH_SONGS } }))
const mCandidates = await mobileProvider.search(makeQuery(VARIANTS))
eq('移动：候选数（移动端保留空歌名，记录既有差异）', mCandidates.length, 3)
eq('移动：候选 1 完整字段', mCandidates[0], {
  source: 'netease',
  id: '111',
  name: 'Lemon & Live',
  singer: '米津玄師 / DAOKO',
  albumName: 'STRAY SHEEP',
  durationSec: 255,
  hasSynced: null,
  instrumental: false,
  score: 0,
})
eq('移动：候选 2 空歌手/专辑/无效时长 + 纯音乐标记', mCandidates[1], {
  source: 'netease',
  id: '222',
  name: 'Lemon (Instrumental)',
  singer: '',
  albumName: '',
  durationSec: null,
  hasSynced: null,
  instrumental: true,
  score: 0,
})
eq('移动：空歌名候选（既有差异：桌面丢弃 / 移动保留）', mCandidates[2].name, '')
const mUrl = new URL(mobileRequest.state.requests[0].url)
eq('移动：搜索 URL 路径与参数', {
  path: mUrl.origin + mUrl.pathname,
  s: mUrl.searchParams.get('s'),
  type: mUrl.searchParams.get('type'),
  offset: mUrl.searchParams.get('offset'),
  limit: mUrl.searchParams.get('limit'),
  csrf: mUrl.searchParams.get('csrf_token'),
}, {
  path: 'https://music.163.com/api/search/get/web',
  s: VARIANTS[0],
  type: '1',
  offset: '0',
  limit: '10',
  csrf: '',
})
eq('移动：超时 10s', mobileRequest.state.requests[0].options.timeout, 10000)
eq('移动：请求头 UA/Referer/Accept 且无 Cookie', {
  ua: mobileRequest.state.requests[0].options.headers['User-Agent'].startsWith('Mozilla/5.0'),
  referer: mobileRequest.state.requests[0].options.headers.Referer,
  accept: mobileRequest.state.requests[0].options.headers.Accept,
  cookie: hasCookieHeader(mobileRequest.state.requests[0].options.headers),
}, { ua: true, referer: 'https://music.163.com/', accept: 'application/json', cookie: false })

// ---------------------------------------------------------------------------
// A1-2 关键词变体上限 2 + 空结果回退
// ---------------------------------------------------------------------------
section('A1-2 关键词变体上限 2 / 0 条回退')
desktopRequest.resetState()
desktopHandler(async url => {
  const keyword = new URL(url).searchParams.get('s') // url 无 query，用 options 取
  void keyword
  return null
})
desktopHandler(async (url, options) => {
  const keyword = options.query.s
  return keyword === VARIANTS[0]
    ? desktopJson({ code: 200, result: { songs: [] } })
    : desktopJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } })
})
const dFallback = await desktopProvider.search(makeQuery(VARIANTS))
eq('桌面：首个变体 0 条后使用第二个变体', dFallback.length, 1)
eq('桌面：回退请求次数', desktopRequest.state.requests.length, 2)
eq('桌面：第二次请求关键词', desktopRequest.state.requests[1].options.query.s, VARIANTS[1])

desktopRequest.resetState()
desktopHandler(() => desktopJson({ code: 200, result: { songs: [] } }))
const dEmpty2 = await desktopProvider.search(makeQuery(VARIANTS))
eq('桌面：变体最多请求 2 个（第三个变体不请求）', desktopRequest.state.requests.length, 2)
eq('桌面：成功但 0 条返回 []', dEmpty2, [])

mobileRequest.resetState()
mobileHandler(async url => {
  const keyword = new URL(url).searchParams.get('s')
  return keyword === VARIANTS[0]
    ? mobileJson({ code: 200, result: { songs: [] } })
    : mobileJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } })
})
const mFallback = await mobileProvider.search(makeQuery(VARIANTS))
eq('移动：首个变体 0 条后使用第二个变体', mFallback.length, 1)
eq('移动：回退请求次数', mobileRequest.state.requests.length, 2)

mobileRequest.resetState()
mobileHandler(() => mobileJson({ code: 200, result: { songs: [] } }))
const mEmpty2 = await mobileProvider.search(makeQuery(VARIANTS))
eq('移动：变体最多请求 2 个', mobileRequest.state.requests.length, 2)
eq('移动：成功但 0 条返回 []', mEmpty2, [])

// ---------------------------------------------------------------------------
// A1-3 失败语义：code!=200 / HTTP 非 200 / 网络异常 / 4MB
// ---------------------------------------------------------------------------
section('A1-3 失败与降级语义')
desktopRequest.resetState()
desktopHandler(() => desktopJson({ code: 500, msg: 'boom' }))
await expectThrows('桌面：全部 code!=200 抛错（交 allSettled 降级）', () => desktopProvider.search(makeQuery(VARIANTS)), /netease search failed/)

desktopRequest.resetState()
desktopHandler(async (url, options) => options.query.s === VARIANTS[0]
  ? desktopJson({ code: 500 })
  : desktopJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
const dPartial = await desktopProvider.search(makeQuery(VARIANTS))
eq('桌面：首个变体 code!=200 后降级到第二个变体', dPartial.length, 1)

desktopRequest.resetState()
desktopHandler(() => { throw new Error('ECONNRESET') })
await expectThrows('桌面：全部网络异常抛错', () => desktopProvider.search(makeQuery(VARIANTS)), /netease search failed/)

desktopRequest.resetState()
desktopHandler(() => ({ statusCode: 503, headers: {}, raw: Buffer.from('busy') }))
await expectThrows('桌面：HTTP 非 200 视为失败并抛错', () => desktopProvider.search(makeQuery(VARIANTS)), /netease search failed/)

desktopRequest.resetState()
desktopHandler(() => ({ statusCode: 200, headers: {}, raw: Buffer.alloc(4 * 1024 * 1024 + 1, 0x7b) }))
await expectThrows('桌面：响应体 > 4MB 视为失败', () => desktopProvider.search(makeQuery(VARIANTS)), /netease search failed/)
eq('桌面：4MB 场景仍受 2 变体上限约束', desktopRequest.state.requests.length, 2)

desktopRequest.resetState()
desktopHandler(() => ({ statusCode: 200, headers: {}, raw: Buffer.from('not json') }))
await expectThrows('桌面：非 JSON body 视为失败', () => desktopProvider.search(makeQuery(VARIANTS)), /netease search failed/)

mobileRequest.resetState()
mobileHandler(() => mobileJson({ code: 500 }))
await expectThrows('移动：全部 code!=200 抛错', () => mobileProvider.search(makeQuery(VARIANTS)), /netease search failed|code=500/)

mobileRequest.resetState()
mobileHandler(async url => new URL(url).searchParams.get('s') === VARIANTS[0]
  ? mobileJson({ code: 500 })
  : mobileJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
const mPartial = await mobileProvider.search(makeQuery(VARIANTS))
eq('移动：首个变体 code!=200 后降级到第二个变体', mPartial.length, 1)

mobileRequest.resetState()
mobileHandler(() => ({ statusCode: 503, body: 'busy' }))
await expectThrows('移动：HTTP 非 2xx 视为失败并抛错', () => mobileProvider.search(makeQuery(VARIANTS)), /HTTP 503/)

mobileRequest.resetState()
mobileHandler(() => ({ statusCode: 200, body: 'x'.repeat(4 * 1024 * 1024 + 1) }))
await expectThrows('移动：响应体 > 4MB 视为失败', () => mobileProvider.search(makeQuery(VARIANTS)), /too large/)

mobileRequest.resetState()
mobileHandler(() => { throw new Error('Network request failed') })
await expectThrows('移动：全部网络异常抛错', () => mobileProvider.search(makeQuery(VARIANTS)), /Network request failed/)

// ---------------------------------------------------------------------------
// A1-4 取词映射 / nolyric / 只有翻译 / 占位
// ---------------------------------------------------------------------------
section('A1-4 取词映射与无效歌词')
const cand111 = { ...dCandidates[0], id: '111' }
const lyricPayload = {
  code: 200,
  lrc: { lyric: LRC_TEXT },
  tlyric: { lyric: TLYRIC_RAW },
  romalrc: { lyric: ROMA_RAW },
  yromalrc: { lyric: YROMA_RAW },
}
desktopRequest.resetState()
desktopHandler(() => desktopJson(lyricPayload))
const dLyric = await desktopProvider.getLyric(cand111)
eq('桌面：取词返回主歌词', dLyric.lyric, LRC_TEXT)
eq('桌面：取词 isSynced', dLyric.isSynced, true)
eq('桌面：取词 tlyric 清洗（去 [by:]/[offset:]/占位行）', dLyric.tlyric, TLYRIC_CLEAN)
eq('桌面：取词 rlyric 取 romalrc', dLyric.rlyric, ROMA_CLEAN)
eq('桌面：取词 URL', desktopRequest.state.requests[0].url, 'https://music.163.com/api/song/lyric')
eq('桌面：取词参数 id/lv/kv/tv/rv', desktopRequest.state.requests[0].options.query, {
  id: '111', lv: '-1', kv: '-1', tv: '-1', rv: '-1',
})
eq('桌面：取词请求无 Cookie', hasCookieHeader(desktopRequest.state.requests[0].options.headers), false)

desktopRequest.resetState()
desktopHandler(() => desktopJson({ ...lyricPayload, id: 'cache-hit' }))
const cached1 = await desktopProvider.getLyric({ ...cand111, id: 'cache-hit' })
const cached2 = await desktopProvider.getLyric({ ...cand111, id: 'cache-hit' })
eq('桌面：取词结果可回读（缓存命中）', cached2?.lyric, cached1?.lyric)
eq('桌面：同一 id 重复取词只请求一次', desktopRequest.state.requests.length, 1)

mobileRequest.resetState()
mobileHandler(() => mobileJson(lyricPayload))
const mLyric = await mobileProvider.getLyric(cand111)
// 既有差异：桌面返回原始 lrc.lyric；移动 validateLyricText 会 trim + CRLF 归一（buildLrcText 前处理一致）
eq('移动：取词返回主歌词（trim 后）', mLyric.lyric, LRC_TEXT.trimEnd())
eq('移动：取词 isSynced', mLyric.isSynced, true)
eq('移动：取词 tlyric 清洗', mLyric.tlyric, TLYRIC_CLEAN)
eq('移动：取词 rlyric 取 romalrc', mLyric.rlyric, ROMA_CLEAN)
const mLyricUrl = new URL(mobileRequest.state.requests[0].url)
eq('移动：取词 URL 参数 id/lv/kv/tv/rv', {
  path: mLyricUrl.origin + mLyricUrl.pathname,
  id: mLyricUrl.searchParams.get('id'),
  lv: mLyricUrl.searchParams.get('lv'),
  kv: mLyricUrl.searchParams.get('kv'),
  tv: mLyricUrl.searchParams.get('tv'),
  rv: mLyricUrl.searchParams.get('rv'),
}, {
  path: 'https://music.163.com/api/song/lyric',
  id: '111', lv: '-1', kv: '-1', tv: '-1', rv: '-1',
})
eq('移动：取词请求无 Cookie', hasCookieHeader(mobileRequest.state.requests[0].options.headers), false)

const candById = id => ({ ...cand111, id })
for (const [label, provider, requestState] of [
  ['桌面', desktopProvider, desktopRequest],
  ['移动', mobileProvider, mobileRequest],
]) {
  const makeJson = body => provider === desktopProvider ? () => desktopJson(body) : () => mobileJson(body)
  const setHandler = fn => provider === desktopProvider ? desktopHandler(fn) : mobileHandler(fn)
  // 桌面 provider 有按 id 的取词缓存：每个场景用独立 id，避免命中前序缓存
  section(`A1-4 ${label}：无效歌词`)
  requestState.resetState()
  setHandler(makeJson({ code: 200, lrc: { lyric: LRC_TEXT }, nolyric: true }))
  eq(`${label}：nolyric → null`, await provider.getLyric(candById(`${label}-nolyric`)), null)

  setHandler(makeJson({ code: 200, lrc: { lyric: LRC_TEXT }, uncollected: true }))
  eq(`${label}：uncollected → null`, await provider.getLyric(candById(`${label}-uncollected`)), null)

  setHandler(makeJson({ code: 200, tlyric: { lyric: TLYRIC_RAW } }))
  eq(`${label}：只有翻译无主歌词 → null`, await provider.getLyric(candById(`${label}-only-t`)), null)

  setHandler(makeJson({ code: 200, lrc: { lyric: '纯音乐，请欣赏'.repeat(4) } }))
  eq(`${label}：占位主歌词 → null`, await provider.getLyric(candById(`${label}-placeholder`)), null)

  setHandler(makeJson({ code: 200, lrc: { lyric: '[00:01.00]短' } }))
  eq(`${label}：过短歌词 → null`, await provider.getLyric(candById(`${label}-short`)), null)

  setHandler(makeJson({ code: 500 }))
  eq(`${label}：取词 code!=200 → null`, await provider.getLyric(candById(`${label}-code500`)), null)

  setHandler(makeJson({ code: 200, lrc: { lyric: '' } }))
  eq(`${label}：lrc.lyric 为空 → null`, await provider.getLyric(candById(`${label}-empty`)), null)
}

// romalrc 空 → yromalrc 回退
section('A1-4 romalrc → yromalrc 回退')
desktopHandler(() => desktopJson({ code: 200, lrc: { lyric: LRC_TEXT }, tlyric: { lyric: TLYRIC_RAW }, romalrc: { lyric: '' }, yromalrc: { lyric: YROMA_RAW } }))
const dYFallback = await desktopProvider.getLyric({ ...cand111, id: 'yfallback-d' })
eq('桌面：romalrc 为空回退 yromalrc', dYFallback?.rlyric, YROMA_CLEAN)
desktopHandler(() => desktopJson({ code: 200, lrc: { lyric: LRC_TEXT }, yromalrc: { lyric: YROMA_RAW } }))
const dYMissing = await desktopProvider.getLyric({ ...cand111, id: 'ymissing-d' })
eq('桌面：romalrc 缺失使用 yromalrc', dYMissing?.rlyric, YROMA_CLEAN)
desktopHandler(() => desktopJson({ code: 200, lrc: { lyric: LRC_TEXT } }))
const dNoExt = await desktopProvider.getLyric({ ...cand111, id: 'noext-d' })
eq('桌面：无翻译/罗马音返回空串', { t: dNoExt?.tlyric, r: dNoExt?.rlyric }, { t: '', r: '' })

mobileHandler(() => mobileJson({ code: 200, lrc: { lyric: LRC_TEXT }, tlyric: { lyric: TLYRIC_RAW }, romalrc: { lyric: '' }, yromalrc: { lyric: YROMA_RAW } }))
const mYFallback = await mobileProvider.getLyric({ ...cand111, id: 'yfallback-m' })
eq('移动：romalrc 为空回退 yromalrc', mYFallback?.rlyric, YROMA_CLEAN)
mobileHandler(() => mobileJson({ code: 200, lrc: { lyric: LRC_TEXT }, yromalrc: { lyric: YROMA_RAW } }))
const mYMissing = await mobileProvider.getLyric({ ...cand111, id: 'ymissing-m' })
eq('移动：romalrc 缺失使用 yromalrc', mYMissing?.rlyric, YROMA_CLEAN)
mobileHandler(() => mobileJson({ code: 200, lrc: { lyric: LRC_TEXT } }))
const mNoExt = await mobileProvider.getLyric({ ...cand111, id: 'noext-m' })
eq('移动：无翻译/罗马音返回空串', { t: mNoExt?.tlyric, r: mNoExt?.rlyric }, { t: '', r: '' })

// ---------------------------------------------------------------------------
// A1-5 日志隐私（不含歌词正文 / URL）
// ---------------------------------------------------------------------------
section('A1-5 日志隐私')
const desktopLogText = JSON.stringify(desktopLog.state.logs)
const mobileLogText = JSON.stringify(mobileLog.state.logs)
const lyricSecrets = ['夢ならば', '柠檬', 'yume naraba', 'remon', 'Lemon duplicate']
ok('桌面：日志不含歌词正文', !lyricSecrets.some(secret => desktopLogText.includes(secret)), desktopLogText.slice(0, 300))
ok('移动：日志不含歌词正文', !lyricSecrets.some(secret => mobileLogText.includes(secret)), mobileLogText.slice(0, 300))
ok('桌面：日志不含请求 URL', !desktopLogText.includes('music.163.com'), desktopLogText.slice(0, 300))
ok('移动：日志不含请求 URL', !mobileLogText.includes('music.163.com'), mobileLogText.slice(0, 300))
const desktopLogObjects = desktopLog.state.logs.filter(args => args[1] && typeof args[1] === 'object')
ok('桌面：日志对象含 source 字段', desktopLogObjects.length > 0 && desktopLogObjects.every(args => args[1].source === 'netease'))
ok('桌面：日志对象字段只含 source/cost/count/code', desktopLogObjects.every(args => Object.keys(args[1]).every(key => ['source', 'cost', 'count', 'code'].includes(key))), JSON.stringify(desktopLogObjects.slice(0, 2)))
ok('移动：日志字符串带 source 标识', mobileLog.state.logs.some(args => typeof args[0] === 'string' && args[0].includes('netease')))

// ---------------------------------------------------------------------------
// A1-6 串行间隔 >= 300ms
// ---------------------------------------------------------------------------
section('A1-6 串行请求间隔 >= 300ms')
desktopRequest.resetState()
desktopHandler(async (url, options) => options.query.s === VARIANTS[0]
  ? desktopJson({ code: 200, result: { songs: [] } })
  : desktopJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
await desktopProvider.search(makeQuery(VARIANTS))
const dGap = desktopRequest.state.requests[1].at - desktopRequest.state.requests[0].at
ok('桌面：两次请求间隔 >= 280ms（目标 300ms）', dGap >= 280, `gap=${dGap}ms`)

mobileRequest.resetState()
mobileHandler(async url => new URL(url).searchParams.get('s') === VARIANTS[0]
  ? mobileJson({ code: 200, result: { songs: [] } })
  : mobileJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
await mobileProvider.search(makeQuery(VARIANTS))
const mGap = mobileRequest.state.requests[1].at - mobileRequest.state.requests[0].at
ok('移动：两次请求间隔 >= 280ms（目标 300ms）', mGap >= 280, `gap=${mGap}ms`)

// ---------------------------------------------------------------------------
// A1-7 abort 语义
// ---------------------------------------------------------------------------
section('A1-7 abort')
const preAborted = new AbortController()
preAborted.abort()
desktopRequest.resetState()
desktopHandler(() => desktopJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
eq('桌面：已中止信号搜索返回 []', await desktopProvider.search(makeQuery(VARIANTS), preAborted.signal), [])
eq('桌面：已中止信号不发请求', desktopRequest.state.requests.length, 0)
eq('桌面：已中止信号取词返回 null', await desktopProvider.getLyric(candById('aborted-gec'), preAborted.signal), null)

mobileRequest.resetState()
mobileHandler(() => mobileJson({ code: 200, result: { songs: [SEARCH_SONGS[0]] } }))
eq('移动：已中止信号搜索返回 []', await mobileProvider.search(makeQuery(VARIANTS), preAborted.signal), [])
eq('移动：已中止信号不发请求', mobileRequest.state.requests.length, 0)
eq('移动：已中止信号取词返回 null', await mobileProvider.getLyric(cand111, preAborted.signal), null)

mobileRequest.resetState()
mobileHandler(() => new Promise(resolve => setTimeout(() => resolve(mobileJson({ code: 200, lrc: { lyric: LRC_TEXT } })), 60)))
const midController = new AbortController()
const midPromise = mobileProvider.getLyric({ ...cand111, id: 'abort-mid' }, midController.signal)
await flush()
midController.abort()
eq('移动：取词中途 abort → null', await midPromise, null)
ok('移动：取词中途 abort 调用 cancelHttp', mobileRequest.state.canceled >= 1, `canceled=${mobileRequest.state.canceled}`)

desktopRequest.resetState()
const midSignal = new AbortController()
desktopHandler(() => new Promise((resolve, reject) => {
  midSignal.signal.addEventListener('abort', () => reject(new Error('aborted')))
}))
const dMidPromise = desktopProvider.getLyric({ ...cand111, id: 'abort-mid-d' }, midSignal.signal)
await flush()
midSignal.abort()
eq('桌面：取词中途 abort → null（请求异常被吞掉）', await dMidPromise, null)

// 参数穿透：signal 传给底层 request
desktopRequest.resetState()
desktopHandler(() => desktopJson({ code: 200, result: { songs: [] } }))
const sig = new AbortController()
await desktopProvider.search(makeQuery([VARIANTS[0]]), sig.signal)
eq('桌面：signal 传给 request options', desktopRequest.state.requests[0].options.signal === sig.signal, true)

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------
console.log(`\nresult: ${passed} passed, ${failed} failed`)
if (failed) console.log(`failures:\n- ${failures.join('\n- ')}`)
try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
process.exit(failed ? 1 : 0)
