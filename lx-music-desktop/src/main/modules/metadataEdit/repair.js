import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { activeMarker, digest, patchMetadata, preserved, readFlac } from '../../../common/utils/tagScan/flac.js'

const syncDirectory = async dir => {
  if (process.platform === 'win32') return
  const handle = await fs.open(dir, 'r')
  try { await handle.sync() } finally { await handle.close() }
}

const writeNew = async(file, parts, mode = 0o600, onOpen = () => {}) => {
  const handle = await fs.open(file, 'wx', mode)
  try {
    onOpen()
    for (const bytes of parts) await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

const same = (a, b) => ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => a[key] === b[key])
const checkPath = async file => {
  if (/^[\\/]{2}/.test(file) || !path.isAbsolute(file) || !/\.flac$/i.test(file) || path.normalize(await fs.realpath(file)) !== path.normalize(file)) throw new Error('仅支持本机非链接 FLAC')
  const info = await fs.lstat(file)
  if (!info.isFile() || info.nlink !== 1 || !(info.mode & 0o222)) throw new Error('文件只读或存在链接')
  await fs.access(file, fs.constants.W_OK)
  return info
}

// 每次修复、撤销各有独立的不可变事务。提交前写入意图，提交后另存结果。
export const createRepairStore = (root, checkpoint = async() => {}) => {
  const location = (id, ext) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('无效记录 ID')
    return path.join(root, id + ext)
  }
  const temp = r => path.join(path.dirname(r.file), '.lx-repair-' + r.id + '.tmp')
  const read = async(id, ext) => JSON.parse(await fs.readFile(location(id, ext), 'utf8'))
  const save = async(id, ext, data) => {
    const target = location(id, ext)
    const staging = target + '.' + randomUUID()
    await writeNew(staging, [JSON.stringify(data)])
    await fs.rename(staging, target)
    await syncDirectory(root)
  }
  const finish = async(r, status) => {
    await save(r.id, '.result', { status, pendingSync: status === 'done', finished: Date.now() })
  }
  const history = async(recover = false) => {
    await fs.mkdir(root, { recursive: true, mode: 0o700 })
    const records = []
    for (const name of await fs.readdir(root)) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      const r = await read(id, '.json')
      if (id !== r.id) throw new Error('修复记录损坏')
      let result
      try {
        result = await read(id, '.result')
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
        result = { status: 'pending' }
        if (recover) {
          try {
            await checkPath(r.file)
            const { hash } = await readFlac(r.file)
            const status = hash === r.after ? 'done' : hash === r.before ? 'aborted' : 'conflict'
            await finish(r, status)
            result = await read(id, '.result')
            if (status !== 'conflict') await fs.unlink(temp(r)).catch(() => {})
          } catch {
            // 介质离线、权限或磁盘错误：保留待核对状态，下次重试。
          }
        }
      }
      records.push({ ...r, ...result })
    }
    const undone = new Set(records.filter(r => r.undoOf && r.status === 'done').map(r => r.undoOf))
    return records.map(r => ({ ...r, undone: undone.has(r.id) })).sort((a, b) => b.time - a.time)
  }

  const apply = async(request, canceled = () => false) => {
    await fs.mkdir(root, { recursive: true, mode: 0o700 })
    const previous = request.undoOf ? await read(request.undoOf, '.json') : null
    const file = previous ? previous.file : request.file
    if (previous && (previous.undoOf || (await read(previous.id, '.result')).status !== 'done')) throw new Error('无法撤销该记录')
    if (file !== request.file) throw new Error('撤销目标不一致')
    const initial = await checkPath(file)
    const parsed = await readFlac(file)
    if (!same(initial, parsed.info) || parsed.hash !== (previous ? previous.after : request.hash)) throw new Error('文件已变化，请重新扫描，未覆盖后续编辑')
    const r = {
      id: randomUUID(),
      time: Date.now(),
      batch: request.batch,
      file,
      ruleVersion: previous?.ruleVersion ?? request.ruleVersion,
      changes: previous?.changes ?? request.changes,
      undoOf: previous?.id,
      before: parsed.hash,
      backup: digest(parsed.metadata),
      audio: digest(parsed.audio),
    }
    let metadata
    let expected
    if (previous) {
      metadata = await fs.readFile(location(previous.id, '.bin'))
      if (digest(metadata) !== previous.backup || r.audio !== previous.audio) throw new Error('备份或音频校验失败')
    } else {
      const patched = patchMetadata(parsed, r.changes, r)
      metadata = patched.metadata
      expected = patched.values
    }
    r.after = createHash('sha256').update(metadata).update(parsed.audio).digest('hex')
    if (previous && r.after !== previous.before) throw new Error('撤销摘要不一致')
    if (canceled()) throw new Error('已取消')
    await checkpoint('backup', r)
    await writeNew(location(r.id, '.bin'), [parsed.metadata])
    if (digest(await fs.readFile(location(r.id, '.bin'))) !== r.backup) throw new Error('备份回读失败')
    await save(r.id, '.json', r)
    const copy = temp(r)
    let committed = false
    let created = false
    try {
      await checkpoint('prepared', r)
      await writeNew(copy, [metadata, parsed.audio], initial.mode & 0o777, () => { created = true })
      await checkpoint('written', r, copy)
      const verified = await readFlac(copy)
      if (verified.hash !== r.after || !verified.metadata.equals(metadata) || digest(verified.audio) !== r.audio ||
        (!previous && (!preserved(parsed, verified, r.changes) || activeMarker(verified)?.id !== r.id || JSON.stringify(verified.values) !== JSON.stringify(expected)))) throw new Error('临时文件回读校验失败')
      await checkpoint('verified', r, copy)
      if ((await readFlac(file)).hash !== r.before || !same(initial, await checkPath(file)) ||
        !same(verified.info, await fs.lstat(copy))) throw new Error('提交前文件变化')
      if (canceled()) throw new Error('已取消')
      await fs.rename(copy, file)
      committed = true
      await checkpoint('renamed', r)
      await syncDirectory(path.dirname(file))
      await finish(r, 'done')
      return { file, values: verified.values, id: r.id }
    } catch (err) {
      if (!committed) {
        if (created) await fs.unlink(copy).catch(() => {})
        await finish(r, 'aborted')
        throw err
      }
      // rename 后不能当作未写入，也不能盲目回滚。启动时依据前后摘要收敛。
      throw new Error('文件已替换，记录待恢复，请重新打开修复历史')
    }
  }
  return { apply, history }
}
