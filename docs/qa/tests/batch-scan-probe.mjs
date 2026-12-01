/**
 * Phase 6 独立验收探针（Lead）：桌面端「一键补全」的检测 + 写盘链路真实文件验证。
 *
 * 运行：node docs/qa/tests/batch-scan-probe.mjs
 *
 * 做法：把 src/common/utils/mediaMatch/fileState.ts、src/main/modules/mediaMatch/lrcFile.ts、
 * src/main/modules/coverMatch/coverFile.ts 复制到临时目录（三者相对导入可忽略），
 * 用 Node 原生类型擦除直接跑，验证：
 * 1. localmusic 真实样本的 hasSidecarLyric / hasEmbeddedCover 与预期一致；
 * 2. 0 字节 .lrc/.jpg 按缺失、非空 .LRC/.png 按已有、坏路径按 fileExists=false；
 * 3. applyLrc 写入后再次检测 -> hasSidecarLyric=true，且内容正确、无覆盖既有文件；
 * 4. applyCoverImage 用真实 PNG 写入后再次检测 -> hasSidecarCover=true，音频字节未变。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

let passed = 0
let failed = 0
const check = (name, actual, expected) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FAIL ${name}\n       actual   = ${a}\n       expected = ${b}`)
  }
}

const repoRoot = fileURLToPath(new URL('../../../lx-music-desktop/', import.meta.url))
const sourceRoot = path.join(repoRoot, 'src')
const moduleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-batch-probe-'))
const copies = [
  ['common/utils/mediaMatch/fileState.ts', 'fileState.ts'],
  ['main/modules/mediaMatch/lrcFile.ts', 'lrcFile.ts'],
  ['main/modules/coverMatch/coverFile.ts', 'coverFile.ts'],
]
for (const [rel, name] of copies) {
  fs.copyFileSync(path.join(sourceRoot, rel), path.join(moduleDir, name))
}
const load = async(name) => import(pathToFileURL(path.join(moduleDir, name)).href)
const fileState = await load('fileState.ts')
const lrcFile = await load('lrcFile.ts')
const coverFile = await load('coverFile.ts')

const localMusicRoot = path.resolve(repoRoot, '../localmusic')
const walkAudio = (dir) => {
  const result = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...walkAudio(full))
    else if (/\.(mp3|flac|ogg|oga|wav|m4a)$/i.test(entry.name)) result.push(full)
  }
  return result
}

console.log('\n== 1. localmusic 真实样本检测 ==')
const audioFiles = walkAudio(localMusicRoot)
check('样本音频数量 > 0', audioFiles.length > 0, true)
const starFile = audioFiles.find(file => file.includes('星辰恋曲的白色永恒') && file.endsWith('.ogg'))
check('找到星辰恋曲样本', !!starFile, true)
const starState = await fileState.getFileState(starFile, { parseAudioMetadata: async() => null })
check('星辰恋曲 hasSidecarLyric', starState.hasSidecarLyric, true)
check('星辰恋曲 hasSidecarCover', starState.hasSidecarCover, false)
check('星辰恋曲 missingLyric=false', fileState.getMissingFlags(starState).missingLyric, false)
check('星辰恋曲 missingCover=true', fileState.getMissingFlags(starState).missingCover, true)

const flacFile = audioFiles.find(file => file.includes('小岩井ことり') && file.endsWith('.flac'))
const { parseFile } = await import(pathToFileURL(path.join(repoRoot, 'node_modules/music-metadata/lib/index.js')).href)
const flacState = await fileState.getFileState(flacFile, { parseAudioMetadata: parseFile })
check('真实 FLAC hasEmbeddedCover', flacState.hasEmbeddedCover, true)
check('真实 FLAC missingCover=false', fileState.getMissingFlags(flacState).missingCover, false)

console.log('\n== 2. 边界文件判定 ==')
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-batch-probe-edge-'))
const audioPath = path.join(workDir, 'Artist - Song.flac')
fs.copyFileSync(flacFile, audioPath)
const beforeAudio = fs.readFileSync(audioPath)
const stem = path.join(workDir, 'Artist - Song')

let state = await fileState.getFileState(audioPath, { parseAudioMetadata: parseFile })
check('仅音频时缺歌词', state.hasSidecarLyric, false)
check('仅音频时缺封面?（样本有内嵌封面）', state.hasEmbeddedCover, true)

fs.writeFileSync(stem + '.lrc', '')
check('0 字节 .lrc 仍按缺失', (await fileState.getFileState(audioPath)).hasSidecarLyric, false)
fs.writeFileSync(stem + '.lrc', '[00:00.000]hello')
check('非空 .lrc 判为已有', (await fileState.getFileState(audioPath)).hasSidecarLyric, true)
fs.unlinkSync(stem + '.lrc')
fs.writeFileSync(stem + '.LRC', '[00:00.000]hello')
check('非空 .LRC 判为已有', (await fileState.getFileState(audioPath)).hasSidecarLyric, true)
fs.unlinkSync(stem + '.LRC')
fs.writeFileSync(stem + '.krc', 'krc')
check('.krc 判为已有（桌面链路支持）', (await fileState.getFileState(audioPath)).hasSidecarLyric, true)
fs.unlinkSync(stem + '.krc')

fs.writeFileSync(stem + '.jpg', '')
check('0 字节 .jpg 仍按缺失', (await fileState.getFileState(audioPath)).hasSidecarCover, false)
fs.writeFileSync(stem + '.jpg', 'not-a-real-jpg')
check('非空 .jpg 判为已有（存在性口径）', (await fileState.getFileState(audioPath)).hasSidecarCover, true)
fs.unlinkSync(stem + '.jpg')

const missingAudio = path.join(workDir, 'missing.mp3')
check('不存在的音频 fileExists=false', (await fileState.getFileState(missingAudio)).fileExists, false)
check('相对路径 fileExists=false', (await fileState.getFileState('relative.mp3')).fileExists, false)

console.log('\n== 3. applyLrc 真实写盘 -> 再检测 ==')
const audioForLrc = path.join(workDir, 'For Lrc.flac')
fs.copyFileSync(flacFile, audioForLrc)
const lrcState0 = await fileState.getFileState(audioForLrc)
check('写前无独立歌词', fileState.getMissingFlags(lrcState0).missingLyric, true)
const lrcResult = await lrcFile.applyLrc(audioForLrc, '[00:01.000]line one\n[00:02.000]line two')
check('applyLrc 返回 .lrc 路径', lrcResult.lrcPath, path.join(workDir, 'For Lrc.lrc'))
check('applyLrc 未创建备份（原无 .lrc）', lrcResult.backupCreated, false)
check('.lrc 内容正确', fs.readFileSync(lrcResult.lrcPath, 'utf8'), '[00:01.000]line one\n[00:02.000]line two')
const lrcState1 = await fileState.getFileState(audioForLrc)
check('写后检测到独立歌词', lrcState1.hasSidecarLyric, true)
check('写后 missingLyric=false', fileState.getMissingFlags(lrcState1).missingLyric, false)
check('写音频后音频字节未变', fs.readFileSync(audioForLrc).equals(beforeAudio), true)

console.log('\n== 4. applyCoverImage 真实写盘 -> 再检测 ==')
const pngData = fs.readFileSync(path.join(repoRoot, 'doc/images/app.png'))
const audioForCover = path.join(workDir, 'For Cover.flac')
fs.copyFileSync(flacFile, audioForCover)
const coverState0 = await fileState.getFileState(audioForCover)
check('写前无独立封面（有内嵌）', coverState0.hasSidecarCover, false)
const coverResult = await coverFile.applyCoverImage(audioForCover, pngData)
check('applyCoverImage 写入 .png', coverResult.imagePath, path.join(workDir, 'For Cover.png'))
check('封面文件存在且体积一致', fs.statSync(coverResult.imagePath).size, pngData.length)
const coverState1 = await fileState.getFileState(audioForCover)
check('写后检测到独立封面', coverState1.hasSidecarCover, true)
check('写后 missingCover=false', fileState.getMissingFlags(coverState1).missingCover, false)
check('写封面后音频字节未变', fs.readFileSync(audioForCover).equals(beforeAudio), true)

// 清理临时目录（只删本次创建的临时目录）
fs.rmSync(workDir, { recursive: true, force: true })
fs.rmSync(moduleDir, { recursive: true, force: true })

console.log(`\nprobe result: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
