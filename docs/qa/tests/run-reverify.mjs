/**
 * QA 复验脚本（task-11）：针对 M-1 / retry / QQ base64 / 移动 instrumental 修复做独立验证。
 *
 * - 桌面 LRCLIB：mock `@common/utils/request`，验证“结构化 0 条 → 实际发出 q=name singer 请求”；
 *   并验证 Retry-After>30s 时直接放弃该源（单次请求、不提前重试）、请求选项关闭 undici 内建重试。
 * - 桌面 retry.ts：纯函数解析/退避边界。
 * - 桌面 QQ：docs/source/fixtures 的 base64 占位样本不再被当歌词；真实 base64 LRC 可解出。
 * - 移动 provider（mock RN/网络依赖）：LRCLIB instrumental=true 不可取词；QQ base64 歌词/占位/-1901。
 *
 * 用法：node docs/qa/tests/run-reverify.mjs
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const desktop = path.join(root, 'lx-music-desktop')
const mobile = path.join(root, 'lx-music-mobile')
const require = createRequire(path.join(desktop, 'package.json'))
const ts = require('typescript')

const outDir = path.join(os.tmpdir(), `qa-reverify-${process.pid}-${Date.now()}`)
await fsp.mkdir(outDir, { recursive: true })

let passed = 0
let failed = 0
const failures = []
const check = async(name, fn) => {
  try {
    await fn()
    passed++
    console.log(`  ok   ${name}`)
  } catch (err) {
    failed++
    failures.push({ name, err })
    console.log(`  FAIL ${name}\n       ${err?.message ?? err}`)
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const assertEqual = (actual, expected, msg) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error(`${msg ?? 'assertEqual'}: actual=${a} expected=${b}`)
}

const rewriteRel = code => code.replace(/(from\s*['"])(\.[^'"]+)(['"])/g, (m, p1, spec, p3) => {
  if (/\.(mjs|js|json)$/.test(spec)) return m
  return `${p1}${spec}.mjs${p3}`
})

const emit = (srcFile, destDir, name, replace) => {
  const source = fs.readFileSync(srcFile, 'utf8')
  let code = ts.transpileModule(source, {
    fileName: srcFile,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      isolatedModules: true,
    },
  }).outputText
  code = replace ? replace(code) : rewriteRel(code)
  const outFile = path.join(destDir, `${name}.mjs`)
  fs.writeFileSync(outFile, code, 'utf8')
  return outFile
}
const importModule = file => import(pathToFileURL(file).href + `?t=${Date.now()}`)
const mkdir = async dir => {
  await fsp.mkdir(dir, { recursive: true })
  return dir
}

// ---------------------------------------------------------------------------
console.log('== 准备：桌面端 LRCLIB provider mock 模块 ==')
const dp = await mkdir(path.join(outDir, 'desk-provider'))
for (const name of ['normalize', 'lrcText']) {
  emit(path.join(desktop, 'src/common/utils/mediaMatch', `${name}.ts`), dp, name)
}
const dpQuery = emit(path.join(desktop, 'src/common/utils/mediaMatch/query.ts'), dp, 'query')
emit(path.join(desktop, 'src/main/modules/mediaMatch/retry.ts'), dp, 'retry')
const dpRetry = path.join(dp, 'retry.mjs')
fs.writeFileSync(path.join(dp, 'request.mjs'), `
export const state = { calls: [], handler: null }
export const setHandler = (handler) => { state.handler = handler }
export const request = async (url, options = {}) => {
  state.calls.push({ url, query: options.query ?? {}, options })
  const res = await state.handler(url, options.query ?? {}, options)
  return {
    statusCode: res.statusCode ?? 200,
    headers: res.headers ?? {},
    raw: res.raw ?? Buffer.from(JSON.stringify(res.body ?? null)),
  }
}
`, 'utf8')
fs.writeFileSync(path.join(dp, 'log.mjs'), `export const log = { debug() {}, info() {}, warn() {}, error() {} }\n`, 'utf8')
const dpLrclib = emit(
  path.join(desktop, 'src/main/modules/mediaMatch/providers/lrclib.ts'),
  dp,
  'lrclibProvider',
  code => rewriteRel(code
    .replace(/from\s*['"]@common\/utils\/request['"]/, "from './request.mjs'")
    .replace(/from\s*['"]@common\/utils['"]/, "from './log.mjs'")
    .replace(/from\s*['"]@common\/utils\/mediaMatch\/normalize['"]/, "from './normalize.mjs'")
    .replace(/from\s*['"]@common\/utils\/mediaMatch\/lrcText['"]/, "from './lrcText.mjs'")
    .replace(/from\s*['"]@common\/utils\/mediaMatch\/query['"]/, "from './query.mjs'")
    .replace(/from\s*['"]\.\.\/retry['"]/, "from './retry.mjs'")),
)

const dpReq = await import(pathToFileURL(path.join(dp, 'request.mjs')).href)
const dpRetryMod = await importModule(dpRetry)
const dpQueryMod = await importModule(dpQuery)
const dpLrclibMod = await importModule(dpLrclib)

console.log('\n== 复验 1：桌面 LRCLIB q 回退（M-1） ==')
const reproQuery = dpQueryMod.createMatchQuery({
  name: '夜に駆ける',
  singer: 'YOASOBI',
  interval: '04:21',
  meta: { filePath: 'D:/Music/夜に駆ける.mp3', albumName: '' },
})
await check('buildLrclibKeywordFallbacks 首项固定 name singer（文件名为纯歌名场景）', async() => {
  const fallbacks = dpQueryMod.buildLrclibKeywordFallbacks(reproQuery)
  assertEqual(fallbacks[0], '夜に駆ける YOASOBI')
  assertEqual(fallbacks[1], '夜に駆ける')
  assert(fallbacks.length >= 2)
})
await check('buildLrclibKeywordFallbacks 无歌手时退化为 name', async() => {
  const query = dpQueryMod.createMatchQuery({
    name: '打上花火',
    singer: '',
    interval: '04:49',
    meta: { filePath: 'D:/Music/打上花火.mp3', albumName: '' },
  })
  assertEqual(dpQueryMod.buildLrclibKeywordFallbacks(query), ['打上花火'])
})
await check('buildLrclibKeywordFallbacks 清洗名作为后续回退', async() => {
  const query = dpQueryMod.createMatchQuery({
    name: 'Song (TV Size)',
    singer: 'Artist',
    interval: '03:55',
    meta: { filePath: 'D:/Music/Artist - Song.mp3', albumName: '' },
  })
  const fallbacks = dpQueryMod.buildLrclibKeywordFallbacks(query)
  assertEqual(fallbacks[0], 'Song (TV Size) Artist')
  assertEqual(fallbacks[1], 'Song (TV Size)')
  assert(fallbacks.includes('Song'), `应包含清洗名，实际 ${JSON.stringify(fallbacks)}`)
})
await check('结构化 0 条时实际发出 q=name singer 请求（mock 网络）', async() => {
  dpReq.state.calls.length = 0
  const lrclibItem = {
    id: 9901,
    trackName: '夜に駆ける',
    artistName: 'YOASOBI',
    duration: 261,
    instrumental: false,
    syncedLyrics: '[00:01.00]line one enough\n[00:02.00]line two',
  }
  dpReq.setHandler((url, query) => {
    if (url.includes('/search')) {
      if (query.track_name) return { statusCode: 200, body: [] }
      if (query.q === '夜に駆ける YOASOBI') return { statusCode: 200, body: [lrclibItem] }
      return { statusCode: 200, body: [] }
    }
    return { statusCode: 200, body: lrclibItem }
  })
  const candidates = await dpLrclibMod.default.search(reproQuery)
  assertEqual(candidates.length, 1, '应返回 1 条候选')
  const calls = dpReq.state.calls
  assert(calls.length >= 2, `至少应有结构化 + 1 次 q 请求，实际 ${calls.length}`)
  assertEqual(calls[0].query.track_name, '夜に駆ける')
  assertEqual(calls[0].query.artist_name, 'YOASOBI')
  assertEqual(calls[1].query.q, '夜に駆ける YOASOBI', 'M-1：首项 q 回退必须是 name singer')
  assertEqual(calls[1].options.retryNum, 0, '应关闭 undici 内建重试')
  assertEqual(calls[1].options.maxRedirect, 4)
})
await check('Retry-After=31s 时直接放弃该源（单次请求、不提前重试）', async() => {
  dpReq.state.calls.length = 0
  dpReq.setHandler(() => ({ statusCode: 429, headers: { 'retry-after': '31' }, raw: Buffer.from('{}') }))
  const startedAt = Date.now()
  let err = null
  try {
    await dpLrclibMod.default.search(reproQuery)
  } catch (e) { err = e }
  const elapsed = Date.now() - startedAt
  assert(err && /rate limited/.test(err.message), `应抛 rate limited，实际 ${err?.message}`)
  assertEqual(dpReq.state.calls.length, 1, 'Retry-After>30s 时不应重试')
  assert(elapsed < 2000, `不应等待 31s（实际 ${elapsed}ms）`)
})

console.log('\n== 复验 2：桌面 retry.ts 纯函数 ==')
await check('parseRetryAfterMs 秒 / HTTP-date / 非法值', async() => {
  assertEqual(dpRetryMod.parseRetryAfterMs('2'), 2000)
  assertEqual(dpRetryMod.parseRetryAfterMs('31'), 31000)
  assertEqual(dpRetryMod.parseRetryAfterMs('0'), 0)
  assertEqual(dpRetryMod.parseRetryAfterMs(undefined), null)
  assertEqual(dpRetryMod.parseRetryAfterMs('not-a-date'), null)
  const dateMs = Date.parse(new Date(10000).toUTCString())
  assertEqual(dpRetryMod.parseRetryAfterMs(new Date(10000).toUTCString(), 0), dateMs)
})
await check('resolveRetryDelayMs 边界：>30s 放弃、30s 按服务端、无头指数退避', async() => {
  assertEqual(dpRetryMod.RETRY_AFTER_LIMIT_MS, 30000)
  assertEqual(dpRetryMod.resolveRetryDelayMs(31000, 0), null)
  assertEqual(dpRetryMod.resolveRetryDelayMs(30000, 0), 30000)
  assertEqual(dpRetryMod.resolveRetryDelayMs(2000, 0), 2000)
  assertEqual(dpRetryMod.resolveRetryDelayMs(null, 0), 500)
  assertEqual(dpRetryMod.resolveRetryDelayMs(null, 2), 1500)
})

// ---------------------------------------------------------------------------
console.log('\n== 复验 3：桌面 QQ base64 兜底 ==')
const qqDir = await mkdir(path.join(outDir, 'qq-parse'))
for (const name of ['normalize', 'lrcText']) {
  emit(path.join(desktop, 'src/common/utils/mediaMatch', `${name}.ts`), qqDir, name)
}
const qqParse = await importModule(emit(path.join(desktop, 'src/common/utils/mediaMatch/qqParse.ts'), qqDir, 'qqParse'))
const readFixture = name => JSON.parse(fs.readFileSync(path.join(root, 'docs/source/fixtures', name), 'utf8'))
const fixtureEdge = readFixture('qq-lyric-edge-cases.json')
await check('fixture base64 版权占位文本 → 不当作可用歌词（placeholder=true）', async() => {
  const parsed = qqParse.parseQqLyricResponse(fixtureEdge.copyrightOnly_instrumental.envelope)
  assertEqual(parsed.lyric, null)
  assertEqual(parsed.placeholder, true)
})
await check('base64 明文 LRC → 解码后可用且 isSynced=true', async() => {
  const raw = '[ti:x]\n[ar:y]\n[00:01.00]line one here\n[00:02.00]line two here\n'
  const parsed = qqParse.parseQqLyricResponse({ code: 0, lyric: Buffer.from(raw, 'utf8').toString('base64') })
  assert(parsed.lyric && parsed.lyric.includes('[00:01.00]'), '应解码出原文')
  assertEqual(parsed.isSynced, true)
})
await check('普通明文歌词不受 base64 检测影响', async() => {
  const raw = 'just some plain english lyric words here'
  const parsed = qqParse.parseQqLyricResponse({ code: 0, lyric: raw })
  assertEqual(parsed.lyric, raw)
  assertEqual(parsed.isSynced, false)
})
await check('纯文本歌词（非 base64）不受影响；过短文本无效', async() => {
  const parsed = qqParse.parseQqLyricResponse({ code: 0, lyric: 'just some plain english lyric words here' })
  assertEqual(parsed.lyric, 'just some plain english lyric words here')
  assertEqual(parsed.isSynced, false)
  assertEqual(qqParse.parseQqLyricResponse({ code: 0, lyric: 'too short' }).lyric, null)
})

// ---------------------------------------------------------------------------
console.log('\n== 准备：移动端 provider mock 模块 ==')
const mp = await mkdir(path.join(outDir, 'mobile-provider'))
for (const name of ['normalize', 'query', 'lrcText']) {
  emit(path.join(mobile, 'src/utils/mediaMatch', `${name}.ts`), mp, name)
}
emit(path.join(mobile, 'src/core/mediaMatch/validateLyric.ts'), mp, 'validateLyric')
fs.writeFileSync(path.join(mp, 'bgt.mjs'), `
export default {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
}
`, 'utf8')
fs.writeFileSync(path.join(mp, 'log.mjs'), `export const log = { info() {}, warn() {}, debug() {}, error() {} }\n`, 'utf8')
fs.writeFileSync(path.join(mp, 'pkg.mjs'), `export const version = '1.9.1'\n`, 'utf8')
fs.writeFileSync(path.join(mp, 'request.mjs'), `
export const state = { calls: [], handler: null }
export const setHandler = (handler) => { state.handler = handler }
export const httpFetch = (url, options = {}) => {
  state.calls.push({ url, options })
  const promise = Promise.resolve().then(() => state.handler(url, options))
  return { promise, cancelHttp() {} }
}
`, 'utf8')
const mpLrclib = emit(
  path.join(mobile, 'src/core/mediaMatch/providers/lrclib.ts'),
  mp,
  'lrclibProvider',
  code => rewriteRel(code
    .replace(/from\s*['"]react-native-background-timer['"]/, "from './bgt.mjs'")
    .replace(/from\s*['"]\.\.\/\.\.\/\.\.\/\.\.\/package\.json['"]/, "from './pkg.mjs'")
    .replace(/from\s*['"]@\/utils\/request['"]/, "from './request.mjs'")
    .replace(/from\s*['"]@\/utils\/log['"]/, "from './log.mjs'")
    .replace(/from\s*['"]\.\.\/validateLyric['"]/, "from './validateLyric.mjs'")),
)
const mpQq = emit(
  path.join(mobile, 'src/core/mediaMatch/providers/qq.ts'),
  mp,
  'qqProvider',
  code => rewriteRel(code
    .replace(/from\s*['"]react-native-background-timer['"]/, "from './bgt.mjs'")
    .replace(/from\s*['"]@\/utils\/log['"]/, "from './log.mjs'")
    .replace(/from\s*['"]@\/utils\/mediaMatch\/query['"]/, "from './query.mjs'")
    .replace(/from\s*['"]\.\.\/validateLyric['"]/, "from './validateLyric.mjs'")),
)
const mpReq = await import(pathToFileURL(path.join(mp, 'request.mjs')).href)
const mpQueryMod = await importModule(path.join(mp, 'query.mjs'))
const mpLrclibMod = await importModule(mpLrclib)
const mpQqMod = await importModule(mpQq)

console.log('\n== 复验 4：移动端 LRCLIB instrumental=true 禁应用 ==')
const mobileQuery = mpQueryMod.createMatchQuery({
  name: 'Night',
  singer: 'X',
  albumName: '',
  durationSec: 200,
  fileStem: 'Night',
})
await check('instrumental=true 候选可取到但 getLyric 返回 null（禁止应用）', async() => {
  mpReq.state.calls.length = 0
  mpReq.setHandler((url) => {
    if (url.includes('/search')) {
      return {
        statusCode: 200,
        headers: {},
        body: [
          { id: 1, trackName: 'Night (Inst)', artistName: 'X', duration: 200, instrumental: true, syncedLyrics: '[00:01.00]blocked lyric line enough length', plainLyrics: null },
          { id: 2, trackName: 'Night', artistName: 'X', duration: 200, instrumental: false, syncedLyrics: '[00:01.00]allowed lyric line enough length', plainLyrics: null },
        ],
      }
    }
    return { statusCode: 200, headers: {}, body: { id: 1, trackName: 'Night (Inst)', artistName: 'X', duration: 200, instrumental: true, syncedLyrics: '[00:01.00]blocked lyric', plainLyrics: null } }
  })
  const candidates = await mpLrclibMod.search(mobileQuery)
  assertEqual(candidates.length, 2)
  const inst = candidates.find(item => item.instrumental)
  const normal = candidates.find(item => !item.instrumental)
  assert(inst && normal, '应分别有 instrumental true/false 候选')
  assertEqual(await mpLrclibMod.getLyric(inst), null, 'instrumental=true 候选不应返回歌词')
  const lyric = await mpLrclibMod.getLyric(normal)
  assert(lyric && lyric.isSynced === true, '正常候选应返回带时间轴歌词')
})
await check('instrumental=true 且缓存未命中（走 /api/get）也返回 null', async() => {
  mpReq.state.calls.length = 0
  mpReq.setHandler(() => ({
    statusCode: 200,
    headers: {},
    body: { id: 7, trackName: 'Night', artistName: 'X', duration: 200, instrumental: true, syncedLyrics: '[00:01.00]should block', plainLyrics: null },
  }))
  const candidate = { source: 'lrclib', id: '7', name: 'Night', singer: 'X', albumName: '', durationSec: 200, hasSynced: null, instrumental: true, score: 1 }
  assertEqual(await mpLrclibMod.getLyric(candidate), null)
})

console.log('\n== 复验 5：移动端 QQ base64 / 占位 / -1901 ==')
const qqMock = { handler: null }
globalThis.fetch = async (url) => {
  const body = await qqMock.handler(String(url))
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  }
}
const mobileQqQuery = mpQueryMod.createMatchQuery({
  name: '打上花火',
  singer: 'Daoko',
  albumName: '',
  durationSec: 289,
  fileStem: '打上花火',
})
await check('QQ 搜索映射 + base64 歌词解码', async() => {
  qqMock.handler = (url) => {
    if (url.includes('client_search_cp')) {
      return {
        code: 0,
        data: { song: { list: [{ songmid: 'm1', songname: '打上花火', singer: [{ name: 'Daoko' }], albumname: 'AL', interval: 289 }] } },
      }
    }
    if (url.includes('fcg_query_lyric_new')) {
      const raw = '[ti:x]\n[00:01.00]line one here\n[00:02.00]line two here\n'
      return { code: 0, lyric: Buffer.from(raw, 'utf8').toString('base64') }
    }
    return { code: -1 }
  }
  const candidates = await mpQqMod.search(mobileQqQuery)
  assertEqual(candidates.length, 1)
  assertEqual(candidates[0].source, 'qq')
  assertEqual(candidates[0].id, 'm1')
  assertEqual(candidates[0].singer, 'Daoko')
  assertEqual(candidates[0].hasSynced, null)
  const lyric = await mpQqMod.getLyric(candidates[0])
  assert(lyric && lyric.isSynced === true && lyric.lyric.includes('[00:01.00]'), 'base64 歌词应解码并通过校验')
})
// 残余风险 R-1（task-12 已修复，复验断言见下文）
await check('QQ -1901 无歌词 → getLyric 返回 null', async() => {
  qqMock.handler = () => ({ code: -1901, retcode: -1901 })
  const candidate = { source: 'qq', id: 'm3', name: 'X', singer: 'X', albumName: '', durationSec: 180, hasSynced: null, instrumental: false, score: 1 }
  assertEqual(await mpQqMod.getLyric(candidate), null)
})

// R-1 复验（task-12 修复）：移动 QQ base64 判定与桌面 qqParse 对齐。
// 同一组输入分别跑 桌面 parseQqLyricResponse 与 移动 getLyric，断言行为一致。
const mobileQqGet = async(id, lyricText) => {
  qqMock.handler = () => ({ code: 0, lyric: lyricText })
  return mpQqMod.getLyric({ source: 'qq', id, name: 'QA', singer: 'QA', albumName: '', durationSec: 200, hasSynced: null, instrumental: false, score: 1 })
}
const desktopQqParse = text => qqParse.parseQqLyricResponse({ code: 0, lyric: text })

await check('R-1：base64 版权占位文本 → 移动/桌面都返回 null（placeholder）', async() => {
  const base64Placeholder = Buffer.from('未经许可,不得翻唱或使用', 'utf8').toString('base64')
  const mobile = await mobileQqGet('r1-1', base64Placeholder)
  const desktop = desktopQqParse(base64Placeholder)
  assertEqual(mobile, null, '移动 getLyric 应返回 null')
  assertEqual(desktop.lyric, null, '桌面 parse 应返回 null')
  assertEqual(desktop.placeholder, true)
})
await check('R-1：base64 同步 LRC → 移动/桌面都正常解码为 isSynced=true', async() => {
  const raw = '[ti:x]\n[00:01.00]line one here\n[00:02.00]line two here\n'
  const base64Lrc = Buffer.from(raw, 'utf8').toString('base64')
  const mobile = await mobileQqGet('r1-2', base64Lrc)
  const desktop = desktopQqParse(base64Lrc)
  assert(mobile && mobile.isSynced === true && mobile.lyric.includes('[00:01.00]'), '移动应解码成功')
  assert(desktop.lyric && desktop.isSynced === true && desktop.lyric.includes('[00:01.00]'), '桌面应解码成功')
})
await check('R-1：普通明文同步歌词 → 移动/桌面都不受影响', async() => {
  const raw = '[00:01.00]plain line one here\n[00:02.00]plain line two here\n'
  const mobile = await mobileQqGet('r1-3', raw)
  const desktop = desktopQqParse(raw)
  assert(mobile && mobile.isSynced === true && mobile.lyric === raw.trim(), `移动应原样保留（trim 后），实际 ${JSON.stringify(mobile?.lyric)}`)
  assert(desktop.lyric === raw && desktop.isSynced === true)
})
await check('R-1：普通明文版权占位文本 → 移动/桌面都返回 null', async() => {
  const raw = '未经许可,不得翻唱或使用'
  const mobile = await mobileQqGet('r1-4', raw)
  const desktop = desktopQqParse(raw)
  assertEqual(mobile, null)
  assertEqual(desktop.lyric, null)
  assertEqual(desktop.placeholder, true)
})
await check('R-1：明文无时间轴长歌词 → 移动/桌面都允许（isSynced=false）', async() => {
  const raw = '作词 : ZAQ\n作曲 : ZAQ\n这是一段没有时间轴但长度足够的歌词内容'
  const mobile = await mobileQqGet('r1-5', raw)
  const desktop = desktopQqParse(raw)
  assert(mobile && mobile.isSynced === false && mobile.lyric.trim() === raw.trim(), '移动应允许纯文本')
  assert(desktop.lyric && desktop.isSynced === false, '桌面应允许纯文本')
})

// ---------------------------------------------------------------------------
await fsp.rm(outDir, { recursive: true, force: true })
console.log(`\nresult: ${passed} passed, ${failed} failed`)
if (failed) {
  for (const f of failures) console.log(`FAILED: ${f.name} -> ${f.err?.message ?? f.err}`)
  process.exit(1)
}
