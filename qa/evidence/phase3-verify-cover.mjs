/**
 * Phase 3 移动端封面匹配：独立运行时验证（A1–A4）
 *
 * 角色：独立 QA。不修改产品代码，只用 Node 内置模块 + 产品源码（Node 24 原生类型剥离）。
 * 做法：
 *   1. 把真实 TS 源码（image/score/normalize/query/localPathCheck/coverFile/lrcFile）复制到临时目录，
 *      仅把 `@/...` 别名与无扩展名相对导入改写成带 `.ts` 的相对导入；
 *   2. 用 node:fs 实现 `@/utils/fs` 替身（POSIX 虚拟路径 → 临时目录真实文件，rename 为同目录改名语义，
 *      可注入 ENOSPC/EPERM/rename 不可覆盖 等故障）；
 *   3. 从 git HEAD 取上一版 lrcFile.ts 作为 `checkLrcMatchablePath` 行为基线逐用例对照；
 *   4. 独立编写图片夹具与评分对照实现（不复用开发测试 tests/cover-match.test.mjs 的断言）。
 *
 * 运行：node docs/qa/evidence/phase3-verify-cover.mjs
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../../../lx-music-mobile')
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
const section = title => console.log(`\n== ${title} ==`)

const errCode = err => err?.code ?? '(none)'
const expectThrowsCode = async (name, fn, expectedCode) => {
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
      console.log(`  FAIL ${name}\n       code = ${errCode(err)}  message=${err?.message}\n       expected code = ${expectedCode}`)
    }
  }
}

// ---------------------------------------------------------------------------
// 0. 准备临时模块目录
// ---------------------------------------------------------------------------
const moduleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-phase3-qa-cover-'))
const vfsRoot = path.join(moduleDir, 'vfs')
fs.mkdirSync(vfsRoot, { recursive: true })

const copySource = (relPath, destName = path.basename(relPath)) => {
  let code = fs.readFileSync(path.join(sourceRoot, relPath), 'utf8')
  code = code
    .replace(/(['"])@\/utils\/mediaMatch\/normalize\1/g, "'./normalize.ts'")
    .replace(/(['"])@\/utils\/mediaMatch\/query\1/g, "'./query.ts'")
    .replace(/(['"])@\/utils\/coverMatch\/image\1/g, "'./image.ts'")
    .replace(/(['"])@\/utils\/localPathCheck\1/g, "'./localPathCheck.ts'")
    .replace(/(['"])@\/utils\/coverFile\1/g, "'./coverFile.ts'")
    .replace(/(['"])@\/utils\/fs\1/g, "'./fs.ts'")
    .replace(/(['"])@\/utils\/log\1/g, "'./log.ts'")
    .replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.ts'")
  fs.writeFileSync(path.join(moduleDir, destName), code, 'utf8')
}

copySource('utils/mediaMatch/normalize.ts')
copySource('utils/mediaMatch/query.ts')
copySource('utils/coverMatch/image.ts')
copySource('utils/coverMatch/score.ts')
copySource('utils/localPathCheck.ts')
copySource('utils/coverFile.ts')
copySource('utils/lrcFile.ts')

// 用 git HEAD 的 lrcFile.ts 复刻一期行为，作为 checkLrcMatchablePath 回归基线
const headLrcSource = execFileSync('git', ['show', 'HEAD:src/utils/lrcFile.ts'], { cwd: repoRoot, encoding: 'utf8' })
fs.writeFileSync(
  path.join(moduleDir, 'headLrcFile.ts'),
  headLrcSource.replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.ts'"),
  'utf8',
)

// node:fs 版 @/utils/fs（虚拟 POSIX 路径）
fs.writeFileSync(path.join(moduleDir, 'fs.ts'), `
import fs from 'node:fs'
import path from 'node:path'

const root = ${JSON.stringify(vfsRoot)}

export const temporaryDirectoryPath = '/app/cache'
export const privateStorageDirectoryPath = '/app/private'

// [{ op: 'writeFile'|'readFile'|'rename'|'unlink', when?: (info) => boolean, error, times?: number }]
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
`, 'utf8')

fs.writeFileSync(path.join(moduleDir, 'log.ts'), `
export const logs = []
export const log = {
  info: (...args) => { logs.push(['info', ...args]) },
  warn: (...args) => { logs.push(['warn', ...args]) },
  error: (...args) => { logs.push(['error', ...args]) },
}
`, 'utf8')

const load = (name) => import(pathToFileURL(path.join(moduleDir, `${name}.ts`)).href)
const image = await load('image')
const score = await load('score')
const localPathCheck = await load('localPathCheck')
const coverFile = await load('coverFile')
const lrcFile = await load('lrcFile')
const headLrcFile = await load('headLrcFile')
const fsShim = await load('fs')

const realOf = virtualPath => path.join(vfsRoot, virtualPath.slice(1))
const resetDir = virtualDir => {
  fs.rmSync(realOf(virtualDir), { recursive: true, force: true })
  fs.mkdirSync(realOf(virtualDir), { recursive: true })
}
const writeVirtual = async (virtualPath, content) => fsShim.writeFile(virtualPath, content)
const readVirtual = async (virtualPath, encoding = 'utf8') => fsShim.readFile(virtualPath, encoding)
const listVirtual = virtualDir => fs.existsSync(realOf(virtualDir)) ? fs.readdirSync(realOf(virtualDir)).sort() : []
const tmpResidue = virtualDir => listVirtual(virtualDir).filter(name => /\.tmp$/.test(name))
const makeErr = (code, message) => {
  const err = new Error(message ?? code)
  err.code = code
  return err
}
const addFault = (op, when, error, times) => fsShim.faults.push({ op, when, error, times })
const clearFaults = () => fsShim.clearFaults()

// ---------------------------------------------------------------------------
// 1. A1：图片 magic / 尺寸 / 体积（自建夹具）
// ---------------------------------------------------------------------------
section('A1 图片 magic / 尺寸 / 体积')

// 独立构造 JPEG：SOI → APP1(EXIF) → APP14 → DQT → [SOF0|SOF2] → EOI
const makeJpeg = (width, height, { progressive = false, widthHi = false } = {}) => {
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x12]), Buffer.from('Exif\0\0QA-TEST-01', 'latin1')])
  const app14 = Buffer.from([0xff, 0xee, 0x00, 0x06, 0x41, 0x64, 0x6f, 0x62, 0x65])
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x08, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55])
  const sofMarker = progressive ? 0xc2 : 0xc0
  const sof = Buffer.from([
    0xff, sofMarker, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03,
    0x01, 0x22, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
  ])
  const tail = Buffer.from([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])
  void widthHi
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, app14, dqt, sof, tail])
}

// 独立构造 PNG：签名 + IHDR + tEXt + IHDR 之后块
const makePng = (width, height, seed = 'qa') => {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(25)
  ihdr.writeUInt32BE(13, 0)
  ihdr.write('IHDR', 4, 'latin1')
  ihdr.writeUInt32BE(width, 8)
  ihdr.writeUInt32BE(height, 12)
  ihdr[16] = 8 // bit depth
  ihdr[17] = 6 // color type RGBA
  const textPayload = Buffer.from(`QA:${seed}`, 'latin1')
  const textLen = Buffer.alloc(4)
  textLen.writeUInt32BE(textPayload.length)
  const text = Buffer.concat([textLen, Buffer.from('tEXt', 'latin1'), textPayload, Buffer.from([0, 0, 0, 0])])
  return Buffer.concat([signature, ihdr, text, Buffer.from([0, 0, 0, 0])])
}

const webp = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'latin1')])
const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1')

eq('常量 MAX_IMAGE_BYTES / 200 / 4000', [image.MAX_IMAGE_BYTES, image.MIN_IMAGE_DIMENSION, image.MAX_IMAGE_DIMENSION], [8388608, 200, 4000])

eq('JPEG 500x500 解析', image.parseImageInfo(makeJpeg(500, 500)), { format: 'jpg', width: 500, height: 500 })
eq('JPEG（SOF2 渐进式）解析', image.parseImageInfo(makeJpeg(640, 480, { progressive: true })), { format: 'jpg', width: 640, height: 480 })
eq('PNG 600x600 解析', image.parseImageInfo(makePng(600, 600)), { format: 'png', width: 600, height: 600 })
eq('PNG 解析不要求块尾完整', image.parseImageInfo(makePng(800, 800).subarray(0, 40)), { format: 'png', width: 800, height: 800 })
eq('webp 返回 null', image.parseImageInfo(webp), null)
eq('GIF 返回 null', image.parseImageInfo(gif), null)
eq('JPEG SOI 后直接 EOI 无 SOF → null', image.parseImageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null)
eq('JPEG 截断在 SOF 前 → null', image.parseImageInfo(makeJpeg(500, 500).subarray(0, 20)), null)
eq('JPEG 只留 3 字节 magic → null', image.parseImageInfo(makeJpeg(500, 500).subarray(0, 3)), null)
eq('PNG 12 字节截断 → null', image.parseImageInfo(makePng(500, 500).subarray(0, 12)), null)
eq('PNG 23 字节截断（宽度不完整）→ null', image.parseImageInfo(makePng(500, 500).subarray(0, 23)), null)
eq('空数据 → null', image.parseImageInfo(new Uint8Array(0)), null)
eq('随机文本 → null', image.parseImageInfo(Buffer.from('plain text, definitely not an image')), null)

ok('isImageSizeAllowed(200,200)', image.isImageSizeAllowed(200, 200) === true)
ok('isImageSizeAllowed(4000,4000)', image.isImageSizeAllowed(4000, 4000) === true)
ok('isImageSizeAllowed(200,4000)', image.isImageSizeAllowed(200, 4000) === true)
ok('isImageSizeAllowed(199,500) = false', image.isImageSizeAllowed(199, 500) === false)
ok('isImageSizeAllowed(500,199) = false', image.isImageSizeAllowed(500, 199) === false)
ok('isImageSizeAllowed(4001,500) = false', image.isImageSizeAllowed(4001, 500) === false)
ok('isImageSizeAllowed(500,4001) = false', image.isImageSizeAllowed(500, 4001) === false)

eq('validateImageData 200 边界 JPEG 通过', image.validateImageData(makeJpeg(200, 200)), { format: 'jpg', width: 200, height: 200 })
eq('validateImageData 4000 边界 PNG 通过', image.validateImageData(makePng(4000, 4000)), { format: 'png', width: 4000, height: 4000 })
await expectThrowsCode('199px JPEG → image_invalid', () => image.validateImageData(makeJpeg(199, 500)), 'image_invalid')
await expectThrowsCode('4001px PNG → image_invalid', () => image.validateImageData(makePng(4001, 500)), 'image_invalid')
await expectThrowsCode('200x4001 → image_invalid', () => image.validateImageData(makePng(200, 4001)), 'image_invalid')
await expectThrowsCode('webp → image_invalid', () => image.validateImageData(webp), 'image_invalid')
await expectThrowsCode('GIF → image_invalid', () => image.validateImageData(gif), 'image_invalid')
await expectThrowsCode('截断 PNG → image_invalid', () => image.validateImageData(makePng(600, 600).subarray(0, 20)), 'image_invalid')
await expectThrowsCode('空数据 → image_invalid', () => image.validateImageData(new Uint8Array(0)), 'image_invalid')
const exactlyMax = Buffer.alloc(image.MAX_IMAGE_BYTES)
image.validateImageData.length // noop
await expectThrowsCode('恰好 8MB 但内容非法 → image_invalid（体积边界放行）', () => image.validateImageData(exactlyMax), 'image_invalid')
const overMax = Buffer.alloc(image.MAX_IMAGE_BYTES + 1)
await expectThrowsCode('8MB+1 → image_too_large', () => image.validateImageData(overMax), 'image_too_large')
ok('CoverImageError 是 Error 子类且 code 正确', (() => {
  try { image.validateImageData(gif); return false } catch (err) {
    return err instanceof image.CoverImageError && err instanceof Error && err.code === 'image_invalid'
  }
})())

// ---------------------------------------------------------------------------
// 2. A2：评分 / 去重 / 排序（独立对照实现）
// ---------------------------------------------------------------------------
section('A2 评分 / 去重 / 排序')

// —— 独立实现（按契约语义手写，不 import 产品 score.ts）——
const refFullWidthRxp = /[\uFF01-\uFF5E]/g
const refIgnorableRxp = /[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~。、，．：；？！“”‘’（）【】「」『』《》〈〉・·～~]/g
const refNormalize = (value) => {
  if (!value) return ''
  return value
    .replace(refFullWidthRxp, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .replace(refIgnorableRxp, '')
}
const refBigramDice = (a, b) => {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const pool = new Map()
  for (let i = 0; i < a.length - 1; i++) {
    const gram = a.slice(i, i + 2)
    pool.set(gram, (pool.get(gram) ?? 0) + 1)
  }
  let overlap = 0
  for (let i = 0; i < b.length - 1; i++) {
    const gram = b.slice(i, i + 2)
    const count = pool.get(gram) ?? 0
    if (count <= 0) continue
    pool.set(gram, count - 1)
    overlap++
  }
  return (2 * overlap) / (a.length - 1 + b.length - 1)
}
const refNameSimilarity = (a, b) => {
  const left = refNormalize(a)
  const right = refNormalize(b)
  if (!left || !right) return 0
  if (left === right) return 1
  if (left.includes(right) || right.includes(left)) return 0.85
  return refBigramDice(left, right) * 0.8
}
const refSplitSingers = singer => (singer ?? '').split(/[、,，/&;；]+/).map(s => s.trim()).filter(Boolean)
const refArtistScore = (querySinger, candidateSinger) => {
  const left = refSplitSingers(querySinger)
  const right = refSplitSingers(candidateSinger)
  if (!left.length || !right.length) return 0.5
  let max = 0
  for (const a of left) for (const b of right) max = Math.max(max, refNameSimilarity(a, b))
  return max
}
const refDurationScore = (querySec, candidateSec) => {
  if (querySec == null || candidateSec == null) return 0.5
  const diff = Math.abs(querySec - candidateSec)
  if (diff <= 2) return 1
  if (diff <= 5) return 0.8
  if (diff <= 10) return 0.5
  return 0.1
}
const refAlbumBonus = (queryAlbum, candidateAlbum) => {
  const left = refNormalize(queryAlbum)
  const right = refNormalize(candidateAlbum)
  if (!left || !right) return 0
  return left === right || left.includes(right) || right.includes(left) ? 0.05 : 0
}
// 伴奏标记沿用一期语义（契约明确的复用点）
const refInstrumentalRxp = /[(（[【]\s*(?:inst(?:\.|_)?|off ?vocal|instrumental|纯音乐|纯音樂|純音樂|カラオケ)\s*[)）\]】]|(?:^|[\s\-_~])(?:inst(?:\.|_)?|off ?vocal|instrumental|纯音乐|纯音樂|純音樂|カラオケ)(?:[\s\-_~]|$)/i
const refInstrumental = value => !!value && refInstrumentalRxp.test(value)
const refIsInstrumentalQuery = query => refInstrumental(query.name) || refInstrumental(query.fileStem)
const refScore = (query, candidate) => {
  let value = 0.5 * refNameSimilarity(query.name, candidate.name) +
    0.3 * refArtistScore(query.singer, candidate.singer) +
    0.2 * refDurationScore(query.durationSec, candidate.durationSec) +
    refAlbumBonus(query.albumName, candidate.albumName)
  value = Math.min(value, 1)
  if (!refIsInstrumentalQuery(query) && refInstrumental(candidate.name)) value *= 0.5
  return Math.round(Math.min(Math.max(value, 0), 1) * 10000) / 10000
}

// 先验证产品 normalize 与独立 normalize 在样本上一致（A2 依赖一期归一化）
const normalizeSamples = ['Song', '晴天', 'ＡＢＣ　１２３', ' Song (Live)！', '夜に駆ける', 'ＡＢＣ　１２３', 'Hello, World.', 'Album（Deluxe）']
let normalizeMismatch = 0
for (const sample of normalizeSamples) {
  const normalize = (await import(pathToFileURL(path.join(moduleDir, 'normalize.ts')).href)).normalizeText
  if (normalize(sample) !== refNormalize(sample)) {
    normalizeMismatch++
    console.log(`  note normalize 不一致: ${JSON.stringify(sample)} product=${JSON.stringify(normalize(sample))} ref=${JSON.stringify(refNormalize(sample))}`)
  }
}
ok('产品 normalizeText 与独立实现样本一致', normalizeMismatch === 0, `${normalizeMismatch} mismatches`)

const makeCandidate = (overrides = {}) => ({
  source: 'qq',
  id: 'albummid01',
  name: 'Song',
  singer: 'Artist',
  albumName: 'Album',
  durationSec: 235,
  coverUrl: 'https://y.qq.com/music/photo_new/T002R500x500M000albummid01.jpg',
  thumbnailUrl: 'https://y.qq.com/music/photo_new/T002R150x150M000albummid01.jpg',
  score: 0,
  ...overrides,
})

const queries = [
  { name: 'Song', singer: 'Artist', albumName: 'Album', durationSec: 235, fileStem: 'Artist - Song', variants: ['Song Artist', 'Song'] },
  { name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269, fileStem: '周杰伦 - 晴天', variants: ['晴天 周杰伦', '晴天'] },
  { name: '夜に駆ける', singer: 'YOASOBI', albumName: 'THE BOOK', durationSec: 261, fileStem: 'YOASOBI - 夜に駆ける', variants: ['夜に駆ける YOASOBI'] },
  { name: 'Song', singer: '', albumName: '', durationSec: null, fileStem: 'Song', variants: ['Song'] },
  { name: 'Song (Off Vocal)', singer: 'Artist', albumName: 'Album', durationSec: 235, fileStem: 'Artist - Song (Off Vocal)', variants: ['Song (Off Vocal) Artist'] },
  { name: 'ＡＢＣ　１２３', singer: 'A / B', albumName: 'Album（Deluxe）', durationSec: 200, fileStem: 'ABC - 123', variants: ['ＡＢＣ　１２３'] },
  { name: 'Hello', singer: 'Adele', albumName: '25', durationSec: 295, fileStem: 'Adele - Hello', variants: ['Hello Adele'] },
  { name: '', singer: '', albumName: '', durationSec: 0, fileStem: '', variants: [] },
]
const candidates = [
  makeCandidate(),
  makeCandidate({ id: 'a2', name: 'Song (Live)', singer: 'Artist', albumName: 'Album' }),
  makeCandidate({ id: 'a3', name: 'Sung', singer: '', albumName: 'X', durationSec: null }),
  makeCandidate({ id: 'a4', name: 'Song (Off Vocal)', singer: 'Artist', albumName: 'Album' }),
  makeCandidate({ id: 'a5', name: '晴天', singer: '周杰伦', albumName: '叶惠美', durationSec: 269 }),
  makeCandidate({ id: 'a6', name: '晴天', singer: '周杰伦', albumName: '叶惠美 (Deluxe)', durationSec: 270 }),
  makeCandidate({ id: 'a7', name: '夜に駆ける', singer: 'YOASOBI', albumName: 'THE BOOK', durationSec: 262 }),
  makeCandidate({ id: 'a8', name: '夜に駆ける (Instrumental)', singer: 'YOASOBI', albumName: 'THE BOOK', durationSec: 261 }),
  makeCandidate({ id: 'a9', name: 'Hello', singer: 'Adele', albumName: '25', durationSec: 295 }),
  makeCandidate({ id: 'a10', name: 'Hello (Live)', singer: 'Adele', albumName: '25', durationSec: 300 }),
  makeCandidate({ id: 'a11', name: 'ABC 123', singer: 'B', albumName: 'Album', durationSec: 201 }),
  makeCandidate({ id: 'a12', name: '完全不同', singer: '路人', albumName: '别的专辑', durationSec: 100 }),
  makeCandidate({ id: 'a13', name: 'Song', singer: 'Artist', albumName: 'Album', durationSec: 1000 }),
  makeCandidate({ id: 'a14', name: 'Song', singer: 'Other', albumName: 'Different', durationSec: 235 }),
  makeCandidate({ id: 'a15', name: '', singer: '', albumName: '', durationSec: null }),
]

let scoreMismatch = 0
for (let qi = 0; qi < queries.length; qi++) {
  for (let ci = 0; ci < candidates.length; ci++) {
    const actual = score.scoreCoverCandidate(queries[qi], candidates[ci])
    const expected = refScore(queries[qi], candidates[ci])
    if (actual !== expected) {
      scoreMismatch++
      console.log(`  note score 差异 q${qi} c${ci}: product=${actual} ref=${expected} name=${JSON.stringify(candidates[ci].name)}`)
    }
  }
}
ok(`scoreCoverCandidate 逐值一致（${queries.length * candidates.length} 组）`, scoreMismatch === 0, `${scoreMismatch} mismatches`)

// 分项函数逐一对照
let primitiveMismatch = 0
const primitiveCases = [
  ['', ''], ['', 'Song'], ['Song', ''], ['Song', 'Song'], ['Song', 'Song (Live)'], ['Song (Live)', 'Song'],
  ['晴天', '晴 天'], ['ＡＢＣ', 'ABC'], ['Hello, World.', 'Hello World'], ['夜に駆ける', '夜に駆ける -Remix-'],
  ['A / B', 'B'], ['A、B', 'A'], ['x', 'y'], ['Album', 'Album (Deluxe)'], ['Album (Deluxe)', 'Album'],
]
for (const [a, b] of primitiveCases) {
  if (score.titleScore(a, b) !== refNameSimilarity(a, b)) primitiveMismatch++
  if (score.artistScore(a, b) !== refArtistScore(a, b)) primitiveMismatch++
  if (score.albumBonus(a, b) !== refAlbumBonus(a, b)) primitiveMismatch++
}
for (const [a, b] of [[null, null], [null, 235], [235, null], [235, 236], [235, 237], [235, 240], [235, 245], [235, 246], [0, 2], [100, 89]]) {
  if (score.durationScore(a, b) !== refDurationScore(a, b)) {
    primitiveMismatch++
    console.log(`  note duration 差异: (${a},${b}) product=${score.durationScore(a, b)} ref=${refDurationScore(a, b)}`)
  }
}
ok('title/artist/duration/albumBonus 分项逐值一致', primitiveMismatch === 0, `${primitiveMismatch} mismatches`)

const instQueries = [
  { name: 'Song', fileStem: 'Artist - Song' },
  { name: 'Song (Off Vocal)', fileStem: 'x' },
  { name: 'Song', fileStem: 'Artist - Song (Inst_)' },
  { name: 'Song (inst)', fileStem: 'x' },
  { name: 'Song 純音樂', fileStem: 'x' },
  { name: 'Song', fileStem: 'x' },
]
let instMismatch = 0
for (const query of instQueries) {
  if (score.isInstrumentalQuery(query) !== refIsInstrumentalQuery(query)) instMismatch++
}
ok('isInstrumentalQuery 逐值一致', instMismatch === 0, `${instMismatch} mismatches`)

const allScores = []
for (const query of queries) {
  for (const candidate of candidates) allScores.push(score.scoreCoverCandidate(query, candidate))
}
ok('所有分数在 0..1', allScores.every(v => v >= 0 && v <= 1))
ok('所有分数为 4 位小数', allScores.every(v => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-9))
eq('专辑相同加分：0.5+0.3+0.2+0.05 封顶 1', score.scoreCoverCandidate(queries[0], makeCandidate()), 1)
eq('歌手不同/专辑相同 = 0.75', score.scoreCoverCandidate(queries[0], makeCandidate({ singer: 'Other' })), 0.75)
eq('歌手不同/专辑不同 = 0.7', score.scoreCoverCandidate(queries[0], makeCandidate({ singer: 'Other', albumName: 'Different' })), 0.7)
eq('候选带伴奏标记且查询不带 → 减半 0.4875', score.scoreCoverCandidate(queries[0], makeCandidate({ name: 'Song (Off Vocal)' })), 0.4875)
eq('查询本身带伴奏标记 → 候选带标记不扣分', score.scoreCoverCandidate(queries[4], makeCandidate({ name: 'Song (Off Vocal)' })), 1)
eq('查询带标记时候选不带标记（包含关系）0.975', score.scoreCoverCandidate(queries[4], makeCandidate({ name: 'Song' })), 0.975)
eq('去重键 = source:id', score.getCoverDedupeKey(makeCandidate({ source: 'itunes', id: '12345' })), 'itunes:12345')

// 去重：同 source:id 保留最高分；升序输入也保留高者
const merged = score.mergeCoverCandidates([
  makeCandidate({ id: 'dup', score: 0.2, name: 'low' }),
  makeCandidate({ id: 'dup', score: 0.9, name: 'high' }),
  makeCandidate({ id: 'dup', score: 0.5, name: 'mid' }),
  makeCandidate({ source: 'itunes', id: 'dup', score: 0.1 }),
])
eq('专辑维度去重（source:id）后数量', merged.length, 2)
eq('去重保留最高分候选', merged.find(item => item.source === 'qq').score, 0.9)
eq('去重保留最高分候选的歌名', merged.find(item => item.source === 'qq').name, 'high')
eq('不同源同 id 不去重', merged.length, 2)

const rankInput = [
  makeCandidate({ id: 'r1', name: 'Song', singer: 'Artist', albumName: 'Album', durationSec: 235 }),
  makeCandidate({ id: 'r2', name: '完全不同', singer: '路人', albumName: '别的', durationSec: 100 }),
  makeCandidate({ id: 'r1', name: 'Song (Off Vocal)', singer: 'Artist', albumName: 'Album', durationSec: 235 }),
  makeCandidate({ id: 'r3', name: 'Song (Live)', singer: 'Artist', albumName: 'Album', durationSec: 236 }),
]
const ranked = score.rankCoverCandidates(queries[0], rankInput)
eq('rank 去重后数量', ranked.length, 3)
eq('rank 保留同专辑最高分', ranked[0].id, 'r1')
eq('rank 第一条为最高分', ranked[0].score, 1)
ok('rank 分数非递增', ranked.every((item, i) => i === 0 || ranked[i - 1].score >= item.score))
const many = Array.from({ length: 31 }, (_, i) => makeCandidate({ id: `m${i}`, name: `Song ${i}`, albumName: `Album ${i}` }))
eq('rank 默认最多 20 条', score.rankCoverCandidates(queries[0], many).length, 20)
eq('rank limit 参数生效', score.rankCoverCandidates(queries[0], many, 7).length, 7)
eq('rank 空输入', score.rankCoverCandidates(queries[0], []), [])

// ---------------------------------------------------------------------------
// 3. A3：路径判定（与 HEAD 版逐用例对照）
// ---------------------------------------------------------------------------
section('A3 路径判定与一期行为回归')

const refPathCheck = (filePath, dirs = {}) => {
  if (!filePath) return 'invalid'
  if (/^[a-z][a-z0-9+.-]*:/i.test(filePath)) return 'uri'
  if (!filePath.startsWith('/')) return 'invalid'
  const tempDir = dirs.temporaryDirectoryPath ?? '/app/cache'
  const privateDir = dirs.privateStorageDirectoryPath ?? '/app/private'
  const under = (file, dir) => {
    if (!dir) return false
    const normalized = dir.endsWith('/') ? dir : `${dir}/`
    return file === dir || file.startsWith(normalized)
  }
  return under(filePath, tempDir) || under(filePath, privateDir) ? 'app_private' : 'ok'
}

const pathCases = [
  [undefined, 'invalid'],
  [null, 'invalid'],
  ['', 'invalid'],
  ['relative/a.mp3', 'invalid'],
  ['./a.mp3', 'invalid'],
  ['C:/Music/a.mp3', 'uri'],
  ['/storage/emulated/0/Music/a.mp3', 'ok'],
  ['/storage/emulated/0/Music/My Song.flac', 'ok'],
  ['/data/user/0/cn.toside.music.mobile/cache/a.mp3', 'ok'],
  ['/app/cache', 'app_private'],
  ['/app/cache/', 'app_private'],
  ['/app/cache/a.mp3', 'app_private'],
  ['/app/private', 'app_private'],
  ['/app/private/a.mp3', 'app_private'],
  ['/app/privatex/a.mp3', 'ok'],
  ['/app/cachex/a.mp3', 'ok'],
  ['/app/cache/../Music/a.mp3', 'app_private'],
  ['content://media/external/audio/media/1', 'uri'],
  ['CONTENT://media/external/audio/media/1', 'uri'],
  ['file:///storage/emulated/0/a.mp3', 'uri'],
  ['file://storage/a.mp3', 'uri'],
  ['http://example.com/a.jpg', 'uri'],
  ['android.resource://x/y', 'uri'],
  ['/app/cache/a:b.mp3', 'app_private'],
  ['a:b', 'uri'],
]
let pathMismatch = 0
let headMismatch = 0
for (const [input, expected] of pathCases) {
  const actual = localPathCheck.checkWritableLocalPath(input)
  const head = headLrcFile.checkLrcMatchablePath(input)
  const lrc = lrcFile.checkLrcMatchablePath(input)
  const cover = coverFile.checkCoverMatchablePath(input)
  const ref = refPathCheck(input)
  if (actual !== expected || ref !== expected || lrc !== expected || cover !== expected) {
    pathMismatch++
    console.log(`  note 路径不一致 ${JSON.stringify(input)} current=${actual} ref=${ref} lrc=${lrc} cover=${cover} expected=${expected}`)
  }
  if (head !== expected) {
    headMismatch++
    console.log(`  note HEAD 基线不同 ${JSON.stringify(input)} head=${head} expected=${expected}`)
  }
}
ok(`checkWritableLocalPath 四类判定（${pathCases.length} 用例）`, pathMismatch === 0, `${pathMismatch} mismatches`)
ok('checkLrcMatchablePath 与 HEAD 版逐用例一致', headMismatch === 0, `${headMismatch} mismatches`)
ok('checkLrcMatchablePath === checkWritableLocalPath', pathCases.every(([input]) => lrcFile.checkLrcMatchablePath(input) === localPathCheck.checkWritableLocalPath(input)))
ok('checkCoverMatchablePath === checkWritableLocalPath', pathCases.every(([input]) => coverFile.checkCoverMatchablePath(input) === localPathCheck.checkWritableLocalPath(input)))

eq('注入缓存目录（仅 temporaryDirectoryPath）', localPathCheck.checkWritableLocalPath('/custom/cache/x/a.mp3', { temporaryDirectoryPath: '/custom/cache' }), 'app_private')
eq('注入私有目录（仅 privateStorageDirectoryPath）', localPathCheck.checkWritableLocalPath('/custom/private/a.mp3', { privateStorageDirectoryPath: '/custom/private' }), 'app_private')
eq('注入目录 = 目录自身', localPathCheck.checkWritableLocalPath('/custom/cache', { temporaryDirectoryPath: '/custom/cache' }), 'app_private')
eq('注入目录不误伤同前缀目录', localPathCheck.checkWritableLocalPath('/custom/cachex/a.mp3', { temporaryDirectoryPath: '/custom/cache' }), 'ok')
eq('未注入目录时用平台默认常量', localPathCheck.checkWritableLocalPath('/app/cache/a.mp3'), 'app_private')

// 静态：lrcFile 是否真的复用同一函数
const lrcSource = fs.readFileSync(path.join(sourceRoot, 'utils/lrcFile.ts'), 'utf8')
const localPathSource = fs.readFileSync(path.join(sourceRoot, 'utils/localPathCheck.ts'), 'utf8')
const coverSource = fs.readFileSync(path.join(sourceRoot, 'utils/coverFile.ts'), 'utf8')
ok('lrcFile.ts import checkWritableLocalPath', /import\s*\{[^}]*checkWritableLocalPath[^}]*\}\s*from\s*'\.\/localPathCheck'/.test(lrcSource))
ok('lrcFile.ts 不再 import temporary/private 目录常量', !/import\s*\{[^}]*temporaryDirectoryPath[^}]*\}\s*from\s*'\.\/fs'/.test(lrcSource) && !/privateStorageDirectoryPath/.test(lrcSource))
ok('lrcFile.ts 不再保留本地 uriSchemeRxp/isUnderDir 实现', !/uriSchemeRxp/.test(lrcSource) && !/isUnderDir/.test(lrcSource))
ok('LrcPathCheckResult 别名到 WritablePathCheckResult', /export type LrcPathCheckResult = WritablePathCheckResult/.test(lrcSource))
ok('localPathCheck.ts 导出四类联合类型', /'ok' \| 'invalid' \| 'uri' \| 'app_private'/.test(localPathSource))
ok('coverFile.ts 复用 checkWritableLocalPath', /checkWritableLocalPath/.test(coverSource))

// ---------------------------------------------------------------------------
// 4. A4：文件规则（完整矩阵）
// ---------------------------------------------------------------------------
section('A4 coverFile 文件规则')

const audioSha = virtualPath => createHash('sha256').update(fs.readFileSync(realOf(virtualPath))).digest('hex')

// 4.1 首次写 jpg：无备份、内容正确、无 tmp、音频不变
{
  const dir = '/work/a4-first'
  resetDir(dir)
  const audio = `${dir}/Artist - Song.flac`
  const audioContent = 'FLAC-FAKE-DATA-0123456789'
  await writeVirtual(audio, audioContent)
  const beforeSha = audioSha(audio)
  const beforeMtime = (await fsShim.stat(audio)).lastModified
  eq('getImagePath 剥离最后一个扩展名', coverFile.getImagePath(audio, 'jpg'), `${dir}/Artist - Song.jpg`)
  eq('getImagePath 无扩展名补 .png', coverFile.getImagePath(`${dir}/NoExt`, 'png'), `${dir}/NoExt.png`)
  eq('getCoverBackupPath', coverFile.getCoverBackupPath(audio, 'jpg'), `${dir}/Artist - Song.jpg.bak`)
  eq('isAudioFilePath 真实音频 = true', await coverFile.isAudioFilePath(audio), true)
  eq('isAudioFilePath 不存在 = false', await coverFile.isAudioFilePath(`${dir}/missing.mp3`), false)
  eq('isAudioFilePath 相对路径 = false', await coverFile.isAudioFilePath('a.mp3'), false)
  await writeVirtual(`${dir}/x.lrc`, 'lrc')
  await writeVirtual(`${dir}/x.bak`, 'bak')
  await writeVirtual(`${dir}/x.jpg`, 'jpg')
  await writeVirtual(`${dir}/x.webp`, 'webp')
  eq('isAudioFilePath .lrc/.bak/.jpg/.webp 全部 false', [
    await coverFile.isAudioFilePath(`${dir}/x.lrc`),
    await coverFile.isAudioFilePath(`${dir}/x.bak`),
    await coverFile.isAudioFilePath(`${dir}/x.jpg`),
    await coverFile.isAudioFilePath(`${dir}/x.webp`),
  ], [false, false, false, false])
  const jpeg = makeJpeg(500, 500, { progressive: true })
  const result = await coverFile.applyCoverImage(audio, jpeg)
  eq('首次写 jpg 结果', result, { imagePath: `${dir}/Artist - Song.jpg`, format: 'jpg', backupCreated: false })
  eq('首次写 jpg 不产生 .bak', await fsShim.existsFile(`${dir}/Artist - Song.jpg.bak`), false)
  eq('首次写 jpg 内容正确', await readVirtual(`${dir}/Artist - Song.jpg`, 'base64'), jpeg.toString('base64'))
  eq('首次写 jpg 无 tmp 残留', tmpResidue(dir), [])
  eq('首次写后音频 sha256 不变', audioSha(audio), beforeSha)
  eq('首次写后音频 mtime 不变', (await fsShim.stat(audio)).lastModified, beforeMtime)
  const coverInfo = await coverFile.getCoverImagePathIfExists(audio)
  eq('getCoverImagePathIfExists 返回路径', coverInfo?.path, `${dir}/Artist - Song.jpg`)
  eq('getCoverImagePathIfExists 返回格式', coverInfo?.format, 'jpg')
  ok('getCoverImagePathIfExists 返回数字 mtime', typeof coverInfo?.mtime === 'number')
  const state = await coverFile.getCoverState(audio)
  eq('getCoverState 首次写入', [state.imageExists, state.imageFormat, state.imagePath, state.imageSize, state.backupExists], [true, 'jpg', `${dir}/Artist - Song.jpg`, jpeg.length, false])
  ok('getCoverState imageMtime 为数字', typeof state.imageMtime === 'number')
}

// 4.2 同格式覆盖：首次建 .bak，之后保留旧备份
{
  const dir = '/work/a4-overwrite'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-overwrite')
  const audioShaBefore = audioSha(audio)
  const jpg = `${dir}/Song.jpg`
  await writeVirtual(jpg, 'ORIGINAL-JPG-BYTES')
  const jpeg2 = makeJpeg(600, 600)
  const apply2 = await coverFile.applyCoverImage(audio, jpeg2)
  eq('已有 jpg 覆盖：创建 .bak', apply2.backupCreated, true)
  eq('已有 jpg 覆盖：.bak 保存旧内容', await readVirtual(`${jpg}.bak`), 'ORIGINAL-JPG-BYTES')
  eq('已有 jpg 覆盖：新内容写入', await readVirtual(jpg, 'base64'), jpeg2.toString('base64'))
  const jpeg3 = makeJpeg(700, 700)
  const apply3 = await coverFile.applyCoverImage(audio, jpeg3)
  eq('再次覆盖：不新建 .bak（只保留第一次）', apply3.backupCreated, false)
  eq('再次覆盖：旧 .bak 不变', await readVirtual(`${jpg}.bak`), 'ORIGINAL-JPG-BYTES')
  eq('再次覆盖：当前图更新', await readVirtual(jpg, 'base64'), jpeg3.toString('base64'))
  eq('覆盖后无 tmp 残留', tmpResidue(dir), [])
  eq('覆盖后音频内容不变', audioSha(audio), audioShaBefore)
  eq('回退成功', await coverFile.rollbackCover(audio), true)
  eq('回退恢复最早 .bak 内容', await readVirtual(jpg), 'ORIGINAL-JPG-BYTES')
  eq('回退删除 .bak', await fsShim.existsFile(`${jpg}.bak`), false)
  eq('回退后无 tmp 残留', tmpResidue(dir), [])
  eq('无备份时回退返回 false', await coverFile.rollbackCover(audio), false)
}

// 4.3 跨扩展名 jpg → png（无 .bak）与 png → jpg
{
  const dir = '/work/a4-cross'
  resetDir(dir)
  const audio = `${dir}/Song.flac`
  await writeVirtual(audio, 'audio-cross')
  const jpg = `${dir}/Song.jpg`
  const png = `${dir}/Song.png`
  await writeVirtual(jpg, 'LEGACY-JPG')
  const pngData = makePng(600, 600)
  const applyPng = await coverFile.applyCoverImage(audio, pngData)
  eq('jpg→png：结果指向 png', applyPng, { imagePath: png, format: 'png', backupCreated: true })
  eq('jpg→png：旧 jpg 备份', await readVirtual(`${jpg}.bak`), 'LEGACY-JPG')
  eq('jpg→png：旧 jpg 不再可见', await fsShim.existsFile(jpg), false)
  eq('jpg→png：新 png 可见且内容正确', await readVirtual(png, 'base64'), pngData.toString('base64'))
  eq('jpg→png：不产生 png.bak', await fsShim.existsFile(`${png}.bak`), false)
  eq('jpg→png：状态可见图为 png', (await coverFile.getCoverState(audio)).imageFormat, 'png')
  eq('jpg→png：回退成功', await coverFile.rollbackCover(audio), true)
  eq('jpg→png 回退：png 被清理', await fsShim.existsFile(png), false)
  eq('jpg→png 回退：jpg 恢复', await readVirtual(jpg), 'LEGACY-JPG')
  eq('jpg→png 回退：.bak 删除', await fsShim.existsFile(`${jpg}.bak`), false)

  // 反方向：旧 png → 写 jpg
  const dir2 = '/work/a4-cross2'
  resetDir(dir2)
  const audio2 = `${dir2}/Song.ogg`
  await writeVirtual(audio2, 'audio-cross2')
  const jpg2 = `${dir2}/Song.jpg`
  const png2 = `${dir2}/Song.png`
  await writeVirtual(png2, 'LEGACY-PNG')
  const jpegData = makeJpeg(640, 640)
  const applyJpg = await coverFile.applyCoverImage(audio2, jpegData)
  eq('png→jpg：结果指向 jpg', applyJpg, { imagePath: jpg2, format: 'jpg', backupCreated: true })
  eq('png→jpg：旧 png 备份为 png.bak', await readVirtual(`${png2}.bak`), 'LEGACY-PNG')
  eq('png→jpg：旧 png 不再可见', await fsShim.existsFile(png2), false)
  eq('png→jpg：新 jpg 内容正确', await readVirtual(jpg2, 'base64'), jpegData.toString('base64'))
  eq('png→jpg：状态可见图为 jpg', (await coverFile.getCoverState(audio2)).imageFormat, 'jpg')
  eq('png→jpg：回退成功', await coverFile.rollbackCover(audio2), true)
  eq('png→jpg 回退：jpg 清理', await fsShim.existsFile(jpg2), false)
  eq('png→jpg 回退：png 恢复', await readVirtual(png2), 'LEGACY-PNG')
}

// 4.4 另一扩展名旧图 .bak 已存在 → 暂存 .bak.replaced.tmp，成功后清理
{
  const dir = '/work/a4-stage-ok'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-stage-ok')
  const jpg = `${dir}/Song.jpg`
  const png = `${dir}/Song.png`
  const jpgBak = `${jpg}.bak`
  const stage = `${jpg}.bak.replaced.tmp`
  await writeVirtual(jpg, 'CURRENT-JPG-A')
  await writeVirtual(jpgBak, 'OLDEST-JPG-B')
  const pngData = makePng(800, 800)
  const result = await coverFile.applyCoverImage(audio, pngData)
  eq('jp g.bak 已存在时应用 png：成功', result, { imagePath: png, format: 'png', backupCreated: false })
  eq('暂存场景：旧 jpg 被移走（仅 png 可见）', await fsShim.existsFile(jpg), false)
  eq('暂存场景：新 png 内容正确', await readVirtual(png, 'base64'), pngData.toString('base64'))
  eq('暂存场景：旧 .bak 保留', await readVirtual(jpgBak), 'OLDEST-JPG-B')
  eq('暂存场景：暂存文件已清理', await fsShim.existsFile(stage), false)
  eq('暂存场景：状态可见图为 png', (await coverFile.getCoverState(audio)).imageFormat, 'png')
  eq('暂存场景：回退成功', await coverFile.rollbackCover(audio), true)
  eq('暂存场景回退：恢复最早 .bak 到 jpg', await readVirtual(jpg), 'OLDEST-JPG-B')
  eq('暂存场景回退：新 png 被清理', await fsShim.existsFile(png), false)
  eq('暂存场景回退：.bak 删除', await fsShim.existsFile(jpgBak), false)
  eq('暂存场景回退：无 tmp 残留', tmpResidue(dir), [])
}

// 4.5 写入失败（ENOSPC / EPERM）恢复原图与备份
{
  const dir = '/work/a4-enospc'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-enospc')
  const jpg = `${dir}/Song.jpg`
  await writeVirtual(jpg, 'KEEP-ME-ENOSPC')
  addFault('writeFile', () => true, makeErr('ENOSPC', 'no space left on device'))
  await expectThrowsCode('写入 ENOSPC → disk_full', () => coverFile.applyCoverImage(audio, makeJpeg(500, 500)), 'disk_full')
  clearFaults()
  eq('ENOSPC 后原 jpg 恢复', await readVirtual(jpg), 'KEEP-ME-ENOSPC')
  eq('ENOSPC 后不残留 .bak', await fsShim.existsFile(`${jpg}.bak`), false)
  eq('ENOSPC 后无 tmp 残留', tmpResidue(dir), [])

  const dir2 = '/work/a4-eperm'
  resetDir(dir2)
  const audio2 = `${dir2}/Song.mp3`
  await writeVirtual(audio2, 'audio-eperm')
  const jpg2 = `${dir2}/Song.jpg`
  await writeVirtual(jpg2, 'KEEP-ME-EPERM')
  addFault('writeFile', () => true, makeErr('EPERM', 'operation not permitted'))
  await expectThrowsCode('写入 EPERM → no_permission', () => coverFile.applyCoverImage(audio2, makeJpeg(500, 500)), 'no_permission')
  clearFaults()
  eq('EPERM 后原 jpg 恢复', await readVirtual(jpg2), 'KEEP-ME-EPERM')
  eq('EPERM 后不残留 .bak', await fsShim.existsFile(`${jpg2}.bak`), false)
  eq('EPERM 后无 tmp 残留', tmpResidue(dir2), [])
}

// 4.6 暂存后写入失败：旧图改回、旧 .bak 不动、无暂存/新图残留
{
  const dir = '/work/a4-stage-fail'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-stage-fail')
  const jpg = `${dir}/Song.jpg`
  const png = `${dir}/Song.png`
  const jpgBak = `${jpg}.bak`
  await writeVirtual(jpg, 'CURRENT-JPG-C')
  await writeVirtual(jpgBak, 'OLDEST-JPG-D')
  addFault('writeFile', ({ path }) => path.endsWith('.png.tmp'), makeErr('ENOSPC', 'no space left on device'))
  await expectThrowsCode('暂存后写 png 失败 → disk_full', () => coverFile.applyCoverImage(audio, makePng(600, 600)), 'disk_full')
  clearFaults()
  eq('暂存失败恢复：旧 jpg 改回原名', await readVirtual(jpg), 'CURRENT-JPG-C')
  eq('暂存失败恢复：无新 png', await fsShim.existsFile(png), false)
  eq('暂存失败恢复：旧 .bak 不动', await readVirtual(jpgBak), 'OLDEST-JPG-D')
  eq('暂存失败恢复：无 .bak.replaced.tmp', await fsShim.existsFile(`${jpg}.bak.replaced.tmp`), false)
  eq('暂存失败恢复：无 tmp 残留', tmpResidue(dir), [])
}

// 4.7 暂存 rename 失败（EPERM）：旧图保持可见，不产生新图
{
  const dir = '/work/a4-stage-rename-fail'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-stage-rename')
  const jpg = `${dir}/Song.jpg`
  const jpgBak = `${jpg}.bak`
  await writeVirtual(jpg, 'CURRENT-JPG-E')
  await writeVirtual(jpgBak, 'OLDEST-JPG-F')
  addFault('rename', ({ name }) => name.endsWith('.bak.replaced.tmp'), makeErr('EPERM', 'operation not permitted'))
  await expectThrowsCode('暂存 rename 失败 → no_permission', () => coverFile.applyCoverImage(audio, makePng(600, 600)), 'no_permission')
  clearFaults()
  eq('暂存 rename 失败：旧 jpg 保持可见且内容不变', await readVirtual(jpg), 'CURRENT-JPG-E')
  eq('暂存 rename 失败：无新 png', await fsShim.existsFile(`${dir}/Song.png`), false)
  eq('暂存 rename 失败：无暂存残留', await fsShim.existsFile(`${jpg}.bak.replaced.tmp`), false)
  eq('暂存 rename 失败：无 tmp 残留', tmpResidue(dir), [])
}

// 4.8 回退：当前图为新生成且该扩展名无备份 → 先暂存新图，恢复后删除
{
  const dir = '/work/a4-rollback-stage'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-rb-stage')
  const jpg = `${dir}/Song.jpg`
  const png = `${dir}/Song.png`
  await writeVirtual(jpg, 'ORIGINAL-JPG-G')
  // 应用 png：jpg 变 jpg.bak（最早备份），png 为本次新图（无 png.bak）
  await coverFile.applyCoverImage(audio, makePng(600, 600))
  eq('回退前：png 可见且 jpg.bak 存在', [await fsShim.existsFile(png), await fsShim.existsFile(`${jpg}.bak`)], [true, true])
  eq('回退成功（当前图为新生成、无自身备份）', await coverFile.rollbackCover(audio), true)
  eq('回退后恢复最早 jpg 备份', await readVirtual(jpg), 'ORIGINAL-JPG-G')
  eq('回退后新 png 被清理', await fsShim.existsFile(png), false)
  eq('回退后 .bak 删除', await fsShim.existsFile(`${jpg}.bak`), false)
  eq('回退后无 rollback.tmp 残留', tmpResidue(dir), [])
}

// 4.9 仅有 .bak：状态正确且回退可恢复
{
  const dir = '/work/a4-only-bak'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-only-bak')
  const jpg = `${dir}/Song.jpg`
  await writeVirtual(`${jpg}.bak`, 'ONLY-BACKUP-H')
  const state = await coverFile.getCoverState(audio)
  eq('仅有 .bak：imageExists=false / backupExists=true', [state.imageExists, state.backupExists], [false, true])
  eq('仅有 .bak：回退成功', await coverFile.rollbackCover(audio), true)
  eq('仅有 .bak：恢复为 jpg', await readVirtual(jpg), 'ONLY-BACKUP-H')
  eq('仅有 .bak：备份删除', await fsShim.existsFile(`${jpg}.bak`), false)
}

// 4.10 回退失败：当前图不丢、备份保留、可重试
{
  const dir = '/work/a4-rollback-fail'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-rb-fail')
  const jpg = `${dir}/Song.jpg`
  await writeVirtual(jpg, 'RB-ORIGINAL-I')
  await coverFile.applyCoverImage(audio, makeJpeg(600, 600))
  const currentBefore = await readVirtual(jpg, 'base64')
  addFault('rename', ({ from }) => from.endsWith('.rollback.tmp'), makeErr('EPERM', 'operation not permitted'))
  await expectThrowsCode('回退 rename 失败 → no_permission', () => coverFile.rollbackCover(audio), 'no_permission')
  clearFaults()
  eq('回退失败：当前图未丢', await readVirtual(jpg, 'base64'), currentBefore)
  eq('回退失败：备份保留', await fsShim.existsFile(`${jpg}.bak`), true)
  eq('回退失败：无 tmp 残留', tmpResidue(dir), [])
  eq('回退失败：可重试成功', await coverFile.rollbackCover(audio), true)
  eq('回退重试：恢复原图', await readVirtual(jpg), 'RB-ORIGINAL-I')
}

// 4.11 rename 不可覆盖：unlink 后重试一次
{
  const dir = '/work/a4-rename-retry'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-rename-retry')
  const jpg = `${dir}/Song.jpg`
  const jpgBak = `${jpg}.bak`
  await writeVirtual(jpg, 'OLD-JPG-J')
  await writeVirtual(jpgBak, 'FIRST-BAK-K')
  fsShim.flags.renameNoOverwrite = true
  try {
    const result = await coverFile.applyCoverImage(audio, makeJpeg(700, 700))
    eq('rename 不可覆盖：unlink 重试后写入成功', result.backupCreated, false)
    eq('rename 不可覆盖：新 jpg 内容正确', await readVirtual(jpg, 'base64'), makeJpeg(700, 700).toString('base64'))
    eq('rename 不可覆盖：旧 .bak 不动', await readVirtual(jpgBak), 'FIRST-BAK-K')
    eq('rename 不可覆盖：无 tmp 残留', tmpResidue(dir), [])
    eq('rename 不可覆盖：回退重试成功', await coverFile.rollbackCover(audio), true)
    eq('rename 不可覆盖：回退恢复备份', await readVirtual(jpg), 'FIRST-BAK-K')
    eq('rename 不可覆盖：回退删除 .bak', await fsShim.existsFile(jpgBak), false)
  } finally {
    fsShim.flags.renameNoOverwrite = false
  }
}

// 4.12 非法输入：路径/音频校验、图片校验、错误码原样
{
  const dir = '/work/a4-invalid'
  resetDir(dir)
  const audio = `${dir}/Song.mp3`
  await writeVirtual(audio, 'audio-invalid')
  await expectThrowsCode('apply 不存在音频 → invalid_file', () => coverFile.applyCoverImage(`${dir}/missing.mp3`, makeJpeg(500, 500)), 'invalid_file')
  await expectThrowsCode('apply 相对路径 → invalid_file', () => coverFile.applyCoverImage('Song.mp3', makeJpeg(500, 500)), 'invalid_file')
  await expectThrowsCode('apply .lrc 路径 → invalid_file', () => coverFile.applyCoverImage(`${dir}/x.lrc`, makeJpeg(500, 500)), 'invalid_file')
  await expectThrowsCode('apply 199px → image_invalid', () => coverFile.applyCoverImage(audio, makeJpeg(199, 500)), 'image_invalid')
  await expectThrowsCode('apply 4001px → image_invalid', () => coverFile.applyCoverImage(audio, makePng(500, 4001)), 'image_invalid')
  await expectThrowsCode('apply webp → image_invalid', () => coverFile.applyCoverImage(audio, webp), 'image_invalid')
  await expectThrowsCode('apply >8MB → image_too_large', () => coverFile.applyCoverImage(audio, Buffer.alloc(image.MAX_IMAGE_BYTES + 1)), 'image_too_large')
  await expectThrowsCode('rollback 不存在音频 → invalid_file', () => coverFile.rollbackCover(`${dir}/missing.mp3`), 'invalid_file')
  await expectThrowsCode('rollback 相对路径 → invalid_file', () => coverFile.rollbackCover('Song.mp3'), 'invalid_file')
  eq('非法输入不产生图片', await fsShim.existsFile(`${dir}/Song.jpg`), false)
  eq('非法输入无 tmp 残留', tmpResidue(dir), [])
  const emptyState = await coverFile.getCoverState(`${dir}/missing.mp3`)
  eq('无效路径 getCoverState 返回空状态', emptyState, { imageExists: false, backupExists: false })
}

// 4.13 读取优先级：jpg 先于 png
{
  const dir = '/work/a4-priority'
  resetDir(dir)
  const audio = `${dir}/Song.flac`
  await writeVirtual(audio, 'audio-priority')
  await writeVirtual(`${dir}/Song.png`, 'png-data')
  eq('只有 png 时返回 png', (await coverFile.getCoverImagePathIfExists(audio))?.path, `${dir}/Song.png`)
  await writeVirtual(`${dir}/Song.jpg`, 'jpg-data')
  eq('jpg/png 同时存在优先 jpg', (await coverFile.getCoverImagePathIfExists(audio))?.path, `${dir}/Song.jpg`)
  eq('仅读取不改变文件内容', [await readVirtual(`${dir}/Song.jpg`), await readVirtual(`${dir}/Song.png`)], ['jpg-data', 'png-data'])
}

// 4.14 全局：所有虚拟目录无 tmp 残留
{
  const residue = []
  const walk = (dirReal, rel) => {
    for (const entry of fs.readdirSync(dirReal, { withFileTypes: true })) {
      const full = path.join(dirReal, entry.name)
      const relPath = path.posix.join(rel, entry.name)
      if (entry.isDirectory()) walk(full, relPath)
      else if (/\.tmp$/.test(entry.name)) residue.push(relPath)
    }
  }
  walk(vfsRoot, '/')
  eq('全部 A4 场景结束后无 .tmp 残留', residue, [])
}

// 清理临时目录
fs.rmSync(moduleDir, { recursive: true, force: true })

console.log(`\nA1-A4 result: ${passed} passed, ${failed} failed`)
if (failed) {
  console.log(`failed cases: ${failures.join(' | ')}`)
  process.exitCode = 1
}
