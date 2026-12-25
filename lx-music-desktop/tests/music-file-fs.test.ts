/**
 * 本地音乐文件同步：文件系统层 + 传输流程集成测试
 *
 * 在临时目录里模拟 PC（A）与 Android（B）两端，直接用真实的扫描/分片读写/删除实现，
 * 走一遍「扫描 → 分类 → 勾选 → 传输 → 更新基线」的完整流程。
 *
 * 运行：node tests/music-file-fs.test.ts
 */
import ts from 'typescript'
import { transferFile } from '../src/main/modules/sync/musicFile/transfer.ts'
import * as repairChecks from '../src/main/modules/sync/musicFile/repairChecks.ts'
import * as executor from '../src/main/modules/sync/musicFile/executor.ts'
import { createHash } from 'node:crypto'
import { checkRepairs, checkSelection, transferChecked } from '../src/main/modules/sync/musicFile/repairChecks.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let failed = 0
let passed = 0

const check = (name: string, actual: unknown, expected: unknown) => {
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

const checkThrows = async(name: string, fn: () => Promise<unknown>) => {
  try {
    await fn()
    failed++
    console.log(`  FAIL ${name} (no throw)`)
  } catch {
    passed++
    console.log(`  ok   ${name}`)
  }
}

const diffSource = new URL('../../packages/sync-core/diff.ts', import.meta.url)
const localFsSource = new URL('../src/main/modules/sync/musicFile/localFs.ts', import.meta.url)

/** 把被测模块复制到临时目录，仅把无扩展名的相对导入补成 `.ts` 以便 node 直接运行 */
const stageModules = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-music-file-sync-'))
  fs.copyFileSync(diffSource, path.join(dir, 'diff.ts'))
  fs.copyFileSync(new URL('receiver.ts', diffSource), path.join(dir, 'receiver.ts'))
  const localFsCode = fs.readFileSync(localFsSource, 'utf-8')
    .replace(/from '[^']+sync-core\/receiver'/, "from './receiver.ts'")
    .replace("from './diff'", "from './diff.ts'")
    .replace("from './logger'", "from './logger.ts'")
  fs.writeFileSync(path.join(dir, 'localFs.ts'), localFsCode)
  // logger 依赖应用内的日志模块，测试里用等价的空实现替代
  fs.writeFileSync(path.join(dir, 'logger.ts'), [
    'const noop = () => {}',
    'export default { info: noop, warn: noop, err: noop, fatal: noop }',
    '',
  ].join('\n'))
  return dir
}

const moduleDir = stageModules()
const localFs = await import(pathToFileURL(path.join(moduleDir, 'localFs.ts')).href)
const diff = await import(pathToFileURL(path.join(moduleDir, 'diff.ts')).href)

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-music-file-sync-roots-'))
const rootA = path.join(workspace, 'pc')
const rootB = path.join(workspace, 'android')

const writeFile = (root: string, relPath: string, size: number, fill = 0) => {
  const abs = path.join(root, ...relPath.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  // 用可预测的内容填满，便于校验传输结果
  const buffer = Buffer.alloc(size)
  for (let i = 0; i < size; i++) buffer[i] = (fill + i) % 251
  fs.writeFileSync(abs, buffer)
}

console.log('\n== 准备两端测试目录 ==')
// PC 端：两首歌（其中一首带歌词+封面）、一首深层子目录里的歌、一个非音频文件
writeFile(rootA, '歌手A/alpha.flac', 500_000, 1)
writeFile(rootA, '歌手A/alpha.lrc', 120, 2)
writeFile(rootA, '歌手A/alpha.jpg', 1200, 6)
writeFile(rootA, '歌手A/beta.flac', 40_000, 3)
writeFile(rootA, 'Yunomi/专辑/ghost.ogg', 30_000, 4)
writeFile(rootA, 'notes.txt', 10, 9)

// Android 端：只同步过去了一部分（alpha 一致），另有本地独有
writeFile(rootB, '歌手A/alpha.flac', 500_000, 1)
writeFile(rootB, '歌手A/alpha.lrc', 120, 2)
// 同为 alpha 封面但格式不同：两端都视为「已有封面」，不互相覆盖
writeFile(rootB, '歌手A/alpha.png', 1300, 8)
writeFile(rootB, 'Yunomi/专辑/ghost.ogg', 30_000, 4)
// 大于分片大小，用于验证分片传输
writeFile(rootB, '歌手B/android-only.mp3', 460_000, 5)
writeFile(rootB, '歌手A/beta.flac', 51_200, 7) // 同名但大小不同 → 冲突

const scopeAll: string[] = []
const indexA = await localFs.scanIndex(rootA, scopeAll)
const indexB = await localFs.scanIndex(rootB, scopeAll)

console.log('\n== 扫描结果 ==')
check('PC 索引只含音频', indexA.files.map((f: any) => f.path), ['Yunomi/专辑/ghost.ogg', '歌手A/alpha.flac', '歌手A/beta.flac'])
check('PC 歌词被正确挂载', indexA.files.find((f: any) => f.path === '歌手A/alpha.flac').lyric.size, 120)
const alphaCoverA = indexA.files.find((f: any) => f.path === '歌手A/alpha.flac').cover
check('PC 封面被正确挂载（jpg）', { format: alphaCoverA?.format, size: alphaCoverA?.size }, { format: 'jpg', size: 1200 })
check('PC 无歌词的歌曲为 null', indexA.files.find((f: any) => f.path === '歌手A/beta.flac').lyric, null)
check('PC 无封面的歌曲为 null', indexA.files.find((f: any) => f.path === '歌手A/beta.flac').cover, null)
check('PC 扫描器声明 coverSupport', indexA.coverSupport, true)
check('PC 文件夹列表含所有层级', indexA.folders, ['Yunomi', 'Yunomi/专辑', '歌手A'])
check('Android 索引', indexB.files.map((f: any) => f.path), ['Yunomi/专辑/ghost.ogg', '歌手A/alpha.flac', '歌手A/beta.flac', '歌手B/android-only.mp3'])
check('Android 同一首歌的 png 封面也被挂载', indexB.files.find((f: any) => f.path === '歌手A/alpha.flac').cover?.format, 'png')

console.log('\n== scope 精确到文件夹 ==')
const indexScopedA = await localFs.scanIndex(rootA, ['Yunomi/专辑'])
check('只扫描选中的深层文件夹', indexScopedA.files.map((f: any) => f.path), ['Yunomi/专辑/ghost.ogg'])
const indexScopedA2 = await localFs.scanIndex(rootA, ['歌手A'])
check('不含未勾选的文件夹', indexScopedA2.files.map((f: any) => f.path), ['歌手A/alpha.flac', '歌手A/beta.flac'])
const indexScopedA3 = await localFs.scanIndex(rootA, ['Yunomi'])
check('勾选父文件夹包含子文件夹', indexScopedA3.files.map((f: any) => f.path), ['Yunomi/专辑/ghost.ogg'])
check('文件夹树统计', (await localFs.scanFolderTree(rootA)).map((n: any) => [n.path, n.audioCount, n.totalCount]), [['歌手A', 2, 2], ['Yunomi', 0, 1]])

console.log('\n== 变更分类（基线：上次同步只有 alpha） ==')
const baseline = ['歌手A/alpha.flac']
const plan = diff.buildPlan(indexA, indexB, baseline)
const paths = (group: string) => plan[group].map((i: any) => i.path)
check('两端一致的 alpha 不出现', paths('conflict').includes('歌手A/alpha.flac') || paths('localAdded').includes('歌手A/alpha.flac'), false)
check('beta 两端都有但大小不同 → 只算冲突，不重复算新增', [paths('localAdded'), paths('conflict')], [[], ['歌手A/beta.flac']])
check('远端新增 android-only', paths('remoteAdded'), ['歌手B/android-only.mp3'])
check('远端删除（基线有、远端没有、本地有）', paths('remoteDeleted'), [])
check('本地删除（基线有、本地没有、远端有）', paths('localDeleted'), [])

console.log('\n== 走一遍完整传输（含歌词伴生、分片） ==')
const selected = {
  checked: {
    'remoteAdded:歌手B/android-only.mp3': true,
    'conflict:歌手A/beta.flac': true,
  } as Record<string, boolean>,
  direction: {} as Record<string, 'push' | 'pull'>,
}
const actions = diff.buildActions(plan, selected.checked, selected.direction)
check('生成的动作', actions, [
  { kind: 'download', path: '歌手B/android-only.mp3', size: 460_000, sidecars: [] },
  { kind: 'download', path: '歌手A/beta.flac', size: 51_200, sidecars: [] },
])

// 以 localFs 作为「对端」，模拟协议中的 read_file / write_file / delete_file
const peer = {
  async read_file(root: string, relPath: string, offset: number, size: number) {
    return localFs.readFileChunk(root, relPath, offset, size)
  },
  async write_file(root: string, relPath: string, offset: number, data: string, isLast: boolean) {
    return localFs.writeFileChunk(root, relPath, offset, data, isLast)
  },
  async delete_file(root: string, relPath: string, withLyric: boolean) {
    return localFs.deleteFileWithLyric(root, relPath, withLyric)
  },
}

const CHUNK = diff.MUSIC_FILE_CHUNK_SIZE
let chunkCount = 0
const runAction = async(action: any) => {
  const targets = diff.getActionTargets(action)
  for (const target of targets) {
    if (action.kind === 'download') {
      let offset = 0
      for (;;) {
        const chunk = await peer.read_file(rootB, target, offset, CHUNK)
        chunkCount++
        await peer.write_file(rootA, target, offset, chunk.data, chunk.eof)
        const size = Buffer.from(chunk.data, 'base64').length
        offset += size
        if (chunk.eof || !size) break
      }
    } else if (action.kind === 'upload') {
      let offset = 0
      for (;;) {
        const chunk = await localFs.readFileChunk(rootA, target, offset, CHUNK)
        chunkCount++
        await peer.write_file(rootB, target, offset, chunk.data, chunk.eof)
        const size = Buffer.from(chunk.data, 'base64').length
        offset += size
        if (chunk.eof || !size) break
      }
    } else if (action.kind === 'delete_local') {
      await peer.delete_file(rootA, target, false)
    } else if (action.kind === 'delete_remote') {
      await peer.delete_file(rootB, target, false)
    }
  }
}

for (const action of actions) await runAction(action)

check('大文件分片传输用了多次', chunkCount >= 4, true)
check('远端新增已下载到 PC 且内容一致', fs.readFileSync(path.join(rootA, '歌手B/android-only.mp3')).equals(fs.readFileSync(path.join(rootB, '歌手B/android-only.mp3'))), true)
check('冲突项按默认方向（远端覆盖本地）', fs.readFileSync(path.join(rootA, '歌手A/beta.flac')).equals(fs.readFileSync(path.join(rootB, '歌手A/beta.flac'))), true)
check('未勾选的本地新增没有上传到远端', fs.existsSync(path.join(rootB, '歌手A/alpha.lrc')), true)

console.log('\n== 上传与删除（含歌词+封面） ==')
writeFile(rootA, '歌手A/gamma.flac', 12_000, 11)
writeFile(rootA, '歌手A/gamma.lrc', 90, 12)
writeFile(rootA, '歌手A/gamma.png', 700, 13)
const indexA2 = await localFs.scanIndex(rootA, scopeAll)
check('PC 新增 gamma（含歌词+封面）', [
  indexA2.files.find((f: any) => f.path === '歌手A/gamma.flac').lyric.size,
  indexA2.files.find((f: any) => f.path === '歌手A/gamma.flac').cover?.format,
], [90, 'png'])

const uploadActions = diff.buildActions(
  {
    ...diff.buildPlan(indexA2, await localFs.scanIndex(rootB, scopeAll), ['歌手A/alpha.flac']),
    remoteAdded: [],
    localAdded: [{
      group: 'localAdded',
      path: '歌手A/gamma.flac',
      localSize: 12_000,
      remoteSize: null,
      localHasLyric: true,
      remoteHasLyric: false,
      localHasCover: true,
      remoteHasCover: false,
      uploadSidecars: [
        { path: '歌手A/gamma.lrc', size: 90, kind: 'lyric' },
        { path: '歌手A/gamma.png', size: 700, kind: 'cover' },
      ],
      downloadSidecars: [],
      localSidecars: [
        { path: '歌手A/gamma.lrc', size: 90, kind: 'lyric' },
        { path: '歌手A/gamma.png', size: 700, kind: 'cover' },
      ],
      remoteSidecars: [],
      defaultChecked: true,
      defaultDirection: 'push',
    }],
    remoteDeleted: [],
    localDeleted: [],
    conflict: [],
  },
  { 'localAdded:歌手A/gamma.flac': true },
  {},
)
check('上传动作带歌词+封面 sidecars', uploadActions, [{
  kind: 'upload',
  path: '歌手A/gamma.flac',
  size: 12_000,
  sidecars: [
    { path: '歌手A/gamma.lrc', size: 90, kind: 'lyric' },
    { path: '歌手A/gamma.png', size: 700, kind: 'cover' },
  ],
}])
for (const action of uploadActions) await runAction(action)
check('歌曲与歌词、封面都上传到远端', [
  fs.existsSync(path.join(rootB, '歌手A/gamma.flac')),
  fs.existsSync(path.join(rootB, '歌手A/gamma.lrc')),
  fs.existsSync(path.join(rootB, '歌手A/gamma.png')),
], [true, true, true])
check('上传内容一致', [
  fs.readFileSync(path.join(rootA, '歌手A/gamma.lrc')).equals(fs.readFileSync(path.join(rootB, '歌手A/gamma.lrc'))),
  fs.readFileSync(path.join(rootA, '歌手A/gamma.png')).equals(fs.readFileSync(path.join(rootB, '歌手A/gamma.png'))),
], [true, true])

// 删除：把上传过去的歌曲在两端都删掉，验证本地/远端删除都逐个删除伴生歌词+封面
await runAction({
  kind: 'delete_local',
  path: '歌手A/gamma.flac',
  sidecars: [
    { path: '歌手A/gamma.lrc', size: 90, kind: 'lyric' },
    { path: '歌手A/gamma.png', size: 700, kind: 'cover' },
  ],
})
await runAction({
  kind: 'delete_remote',
  path: '歌手A/gamma.flac',
  sidecars: [
    { path: '歌手A/gamma.lrc', size: 90, kind: 'lyric' },
    { path: '歌手A/gamma.png', size: 700, kind: 'cover' },
  ],
})
check('删除歌曲同时删除两端伴生歌词与封面', [
  fs.existsSync(path.join(rootA, '歌手A/gamma.flac')),
  fs.existsSync(path.join(rootA, '歌手A/gamma.lrc')),
  fs.existsSync(path.join(rootA, '歌手A/gamma.png')),
  fs.existsSync(path.join(rootB, '歌手A/gamma.flac')),
  fs.existsSync(path.join(rootB, '歌手A/gamma.lrc')),
  fs.existsSync(path.join(rootB, '歌手A/gamma.png')),
], [false, false, false, false, false, false])

console.log('\n== 基线更新后不再重复提示 ==')
const finalA = await localFs.scanIndex(rootA, scopeAll)
const finalB = await localFs.scanIndex(rootB, scopeAll)
const newBaseline = diff.buildBaseline(finalA, finalB)
check('基线为两端交集', newBaseline, ['Yunomi/专辑/ghost.ogg', '歌手A/alpha.flac', '歌手A/beta.flac', '歌手B/android-only.mp3'])
const nextPlan = diff.buildPlan(finalA, finalB, newBaseline)
check('两端一致后清单为空', Object.values(nextPlan).flat().length, 0)

console.log('\n== 同大小不同内容也能发现（内容签名） ==')
// 把 PC 端的 ghost.ogg 换成「字节数完全相同、内容不同」的一份，
// 模拟把加密/混淆过的音频原地解密（XOR 类解密前后字节数不变）的场景
writeFile(rootA, 'Yunomi/专辑/ghost.ogg', 30_000, 42)
const reScanA = await localFs.scanIndex(rootA, scopeAll)
const sigOf = (index: any, path: string) => index.files.find((f: any) => f.path === path).sig
check('两端签名确实不同', sigOf(reScanA, 'Yunomi/专辑/ghost.ogg') !== sigOf(finalB, 'Yunomi/专辑/ghost.ogg'), true)
check('同大小不同内容 → 大小一致但判为冲突', reScanA.files.find((f: any) => f.path === 'Yunomi/专辑/ghost.ogg').size === finalB.files.find((f: any) => f.path === 'Yunomi/专辑/ghost.ogg').size, true)
const contentPlan = diff.buildPlan(reScanA, finalB, newBaseline)
check('冲突清单只含该文件', contentPlan.conflict.map((i: any) => i.path), ['Yunomi/专辑/ghost.ogg'])
check('冲突被标记为 sameSize', contentPlan.conflict[0]?.sameSize, true)
check('已在基线的文件不会被跳过', contentPlan.conflict.length, 1)

console.log('\n== 特殊字符与 Unicode 路径 ==')
const specialRoot = path.join(workspace, 'special')
const album = 'Café #100% + 🎵'
const track = album + '/ぼ%23.flac'
const diskName = track.normalize('NFD')
writeFile(specialRoot, diskName, 32)
writeFile(specialRoot, album.normalize('NFD') + '/唯一！.mp3', 1)
writeFile(specialRoot, diskName.replace('.flac', '.LRC'), 10)
const scoped = await localFs.scanIndex(specialRoot, [album])
check('NFC 范围匹配 NFD 目录', scoped.files.some((f: any) => f.path === track), true)
check('范围归一去重', diff.normalizeScope([album, album.normalize('NFD')]), [album])
check('歌词扩展名大小写不影响配对', scoped.files.find((f: any) => f.path === track)?.lyric?.size, 10)
await checkThrows('半角路径不能读取全角文件', () => localFs.readFileChunk(specialRoot, album + '/唯一!.mp3', 0, 1))
await localFs.deleteFile(specialRoot, album + '/唯一!.mp3')
check('半角路径不能删除全角文件', fs.existsSync(path.join(specialRoot, album.normalize('NFD'), '唯一！.mp3')), true)
await localFs.writeFileChunk(specialRoot, track, 0, 'AQI=', false)
await localFs.writeFileChunk(specialRoot, track, 2, 'Aw==', true)
check('覆盖写入保留真实 NFD 路径', fs.readFileSync(path.join(specialRoot, diskName)).toString('hex'), '010203')
check('不创建重复等价目录', fs.readdirSync(specialRoot).length, 1)
await localFs.deleteFileWithLyric(specialRoot, track, true)
check('删除同名大写歌词', fs.existsSync(path.join(specialRoot, diskName.replace('.flac', '.LRC'))), false)
const duplicate = diff.createDiskNameResolver(['ぼ.flac', 'ほ\u3099.flac'])
await checkThrows('同一规范名对应两个文件时拒绝猜测', async() => duplicate('ぼ.flac', true))
const mixed = album.normalize('NFD') + '/新歌 %25 + #.jpg'
await localFs.writeFileChunk(specialRoot, mixed.normalize('NFC'), 0, 'YWJj', true)
check('新建封面复用原目录，百分号不解码', fs.readFileSync(path.join(specialRoot, mixed), 'utf8'), 'abc')

console.log('\n== 相对路径安全 ==')
await checkThrows('拒绝 ../ 逃逸', () => localFs.readFileChunk(rootA, '../secret.txt', 0, 100))
await checkThrows('拒绝绝对路径', () => localFs.writeFileChunk(rootA, '/tmp/x.mp3', 0, 'AAAA', true))
await checkThrows('拒绝盘符路径', () => localFs.deleteFileWithLyric(rootA, 'C:/Windows/x.mp3', false))
check('越界文件未被创建', fs.existsSync(path.join(workspace, 'secret.txt')), false)

console.log('\n== 标签修复：首尾采样相同、文件中间不同 ==')
{
  const rel = 'テスト/ぼ.flac'
  const disk = rel.normalize('NFD')
  const pc = path.join(workspace, 'digest-pc')
  const phone = path.join(workspace, 'digest-mobile')
  const key = { pairId: 'device-a', localRoot: pc, remoteRoot: phone }
  writeFile(pc, disk, 24000)
  writeFile(phone, rel, 24000)
  writeFile(pc, 'ordinary.flac', 11000)
  writeFile(phone, 'ordinary.flac', 11000)
  const src = path.join(pc, disk)
  const dst = path.join(phone, rel)
  const bytes = fs.readFileSync(src)
  const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
  const before = sha(bytes)
  bytes[12000] ^= 1
  fs.writeFileSync(src, bytes)
  const after = sha(bytes)
  const journal = { id: 'a', file: src, status: 'done', time: 100, pendingSync: true, before, after }
  const local = await localFs.scanIndex(pc, [])
  const remote = { ...await localFs.scanIndex(phone, []), repairDigestSupport: true }
  check('普通首尾取样无法发现此差异', diff.buildPlan(local, remote, []).conflict.length, 0)
  const reads: string[] = []
  const readPC = async (name: string) => localFs.flacDigest(pc, name)
  const readPhone = async (name: string) => {
    reads.push(name)
    return localFs.flacDigest(phone, name)
  }
  const audit = async(records = [journal]) => checkRepairs(key, local, remote, records, readPC, readPhone, () => false)
  const preview = await audit([journal, { ...journal, file: path.join(workspace, 'outside.flac') },
    { ...journal, file: path.join(pc, 'ordinary.flac'), status: 'aborted' }, { ...journal, time: 1, after: before }])
  check('仅对范围内已完成修复请求摘要，路径使用 NFC', reads, [rel])
  check('本地 NFD 文件完整摘要', await readPC(rel), after)
  const repairPlan = diff.buildPlan(local, remote, [], preview.results)
  check('完整摘要识别修复，建议推送但不自动勾选', repairPlan.conflict.map((item: any) =>
    [item.path, item.repairComparison, item.defaultDirection, item.defaultChecked]), [[rel, 'repair', 'push', false]])
  const actions = diff.buildActions(repairPlan, { [diff.planSelectionKey('conflict', rel)]: true }, {})
  check('手动勾选后推送', actions[0].kind, 'upload')
  checkSelection(preview, await audit(), actions)
  await checkThrows('切换设备后禁止沿用旧选择', async() => checkSelection(preview, { ...preview, key: { ...key, pairId: 'b' } }, actions))
  const unsupported = await checkRepairs(key, local, { ...remote, repairDigestSupport: undefined }, [journal],
    readPC, async() => { throw Error('不应调用旧端') }, () => false)
  const skipped = await checkRepairs(key, local, remote, [journal],
    async() => { throw Error('不应读取 PC') }, async() => { throw Error('不应读取手机') }, () => false, new Set())
  check('执行时不重复读未选中的历史修复', skipped.snapshots.size, 0)
  check('旧端回退并提示', [unsupported.unsupported, unsupported.results.size], [1, 0])
  await checkThrows('拒绝无效摘要', async() => checkRepairs(key, local, remote, [journal], readPC, async() => 'x', () => false))
  await checkThrows('中止摘要核对', async() => checkRepairs(key, local, remote, [journal], readPC, readPhone, () => true))
  await checkThrows('摘要拒绝越界', async() => readPC('../outside.flac'))
  await checkThrows('摘要拒绝非 FLAC', async() => readPC('bad.txt'))
  bytes[12001] ^= 1
  fs.writeFileSync(dst, bytes)
  const changed = await audit()
  check('对端另有编辑转为冲突', changed.results.get(rel), 'diverged')
  await checkThrows('核对后发生编辑，拒绝原选择', async() => checkSelection(preview, changed, actions))
  const push = async(fn: () => Promise<void>) => transferChecked(preview, rel, 'upload', async() => readPC(rel), async() => readPhone(rel), fn)
  let writes = 0
  await checkThrows('传输前文件变化时终止', async() => push(async() => { writes++ }))
  check('未覆盖对端后续编辑', writes, 0)
  bytes[12001] ^= 1
  bytes[12000] ^= 1
  fs.writeFileSync(dst, bytes)
  await checkThrows('目标端未写入不能记成功', async() => push(async() => {}))
  await push(async() => fs.copyFileSync(src, dst))
  const equal = await audit()
  check('摘要相同不重复提示', diff.buildPlan(local, remote, [], equal.results).conflict.length, 0)
  fs.writeFileSync(src, bytes)
  const undo = { ...journal, id: 'b', time: 101, before: after, after: before, undoOf: 'a' }
  check('撤销后对端仍为已修复版本', (await audit([journal, undo])).results.get(rel), 'undo')
  await transferChecked(await audit([journal, undo]), rel, 'download', async() => readPC(rel), async() => readPhone(rel), async() => fs.copyFileSync(dst, src))
  check('下载后完整摘要一致', await readPC(rel), after)
  const missing = { ...remote, files: [] }
  const absent = await checkRepairs(key, local, missing, [journal], readPC, readPhone, () => false)
  check('对端缺失时保留原删除判定', diff.buildPlan(local, missing, [rel], absent.results).remoteDeleted[0].path, rel)
}

// 生产发送循环 + 真实磁盘接收端，验证最后一次替换前不触碰旧文件。
{
  writeFile(rootA, 'generated.lrc', 12, 5)
  await checkThrows('保留扫描后生成的歌词', () => localFs.writeFileChunk(rootA, 'generated.lrc', 0, 'YWJj', true))
  check('已有歌词不变', fs.statSync(path.join(rootA, 'generated.lrc')).size, 12)
  await localFs.writeFileChunk(rootA, 'generated.jpg', 0, 'YWJj', false)
  writeFile(rootA, 'generated.png', 9, 6)
  await checkThrows('保留接收期间生成的另一格式封面', () => localFs.writeFileChunk(rootA, 'generated.jpg', 3, 'YWJj', true))
  check('不创建多余封面', fs.existsSync(path.join(rootA, 'generated.jpg')), false)
  const name = 'staged.flac'
  const file = path.join(rootA, name)
  const original = Buffer.alloc(4096, 1)
  const payload = Buffer.alloc(1540, 2)
  const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
  const meta = { id: 'one', root: rootA, size: payload.length }
  const chunk = payload.subarray(0, 512).toString('base64')
  const clean = () => fs.readdirSync(rootA).every(item => !item.endsWith('.part'))
  const intact = () => fs.readFileSync(file).equals(original)
  fs.writeFileSync(file, original)
  for (const offset of [0, 128, 1024]) {
    await localFs.writeFileChunk(rootA, name, 0, chunk, false, meta)
    check('首片后原文件仍完整', intact(), true)
    await checkThrows('拒绝重复、重叠或跳片 ' + offset, () => localFs.writeFileChunk(rootA, name, offset, chunk, false, meta))
    check('清理错误分片', clean() && intact(), true)
  }
  const job = {
    size: payload.length, root: rootA, chunkSize: 512, isCancelled: () => false, onBytes() {},
    read: async(offset: number, length: number) => ({
      data: payload.subarray(offset, offset + length).toString('base64'), eof: offset + length === payload.length,
    }),
    write: async(offset: number, data: string, last: boolean, info: object) =>
      localFs.writeFileChunk(rootA, name, offset, data, last, info),
  }
  let cancelled = false
  for (const [title, changes] of [
    ['源文件被修改', { sourceDigest: sha(original) }],
    ['旧目标已变化', { targetDigest: sha(payload) }],
    ['写入数据损坏', { write: async(offset, data, last, info) => job.write(offset, offset ? data : Buffer.alloc(512).toString('base64'), last, info) }],
    ['中途断线', { read: async(offset, length) => { if (offset) throw Error('offline'); return job.read(offset, length) } }],
    ['取消', { isCancelled: () => cancelled, onBytes() { cancelled = true } }],
    ['提前结束', { read: async() => ({ data: chunk, eof: true }) }],
    ['空分片', { read: async() => ({ data: '', eof: false }) }],
  ]) {
    await checkThrows(title, async() => transferFile({ ...job, ...changes }))
    check(title + '未覆盖原文件且无残留', intact() && clean(), true)
  }
  await transferFile({ ...job, targetDigest: sha(original), sourceDigest: sha(payload) })
  check('重试后完整提交', fs.readFileSync(file).equals(payload) && clean(), true)
  await transferFile({ ...job, size: 0, read: async() => ({ data: '', eof: true }) })
  check('空文件显式完成', fs.statSync(file).size, 0)
}

// 用两份真实目录跑桌面发起端、移动端 RPC 处理器及其 service，只替换 RN 文件系统和网络。
{
  const pc = fs.mkdtempSync(path.join(workspace, 'pc-'))
  const phone = fs.mkdtempSync(path.join(workspace, 'phone-'))
  const song = '专辑/测试 %.flac'
  const other = 'Android.mp3'
  writeFile(pc, song, CHUNK * 2 + 31, 3)
  writeFile(pc, '专辑/测试 %.lrc', 14, 4)
  writeFile(phone, other, CHUNK + 17, 5)
  if (process.env.LX_SYNC_SAMPLE) fs.copyFileSync(process.env.LX_SYNC_SAMPLE, path.join(pc, song))
  const load = (url: URL, imports: Record<string, unknown>) => {
    const { outputText } = ts.transpileModule(fs.readFileSync(url, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false },
    })
    const exports: any = {}
    new Function('require', 'exports', outputText)((name: string) => imports[name], exports)
    return exports
  }
  const mobile = new URL('../../lx-music-mobile/src/plugins/sync/client/modules/musicFile/', import.meta.url)
  const logger = { default: { info() {}, err() {} } }
  const remote = load(new URL('service.ts', mobile), {
    './localFs': { ...localFs, getRootPath: () => phone }, './diff': diff, './logger': logger,
  })
  const handler = load(new URL('handler.ts', mobile), { './service': remote }).default
  const socket = { moduleReadys: { musicFile: true } }
  const rpc = Object.fromEntries(Object.keys(handler).map(key => [key, async(...args: any[]) =>
    handler[key](socket, ...JSON.parse(JSON.stringify(args)))]))
  let legacy = true
  let missingOnlySupport = false
  const mockPeer = { ...rpc, musicFile_get_index: async(scope: string[]) =>
    ({ ...await rpc.musicFile_get_index(scope), stagedWriteSupport: !legacy, missingOnlySupport }) }
  const baselines: string[][] = []
  globalThis.lxDataPath = workspace
  const main = load(new URL('service.ts', localFsSource), {
    'node:path': { default: path }, '../../metadataEdit/repair.js': { createRepairStore: () => ({ history: async() => [] }) },
    '@main/modules/winMain': { sendSyncAction() {} }, './diff': diff, './logger': logger,
    './localFs': { ...localFs, getRootPath: () => pc, getScope: () => [] },
    './peer': { getPeerRef: () => ({ peer: mockPeer, pairId: 'phone' }) },
    './baseline': { loadBaselineState: async() => ({ status: 'missing' }), saveBaseline: async(_, paths) => baselines.push(paths) },
    './transfer': { transferFile }, './executor': executor, './repairChecks': repairChecks,
  })
  const selection = { checked: { ['localAdded:' + song]: true, ['remoteAdded:' + other]: true }, direction: {} }
  await main.compare()
  await checkThrows('旧端不支持暂存时上传前拒绝整批', () => main.apply(selection))
  check('未修改旧端或基线', [fs.existsSync(path.join(phone, song)), baselines.length], [false, 0])
  legacy = false
  await main.compare()
  await checkThrows('支持暂存但不保证补缺时拒绝上传伴生文件', () => main.apply(selection))
  check('拒绝上传发生在传输前', fs.existsSync(path.join(phone, song)), false)
  missingOnlySupport = true
  await main.compare()
  const result = await main.apply(selection)
  check('跨端 RPC 双向传输', [result.uploaded, result.downloaded, result.errors], [1, 1, []])
  for (const rel of [song, '专辑/测试 %.lrc', other]) {
    check('跨端逐字节比对 ' + rel, fs.readFileSync(path.join(phone, rel)).equals(fs.readFileSync(path.join(pc, rel))), true)
  }
  check('提交基线', baselines[0].length, 2)
  check('重扫没有重复操作', Object.values((await main.compare()).plan).flat().length, 0)
  const lyric = '专辑/测试 %.lrc'
  fs.unlinkSync(path.join(phone, lyric))
  const before = fs.statSync(path.join(phone, song)).ino
  const retry = (await main.compare()).plan.localAdded
  check('中断后仅列出歌词', retry.map(item => item.path), [lyric])
  const restored = await main.apply({ checked: { ['localAdded:' + lyric]: true }, direction: {} })
  check('补传成功且不替换音频', [restored.errors, fs.statSync(path.join(phone, song)).ino,
    fs.readFileSync(path.join(phone, lyric)).equals(fs.readFileSync(path.join(pc, lyric)))], [[], before, true])
  await checkThrows('拒绝在已切换的目录删除', () => rpc.musicFile_delete_file(other, false, pc))
}

fs.rmSync(workspace, { recursive: true, force: true })
fs.rmSync(moduleDir, { recursive: true, force: true })

console.log(`\n${failed ? 'FAILED' : 'PASSED'}: ${passed} passed, ${failed} failed\n`)
process.exit(failed ? 1 : 0)
