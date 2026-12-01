/**
 * 二期 QA · A4：封面文件规则独立验证（不依赖开发测试）
 *
 * 覆盖：magic/尺寸/体积校验、音频路径校验、首次写入、备份、覆盖保留首个 .bak、
 *       jpg↔png 跨扩展名、回退、写入失败恢复、回退失败可重试、只读/无权限/磁盘满错误码、
 *       音频文件不被修改。
 *
 * 重点专项（设计 §2.3）：
 *   - 「已有 jpg + 新写 png（无 jpg.bak）」：旧 jpg 必须先备份，避免 jpg 遮住新 png；
 *   - 「已有 jpg + 已有 jpg.bak + 新写 png」：设计原文「另一扩展名的旧图同样按上述规则处理
 *     （避免两个可见封面并存）」；期望仍只有一个可见封面，且新 png 可见。
 *
 * 运行：node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-coverfile.mjs
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const DESKTOP = path.join(ROOT, 'lx-music-desktop')

const coverFile = await import(pathToFileURL(path.join(DESKTOP, 'src/main/modules/coverMatch/coverFile.ts')).href)
const fsPromises = (await import('node:fs/promises')).default

// 故障注入工具：打桩 node:fs/promises 上的方法（coverFile 用的是同一个默认导出对象）
const withPatched = async (name, impl, fn) => {
  const origin = fsPromises[name]
  fsPromises[name] = impl
  try { return await fn() } finally { fsPromises[name] = origin }
}
const errno = (code, msg) => {
  const err = new Error(msg)
  err.code = code
  return err
}

let failed = 0
let issues = 0
const fail = msg => { failed++; console.log('FAIL ' + msg) }
const issue = msg => { issues++; console.log('ISSUE ' + msg) }
const ok = msg => console.log('  ok   ' + msg)
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name)
  else fail(`${name}\n       actual  = ${JSON.stringify(actual)}\n       expected= ${JSON.stringify(expected)}`)
}

// ---------- 图片构造器（最小 JPEG SOF / PNG IHDR，足够 magic+尺寸解析） ----------
const u16 = n => [(n >> 8) & 0xff, n & 0xff]
const makeJpeg = (width, height, seed = 1) => Buffer.from([
  0xff, 0xd8, // SOI
  0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0, len 17, precision 8
  ...u16(height), ...u16(width), 0x03, // h, w, components
  ...Array.from({ length: 32 }, (_, i) => (seed + i) & 0xff),
])
const makePng = (width, height, seed = 1) => Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // length 13, IHDR
  ...u16(Math.floor(width / 65536)), ...u16(width % 65536), // 简化的 32 位宽（测试值 < 65536）
  ...u16(Math.floor(height / 65536)), ...u16(height % 65536),
  ...Array.from({ length: 16 }, (_, i) => (seed * 3 + i) & 0xff),
])
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex')
const fileSha = async filePath => sha(await fs.readFile(filePath))
const errCode = async fn => {
  try { await fn(); return 'NO_ERROR' }
  catch (err) { return err?.code ?? err?.message ?? String(err) }
}

// ---------- 临时目录 ----------
const BASE = path.join(os.tmpdir(), `lx-qa-cover-${Date.now()}-${process.pid}`)
await fs.mkdir(BASE, { recursive: true })
let dirSeq = 0
const fresh = async label => {
  const dir = path.join(BASE, `${++dirSeq}-${label}`)
  await fs.mkdir(dir, { recursive: true })
  const audio = path.join(dir, 'Artist - Song.flac')
  await fs.writeFile(audio, `fake-audio-${label}-${Date.now()}`)
  return {
    dir,
    audio,
    jpg: path.join(dir, 'Artist - Song.jpg'),
    png: path.join(dir, 'Artist - Song.png'),
    jpgBak: path.join(dir, 'Artist - Song.jpg.bak'),
    pngBak: path.join(dir, 'Artist - Song.png.bak'),
  }
}
const exists = async p => { try { await fs.stat(p); return true } catch { return false } }
const read = p => fs.readFile(p)
const write = (p, data) => fs.writeFile(p, data)

// ---------- 1) 图片校验 ----------
console.log('== 图片校验 ==')
{
  const jpeg = makeJpeg(500, 500, 1)
  const png = makePng(600, 600, 1)
  check('JPEG magic + 尺寸', coverFile.parseImageInfo(jpeg), { format: 'jpg', width: 500, height: 500 })
  check('PNG magic + 尺寸', coverFile.parseImageInfo(png), { format: 'png', width: 600, height: 600 })
  check('webp 拒绝', await errCode(async() => coverFile.validateImageData(Buffer.from('RIFF....WEBPxxxx'))), 'image_invalid')
  check('未知格式拒绝', await errCode(async() => coverFile.validateImageData(Buffer.from('GIF89a....'))), 'image_invalid')
  check('截断 JPEG 拒绝', await errCode(async() => coverFile.validateImageData(Buffer.from([0xff, 0xd8, 0xff]))), 'image_invalid')
  check('宽 199 拒绝', await errCode(async() => coverFile.validateImageData(makeJpeg(199, 500))), 'image_invalid')
  check('高 4001 拒绝', await errCode(async() => coverFile.validateImageData(makeJpeg(500, 4001))), 'image_invalid')
  check('宽 200 合法', coverFile.validateImageData(makeJpeg(200, 200)).width, 200)
  check('宽 4000 合法', coverFile.validateImageData(makeJpeg(4000, 4000)).width, 4000)
  const tooBig = Buffer.concat([makeJpeg(500, 500), Buffer.alloc(8 * 1024 * 1024)])
  check('>8MB 拒绝（image_too_large）', await errCode(async() => coverFile.validateImageData(tooBig)), 'image_too_large')
  check('空数据拒绝', await errCode(async() => coverFile.validateImageData(Buffer.alloc(0))), 'image_invalid')
}

// ---------- 2) 音频路径校验（只允许真实存在、绝对、非 lrc/bak/tmp/图片） ----------
console.log('\n== 音频路径校验 ==')
{
  const w = await fresh('pathcheck')
  check('正常音频路径通过', await coverFile.isAudioFilePath(w.audio), true)
  check('不存在路径拒绝', await coverFile.isAudioFilePath(path.join(w.dir, 'missing.mp3')), false)
  check('相对路径拒绝', await coverFile.isAudioFilePath('Artist - Song.flac'), false)
  for (const name of ['Artist - Song.lrc', 'Artist - Song.bak', 'Artist - Song.tmp', 'Artist - Song.jpg', 'Artist - Song.png']) {
    const p = path.join(w.dir, name)
    await write(p, 'x')
    check(`扩展名 ${path.extname(name)} 拒绝`, await coverFile.isAudioFilePath(p), false)
  }
}

// ---------- 3) 正常写入 / 备份 / 覆盖 ----------
console.log('\n== 写入 / 备份 / 覆盖 ==')
{
  const w = await fresh('normal')
  const audioBefore = await fileSha(w.audio)
  const jpegA = makeJpeg(500, 500, 1)
  const res1 = await coverFile.applyCoverImage(w.audio, jpegA)
  check('首次写 JPEG -> .jpg', res1, { imagePath: w.jpg, format: 'jpg', backupCreated: false })
  check('首次写入无 .bak', await exists(w.jpgBak), false)
  check('首次内容正确', await read(w.jpg), jpegA)

  const jpegB = makeJpeg(600, 600, 2)
  await write(w.jpg, jpegA)
  const res2 = await coverFile.applyCoverImage(w.audio, jpegB)
  check('覆盖已有 jpg：backupCreated=true', res2.backupCreated, true)
  check('旧 jpg -> .bak', await read(w.jpgBak), jpegA)
  check('新 jpg 生效', await read(w.jpg), jpegB)

  const jpegC = makeJpeg(700, 700, 3)
  const res3 = await coverFile.applyCoverImage(w.audio, jpegC)
  check('已有 .bak 再覆盖：不再新建备份', res3.backupCreated, false)
  check('已有 .bak 保留第一次原图', await read(w.jpgBak), jpegA)
  check('新 jpg 再次生效', await read(w.jpg), jpegC)
  check('音频 hash 未变化', await fileSha(w.audio), audioBefore)

  const state = await coverFile.getCoverState(w.audio)
  check('状态：jpg 存在 / 备份存在', { imageExists: state.imageExists, imageFormat: state.imageFormat, backupExists: state.backupExists }, { imageExists: true, imageFormat: 'jpg', backupExists: true })
  check('状态：imageSize=文件大小', state.imageSize, (await fs.stat(w.jpg)).size)
  check('状态：imageMtime 为数字', typeof state.imageMtime, 'number')
}

// ---------- 4) 跨扩展名：jpg -> png ----------
console.log('\n== 跨扩展名：已有 jpg + 新写 png（无 jpg.bak）==')
{
  const w = await fresh('jpg2png')
  const audioBefore = await fileSha(w.audio)
  const legacyJpg = Buffer.from('legacy-jpg-A')
  await write(w.jpg, legacyJpg)
  const png = makePng(600, 600, 9)
  const res = await coverFile.applyCoverImage(w.audio, png)
  check('写入 .png', res, { imagePath: w.png, format: 'png', backupCreated: true })
  check('旧 jpg -> jpg.bak', await read(w.jpgBak), legacyJpg)
  check('旧 jpg 不再可见（避免遮住新 png）', await exists(w.jpg), false)
  check('新 png 内容正确', await read(w.png), png)
  const state = await coverFile.getCoverState(w.audio)
  check('状态：可见图为 png', { imageFormat: state.imageFormat, imageExists: state.imageExists, backupExists: state.backupExists }, { imageFormat: 'png', imageExists: true, backupExists: true })
  check('回退成功', await coverFile.rollbackCover(w.audio), true)
  check('回退恢复旧 jpg', await read(w.jpg), legacyJpg)
  check('回退删除新 png', await exists(w.png), false)
  check('回退后 jpg.bak 消失', await exists(w.jpgBak), false)
  check('音频 hash 未变化（跨扩展名）', await fileSha(w.audio), audioBefore)
}

// ---------- 5) 设计 §2.3 专项：已有 jpg + 已有 jpg.bak + 新写 png ----------
// 修复后契约：旧 jpg 暂存为 <image>.bak.replaced.tmp，png 写成功后删除暂存；
//           应用后仅 png 可见、暂存不残留；回退后仅 jpg（最早 .bak）可见、png 已清理。
console.log('\n== 设计 §2.3 专项：已有 jpg + 已有 jpg.bak + 新写 png ==')
{
  const w = await fresh('jpg-bak-png')
  const legacyJpgA = Buffer.from('current-jpg-A')
  const legacyJpgB = Buffer.from('older-backup-jpg-B')
  const stagedPath = w.jpg + '.bak.replaced.tmp'
  await write(w.jpg, legacyJpgA)
  await write(w.jpgBak, legacyJpgB)
  const png = makePng(600, 600, 10)
  const res = await coverFile.applyCoverImage(w.audio, png)

  check('返回成功（写 png）', res, { imagePath: w.png, format: 'png', backupCreated: false })
  check('旧 .bak 保留不动', await read(w.jpgBak), legacyJpgB)
  check('旧 jpg 被移走（仅 png 可见）', await exists(w.jpg), false)
  check('新 png 内容正确', await read(w.png), png)
  check('暂存 <jpg>.bak.replaced.tmp 已清理', await exists(stagedPath), false)
  const state = await coverFile.getCoverState(w.audio)
  check('状态：可见图为 png（不再被 jpg 遮住）', state.imageFormat, 'png')
  check('状态：backupExists = true（jpg.bak）', state.backupExists, true)
  check('状态：imagePath 指向 png', state.imagePath, w.png)

  // 回退：恢复最早的 .bak（B），清理新 png 与所有临时文件
  const rollbackOk = await coverFile.rollbackCover(w.audio)
  check('回退成功', rollbackOk, true)
  check('回退后仅 jpg 可见（png 已清理）', await exists(w.png), false)
  check('回退后 jpg 内容 = 最早的 .bak（B）', await read(w.jpg), legacyJpgB)
  check('回退后 jpg.bak 被删除', await exists(w.jpgBak), false)
  check('回退后无 .bak.replaced.tmp / .rollback.tmp 残留', {
    replaced: await exists(stagedPath),
    rollbackTmp: await exists(w.png + '.rollback.tmp'),
    jpgRollbackTmp: await exists(w.jpg + '.rollback.tmp'),
  }, { replaced: false, rollbackTmp: false, jpgRollbackTmp: false })
  const afterState = await coverFile.getCoverState(w.audio)
  check('回退后状态：可见图为 jpg、无备份', { format: afterState.imageFormat, backup: afterState.backupExists }, { format: 'jpg', backup: false })
}

// 5b) 暂存旧图后写入失败：旧 jpg 必须改回原名，不留新图/暂存文件
{
  const w = await fresh('stage-fail-write')
  const legacyJpgA = Buffer.from('current-jpg-C')
  const legacyJpgB = Buffer.from('older-backup-jpg-D')
  const stagedPath = w.jpg + '.bak.replaced.tmp'
  await write(w.jpg, legacyJpgA)
  await write(w.jpgBak, legacyJpgB)
  const code = await withPatched('writeFile', async() => { throw errno('ENOSPC', 'no space left on device') },
    () => errCode(() => coverFile.applyCoverImage(w.audio, makePng(600, 600, 11))))
  check('暂存后写入失败 -> disk_full', code, 'disk_full')
  check('失败后旧 jpg 改回原名（内容 A）', await read(w.jpg), legacyJpgA)
  check('失败后旧 jpg.bak 保持不动', await read(w.jpgBak), legacyJpgB)
  check('失败后不残留新 png', await exists(w.png), false)
  check('失败后不残留 png.tmp', await exists(w.png + '.tmp'), false)
  check('失败后不残留 .bak.replaced.tmp', await exists(stagedPath), false)
}

// 5c) 暂存 rename 失败：旧 jpg 保持可见，不产生新图/暂存文件
{
  const w = await fresh('stage-fail-rename')
  const legacyJpgA = Buffer.from('current-jpg-E')
  const legacyJpgB = Buffer.from('older-backup-jpg-F')
  const stagedPath = w.jpg + '.bak.replaced.tmp'
  await write(w.jpg, legacyJpgA)
  await write(w.jpgBak, legacyJpgB)
  const code = await withPatched('rename', async() => { throw errno('EPERM', 'operation not permitted') },
    () => errCode(() => coverFile.applyCoverImage(w.audio, makePng(600, 600, 12))))
  check('暂存 rename 失败 -> no_permission', code, 'no_permission')
  check('暂存失败后旧 jpg 仍在且内容不变', await read(w.jpg), legacyJpgA)
  check('暂存失败后旧 jpg.bak 保持不动', await read(w.jpgBak), legacyJpgB)
  check('暂存失败后不残留新 png', await exists(w.png), false)
  check('暂存失败后不残留 .bak.replaced.tmp', await exists(stagedPath), false)
}

// ---------- 6) png -> jpg 方向 ----------
console.log('\n== 跨扩展名：已有 png + 新写 jpg（无 png.bak）==')
{
  const w = await fresh('png2jpg')
  const legacyPng = Buffer.from('legacy-png')
  await write(w.png, legacyPng)
  const jpeg = makeJpeg(500, 500, 11)
  const res = await coverFile.applyCoverImage(w.audio, jpeg)
  check('写入 .jpg', res, { imagePath: w.jpg, format: 'jpg', backupCreated: true })
  check('旧 png -> png.bak', await read(w.pngBak), legacyPng)
  check('旧 png 不可见', await exists(w.png), false)
  check('新 jpg 可见', await read(w.jpg), jpeg)
  check('回退删除 jpg 并恢复 png', await coverFile.rollbackCover(w.audio), true)
  check('回退后 jpg 消失', await exists(w.jpg), false)
  check('回退后 png 恢复', await read(w.png), legacyPng)
  check('回退后 png.bak 消失', await exists(w.pngBak), false)
}

// ---------- 7) 失败恢复 ----------

console.log('\n== 失败恢复（注入 fs 故障）==')
{
  const w = await fresh('fail-write-jpg')
  const original = Buffer.from('keep-me-jpg')
  await write(w.jpg, original)
  const code = await withPatched('writeFile', async() => { throw errno('ENOSPC', 'no space left on device') },
    () => errCode(() => coverFile.applyCoverImage(w.audio, makeJpeg(500, 500, 12))))
  check('写入失败 -> disk_full', code, 'disk_full')
  check('失败后原 jpg 恢复', await read(w.jpg), original)
  check('失败后不残留 .bak', await exists(w.jpgBak), false)
  check('失败后不残留 .tmp', await exists(w.jpg + '.tmp'), false)
}
{
  const w = await fresh('fail-write-jpg2png')
  const original = Buffer.from('keep-me-jpg-for-png')
  await write(w.jpg, original)
  const code = await withPatched('writeFile', async() => { throw errno('ENOSPC', 'no space left on device') },
    () => errCode(() => coverFile.applyCoverImage(w.audio, makePng(600, 600, 13))))
  check('跨扩展名写入失败 -> disk_full', code, 'disk_full')
  check('失败后旧 jpg 从备份恢复', await read(w.jpg), original)
  check('失败后不残留 png', await exists(w.png), false)
  check('失败后不残留 png.tmp', await exists(w.png + '.tmp'), false)
}
{
  const w = await fresh('fail-backup-rename')
  const original = Buffer.from('current-jpg-rename')
  await write(w.jpg, original)
  const code = await withPatched('rename', async() => { throw errno('EPERM', 'operation not permitted') },
    () => errCode(() => coverFile.applyCoverImage(w.audio, makeJpeg(500, 500, 14))))
  check('备份 rename 失败 -> no_permission', code, 'no_permission')
  check('备份失败后原 jpg 未丢', await read(w.jpg), original)
  check('备份失败后不残留 .bak', await exists(w.jpgBak), false)
}
{
  const w = await fresh('fail-rollback')
  const original = Buffer.from('original-for-rollback')
  await write(w.jpg, original)
  const newJpg = makeJpeg(600, 600, 15)
  await coverFile.applyCoverImage(w.audio, newJpg)
  const currentBefore = await fileSha(w.jpg)
  const code = await withPatched('rename', async() => { throw errno('EPERM', 'operation not permitted') },
    () => errCode(() => coverFile.rollbackCover(w.audio)))
  check('回退 rename 失败 -> no_permission', code, 'no_permission')
  check('回退失败时当前图未丢', await fileSha(w.jpg), currentBefore)
  check('回退失败时备份保留', await exists(w.jpgBak), true)
  check('回退失败不残留 .rollback.tmp', await exists(w.jpg + '.rollback.tmp'), false)
  check('回退可重试成功', await coverFile.rollbackCover(w.audio), true)
  check('重试回退恢复原图', await read(w.jpg), original)
  check('重试回退后 .bak 消失', await exists(w.jpgBak), false)
}

// ---------- 8) 只有 .bak（当前图缺失）时的状态与回退 ----------
console.log('\n== 只有 .bak 的恢复 ==')
{
  const w = await fresh('bak-only')
  const original = Buffer.from('only-backup')
  await write(w.jpgBak, original)
  const state = await coverFile.getCoverState(w.audio)
  check('只有 .bak：imageExists=false, backupExists=true', { imageExists: state.imageExists, backupExists: state.backupExists }, { imageExists: false, backupExists: true })
  check('无当前图时回退成功', await coverFile.rollbackCover(w.audio), true)
  check('回退后恢复为当前 jpg', await read(w.jpg), original)
  check('回退后 .bak 消失', await exists(w.jpgBak), false)
  check('无备份时回退返回 false', await coverFile.rollbackCover(w.audio), false)
}

// ---------- 9) 非法输入 ----------
console.log('\n== 非法输入 ==')
{
  const w = await fresh('invalid')
  check('不存在的音频路径 -> invalid_file', await errCode(() => coverFile.applyCoverImage(path.join(w.dir, 'nope.mp3'), makeJpeg(500, 500))), 'invalid_file')
  check('.lrc 路径 -> invalid_file', await errCode(() => coverFile.applyCoverImage(path.join(w.dir, 'x.lrc'), makeJpeg(500, 500))), 'invalid_file')
  check('相对路径 -> invalid_file', await errCode(() => coverFile.applyCoverImage('Artist - Song.flac', makeJpeg(500, 500))), 'invalid_file')
  check('像素过小图片拒绝写入', await errCode(() => coverFile.applyCoverImage(w.audio, makeJpeg(100, 100))), 'image_invalid')
  const state = await coverFile.getCoverState(path.join(w.dir, 'missing.mp3'))
  check('无效路径状态为空', state, { imageExists: false, backupExists: false })
}

// ---------- 10) 音频文件全程不变 ----------
console.log('\n== 音频文件保护 ==')
{
  const all = await fs.readdir(BASE)
  let changed = 0
  for (const name of all) {
    const dir = path.join(BASE, name)
    const audio = path.join(dir, 'Artist - Song.flac')
    if (!await exists(audio)) continue
    const content = await fs.readFile(audio, 'utf8')
    if (!content.startsWith('fake-audio-')) changed++
  }
  check('所有场景中音频文件内容未被覆盖', changed, 0)
  ok('封面模块只写同名 .jpg/.png/.tmp/.bak（源码写盘目标见走查）')
}

await fs.rm(BASE, { recursive: true, force: true })
console.log(`\nA4 result: ${failed} failure(s), ${issues} design deviation(s)`)
process.exit(failed || issues ? 1 : 0)
