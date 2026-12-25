import { createReceiver, type WriteMeta } from '../../../../../../packages/sync-core/receiver'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  assertSafeRelPath,
  buildIndex,
  buildSignature,
  canonicalizeRelPath,
  createDiskNameResolver,
  getLyricRelPath,
  getRelDir,
  getSignatureRanges,
  isAudioFileName,
  isCoverFileName,
  isLyricFileName,
  shortenRelPath,
  type FileIndex,
  type ScanEntry,
} from './diff'
import log from './logger'

/** 递归扫描的最大深度，防止异常目录结构导致栈溢出 */
const MAX_SCAN_DEPTH = 32

export const getRootPath = () => (global.lx.appSetting['sync.musicFile.root'] ?? '').trim()

export const getScope = (): string[] => global.lx.appSetting['sync.musicFile.scope'] ?? []

/** 把协议的相对路径还原成本机绝对路径（含安全校验） */
export const toAbsPath = (root: string, relPath: string) => {
  assertSafeRelPath(relPath)
  return path.join(root, ...relPath.split('/'))
}

/**
 * 索引统一用 NFC 规范路径，但磁盘上的名字可能是等价的 NFD 形式。
 *
 * NTFS 按字面存储：`ほ`（U+307C）与 `ほ+゙`（U+307B U+3099）是两个不同的名字，
 * 用 NFC 路径打不开 NFD 文件。而且 NFC/NFD 可以**逐段混合**（顶层目录是 NFD、
 * 文件名是 NFC，或反过来），所以一次性把整条路径换成 NFC 或 NFD 都不够，
 * 必须逐段解析：每一段先在目录里找 NFC 写法，找不到再找 NFD 写法。
 *
 * 目录解析结果按下标缓存：同步时路径是聚集的，避免每片都重新遍历目录。
 */
const dirNameCache = new Map<string, ReturnType<typeof createDiskNameResolver>>()

const readDirNames = async(dir: string) => {
  const cached = dirNameCache.get(dir)
  if (cached) return cached
  let names: string[] = []
  try {
    names = (await fsp.readdir(dir, { withFileTypes: true })).map(entry => entry.name)
  } catch {
    names = []
  }
  if (dirNameCache.size > 512) dirNameCache.clear()
  const resolveName = createDiskNameResolver(names)
  dirNameCache.set(dir, resolveName)
  return resolveName
}

/** 读写和删除共用真实磁盘路径。已有目录保留原拼写，缺失的部分按 NFC 创建。 */
const resolveDiskPath = async(root: string, relPath: string): Promise<string> => {
  assertSafeRelPath(relPath)
  let current = root
  const segments = canonicalizeRelPath(relPath).split('/')
  for (const [index, segment] of segments.entries()) {
    const resolveName = await readDirNames(current)
    const exact = resolveName(segment, index === segments.length - 1)
    if (!exact) return toAbsPath(current, segments.slice(index).join('/'))
    current = path.join(current, exact)
  }
  return current
}

/** 该文件夹是否可能包含 scope 内的文件 */
const dirAllowed = (relDir: string, scope: readonly string[]) => {
  if (!scope.length) return true
  if (!relDir.length) return true
  const dir = canonicalizeRelPath(relDir)
  return scope.some(folder => dir === folder || dir.startsWith(folder + '/') || folder.startsWith(dir + '/'))
}

const readDirEntries = async(dirPath: string) => {
  try {
    return await fsp.readdir(dirPath, { withFileTypes: true })
  } catch (err: any) {
    log.warn('scan', `readdir failed path=${dirPath} err=${err?.message ?? err}`)
    return []
  }
}

/**
 * 读取首尾各 `SIGNATURE_SAMPLE_BYTES` 字节算内容签名（取样范围见 `getSignatureRanges`）。
 *
 * 目的：发现「字节数相同但内容不同」的文件（例如原地解密过的音频），
 * 这类文件只看 size 会被永远判为「已同步」。失败时返回 undefined，
 * 该文件退回只比 size 的旧判定，不影响同步可用性。
 */
const readSignature = async(absPath: string, size: number): Promise<string | undefined> => {
  const { headLength, tailOffset, tailLength } = getSignatureRanges(size)
  if (!headLength && !tailLength) return undefined
  let handle: fsp.FileHandle | undefined
  try {
    handle = await fsp.open(absPath, 'r')
    const head = Buffer.alloc(headLength)
    if (headLength) await handle.read(head, 0, headLength, 0)
    const tail = Buffer.alloc(tailLength)
    if (tailLength) await handle.read(tail, 0, tailLength, tailOffset)
    return buildSignature(size, head, tail)
  } catch (err: any) {
    log.warn('scan', `signature failed absPath=${absPath} err=${err?.message ?? err}`)
    return undefined
  } finally {
    await handle?.close()
  }
}

const readEntry = async(absPath: string, relPath: string, isAudio: boolean): Promise<ScanEntry | null> => {
  try {
    const stat = await fsp.stat(absPath)
    const entry: ScanEntry = { path: relPath, size: stat.size, mtime: stat.mtimeMs }
    if (isAudio) entry.sig = await readSignature(absPath, stat.size)
    return entry
  } catch (err: any) {
    log.warn('scan', `stat failed during scan relPath=${relPath} abs=${absPath} err=${err?.message ?? err}`)
    return null
  }
}

/** 扫描 scope 内所有文件夹下的音频、歌词与封面文件（返回原始条目，由 buildIndex 完成配对） */
export const scanEntries = async(root: string, scope: readonly string[] = getScope()): Promise<ScanEntry[]> => {
  dirNameCache.clear()
  const entries: ScanEntry[] = []
  // 整棵目录树共享一批任务，按枚举顺序收集，避免完成顺序改变同名文件配对。
  const pending: Array<Promise<ScanEntry | null>> = []
  const flush = async() => {
    for (const entry of await Promise.all(pending)) {
      if (entry) entries.push(entry)
    }
    pending.length = 0
  }
  const walk = async(absDir: string, relDir: string, depth: number) => {
    if (depth > MAX_SCAN_DEPTH) return
    const dirents = await readDirEntries(absDir)
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue
      const name = dirent.name
      const relPath = relDir.length ? `${relDir}/${name}` : name
      if (dirent.isDirectory()) {
        if (!dirAllowed(relPath, scope)) continue
        await walk(path.join(absDir, name), relPath, depth + 1)
        continue
      }
      if (!dirent.isFile()) continue
      const isAudio = isAudioFileName(name)
      if (!isAudio && !isLyricFileName(name) && !isCoverFileName(name)) continue
      pending.push(readEntry(path.join(absDir, name), relPath, isAudio))
      if (pending.length >= 4) await flush()
    }
  }
  await walk(root, '', 0)
  await flush()
  return entries
}

export const scanIndex = async(root: string, scope: readonly string[] = getScope()): Promise<FileIndex> => {
  if (!root) throw new Error('music file root is empty')
  log.info('scan', `root=${root} scope=${JSON.stringify(scope)}`)
  const entries = await scanEntries(root, scope)
  // buildIndex 保持纯函数（不含能力标记）；由扫描器声明本端支持封面索引
  const index: FileIndex = { ...buildIndex(entries), coverSupport: true }
  log.info('scan', `done root=${root} entries=${entries.length} folders=${index.folders.length} files=${index.files.length}`)
  return index
}

/** 扫描根目录下的文件夹树，附带音频数量，用于同步范围选择 */
export const scanFolderTree = async(root: string): Promise<LX.Sync.MusicFile.FolderNode[]> => {
  log.info('scanTree', `root=${root}`)
  const build = async(absDir: string, relDir: string): Promise<LX.Sync.MusicFile.FolderNode[]> => {
    const dirents = await readDirEntries(absDir)
    const nodes: LX.Sync.MusicFile.FolderNode[] = []
    for (const dirent of dirents) {
      if (!dirent.isDirectory() || dirent.isSymbolicLink()) continue
      const relPath = relDir.length ? `${relDir}/${dirent.name}` : dirent.name
      const children = await build(path.join(absDir, dirent.name), relPath)
      const own = (await readDirEntries(path.join(absDir, dirent.name)))
        .filter(file => file.isFile() && isAudioFileName(file.name))
        .length
      nodes.push({
        name: dirent.name,
        path: canonicalizeRelPath(relPath),
        audioCount: own,
        totalCount: own + children.reduce((sum, child) => sum + child.totalCount, 0),
        children,
      })
    }
    nodes.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    return nodes
  }
  const tree = await build(root, '')
  log.info('scanTree', `done root=${root} folders=${tree.length}`)
  return tree
}

/**
 * 读取失败时尽量还原现场：文件是否还在、父目录有什么。
 * 这类信息是排查 ENOENT（路径对不上）最关键的证据。
 */
const describeReadFailure = async(absPath: string, root: string, relPath: string) => {
  const relDir = getRelDir(relPath)
  const absDir = relDir ? path.join(root, ...relDir.split('/')) : root
  const parts: string[] = [
    `root=${root}`,
    `relPath=${relPath}`,
    `absPath=${absPath}`,
    `rootExists=${await rootExists(root)}`,
    `parentDir=${absDir}`,
  ]
  parts.push(`parentDirExists=${fs.existsSync(absDir)}`)
  const siblings = await readDirEntries(absDir)
  parts.push(`parentEntryCount=${siblings.length}`)
  parts.push(`parentEntries=${JSON.stringify(siblings.slice(0, 50).map(item => item.name))}`)
  return parts.join(' ')
}

/** 打开一个用于分片读取的句柄：逐段解析出磁盘上的真实路径 */
const openForRead = async(root: string, relPath: string): Promise<{ handle: fsp.FileHandle, absPath: string }> => {
  const target = await resolveDiskPath(root, relPath)
  return { handle: await fsp.open(target, 'r'), absPath: target }
}

export const flacDigest = async(root: string, relPath: string) => {
  if (!root || !/\.flac$/i.test(relPath)) throw new Error('仅支持 FLAC 摘要')
  const target = await resolveDiskPath(root, relPath)
  const relative = path.relative(await fsp.realpath(root), await fsp.realpath(target))
  if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('文件超出同步目录')
  const handle = await fsp.open(target, 'r')
  try {
    const before = await handle.stat()
    if (!before.isFile()) throw new Error('不是普通文件')
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk)
    const after = await fsp.stat(target)
    if (after.ino !== before.ino || after.size !== before.size || after.ctimeMs !== before.ctimeMs) throw new Error('文件已变化，请重新扫描')
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

/** 读取一个 base64 分片 */
export const readFileChunk = async(root: string, relPath: string, offset: number, size: number): Promise<LX.Sync.MusicFile.ReadFileResult> => {
  let handle: fsp.FileHandle
  let absPath: string
  try {
    ({ handle, absPath } = await openForRead(root, relPath))
  } catch (err: any) {
    log.err('read', `open failed: ${await describeReadFailure(toAbsPath(root, relPath), root, relPath)} err=${err?.message ?? err}`)
    throw err
  }
  try {
    const stat = await handle.stat()
    const start = Math.max(0, Math.min(offset, stat.size))
    const length = Math.max(0, Math.min(size, stat.size - start))
    const buffer = Buffer.alloc(length)
    if (length > 0 && (await handle.read(buffer, 0, length, start)).bytesRead !== length) throw new Error('源文件读取不完整')
    log.info('read', `ok relPath=${relPath} absPath=${absPath} offset=${start} length=${length} total=${stat.size} eof=${start + length >= stat.size}`)
    return { data: buffer.toString('base64'), eof: start + length >= stat.size }
  } catch (err: any) {
    log.err('read', `read failed: offset=${offset} size=${size} ${await describeReadFailure(absPath, root, relPath)} err=${err?.message ?? err}`)
    throw err
  } finally {
    await handle.close()
  }
}

const stamp = async(target: string) => {
  const info = await fsp.lstat(target).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })
  if (!info) return null
  if (!info.isFile()) throw new Error('目标不是普通文件')
  return [info.dev, info.ino, info.size, info.ctimeMs, info.mtimeMs].join(':')
}

const digestFile = async(file: string) => {
  const digest = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk)
  return digest.digest('hex')
}

// 同步只补缺。扫描后后台任务可能已写入歌词，或写入另一种格式的封面。
const checkMissingSidecar = async(target: string) => {
  const ext = path.extname(target).toLowerCase()
  if (!['.lrc', '.jpg', '.png'].includes(ext)) return
  const stem = target.slice(0, -ext.length)
  const alternatives = ext === '.lrc' ? ['.lrc', '.LRC', path.extname(target)] : ['.jpg', '.png']
  for (const suffix of new Set(alternatives)) {
    if (await stamp(stem + suffix) !== null) throw new Error('歌词或封面已存在，请重新比较')
  }
}

const receive = createReceiver(async(target, root) => {
  const dir = path.dirname(target)
  await fsp.mkdir(dir, { recursive: true })
  const relative = path.relative(await fsp.realpath(root), await fsp.realpath(dir))
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('超出同步目录')
  const initial = await stamp(target)
  await checkMissingSidecar(target)
  const temp = path.join(dir, '.lx-sync-' + randomUUID() + '.part')
  const file = await fsp.open(temp, 'wx')
  return {
    async append(data) {
      await file.writeFile(Buffer.from(data, 'base64'))
    },
    async commit(size, digest, targetDigest) {
      await file.sync()
      await file.close()
      if ((await fsp.stat(temp)).size !== size || (digest && await digestFile(temp) !== digest)) {
        throw new Error('临时文件校验失败，未替换原文件')
      }
      if ((targetDigest !== undefined && await digestFile(target) !== targetDigest) || await stamp(target) !== initial) {
        throw new Error('接收期间目标文件变化，请重新比较')
      }
      await checkMissingSidecar(target)
      await fsp.rename(temp, target)
      dirNameCache.delete(dir)
    },
    async discard() {
      try { await file.close() } finally { await fsp.unlink(temp) }
    },
  }
})

const localWriter = {}

export const writeFileChunk = async(root: string, relPath: string, offset: number, data: string, isLast: boolean,
  meta?: WriteMeta, owner: object = localWriter) => {
  if (!root) throw new Error('请设置同步目录')
  assertSafeRelPath(relPath)
  const target = await resolveDiskPath(root, shortenRelPath(canonicalizeRelPath(relPath)))
  await receive(owner, root, target, offset, data, isLast, meta)
}

/**
 * 删除单个文件（相对路径）。
 *
 * 逐段解析磁盘上的实际名称，只删除命中的文件。
 * 落盘名与写入时一致做压限（`shortenRelPath`），保证长文件名也能删到。
 */
export const deleteFile = async(root: string, relPath: string) => {
  const outRelPath = shortenRelPath(canonicalizeRelPath(relPath))
  log.info('delete', `relPath=${outRelPath}`)
  await removeIfExists(await resolveDiskPath(root, outRelPath))
}

/**
 * 删除音频；withLyric 为真时同时删除伴生 .lrc（保留旧 RPC 语义）
 */
export const deleteFileWithLyric = async(root: string, relPath: string, withLyric: boolean) => {
  log.info('delete', `relPath=${shortenRelPath(canonicalizeRelPath(relPath))} withLyric=${withLyric}`)
  await deleteFile(root, relPath)
  if (withLyric) await deleteFile(root, getLyricRelPath(relPath))
}

const removeIfExists = async(absPath: string) => {
  try {
    await fsp.unlink(absPath)
  } catch (err: any) {
    if (err?.code !== 'ENOENT') {
      log.err('delete', `unlink failed absPath=${absPath} err=${err?.message ?? err}`)
      throw err
    }
    log.info('delete', `skip missing absPath=${absPath}`)
  }
}

export const rootExists = async(root: string) => {
  if (!root) return false
  try {
    const stat = await fs.promises.stat(root)
    return stat.isDirectory()
  } catch {
    return false
  }
}
