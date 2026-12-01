/**
 * Phase 3 移动端封面匹配：独立静态 + 运行时验证（A5–A6 / A8 / A9 / UI 走查）
 *
 * 角色：独立 QA。不修改产品代码，只用 Node 内置模块 + 产品源码（Node 24 原生类型剥离）。
 * 做法：
 *   1. provider / 编排 / getPicUrl 均拷贝真实源码到临时目录，只把平台依赖替换为可控替身；
 *   2. 用 globalThis.fetch stub 驱动 QQ / iTunes 解析与失败分支；
 *   3. 编排与读链路用 node:fs 虚拟文件系统 mock `@/utils/fs` 驱动；
 *   4. 静态断言覆盖白名单、门禁相关源码、i18n key、回归面与 UI 接线。
 *
 * 运行：node docs/qa/evidence/phase3-verify-static.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(scriptDir, '../../..')
const repoRoot = path.join(workspaceRoot, 'lx-music-mobile')
const sourceRoot = path.join(repoRoot, 'src')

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
    console.log(`  FAIL ${name}${detail === undefined ? '' : `  (${detail})`}`)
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
const includesAll = (name, haystack, needles) => {
  const missing = needles.filter(needle => !haystack.includes(needle))
  ok(name, missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : undefined)
}
const section = title => console.log(`\n== ${title} ==`)
const readSrc = relPath => fs.readFileSync(path.join(sourceRoot, relPath), 'utf8')
const errCode = err => err?.code ?? '(none)'
const expectRejectsCode = async (name, fn, expectedCode) => {
  try {
    await fn()
    failed++
    failures.push(name)
    console.log(`  FAIL ${name} (没有抛错，期望 code=${expectedCode})`)
  } catch (err) {
    if (errCode(err) === expectedCode) {
      passed++
      console.log(`  ok   ${name}`)
    } else {
      failed++
      failures.push(name)
      console.log(`  FAIL ${name}\n       code = ${errCode(err)} message=${err?.message}\n       expected code = ${expectedCode}`)
    }
  }
}

// ---------------------------------------------------------------------------
// 0. 临时模块目录
// ---------------------------------------------------------------------------
const moduleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-phase3-qa-static-'))
const vfsRoot = path.join(moduleDir, 'vfs')
fs.mkdirSync(vfsRoot, { recursive: true })

const writeModule = (name, code) => fs.writeFileSync(path.join(moduleDir, name), code, 'utf8')

const copyWithReplacements = (srcRelPath, destName, replacements) => {
  let code = fs.readFileSync(path.join(sourceRoot, srcRelPath), 'utf8')
  for (const [from, to] of replacements) code = code.split(from).join(to)
  if (/from\s+['"]@\//.test(code)) throw new Error(`未替换完 @/ 别名: ${srcRelPath}`)
  writeModule(destName, code)
}

// 基础依赖替身
writeModule('backgroundTimer.ts', `
// 0ms 立即执行 300ms 节流等待；>=5s 的超时计时器不触发（请求由 fetch stub 即时完成）
export default {
  setTimeout: (fn, ms) => {
    if (ms >= 5000) return 0
    return setTimeout(fn, 0)
  },
  clearTimeout: (id) => {
    if (id) clearTimeout(id)
  },
}
`)

writeModule('log.ts', `
export const logs = []
export const log = {
  info: (...args) => { logs.push(['info', ...args]) },
  warn: (...args) => { logs.push(['warn', ...args]) },
  error: (...args) => { logs.push(['error', ...args]) },
}
`)

writeModule('fs.ts', `
import fs from 'node:fs'
import path from 'node:path'

const root = ${JSON.stringify(vfsRoot)}

export const temporaryDirectoryPath = '/app/cache'
export const privateStorageDirectoryPath = '/app/private'

export const faults = []
export const flags = { renameNoOverwrite: false }
export const clearFaults = () => { faults.length = 0; flags.renameNoOverwrite = false }

const toReal = (virtualPath) => path.join(root, virtualPath.slice(1))
const dirName = (virtualPath) => path.posix.dirname(virtualPath)
const ensureParent = (virtualPath) => fs.mkdirSync(path.dirname(toReal(virtualPath)), { recursive: true })

const takeFault = (op, info) => {
  for (const fault of faults) {
    if (fault.op !== op) continue
    if (fault.times === 0) continue
    if (fault.when && !fault.when(info)) continue
    if (typeof fault.times === 'number' && fault.times > 0) fault.times--
    return fault.error
  }
  return null
}
const guard = (op, info) => {
  const error = takeFault(op, info)
  if (error) throw error
}

export const existsFile = async (virtualPath) => fs.existsSync(toReal(virtualPath))
export const stat = async (virtualPath) => {
  const info = await fs.promises.stat(toReal(virtualPath))
  return {
    name: path.posix.basename(virtualPath),
    path: virtualPath,
    isDirectory: info.isDirectory(),
    isFile: info.isFile(),
    size: info.size,
    lastModified: info.mtimeMs,
  }
}
export const rename = async (virtualPath, name) => {
  const target = path.posix.join(dirName(virtualPath), name)
  guard('rename', { from: virtualPath, name, to: target })
  if (flags.renameNoOverwrite && fs.existsSync(toReal(target))) return false
  await fs.promises.rename(toReal(virtualPath), toReal(target))
  return true
}
export const writeFile = async (virtualPath, data, encoding) => {
  guard('writeFile', { path: virtualPath, encoding })
  ensureParent(virtualPath)
  const content = encoding === 'base64' ? Buffer.from(data, 'base64') : data
  await fs.promises.writeFile(toReal(virtualPath), content)
}
export const readFile = async (virtualPath, encoding) => {
  guard('readFile', { path: virtualPath, encoding })
  const buffer = await fs.promises.readFile(toReal(virtualPath))
  return encoding === 'base64' ? buffer.toString('base64') : buffer.toString('utf8')
}
export const unlink = async (virtualPath) => {
  guard('unlink', { path: virtualPath })
  await fs.promises.unlink(toReal(virtualPath))
  return true
}
export const copyFile = async (fromPath, toPath) => {
  guard('copyFile', { from: fromPath, to: toPath })
  ensureParent(toPath)
  await fs.promises.copyFile(toReal(fromPath), toReal(toPath))
}
`)

// 纯逻辑复用真实源码
copyWithReplacements('utils/mediaMatch/normalize.ts', 'normalize.ts', [])
copyWithReplacements('utils/mediaMatch/query.ts', 'query.ts', [
  ["from './normalize'", "from './normalize.ts'"],
])
copyWithReplacements('utils/coverMatch/image.ts', 'image.ts', [])
copyWithReplacements('utils/coverMatch/score.ts', 'score.ts', [
  ["'@/utils/mediaMatch/normalize'", "'./normalize.ts'"],
  ["'@/utils/mediaMatch/query'", "'./query.ts'"],
])
copyWithReplacements('utils/localPathCheck.ts', 'localPathCheck.ts', [
  ["'@/utils/fs'", "'./fs.ts'"],
])
copyWithReplacements('utils/coverFile.ts', 'coverFile.ts', [
  ["'@/utils/fs'", "'./fs.ts'"],
  ["'@/utils/log'", "'./log.ts'"],
  ["'@/utils/localPathCheck'", "'./localPathCheck.ts'"],
  ["'@/utils/coverMatch/image'", "'./image.ts'"],
])

// provider：真实源码 + 可控 search 包装
copyWithReplacements('core/coverMatch/providers/qq.ts', 'qq.ts', [
  ["from 'react-native-background-timer'", "from './backgroundTimer.ts'"],
  ["from '@/utils/log'", "from './log.ts'"],
])
copyWithReplacements('core/coverMatch/providers/itunes.ts', 'itunes.ts', [
  ["from 'react-native-background-timer'", "from './backgroundTimer.ts'"],
  ["from '@/utils/log'", "from './log.ts'"],
])
writeModule('providersQq.ts', `
export { id, buildQqCoverUrl, isAllowedQqCoverUrl } from './qq.ts'
export const state = { calls: [], impl: async () => [] }
export const search = (query, signal) => {
  state.calls.push(query)
  return state.impl(query, signal)
}
`)
writeModule('providersItunes.ts', `
export { id, getItunesStore, buildItunesCoverUrl, isAllowedItunesCoverUrl } from './itunes.ts'
export const state = { calls: [], impl: async () => [] }
export const search = (query, signal) => {
  state.calls.push(query)
  return state.impl(query, signal)
}
`)

// 编排层依赖替身
writeModule('request.ts', `
export const state = {
  calls: [],
  impl: async () => ({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array([0xff, 0xd8, 0xff]) }),
}
export const httpFetch = (url, options) => {
  state.calls.push({ url, options })
  return { promise: state.impl(url, options) }
}
`)
writeModule('coreMusic.ts', `
export const state = { calls: [], pic: '/storage/emulated/0/Music/pic.jpg' }
export const getPicPath = async (options) => {
  state.calls.push(options)
  return state.pic
}
`)
writeModule('playInfo.ts', `
export const calls = []
export const setMusicInfo = (info) => { calls.push(info) }
`)
writeModule('playerState.ts', `
export default { playMusicInfo: { musicInfo: null, listId: null } }
`)

copyWithReplacements('core/coverMatch/index.ts', 'orchestrator.ts', [
  ["from 'react-native-background-timer'", "from './backgroundTimer.ts'"],
  ["from '@/core/music'", "from './coreMusic.ts'"],
  ["from '@/core/player/playInfo'", "from './playInfo.ts'"],
  ["from '@/store/player/state'", "from './playerState.ts'"],
  ["from '@/utils/fs'", "from './fs.ts'"],
  ["from '@/utils/log'", "from './log.ts'"],
  ["from '@/utils/coverFile'", "from './coverFile.ts'"],
  ["from '@/utils/coverMatch/image'", "from './image.ts'"],
  ["from '@/utils/coverMatch/score'", "from './score.ts'"],
  ["from '@/utils/mediaMatch/query'", "from './query.ts'"],
  ["from '@/utils/request'", "from './request.ts'"],
  ["from './providers/itunes'", "from './providersItunes.ts'"],
  ["from './providers/qq'", "from './providersQq.ts'"],
])

// 读链路依赖替身
writeModule('musicPath.ts', `
export const formatLocalFilePathToUrl = (filePath) => 'file://' + filePath
export const getLocalFilePath = async () => null
`)
writeModule('localMediaMetadata.ts', `
export const state = { readPicCalls: [], readPicImpl: async () => null }
export const readPic = async (filePath) => {
  state.readPicCalls.push(filePath)
  return state.readPicImpl(filePath)
}
export const readEmbeddedLyric = async () => ''
export const readLrcFile = async () => ''
`)
writeModule('musicUtils.ts', `
export const buildLyricInfo = async (info) => info
export const getCachedLyricInfo = async () => null
`)
writeModule('list.ts', `
export const calls = []
export const updateListMusics = async (payload) => { calls.push(payload) }
`)
writeModule('settingState.ts', `
export default { setting: {} }
`)

copyWithReplacements('core/music/local.ts', 'localMusic.ts', [
  ["from '@/core/list'", "from './list.ts'"],
  ["from './utils'", "from './musicUtils.ts'"],
  ["from '@/utils/music'", "from './musicPath.ts'"],
  ["from '@/utils/localMediaMetadata'", "from './localMediaMetadata.ts'"],
  ["from '@/utils/coverFile'", "from './coverFile.ts'"],
  ["from '@/store/setting/state'", "from './settingState.ts'"],
])

// fetch stub（provider 用）
const fetchState = { calls: [], handler: null }
globalThis.fetch = async (url, options) => {
  fetchState.calls.push({ url, options })
  if (!fetchState.handler) throw new Error('fetch stub handler 未设置')
  return fetchState.handler(url, options)
}
const setFetchHandler = handler => { fetchState.handler = handler; fetchState.calls = [] }
const textResponse = (text, { ok = true, status = 200 } = {}) => ({ ok, status, text: async () => text })
const jsonResponse = (value, options) => textResponse(JSON.stringify(value), options)

const load = name => import(pathToFileURL(path.join(moduleDir, `${name}.ts`)).href)
const image = await load('image')
const coverFile = await load('coverFile')
const qq = await load('qq')
const itunes = await load('itunes')
const providersQq = await load('providersQq')
const providersItunes = await load('providersItunes')
const orchestrator = await load('orchestrator')
const requestMock = await load('request')
const coreMusicMock = await load('coreMusic')
const playInfoMock = await load('playInfo')
const playerState = (await load('playerState')).default
const localMusic = await load('localMusic')
const metadataMock = await load('localMediaMetadata')
const fsShim = await load('fs')

const realOf = virtualPath => path.join(vfsRoot, virtualPath.slice(1))
const resetDir = virtualDir => {
  fs.rmSync(realOf(virtualDir), { recursive: true, force: true })
  fs.mkdirSync(realOf(virtualDir), { recursive: true })
}
const writeVirtual = async (virtualPath, content) => fsShim.writeFile(virtualPath, content)
const readVirtual = async (virtualPath, encoding = 'utf8') => fsShim.readFile(virtualPath, encoding)
const makeJpeg = (width = 640, height = 640) => {
  const sof = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])])
}
const makePng = (width = 600, height = 600) => {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(25)
  ihdr.writeUInt32BE(13, 0)
  ihdr.write('IHDR', 4, 'latin1')
  ihdr.writeUInt32BE(width, 8)
  ihdr.writeUInt32BE(height, 12)
  ihdr[16] = 8
  ihdr[17] = 6
  return Buffer.concat([signature, ihdr, Buffer.from([0, 0, 0, 0])])
}
const makeErr = (code, message) => {
  const err = new Error(message ?? code)
  err.code = code
  return err
}
const makeMusicInfo = (overrides = {}) => ({
  id: 'music-1',
  name: '晴天',
  singer: '周杰伦',
  interval: '04:29',
  source: 'local',
  meta: { filePath: '/work/orchestrator/晴天.mp3', albumName: '叶惠美', ...(overrides.meta ?? {}) },
  ...overrides,
})

// ---------------------------------------------------------------------------
// 1. A5 provider：URL 构造 / 白名单
// ---------------------------------------------------------------------------
section('A5 provider URL 构造与白名单')
eq('QQ 500 URL', qq.buildQqCoverUrl('001abcDEF', 500), 'https://y.qq.com/music/photo_new/T002R500x500M000001abcDEF.jpg')
eq('QQ 150 URL', qq.buildQqCoverUrl('001abcDEF', 150), 'https://y.qq.com/music/photo_new/T002R150x150M000001abcDEF.jpg')

const qqAllowCases = [
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', 'abc123', true],
  ['https://y.qq.com/music/photo_new/T002R150x150M000abc123.jpg', 'abc123', true],
  ['http://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', 'abc123', false],
  ['https://y.qq.com.evil.com/music/photo_new/T002R500x500M000abc123.jpg', 'abc123', false],
  ['https://y.qq.com/music/photo_new/T002R1000x1000M000abc123.jpg', 'abc123', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000other.jpg', 'abc123', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc-123.jpg', 'abc-123', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', 'abc-123', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', '', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', '../x', false],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.jpg', 'abc123 ', true],
  ['https://y.qq.com/music/photo_new/T002R500x500M000abc123.png', 'abc123', false],
]
let qqAllowMismatch = 0
for (const [url, albummid, expected] of qqAllowCases) {
  if (qq.isAllowedQqCoverUrl(url, albummid) !== expected) qqAllowMismatch++
}
ok(`QQ 白名单正反例（${qqAllowCases.length} 例）`, qqAllowMismatch === 0, `${qqAllowMismatch} mismatches`)

eq('iTunes 100→600x600bb', itunes.buildItunesCoverUrl('https://is1-ssl.mzstatic.com/image/thumb/Music1/100x100bb.jpg'), 'https://is1-ssl.mzstatic.com/image/thumb/Music1/600x600bb.jpg')
eq('iTunes 非 100x100bb 原样返回', itunes.buildItunesCoverUrl('https://is1-ssl.mzstatic.com/image/thumb/Music1/3000x3000bb.jpg'), 'https://is1-ssl.mzstatic.com/image/thumb/Music1/3000x3000bb.jpg')

const itunesAllowCases = [
  ['https://is1-ssl.mzstatic.com/image/thumb/Music1/600x600bb.jpg', true],
  ['https://is1-ssl.mzstatic.com/image/thumb/Music1/600x600bb.png', true],
  ['http://is1-ssl.mzstatic.com/image/thumb/Music1/600x600bb.jpg', false],
  ['https://mzstatic.com.evil.com/image/thumb/x.jpg', false],
  ['https://evil.com/image/thumb/x.jpg', false],
  ['file:///sdcard/pic.jpg', false],
  ['https://is1-ssl.mzstatic.com/other/path.jpg', false],
  ['https://is1-ssl.mzstatic.com/image/thumb/', false],
  ['not a url', false],
]
let itunesAllowMismatch = 0
for (const [url, expected] of itunesAllowCases) {
  if (itunes.isAllowedItunesCoverUrl(url) !== expected) itunesAllowMismatch++
}
ok(`iTunes 白名单正反例（${itunesAllowCases.length} 例）`, itunesAllowMismatch === 0, `${itunesAllowMismatch} mismatches`)

// ---------------------------------------------------------------------------
// 2. A5 provider：QQ search 运行时
// ---------------------------------------------------------------------------
section('A5 QQ search 运行时')
const makeQqItem = (overrides = {}) => ({
  albummid: 'AAA111',
  songname: '晴天',
  singer: [{ name: '周杰伦' }],
  albumname: '叶惠美',
  interval: 269,
  ...overrides,
})
const makeQqJson = (list, code = 0) => ({ code, data: { song: { list } } })
const makeQuery = (variants) => ({
  name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, fileStem: '周杰伦 - 晴天', variants,
})
const makeAsciiQuery = (variants) => ({
  name: 'Hello', singer: 'Adele', albumName: '25', durationSec: 295, fileStem: 'Adele - Hello', variants,
})

{
  setFetchHandler(async () => jsonResponse(makeQqJson([
    makeQqItem(),
    makeQqItem({ albummid: '' }),
    makeQqItem({ albummid: 'AAA111', songname: '晴天（重复）' }),
    makeQqItem({ albummid: 'bad-id' }),
    makeQqItem({ albummid: 'BBB222', songname: '七里香 &amp; 晴天', singer: [{ name: '周杰伦' }, { name: '&quot;X&quot;' }], albumname: '七里香', interval: '299' }),
  ])))
  const result = await qq.search(makeQuery(['晴天 周杰伦', '晴天']))
  eq('QQ 首变体命中即返回：候选数（空 albummid/非法 albummid/重复 albummid 被跳过）', result.length, 2)
  eq('QQ 候选字段映射', result[0], {
    source: 'qq',
    id: 'AAA111',
    name: '晴天',
    singer: '周杰伦',
    albumName: '叶惠美',
    durationSec: 269,
    coverUrl: 'https://y.qq.com/music/photo_new/T002R500x500M000AAA111.jpg',
    thumbnailUrl: 'https://y.qq.com/music/photo_new/T002R150x150M000AAA111.jpg',
    score: 0,
  })
  eq('QQ HTML 实体反转义 + 多歌手拼接', [result[1].name, result[1].singer, result[1].albumName], ['七里香 & 晴天', '周杰伦 / "X"', '七里香'])
  eq('QQ 命中后不再请求第二变体', fetchState.calls.length, 1)
  const searchUrl = fetchState.calls[0].url
  includesAll('QQ 搜索 URL 参数', searchUrl, [
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?',
    'format=json', 'n=10', 'p=1', 'w=' + encodeURIComponent('晴天 周杰伦'), 'cr=1', 'g_tk=5381',
  ])
  const headers = fetchState.calls[0].options.headers
  ok('QQ 请求不发送 Cookie', !Object.keys(headers).some(key => /cookie/i.test(key)))
  eq('QQ 请求 Referer / Accept', [headers.Referer, headers.Accept], ['https://y.qq.com/', 'application/json'])
}

{
  setFetchHandler(async (url) => {
    if (url.includes(encodeURIComponent('晴天 周杰伦'))) return jsonResponse(makeQqJson([], 1))
    return jsonResponse(makeQqJson([makeQqItem({ albummid: 'CCC333' })]))
  })
  const result = await qq.search(makeQuery(['晴天 周杰伦', '晴天']))
  eq('QQ 首个 code!=0 后退到第二变体', result.map(item => item.id), ['CCC333'])
  eq('QQ 失败变体后共请求 2 次', fetchState.calls.length, 2)
}

{
  setFetchHandler(async () => jsonResponse(makeQqJson([])))
  const result = await qq.search(makeQuery(['v1', 'v2', 'v3', 'v4']))
  eq('QQ 全部成功但 0 条 → 返回 []', result, [])
  eq('QQ 最多 2 个 query variant', fetchState.calls.length, 2)
}

{
  setFetchHandler(async () => { throw new Error('network down') })
  let rejected = null
  try { await qq.search(makeQuery(['v1'])) } catch (err) { rejected = err }
  ok('QQ 所有请求失败 → 向上抛错（供 allSettled 降级）', rejected instanceof Error && /network down/.test(rejected.message))
}

{
  const controller = new AbortController()
  controller.abort()
  setFetchHandler(async () => jsonResponse(makeQqJson([makeQqItem()])))
  const result = await qq.search(makeQuery(['v1', 'v2']), controller.signal)
  eq('QQ 预中止 signal → 返回 []', result, [])
  eq('QQ 预中止 signal → 不发起请求', fetchState.calls.length, 0)
}

{
  setFetchHandler(async () => textResponse('x'.repeat(2 * 1024 * 1024 + 1)))
  let rejected = null
  try { await qq.search(makeQuery(['v1'])) } catch (err) { rejected = err }
  ok('QQ body >2MB → 抛错', rejected instanceof Error && /body too large/.test(rejected.message))
}

// ---------------------------------------------------------------------------
// 3. A5 provider：iTunes search 运行时
// ---------------------------------------------------------------------------
section('A5 iTunes search 运行时')
const makeItunesItem = (overrides = {}) => ({
  collectionId: 1440833098,
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music1/100x100bb.jpg',
  trackName: 'Hello',
  artistName: 'Adele',
  collectionName: '25',
  trackTimeMillis: 295502,
  ...overrides,
})
const makeItunesJson = (results) => ({ resultCount: results.length, results })

eq('iTunes CJK 歌名 → jp', itunes.getItunesStore({ name: '晴天', singer: '周杰伦', albumName: '' }), 'jp')
eq('iTunes CJK 歌手 → jp', itunes.getItunesStore({ name: 'Song', singer: '宇多田ヒカル', albumName: '' }), 'jp')
eq('iTunes CJK 专辑 → jp', itunes.getItunesStore({ name: 'Song', singer: 'A', albumName: '葉惠美' }), 'jp')
eq('iTunes 韩文 → jp', itunes.getItunesStore({ name: 'Song', singer: '아이유', albumName: '' }), 'jp')
eq('iTunes 纯 ASCII → us', itunes.getItunesStore({ name: 'Hello', singer: 'Adele', albumName: '25' }), 'us')
eq('iTunes 全角标点不算 CJK → us', itunes.getItunesStore({ name: 'Hello！', singer: 'Adele', albumName: '' }), 'us')

{
  setFetchHandler(async () => jsonResponse(makeItunesJson([makeItunesItem()])))
  const result = await itunes.search(makeAsciiQuery(['Hello Adele']))
  eq('iTunes 候选映射', result[0], {
    source: 'itunes',
    id: '1440833098',
    name: 'Hello',
    singer: 'Adele',
    albumName: '25',
    durationSec: 295.502,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music1/600x600bb.jpg',
    thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music1/100x100bb.jpg',
    score: 0,
  })
  eq('iTunes 默认 us store 且只请求一次', fetchState.calls.length, 1)
  includesAll('iTunes 搜索 URL 参数', fetchState.calls[0].url, [
    'https://itunes.apple.com/search?', 'entity=song', 'limit=15', 'country=us', 'term=' + encodeURIComponent('Hello Adele'),
  ])
  ok('iTunes 请求不发送 Cookie', !Object.keys(fetchState.calls[0].options.headers).some(key => /cookie/i.test(key)))
}

{
  // us 0 结果 → 换 jp 重试一次（ASCII 查询默认 us）
  setFetchHandler(async (url) => {
    return url.includes('country=us')
      ? jsonResponse(makeItunesJson([]))
      : jsonResponse(makeItunesJson([makeItunesItem()]))
  })
  const result = await itunes.search(makeAsciiQuery(['Hello Adele']))
  eq('iTunes 0 结果换另一 store 命中', result.length, 1)
  eq('iTunes 0 结果换 store：请求 2 次', fetchState.calls.length, 2)
  ok('iTunes 先 us（ASCII）再 jp', fetchState.calls[0].url.includes('country=us') && fetchState.calls[1].url.includes('country=jp'))
}

{
  // CJK 查询默认 jp，0 结果换 us
  setFetchHandler(async (url) => {
    return url.includes('country=jp')
      ? jsonResponse(makeItunesJson([]))
      : jsonResponse(makeItunesJson([makeItunesItem({ trackName: '晴天', artistName: '周杰伦' })]))
  })
  const result = await itunes.search(makeQuery(['晴天 周杰伦']))
  eq('iTunes CJK 0 结果换 us 命中', result.length, 1)
  ok('iTunes 先 jp（CJK）再 us', fetchState.calls[0].url.includes('country=jp') && fetchState.calls[1].url.includes('country=us'))
}

{
  // 第一变体两 store 都 0 条 → 第二变体
  setFetchHandler(async () => jsonResponse(makeItunesJson([])))
  const result = await itunes.search(makeAsciiQuery(['v1', 'v2', 'v3']))
  eq('iTunes 全部 0 条 → []', result, [])
  eq('iTunes 最多 2 个 variant × 2 store', fetchState.calls.length, 4)
}

{
  // 请求异常后换 store 成功
  let calls = 0
  setFetchHandler(async () => {
    calls++
    if (calls === 1) throw new Error('tls error')
    return jsonResponse(makeItunesJson([makeItunesItem()]))
  })
  const result = await itunes.search(makeAsciiQuery(['Hello Adele']))
  eq('iTunes 首个 store 异常后换 store 成功', result.length, 1)
  eq('iTunes 异常后共请求 2 次', fetchState.calls.length, 2)
}

{
  setFetchHandler(async () => { throw new Error('network down') })
  let rejected = null
  try { await itunes.search(makeAsciiQuery(['v1'])) } catch (err) { rejected = err }
  ok('iTunes 所有请求失败 → 抛错', rejected instanceof Error && /network down/.test(rejected.message))
}

{
  setFetchHandler(async () => jsonResponse(makeItunesJson([
    makeItunesItem(),
    makeItunesItem({ collectionId: 999, trackName: 'Hello (Live)' }),
    makeItunesItem({ artworkUrl100: '' }),
    makeItunesItem({ trackName: '' }),
    makeItunesItem({ collectionId: 'not-a-number' }),
  ])))
  const result = await itunes.search(makeAsciiQuery(['Hello Adele']))
  eq('iTunes 同 collectionId 去重 + 非法条目跳过', result.length, 2)
}

// ---------------------------------------------------------------------------
// 4. A5 编排：搜索降级 / 应用下载 / 状态回退 / 刷新
// ---------------------------------------------------------------------------
section('A5 编排 searchCoverCandidates')
const makeQqCandidate = (id, overrides = {}) => ({
  source: 'qq', id, name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269,
  coverUrl: qq.buildQqCoverUrl(id, 500), thumbnailUrl: qq.buildQqCoverUrl(id, 150), score: 0, ...overrides,
})
const resetProviders = () => {
  providersQq.state.calls = []
  providersItunes.state.calls = []
  providersQq.state.impl = async () => []
  providersItunes.state.impl = async () => []
}
const musicInfo = makeMusicInfo()

{
  resetProviders()
  providersQq.state.impl = async () => [makeQqCandidate('aaa'), makeQqCandidate('bbb')]
  providersItunes.state.impl = async () => [{ source: 'itunes', id: '1', name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg', thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', score: 0 }]
  const result = await orchestrator.searchCoverCandidates({ musicInfo })
  eq('两源结果合并', result.length, 3)
  ok('结果按分数降序', result.every((item, i) => i === 0 || result[i - 1].score >= item.score))
  eq('两源都只调用一次', [providersQq.state.calls.length, providersItunes.state.calls.length], [1, 1])
}

{
  resetProviders()
  providersQq.state.impl = async () => { throw new Error('qq down') }
  providersItunes.state.impl = async () => [{ source: 'itunes', id: '42', name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg', thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', score: 0 }]
  const result = await orchestrator.searchCoverCandidates({ musicInfo })
  eq('单源失败降级：另一源结果仍返回', result.map(item => item.id), ['42'])
}

{
  resetProviders()
  providersQq.state.impl = async () => { throw new Error('qq down') }
  providersItunes.state.impl = async () => { throw new Error('itunes down') }
  let rejected = null
  try { await orchestrator.searchCoverCandidates({ musicInfo }) } catch (err) { rejected = err }
  ok('两源都失败且 0 条 → 抛错', rejected instanceof Error && /all cover sources failed/.test(rejected.message))
}

{
  resetProviders()
  const result = await orchestrator.searchCoverCandidates({ musicInfo })
  eq('两源成功但 0 条 → 返回 []（不抛错）', result, [])
}

{
  resetProviders()
  providersQq.state.impl = async () => Array.from({ length: 15 }, (_, i) => makeQqCandidate(`x${i}`))
  providersItunes.state.impl = async () => Array.from({ length: 15 }, (_, i) => ({ source: 'itunes', id: String(i), name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg', thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', score: 0 }))
  const result = await orchestrator.searchCoverCandidates({ musicInfo })
  eq('搜索结果最多 20 条', result.length, 20)
}

{
  resetProviders()
  const controller = new AbortController()
  controller.abort()
  const result = await orchestrator.searchCoverCandidates({ musicInfo, signal: controller.signal })
  eq('预中止 signal 且无候选 → 返回 []', result, [])
}

section('A5 编排 applyCoverCandidate')
{
  resetDir('/work/orchestrator')
  const filePath = '/work/orchestrator/晴天.mp3'
  await writeVirtual(filePath, 'audio-orchestrator')
  const info = makeMusicInfo({ meta: { filePath } })

  resetProviders()
  requestMock.state.calls = []
  let rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: { ...info, meta: { filePath: 'relative.mp3' } }, candidate: makeQqCandidate('aaa') }) } catch (err) { rejected = err }
  ok('apply：非绝对路径 → CoverFileError invalid_file', rejected?.name === 'CoverFileError' && rejected?.code === 'invalid_file')
  eq('apply：路径非法时不发起下载', requestMock.state.calls.length, 0)

  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('aaa', { coverUrl: 'https://evil.example/x.jpg' }) }) } catch (err) { rejected = err }
  ok('apply：QQ 候选 URL 不在白名单 → invalid_file', rejected?.code === 'invalid_file')
  eq('apply：候选非法时不发起下载', requestMock.state.calls.length, 0)

  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: { ...makeQqCandidate('aaa'), source: 'other' } }) } catch (err) { rejected = err }
  ok('apply：未知来源 → invalid_file', rejected?.code === 'invalid_file')

  // 下载成功路径：QQ 用 albummid 重建 URL（忽略候选中的 coverUrl 具体大小）
  requestMock.state.impl = async () => ({ statusCode: 200, headers: { 'content-type': 'image/jpeg; charset=utf-8' }, body: makeJpeg() })
  const result = await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('aaa', { coverUrl: qq.buildQqCoverUrl('aaa', 150) }) })
  eq('apply：成功返回 jpg 路径', result, { imagePath: '/work/orchestrator/晴天.jpg', format: 'jpg', backupCreated: false })
  eq('apply：下载 URL 用 albummid 重建 R500', requestMock.state.calls[0].url, qq.buildQqCoverUrl('aaa', 500))
  eq('apply：下载参数（binary/超时/Accept）', [requestMock.state.calls[0].options.binary, requestMock.state.calls[0].options.timeout, requestMock.state.calls[0].options.headers.Accept], [true, 10000, 'image/jpeg,image/png'])
  eq('apply：同名 jpg 已写入且内容正确', await readVirtual('/work/orchestrator/晴天.jpg', 'base64'), makeJpeg().toString('base64'))

  // Content-Type 非法 → 重试 1 次后失败
  requestMock.state.calls = []
  requestMock.state.impl = async () => ({ statusCode: 200, headers: { 'content-type': 'text/html' }, body: makeJpeg() })
  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('bbb') }) } catch (err) { rejected = err }
  ok('apply：Content-Type 非图片 → download_failed', rejected?.name === 'CoverMatchError' && rejected?.code === 'download_failed')
  eq('apply：下载失败重试 1 次（共 2 次请求）', requestMock.state.calls.length, 2)

  // 重试一次后成功
  requestMock.state.calls = []
  let attempt = 0
  requestMock.state.impl = async () => {
    attempt++
    if (attempt === 1) return { statusCode: 500, headers: {}, body: new Uint8Array(0) }
    return { statusCode: 200, headers: { 'content-type': 'image/png' }, body: makePng() }
  }
  const retryResult = await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('ccc') })
  eq('apply：首次 500 重试后成功', [retryResult.format, requestMock.state.calls.length], ['png', 2])

  // >8MB 不重试
  requestMock.state.calls = []
  requestMock.state.impl = async () => ({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: new Uint8Array(image.MAX_IMAGE_BYTES + 1) })
  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('ddd') }) } catch (err) { rejected = err }
  ok('apply：>8MB → image_too_large', rejected?.code === 'image_too_large')
  eq('apply：体积超限不重试（1 次请求）', requestMock.state.calls.length, 1)

  // 像素不合法：下载成功但 validate 失败
  requestMock.state.calls = []
  requestMock.state.impl = async () => ({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: makeJpeg(100, 100) })
  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: makeQqCandidate('eee') }) } catch (err) { rejected = err }
  ok('apply：100px 图片 → image_invalid', rejected?.code === 'image_invalid')

  // 音频不存在
  rejected = null
  try { await orchestrator.applyCoverCandidate({ musicInfo: makeMusicInfo({ meta: { filePath: '/work/orchestrator/missing.mp3' } }), candidate: makeQqCandidate('aaa') }) } catch (err) { rejected = err }
  ok('apply：音频不存在 → invalid_file', rejected?.code === 'invalid_file')

  // iTunes 候选：必须 mzstatic 白名单
  requestMock.state.calls = []
  requestMock.state.impl = async () => ({ statusCode: 200, headers: { 'content-type': 'image/jpeg' }, body: makeJpeg() })
  const itunesCandidate = { source: 'itunes', id: '1', name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg', thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', score: 0 }
  await orchestrator.applyCoverCandidate({ musicInfo: info, candidate: itunesCandidate })
  eq('apply：iTunes 下载使用候选 coverUrl', requestMock.state.calls[0].url, itunesCandidate.coverUrl)
}

section('A5 编排 getCoverState / rollbackCover / refreshPlayingCover')
{
  eq('getCoverState：content:// 路径直接空状态（不碰 fs）', await orchestrator.getCoverState({ meta: { filePath: 'content://media/1' } }), { imageExists: false, backupExists: false })
  eq('rollbackCover：缓存目录路径直接 false', await orchestrator.rollbackCover({ meta: { filePath: '/app/cache/a.mp3' } }), false)
}

{
  resetDir('/work/refresh')
  await writeVirtual('/work/refresh/Song.mp3', 'audio-refresh')
  await writeVirtual('/work/refresh/Song.jpg', 'cover-refresh')
  playerState.playMusicInfo = { musicInfo: { id: 'music-1', meta: { filePath: '/work/refresh/Song.mp3' } }, listId: 'list-1' }
  coreMusicMock.state.calls = []
  coreMusicMock.state.pic = 'file:///work/refresh/Song.jpg?v=123'
  playInfoMock.calls.length = 0
  globalThis.__picUpdated = 0
  globalThis.app_event = { picUpdated: () => { globalThis.__picUpdated++ } }

  const refreshed = await orchestrator.refreshPlayingCover({ id: 'music-1' })
  eq('refresh：命中当前播放 → true', refreshed, true)
  eq('refresh：重新 getPicPath（同一 listId）', [coreMusicMock.state.calls.length, coreMusicMock.state.calls[0]?.listId], [1, 'list-1'])
  eq('refresh：setMusicInfo({ pic })', playInfoMock.calls, [{ pic: 'file:///work/refresh/Song.jpg?v=123' }])
  eq('refresh：触发 picUpdated 一次', globalThis.__picUpdated, 1)

  playInfoMock.calls.length = 0
  const notPlaying = await orchestrator.refreshPlayingCover({ id: 'music-2' })
  eq('refresh：非当前播放 → false 且不刷新', [notPlaying, playInfoMock.calls.length], [false, 0])

  coreMusicMock.state.pic = ''
  const emptyPic = await orchestrator.refreshPlayingCover({ id: 'music-1' })
  eq('refresh：取不到封面 → false', emptyPic, false)
}

// ---------------------------------------------------------------------------
// 5. A6 getPicUrl 读链路
// ---------------------------------------------------------------------------
section('A6 getPicUrl 读链路（真实 local.ts）')
{
  resetDir('/work/a6')
  const filePath = '/work/a6/Song.mp3'
  await writeVirtual(filePath, 'audio-a6')
  const info = { id: 'm', name: 'Song', singer: 'A', meta: { filePath } }
  metadataMock.state.readPicCalls = []
  metadataMock.state.readPicImpl = async () => null

  eq('无同名图且无内嵌/无 picUrl → 空字符串', await localMusic.getPicUrl({ musicInfo: info, isRefresh: false }), '')
  metadataMock.state.readPicCalls = []

  const jpgPath = '/work/a6/Song.jpg'
  await writeVirtual(jpgPath, 'jpg-a6')
  const jpgState = await fsShim.stat(jpgPath)
  const jpgUrl = await localMusic.getPicUrl({ musicInfo: info, isRefresh: false })
  eq('同名 jpg 优先，URL 带 ?v=Math.round(mtime)', jpgUrl, `file://${jpgPath}?v=${Math.round(jpgState.lastModified)}`)
  eq('命中同名图时不读内嵌 readPic', metadataMock.state.readPicCalls.length, 0)

  await new Promise(resolve => setTimeout(resolve, 8))
  await writeVirtual(jpgPath, 'jpg-a6-updated')
  const jpgState2 = await fsShim.stat(jpgPath)
  const jpgUrl2 = await localMusic.getPicUrl({ musicInfo: info, isRefresh: false })
  eq('覆盖同名 jpg 后 ?v= 随 mtime 变化（击穿缓存）', jpgUrl2 !== jpgUrl, true)
  eq('覆盖后 ?v= 等于新 mtime', jpgUrl2, `file://${jpgPath}?v=${Math.round(jpgState2.lastModified)}`)

  fs.rmSync(realOf(jpgPath))
  await writeVirtual('/work/a6/Song.png', 'png-a6')
  const pngState = await fsShim.stat('/work/a6/Song.png')
  eq('无 jpg 时读同名 png', await localMusic.getPicUrl({ musicInfo: info, isRefresh: false }), `file:///work/a6/Song.png?v=${Math.round(pngState.lastModified)}`)

  fs.rmSync(realOf('/work/a6/Song.png'))
  metadataMock.state.readPicImpl = async () => '/cache/embedded.jpg'
  eq('无同名图回退内嵌 readPic（本地路径转 URL）', await localMusic.getPicUrl({ musicInfo: info, isRefresh: false }), 'file:///cache/embedded.jpg')
  eq('回退内嵌时以音频路径调用 readPic', metadataMock.state.readPicCalls[0], filePath)

  metadataMock.state.readPicImpl = async () => 'https://cdn.example/pic.jpg'
  eq('内嵌返回远程 URL 时原样返回', await localMusic.getPicUrl({ musicInfo: info, isRefresh: false }), 'https://cdn.example/pic.jpg')

  metadataMock.state.readPicImpl = async () => null
  eq('无内嵌时回退 meta.picUrl', await localMusic.getPicUrl({ musicInfo: { ...info, meta: { filePath, picUrl: 'https://meta.example/p.jpg' } }, isRefresh: false }), 'https://meta.example/p.jpg')

  metadataMock.state.readPicImpl = async () => { throw new Error('native read failed') }
  eq('readPic 抛错时回退 meta.picUrl', await localMusic.getPicUrl({ musicInfo: { ...info, meta: { filePath, picUrl: 'https://meta.example/p2.jpg' } }, isRefresh: false }), 'https://meta.example/p2.jpg')

  metadataMock.state.readPicImpl = async () => 'https://cdn.example/pic.jpg'
  eq('isRefresh=true 时直接返回空（不复用缓存）', await localMusic.getPicUrl({ musicInfo: info, isRefresh: true }), '')

  eq('getCoverImagePathIfExists 无同名图返回 null', await coverFile.getCoverImagePathIfExists(filePath), null)
}

// local.ts 静态：读链路顺序 / ?v= / refresh 不打断播放
const localSource = readSrc('core/music/local.ts')
{
  const coverIndex = localSource.indexOf('getCoverImagePathIfExists')
  const readPicIndex = localSource.indexOf('await readPic(')
  const metaPicIndex = localSource.indexOf('localInfo.meta.picUrl')
  ok('getPicUrl 顺序：同名图 → readPic → meta.picUrl', coverIndex > 0 && coverIndex < readPicIndex && readPicIndex < metaPicIndex)
  includesAll('getPicUrl ?v= 由 mtime 生成', localSource, ['?v=', 'Math.round(cover.mtime)'])
  ok('getPicUrl 同名图读取有 catch 兜底', /getCoverImagePathIfExists\(localInfo\.meta\.filePath\)\.catch\(\(\) => null\)/.test(localSource))
}

const orchestratorSource = readSrc('core/coverMatch/index.ts')
{
  includesAll('编排：15s 整体超时', orchestratorSource, ['OVERALL_TIMEOUT = 15000', 'clearTimeout(timer)'])
  includesAll('编排：两源 allSettled', orchestratorSource, ['Promise.allSettled(providers.map'])
  includesAll('编排：全失败抛错', orchestratorSource, ["if (!candidates.length && failedSources === providers.length) throw new Error('all cover sources failed')"])
  includesAll('编排：结果截断 20', orchestratorSource, ['MAX_RESULT_COUNT = 20', 'rankCoverCandidates(query, candidates, MAX_RESULT_COUNT)'])
  includesAll('编排：下载 10s / 重试 1 次 / 300ms', orchestratorSource, ['DOWNLOAD_TIMEOUT = 10000', 'DOWNLOAD_RETRY = 1', 'DOWNLOAD_RETRY_DELAY = 300'])
  includesAll('编排：Content-Type + 8MB 校验', orchestratorSource, ['JPEG_CONTENT_TYPE_RXP', 'MAX_IMAGE_BYTES', "ACCEPT_IMAGE = 'image/jpeg,image/png'"])
  ok('编排：image_too_large 不重试', /error\.code === 'image_too_large'\) throw error/.test(orchestratorSource))
  ok('编排：apply 先路径校验再 existsFile 再白名单再下载', (() => {
    const a = orchestratorSource.indexOf("checkCoverMatchablePath(filePath) !== 'ok'")
    const b = orchestratorSource.indexOf('await existsFile(filePath)')
    const c = orchestratorSource.indexOf('const coverUrl = getValidatedCoverUrl(candidate)')
    const d = orchestratorSource.indexOf('const data = await downloadCoverImage(coverUrl)')
    return a > 0 && a < b && b < c && c < d
  })())
  ok('编排：QQ 候选用 albummid 重建 URL', /return qq\.buildQqCoverUrl\(candidate\.id, 500\)/.test(orchestratorSource))
  ok('编排：refreshPlayingCover 命中判断 + setMusicInfo + picUpdated', (() => {
    const start = orchestratorSource.indexOf('export const refreshPlayingCover')
    const body = orchestratorSource.slice(start)
    return body.includes('playingInfo.id !== musicInfo.id') && body.includes('setMusicInfo({ pic })') && body.includes('global.app_event.picUpdated()')
  })())
  ok('编排：refreshPlayingCover 不重启/暂停播放', !/(restart|pause\(|stop\(|play\(|setPlayInfo)/.test(orchestratorSource.slice(orchestratorSource.indexOf('export const refreshPlayingCover'))))
  ok('编排：下载错误用自定义 CoverMatchError（code=download_failed/img_too_large）', orchestratorSource.includes("export type CoverMatchErrorCode = 'download_failed' | 'image_too_large' | 'invalid_candidate'"))
}

// ---------------------------------------------------------------------------
// 6. A8 i18n
// ---------------------------------------------------------------------------
section('A8 i18n 三语与代码引用')
const langFiles = ['zh-cn', 'zh-tw', 'en-us']
const langData = {}
for (const lang of langFiles) {
  langData[lang] = JSON.parse(fs.readFileSync(path.join(sourceRoot, `lang/${lang}.json`), 'utf8'))
}
const coverKeys = Object.keys(langData['zh-cn']).filter(key => key.startsWith('cover_match')).sort()
eq('zh-cn cover_match_* key 数量 = 37', coverKeys.length, 37)
for (const lang of langFiles) {
  const keys = Object.keys(langData[lang]).filter(key => key.startsWith('cover_match')).sort()
  eq(`${lang} cover_match_* key 数量 = 37`, keys.length, 37)
  eq(`${lang} key 集合与 zh-cn 完全一致（无缺失/无多出）`, keys, coverKeys)
}
// 占位符
const placeholderExpect = {
  cover_match_apply_success: ['{file}'],
  cover_match_result_title: ['{num}'],
  cover_match_duration_diff: ['{diff}', '{candidate}', '{current}'],
  cover_match_error_other: ['{message}'],
  cover_match_rollback_failed: ['{message}'],
}
let placeholderMismatch = 0
for (const lang of langFiles) {
  for (const [key, placeholders] of Object.entries(placeholderExpect)) {
    for (const placeholder of placeholders) {
      if (!String(langData[lang][key] ?? '').includes(placeholder)) {
        placeholderMismatch++
        console.log(`  note ${lang}.${key} 缺占位符 ${placeholder}`)
      }
    }
  }
}
ok('关键 key 占位符三语齐全', placeholderMismatch === 0, `${placeholderMismatch} mismatches`)

const scanUiKeys = (dirRel) => {
  const used = new Set()
  const walk = (absolute) => {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const full = path.join(absolute, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue
      const text = fs.readFileSync(full, 'utf8')
      for (const match of text.matchAll(/\bt\('([a-z0-9_]+)'/g)) used.add(match[1])
    }
  }
  walk(path.join(sourceRoot, dirRel))
  return used
}
const coverUiKeys = new Set()
const modalUiKeys = new Set()
for (const file of [
  'components/CoverMatchModal/index.tsx',
  'components/CoverMatchModal/CandidateItem.tsx',
  'screens/Home/Views/Mylist/MusicList/ListMenu.tsx',
  'screens/Home/Views/Mylist/MusicList/index.tsx',
]) {
  const text = readSrc(file)
  for (const match of text.matchAll(/\bt\('([a-z0-9_]+)'/g)) {
    coverUiKeys.add(match[1])
    if (file.startsWith('components/CoverMatchModal/')) modalUiKeys.add(match[1])
  }
}
const referencedCoverKeys = [...coverUiKeys].filter(key => key.startsWith('cover_match')).sort()
const unknownKeys = referencedCoverKeys.filter(key => !coverKeys.includes(key))
eq('代码引用的 cover_match key 全部属于 37 个（无拼写错误/未预置 key）', unknownKeys, [])
eq('代码引用 cover_match key 数量', referencedCoverKeys.length, 37)
ok('动态来源 key cover_match_source_qq / cover_match_source_itunes 均被引用', referencedCoverKeys.includes('cover_match_source_qq') && referencedCoverKeys.includes('cover_match_source_itunes'))
ok('CoverMatchModal 额外复用的公共 key 仅 cancel（非 cover_match 前缀）', [...modalUiKeys].filter(key => !key.startsWith('cover_match')).every(key => key === 'cancel'))
eq('CoverMatchModal 引用公共 key 集合', [...modalUiKeys].filter(key => !key.startsWith('cover_match')).sort(), ['cancel'])
const unreferenced = coverKeys.filter(key => !referencedCoverKeys.includes(key))
console.log(`  note 未被代码直接引用（动态/预留）: ${unreferenced.join(', ') || '(无)'}`)
eq('37 个 key 全部被直接引用或动态来源使用', unreferenced, [])

// ---------------------------------------------------------------------------
// 7. A9 回归
// ---------------------------------------------------------------------------
section('A9 回归：local.ts diff / parseLyric / 写盘面 / SAF / 依赖')
{
  const numstat = execFileSync('git', ['diff', '--numstat', 'HEAD', '--', 'src/core/music/local.ts'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  eq('local.ts diff 统计 = 7 行新增 / 0 行删除', numstat.split('\t').slice(0, 2), ['7', '0'])
  const diff = execFileSync('git', ['diff', '--unified=0', 'HEAD', '--', 'src/core/music/local.ts'], { cwd: repoRoot, encoding: 'utf8' })
  const added = diff.split(/\r?\n/).filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1))
  eq('local.ts 新增行仅 import + getPicUrl 同名图分支', added, [
    "import { getCoverImagePathIfExists } from '@/utils/coverFile'",
    '    // 优先同名外挂封面（jpg → png），带 mtime 查询串击穿 Fresco 缓存',
    '    if (localInfo.meta.filePath) {',
    '      const cover = await getCoverImagePathIfExists(localInfo.meta.filePath).catch(() => null)',
    '      if (cover) return `${formatLocalFilePathToUrl(cover.path)}?v=${Math.round(cover.mtime)}`',
    '    }',
    '',
  ])
  ok('local.ts diff 不触碰 parseLyric / awlrc', !added.some(line => /awlrc|parseLyric|lyric/i.test(line)))
}

{
  const headSource = execFileSync('git', ['show', 'HEAD:src/core/music/local.ts'], { cwd: repoRoot, encoding: 'utf8' })
  const extractParseLyric = source => {
    const normalized = source.replace(/\r\n/g, '\n')
    const start = normalized.indexOf('export const parseLyric')
    const end = normalized.indexOf('export const getPreferredLyricSource')
    return normalized.slice(start, end)
  }
  eq('parseLyric 源码与 HEAD 完全一致（含 [awlrc:] 只读兼容）', extractParseLyric(localSource), extractParseLyric(headSource))
  includesAll('parseLyric 仍保留 [awlrc:] 标签剥离', localSource, ['tagRxp', 'awlrc', 'lxlyric', "name: 'lyric'"])

  // 行为复刻：带 [awlrc:] 的 .lrc 回读仍只显示行级正文
  const lineLyric = '[00:01.00]Hello\n[00:02.00]World'
  const wordLyric = '[0:00.000]<0,500>He<500,500>llo\n[0:01.000]<0,500>World<500,500>!'
  const payload = `lrc:${Buffer.from(lineLyric).toString('base64')},awlrc:${Buffer.from(wordLyric).toString('base64')}`
  const fileText = `${lineLyric}\n[awlrc:${payload}]\n`
  const parsed = localMusic.parseLyric(fileText)
  eq('移动端回读：正文不含 [awlrc:] 标签', parsed.lyric.includes('[awlrc:'), false)
  eq('移动端回读：正文仍为行级歌词', parsed.lyric, lineLyric)
  eq('移动端回读：lxlyric 可解码（只读兼容，不参与行级显示）', parsed.lxlyric, wordLyric)
}

{
  const scanFiles = []
  const walk = (absolute) => {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const full = path.join(absolute, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (/\.tsx?$/.test(entry.name)) scanFiles.push(full)
    }
  }
  walk(path.join(sourceRoot, 'core/coverMatch'))
  scanFiles.push(path.join(sourceRoot, 'utils/coverFile.ts'))
  const writeOps = /(?:writeFile|rename|renameTo|moveFile|unlink|unlinkIfExists|removeIfExists|copyFile)\s*\(\s*filePath\b/
  const violations = []
  for (const file of scanFiles) {
    const text = fs.readFileSync(file, 'utf8')
    // 排除 removeIfExists/unlinkIfExists 这两个通用路径清理 helper 的定义行（参数名恰好是 filePath）
    const cleaned = text
      .replace(/const removeIfExists = async\(filePath: string\)[\s\S]*?\n\}\n/, '')
      .replace(/const unlinkIfExists = async\(filePath: string\)[\s\S]*?\n\}\n/, '')
    for (const line of cleaned.split(/\r?\n/)) {
      if (writeOps.test(line)) violations.push(`${path.basename(file)}: ${line.trim()}`)
    }
  }
  eq('coverMatch/** 与 coverFile.ts 无「直接对音频 filePath 写/删/改名」调用', violations, [])

  const forbiddenWrite = /(?:writeFile|rename|moveFile|unlink|copyFile)\s*\([^)]*\.(?:mp3|flac|m4a|wav|ogg|aac|ape)/i
  const audioWriteViolations = []
  for (const file of scanFiles) {
    const text = fs.readFileSync(file, 'utf8')
    if (forbiddenWrite.test(text)) audioWriteViolations.push(path.basename(file))
  }
  eq('写盘目标不出现音频扩展名', audioWriteViolations, [])
}

{
  const newFiles = []
  const walk = (absolute) => {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const full = path.join(absolute, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (/\.tsx?$/.test(entry.name)) newFiles.push(full)
    }
  }
  walk(path.join(sourceRoot, 'core/coverMatch'))
  walk(path.join(sourceRoot, 'utils/coverMatch'))
  newFiles.push(path.join(sourceRoot, 'utils/coverFile.ts'), path.join(sourceRoot, 'utils/localPathCheck.ts'))
  const safPatterns = [/content:\/\//, /AndroidScoped/, /openDocumentTree/, /persistableUri/i, /selectManagedFolder/]
  const safHits = []
  for (const file of newFiles) {
    const text = fs.readFileSync(file, 'utf8')
    const codeOnly = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const pattern of safPatterns) if (pattern.test(codeOnly)) safHits.push(`${path.basename(file)}: ${pattern}`)
  }
  eq('封面新代码无 SAF / content:// 写回逻辑', safHits, [])

  const pkgDiff = execFileSync('git', ['diff', '--stat', 'HEAD', '--', 'package.json', 'package-lock.json'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  eq('无新增 npm 依赖（package.json / lock 无 diff）', pkgDiff, '')
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const headPkg = JSON.parse(execFileSync('git', ['show', 'HEAD:package.json'], { cwd: repoRoot, encoding: 'utf8' }))
  eq('package.json dependencies 与 HEAD 一致', pkg.dependencies, headPkg.dependencies)
  eq('package.json devDependencies 与 HEAD 一致', pkg.devDependencies, headPkg.devDependencies)
}

// 工作区 14 项预期改动
{
  const status = execFileSync('git', ['status', '--porcelain=v1'], { cwd: repoRoot, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  const expected = [
    ' M src/core/music/local.ts',
    ' M src/lang/en-us.json',
    ' M src/lang/zh-cn.json',
    ' M src/lang/zh-tw.json',
    ' M src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx',
    ' M src/screens/Home/Views/Mylist/MusicList/index.tsx',
    ' M src/types/music.d.ts',
    ' M src/utils/lrcFile.ts',
    '?? src/components/CoverMatchModal/',
    '?? src/core/coverMatch/',
    '?? src/utils/coverFile.ts',
    '?? src/utils/coverMatch/',
    '?? src/utils/localPathCheck.ts',
    '?? tests/',
  ].sort()
  eq('git status 恰为 14 项预期改动', status.slice().sort(), expected)
}

// ---------------------------------------------------------------------------
// 8. UI 走查
// ---------------------------------------------------------------------------
section('UI 走查')
const uiSource = readSrc('components/CoverMatchModal/index.tsx')
const candidateSource = readSrc('components/CoverMatchModal/CandidateItem.tsx')
const listMenuSource = readSrc('screens/Home/Views/Mylist/MusicList/ListMenu.tsx')
const musicListSource = readSrc('screens/Home/Views/Mylist/MusicList/index.tsx')
{
  includesAll('UI 错误码映射齐全（含 permission/no_permission/no_space/disk_full/image_invalid/image_too_large/download_failed/default）', uiSource, [
    "case 'permission':", "case 'no_permission':", "case 'no_space':", "case 'disk_full':", "case 'image_invalid':", "case 'image_too_large':", "case 'download_failed':", 'default:',
  ])
  ok('UI 错误码映射目标 key 全部存在', ['cover_match_error_permission', 'cover_match_error_no_space', 'cover_match_image_invalid', 'cover_match_image_too_large', 'cover_match_download_failed', 'cover_match_error_other'].every(key => uiSource.includes(key)))

  const openStart = uiSource.indexOf('const open = async')
  const openBody = uiSource.slice(openStart, uiSource.indexOf('useImperativeHandle(ref'))
  const pathCheckIndex = openBody.indexOf('checkCoverMatchablePath')
  const existsIndex = openBody.indexOf('await existsFile')
  const visibleIndex = openBody.indexOf('setVisible(true)')
  ok('打开前先做路径拦截（checkCoverMatchablePath）', pathCheckIndex > 0 && pathCheckIndex < existsIndex)
  ok('打开前校验文件存在（existsFile）', existsIndex > 0 && existsIndex < visibleIndex)
  ok('路径拦截失败时不打开弹窗（先 toast 后 return）', /if \(pathCheck === 'uri' \|\| pathCheck === 'invalid'\) \{[\s\S]*?return\n/.test(openBody) && /if \(pathCheck === 'app_private'\) \{[\s\S]*?return\n/.test(openBody))
  ok('非 local 直接拒绝', openBody.includes("if (musicInfo.source != 'local')"))

  const applyStart = uiSource.indexOf('const handleApply = async')
  const applyBody = uiSource.slice(applyStart, uiSource.indexOf('const handleRollback'))
  ok('应用前已有封面时二次确认', applyBody.includes('if (coverState.imageExists)') && applyBody.includes('confirmDialog'))
  ok('应用成功后 await refreshPlayingCover', /await refreshPlayingCover\(musicInfo\)/.test(applyBody))
  ok('应用成功后才关闭弹窗', applyBody.indexOf('toast(') < applyBody.indexOf('setVisible(false)'))

  const rollbackStart = uiSource.indexOf('const handleRollback = async')
  const rollbackBody = uiSource.slice(rollbackStart, uiSource.indexOf('const open = async'))
  ok('回退前 confirmDialog + 回退后 await refreshPlayingCover', rollbackBody.includes('confirmDialog') && /await refreshPlayingCover\(musicInfo\)/.test(rollbackBody))

  ok('候选列表高度按屏幕 30% 收缩', uiSource.includes('windowSize.height * 0.30'))
  ok('搜索列表初始占位按 32%', uiSource.includes('windowSize.height * 0.32'))
  ok('缩略图 64dp（56–72 区间）', candidateSource.includes('width: 64, height: 64'))
  ok('候选显示来源/匹配度', candidateSource.includes('cover_match_source_qq') && candidateSource.includes('Math.round(candidate.score * 100)'))
  ok('列表菜单仅 local 插入「匹配封面」', /if \(isLocal\) menu\.splice\(5, 0,[\s\S]*?matchCover/.test(listMenuSource) && listMenuSource.includes("t('cover_match_title')"))
  ok('列表菜单 case matchCover 分发', /case 'matchCover':\s*\n\s*props\.onMatchCover\(selectInfo\)/.test(listMenuSource))
  ok('MusicList 挂载 CoverMatchModal + handleMatchCover', /<CoverMatchModal ref=\{coverMatchRef\} \/>/.test(musicListSource) && musicListSource.includes('onMatchCover={handleMatchCover}'))
  ok('handleMatchCover 仅 local 打开', /const handleMatchCover = useCallback\(\(info: SelectInfo\) => \{\s*\n\s*if \(info\.musicInfo\.source != 'local'\) return/.test(musicListSource))
  ok('弹窗卸载/关闭时 abort 搜索', /abortRef\.current\?\.abort\(\)/.test(uiSource) && /useEffect\(\(\) => \(\) => \{[\s\S]*?abort\(\)/.test(uiSource))
}

// ---------------------------------------------------------------------------
// 9. 契约偏差确认（静态可证部分）
// ---------------------------------------------------------------------------
section('契约偏差确认')
{
  const scoreSource = readSrc('utils/coverMatch/score.ts')
  ok('偏差 1：score 复用一期伴奏标记语义（hasInstrumentalMarker）', /hasInstrumentalMarker/.test(scoreSource) && scoreSource.includes('@/utils/mediaMatch/query'))
  ok('偏差 1b：查询本身带标记时不扣分', /!isInstrumentalQuery\(query\) && hasInstrumentalMarker\(candidate\.name\)/.test(scoreSource))
  const pathCheckSource = readSrc('utils/localPathCheck.ts')
  ok('偏差 2：checkWritableLocalPath dirs 可选（默认平台目录）', /dirs: WritablePathCheckDirs = \{\}/.test(pathCheckSource) && pathCheckSource.includes('?? temporaryDirectoryPath'))
  const coverSource = readSrc('utils/coverFile.ts')
  ok('偏差 3：rename 不能覆盖时 unlink 后重试一次', /renameWithOverwriteRetry/.test(coverSource) && /await unlink\(toPath\)\.catch\(\(\) => \{\}\)/.test(coverSource))
  ok('偏差 4：未知错误文本兜底（classifyError + message）', /const classifyError =/.test(coverSource) && /return 'unknown'/.test(coverSource))
  ok('偏差 5：CoverImageError → CoverFileError 透传（错误码不变）', /if \(err instanceof CoverImageError\) return new CoverFileError\(err\.code, err\.message\)/.test(coverSource))
  ok('偏差 6：候选非法统一 invalid_file（而非 invalid_candidate）', orchestratorSource.includes("throw new CoverFileError('invalid_file', 'invalid cover candidate')"))
  ok('偏差 7：回退覆盖最早 .bak（单备份语义）', /const backupPath = `\$\{imagePath\}\.bak`/.test(coverSource))
}

// 清理临时目录
fs.rmSync(moduleDir, { recursive: true, force: true })

console.log(`\nA5/A6/A8/A9/UI result: ${passed} passed, ${failed} failed`)
if (failed) {
  console.log(`failed cases: ${failures.join(' | ')}`)
  process.exitCode = 1
}
