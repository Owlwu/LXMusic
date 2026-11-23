/**
 * Phase 6 同步 sidecar v2 独立验收探针（Lead）
 *
 * 运行：node docs/qa/tests/sync-sidecar-probe.mjs
 *
 * 用桌面真实 diff.ts + localFs.ts（复制到临时目录）模拟两端目录，验证：
 * 1. 只改歌词/封面不产生同步项；
 * 2. 新增歌曲时，歌词+封面只在 target 没有时搭车过去；
 * 3. 冲突更新时 target 已有歌词/封面不被覆盖；缺失的那类才补；
 * 4. 旧对端（无 coverSupport）不传/不删封面；
 * 5. 删除歌曲时连带删除该侧歌词+封面。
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
const sourceRoot = path.join(repoRoot, 'src/main/modules/sync/musicFile')
const moduleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-sync-sidecar-probe-'))
for (const name of ['diff.ts']) {
  fs.copyFileSync(path.join(sourceRoot, name), path.join(moduleDir, name))
}
const localFsCode = fs.readFileSync(path.join(sourceRoot, 'localFs.ts'), 'utf8')
  .replace("from './diff'", "from './diff.ts'")
  .replace("from './logger'", "from './logger.ts'")
fs.writeFileSync(path.join(moduleDir, 'localFs.ts'), localFsCode, 'utf8')
fs.writeFileSync(path.join(moduleDir, 'logger.ts'), [
  'const noop = () => {}',
  'export default { info: noop, warn: noop, err: noop, fatal: noop }',
  '',
].join('\n'))
const load = async(name) => import(pathToFileURL(path.join(moduleDir, name)).href)
const diff = await load('diff.ts')
const localFs = await load('localFs.ts')

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-sync-sidecar-roots-'))
const rootA = path.join(workspace, 'pc')
const rootB = path.join(workspace, 'phone')

const write = (root, rel, size, fill) => {
  const abs = path.join(root, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const buf = Buffer.alloc(size)
  for (let i = 0; i < size; i++) buf[i] = (fill + i) % 251
  fs.writeFileSync(abs, buf)
}
const readText = (root, rel) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8')
const exists = (root, rel) => fs.existsSync(path.join(root, ...rel.split('/')))
const scan = (root) => localFs.scanIndex(root, [])
const planAll = (plan) => Object.values(plan).flat()

const transfer = async(sourceRoot, targetRoot, action) => {
  for (const target of diff.getActionTargets(action)) {
    let offset = 0
    for (;;) {
      const chunk = await localFs.readFileChunk(sourceRoot, target, offset, diff.MUSIC_FILE_CHUNK_SIZE)
      await localFs.writeFileChunk(targetRoot, target, offset, chunk.data, chunk.eof)
      offset += Buffer.from(chunk.data, 'base64').length
      if (chunk.eof || !chunk.data.length) break
    }
  }
}

console.log('\n== 准备两端目录 ==')
write(rootA, 'add.flac', 5000, 1)
write(rootA, 'add.lrc', 100, 2)
write(rootA, 'add.jpg', 2000, 3)

write(rootA, 'upd.flac', 5000, 4)
write(rootA, 'upd.lrc', 50, 5)
write(rootA, 'upd.png', 1500, 6)
write(rootB, 'upd.flac', 6000, 7)
write(rootB, 'upd.lrc', 60, 8)
write(rootB, 'upd.jpg', 1600, 9)

write(rootA, 'mix.flac', 5000, 10)
write(rootA, 'mix.lrc', 70, 11)
write(rootA, 'mix.png', 1700, 12)
write(rootB, 'mix.flac', 6000, 13)
write(rootB, 'mix.jpg', 1800, 14)

write(rootA, 'same.flac', 5000, 15)
write(rootA, 'same.lrc', 20, 16)
write(rootA, 'same.jpg', 500, 17)
write(rootB, 'same.flac', 5000, 15)
write(rootB, 'same.lrc', 30, 18)
write(rootB, 'same.jpg', 600, 19)

write(rootA, 'del.flac', 5000, 20)
write(rootA, 'del.lrc', 40, 21)
write(rootA, 'del.png', 900, 22)
write(rootB, 'del.flac', 5000, 20)
write(rootB, 'del.lrc', 40, 21)
write(rootB, 'del.png', 900, 22)

const indexA = await scan(rootA)
const indexB = await scan(rootB)
check('A 扫描 coverSupport', indexA.coverSupport, true)
check('B 扫描 coverSupport', indexB.coverSupport, true)

console.log('\n== 1. 只改歌词/封面：不产生同步项 ==')
const sidecarOnlyPlan = diff.buildPlan(indexA, indexB, ['same.flac'])
check('same.flac 仅歌词/封面不同 -> 无项', planAll(sidecarOnlyPlan).some(item => item.path === 'same.flac'), false)
check('same 歌词/封面在索引里可见', [
  indexA.files.find(f => f.path === 'same.flac').lyric.size,
  indexA.files.find(f => f.path === 'same.flac').cover.format,
  indexB.files.find(f => f.path === 'same.flac').lyric.size,
  indexB.files.find(f => f.path === 'same.flac').cover.format,
], [20, 'jpg', 30, 'jpg'])

console.log('\n== 2. 新增歌曲：target 没有才搭车 ==')
const addPlan = diff.buildPlan(indexA, indexB, [])
const addItem = addPlan.localAdded.find(item => item.path === 'add.flac')
check('add 项 uploadSidecars', addItem.uploadSidecars, [
  { path: 'add.lrc', size: 100, kind: 'lyric' },
  { path: 'add.jpg', size: 2000, kind: 'cover' },
])
const addAction = diff.buildActions(addPlan, { 'localAdded:add.flac': true }, {}).find(a => a.path === 'add.flac')
await transfer(rootA, rootB, addAction)
check('新增后对端音频/歌词/封面齐全', [exists(rootB, 'add.flac'), exists(rootB, 'add.lrc'), exists(rootB, 'add.jpg')], [true, true, true])
check('新增后歌词内容一致', readText(rootB, 'add.lrc'), readText(rootA, 'add.lrc'))
check('新增后封面字节一致', fs.readFileSync(path.join(rootB, 'add.jpg')).equals(fs.readFileSync(path.join(rootA, 'add.jpg'))), true)

console.log('\n== 3. 冲突更新：target 已有歌词+封面 -> 不覆盖 ==')
const beforeUpdLyric = readText(rootB, 'upd.lrc')
const beforeUpdCover = fs.readFileSync(path.join(rootB, 'upd.jpg'))
const updPlan = diff.buildPlan(indexA, indexB, [])
const updItem = updPlan.conflict.find(item => item.path === 'upd.flac')
check('upd 项 push/download sidecars 都为空', [updItem.uploadSidecars, updItem.downloadSidecars], [[], []])
const updAction = diff.buildActions(updPlan, { 'conflict:upd.flac': true }, { 'conflict:upd.flac': 'push' })[0]
await transfer(rootA, rootB, updAction)
check('push 后对端歌词保持原样', readText(rootB, 'upd.lrc'), beforeUpdLyric)
check('push 后对端封面保持原样', fs.readFileSync(path.join(rootB, 'upd.jpg')).equals(beforeUpdCover), true)
check('push 后对端音频已更新为本地', fs.readFileSync(path.join(rootB, 'upd.flac')).equals(fs.readFileSync(path.join(rootA, 'upd.flac'))), true)

console.log('\n== 4. 冲突更新：target 只缺歌词 -> 只补歌词，封面不动 ==')
const beforeMixCover = fs.readFileSync(path.join(rootB, 'mix.jpg'))
const mixPlan = diff.buildPlan(indexA, indexB, [])
const mixItem = mixPlan.conflict.find(item => item.path === 'mix.flac')
check('mix 项 uploadSidecars 只有歌词', mixItem.uploadSidecars, [{ path: 'mix.lrc', size: 70, kind: 'lyric' }])
const mixAction = diff.buildActions(mixPlan, { 'conflict:mix.flac': true }, { 'conflict:mix.flac': 'push' })[0]
await transfer(rootA, rootB, mixAction)
check('补到对端歌词', [exists(rootB, 'mix.lrc'), readText(rootB, 'mix.lrc')], [true, readText(rootA, 'mix.lrc')])
check('对端已有封面不被覆盖', fs.readFileSync(path.join(rootB, 'mix.jpg')).equals(beforeMixCover), true)

console.log('\n== 5. 旧对端（无 coverSupport）：封面不传/不删 ==')
// 重新制造一个冲突样本：B 的 mix 音频改回不同大小，并删掉上一步补过来的歌词
write(rootB, 'mix.flac', 6000, 99)
fs.rmSync(path.join(rootB, 'mix.lrc'))
const oldBAfter = { ...(await scan(rootB)), coverSupport: undefined }
const oldPlan2 = diff.buildPlan(indexA, oldBAfter, [])
const oldMix = oldPlan2.conflict.find(item => item.path === 'mix.flac')
check('旧对端 uploadSidecars 无封面', oldMix.uploadSidecars.map(s => s.kind), ['lyric'])
const oldDelPlan = diff.buildPlan(
  { ...indexA, files: indexA.files.filter(f => f.path !== 'del.flac') },
  oldBAfter,
  ['del.flac'],
)
check('旧对端删除场景 remoteSidecars 无封面', oldDelPlan.localDeleted.find(item => item.path === 'del.flac').remoteSidecars.map(s => s.kind), ['lyric'])

console.log('\n== 6. 删除歌曲：连带删除该侧歌词+封面 ==')
const delA = await scan(rootA)
const delB = await scan(rootB)
const delLocalPlan = diff.buildPlan(delA, { ...delB, files: delB.files.filter(f => f.path !== 'del.flac') }, ['del.flac'])
const delLocalItem = delLocalPlan.remoteDeleted.find(item => item.path === 'del.flac')
check('remoteDeleted localSidecars 含歌词+封面', delLocalItem.localSidecars.map(s => s.kind), ['lyric', 'cover'])
for (const target of diff.getActionTargets(diff.buildActions(delLocalPlan, { 'remoteDeleted:del.flac': true }, {})[0])) {
  await localFs.deleteFile(rootA, target)
}
check('本地删除后歌词/封面都没了', [exists(rootA, 'del.flac'), exists(rootA, 'del.lrc'), exists(rootA, 'del.png')], [false, false, false])

const delRemotePlan = diff.buildPlan({ ...delA, files: delA.files.filter(f => f.path !== 'del.flac') }, delB, ['del.flac'])
const delRemoteItem = delRemotePlan.localDeleted.find(item => item.path === 'del.flac')
check('localDeleted remoteSidecars 含歌词+封面', delRemoteItem.remoteSidecars.map(s => s.kind), ['lyric', 'cover'])
for (const target of diff.getActionTargets(diff.buildActions(delRemotePlan, { 'localDeleted:del.flac': true }, {})[0])) {
  await localFs.deleteFile(rootB, target)
}
check('远端删除后歌词/封面都没了', [exists(rootB, 'del.flac'), exists(rootB, 'del.lrc'), exists(rootB, 'del.png')], [false, false, false])

fs.rmSync(workspace, { recursive: true, force: true })
fs.rmSync(moduleDir, { recursive: true, force: true })

console.log(`\nprobe result: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
