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
import {
  appendFile,
  existsFile,
  hash,
  mkdir,
  readDir,
  readFileSlice,
  stat,
  unlink,
  writeFile,
} from '@/utils/fs'
import settingState from '@/store/setting/state'
import { readMusicFileSignatures } from '@/utils/nativeModules/utils'
import log from './logger'

/** 递归扫描的最大深度，防止异常目录结构导致栈溢出 */
const MAX_SCAN_DEPTH = 32

export const getRootPath = () => (settingState.setting['sync.musicFile.root'] ?? '').trim()

const trimEnd = (path: string) => path.replace(/\/+$/, '')

/** 把协议的相对路径还原成本机绝对路径（含安全校验） */
export const toAbsPath = (root: string, relPath: string) => {
  assertSafeRelPath(relPath)
  return `${trimEnd(root)}/${relPath}`
}

/**
 * 索引统一用 NFC 规范路径，但磁盘上的名字可能是等价的 NFD 形式。
 *
 * Android 上 `ほ`（U+307C）与 `ほ+゙`（U+307B U+3099）是两个不同的文件，
 * 且 NFC/NFD 可以**逐段混合**，所以必须逐段解析：每段先找 NFC 写法，
 * 找不到再找 NFD 写法。目录列表按目录缓存，避免每片都重新列目录。
 */
const dirNameCache = new Map<string, ReturnType<typeof createDiskNameResolver>>()

const readDirNames = async(dir: string) => {
  const cached = dirNameCache.get(dir)
  if (cached) return cached
  let names: string[] = []
  try {
    names = (await readDir(dir)).map(entry => entry.name)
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
  let current = trimEnd(root)
  const segments = canonicalizeRelPath(relPath).split('/')
  for (const [index, segment] of segments.entries()) {
    const resolveName = await readDirNames(current)
    const exact = resolveName(segment, index === segments.length - 1)
    if (!exact) return toAbsPath(current, segments.slice(index).join('/'))
    current = `${current}/${exact}`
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

const readDirSafe = async(path: string) => {
  try {
    return await readDir(path)
  } catch (err: any) {
    log.warn('scan', `readDir failed path=${path} err=${err?.message ?? err}`)
    return []
  }
}

/**
 * 读取首尾各 `SIGNATURE_SAMPLE_BYTES` 字节算内容签名（取样范围见 `getSignatureRanges`）。
 *
 * 目的：发现「字节数相同但内容不同」的文件（例如把加密/混淆过的音频原地解密后
 * 字节数完全没变），这类文件只看 size 会被永远判为「已同步」。
 * 仅旧版原生模块使用此回退路径。取样失败时返回 undefined，
 * 该文件退回只比 size 的旧判定，不影响同步可用性。
 */
const readFileSignature = async(absPath: string, size: number): Promise<string | undefined> => {
  const { headLength, tailOffset, tailLength } = getSignatureRanges(size)
  if (!headLength && !tailLength) return undefined
  try {
    const head = headLength ? Buffer.from(await readFileSlice(absPath, 0, headLength), 'base64') : new Uint8Array()
    const tail = tailLength ? Buffer.from(await readFileSlice(absPath, tailOffset, tailLength), 'base64') : new Uint8Array()
    return buildSignature(size, head, tail)
  } catch (err: any) {
    log.warn('scan', `signature failed path=${absPath} err=${err?.message ?? err}`)
    return undefined
  }
}

const SIGNATURE_BATCH_SIZE = 128
interface SignatureJob {
  path: string
  entry: ScanEntry
}

const sampleBatch = async(jobs: SignatureJob[]) => {
  if (!jobs.length) return
  if (readMusicFileSignatures) {
    const signatures = await readMusicFileSignatures(jobs.map(({ path, entry }) => ({ path, size: entry.size })))
    if (signatures.length != jobs.length) throw new Error('音频签名数量不匹配')
    for (const [index, job] of jobs.entries()) {
      const sig = signatures[index]
      if (sig == null) log.warn('scan', `signature failed path=${job.path}`)
      job.entry.sig = sig ?? undefined
    }
    return
  }
  // 兼容尚未重新编译原生模块的开发环境。
  for (let i = 0; i < jobs.length; i += 3) {
    await Promise.all(jobs.slice(i, i + 3).map(async({ path, entry }) => {
      entry.sig = await readFileSignature(path, entry.size)
    }))
  }
}

/** 扫描 scope 内所有文件夹下的音频、歌词与封面文件 */
export const scanEntries = async(root: string, scope: readonly string[]): Promise<ScanEntry[]> => {
  dirNameCache.clear()
  const entries: ScanEntry[] = []
  const pending: SignatureJob[] = []
  const walk = async(absDir: string, relDir: string, depth: number) => {
    if (depth > MAX_SCAN_DEPTH) return
    const files = await readDirSafe(absDir)
    for (const file of files) {
      const name = file.name
      const relPath = relDir.length ? `${relDir}/${name}` : name
      if (file.isDirectory) {
        if (!dirAllowed(relPath, scope)) continue
        await walk(file.path, relPath, depth + 1)
        continue
      }
      if (!file.isFile) continue
      const isAudio = isAudioFileName(name)
      // 封面只认小写 .jpg/.png（见 diff.isCoverFileName）；与歌词一样只是伴生文件
      if (!isAudio && !isLyricFileName(name) && !isCoverFileName(name)) continue
      const size = file.size ?? 0
      const entry: ScanEntry = { path: relPath, size, mtime: file.lastModified ?? 0 }
      // 只有音频才算内容签名：歌词/封面是伴生文件，不参与内容比对
      entries.push(entry)
      if (isAudio && size > 0) {
        pending.push({ path: file.path, entry })
        if (pending.length >= SIGNATURE_BATCH_SIZE) {
          await sampleBatch(pending)
          pending.length = 0
        }
      }
    }
  }
  await walk(root, '', 0)
  await sampleBatch(pending)
  return entries
}

export const scanIndex = async(root: string, scope: readonly string[]): Promise<FileIndex> => {
  if (!root) throw new Error('未设置同步歌曲存放路径')
  log.info('scan', `root=${root} scope=${JSON.stringify(scope)}`)
  const start = Date.now()
  const entries = await scanEntries(root, scope)
  const index = buildIndex(entries)
  log.info('scan', `done root=${root} entries=${entries.length} folders=${index.folders.length} files=${index.files.length} elapsedMs=${Date.now() - start}`)
  // 能力标记：新版本扫描器支持封面索引；旧对端读到该字段缺失时会跳过对端封面
  return { ...index, coverSupport: true }
}

/**
 * 读取失败时尽量还原现场：文件是否还在、父目录有什么、目录名是否只是“看起来一样”。
 * 这类信息是排查 ENOENT（路径对不上）最关键的证据。
 */
const describeReadFailure = async(absPath: string, root: string, relPath: string) => {
  const relDir = getRelDir(relPath)
  const absDir = relDir ? `${trimEnd(root)}/${relDir}` : trimEnd(root)
  const parts: string[] = [
    `root=${root}`,
    `relPath=${relPath}`,
    `absPath=${absPath}`,
    `rootExists=${await rootExists(root)}`,
    `parentDir=${absDir}`,
  ]
  try {
    parts.push(`parentDirExists=${await existsFile(absDir)}`)
  } catch (err: any) {
    parts.push(`parentDirExists=ERR(${err?.message ?? err})`)
  }
  // 父目录的真实内容：能直接看出是“文件夹没了”还是“文件名不一样”
  const siblings = await readDirSafe(absDir)
  parts.push(`parentEntryCount=${siblings.length}`)
  parts.push(`parentEntries=${JSON.stringify(siblings.slice(0, 50).map(item => item.name))}`)
  return parts.join(' ')
}

/** 逐段解析出磁盘上真实存在的路径，并取回其大小 */
const statExisting = async(root: string, relPath: string): Promise<{ absPath: string, total: number }> => {
  const target = await resolveDiskPath(root, relPath)
  const info = await stat(target)
  if (!info.isFile) throw new Error(`不是普通文件：${relPath}`)
  return { absPath: target, total: info.size ?? 0 }
}

export const flacDigest = async(root: string, relPath: string) => {
  if (!root || !/\.flac$/i.test(relPath)) throw new Error('仅支持 FLAC 摘要')
  const absPath = await resolveDiskPath(root, relPath)
  const before = await stat(absPath)
  if (!before.isFile) throw new Error('不是普通文件')
  const digest = await hash(absPath, 'sha256')
  const after = await stat(absPath)
  if (!after.isFile || after.size !== before.size || before.lastModified !== after.lastModified) throw new Error('文件已变化，请重新扫描')
  return digest
}

export const readFileChunk = async(root: string, relPath: string, offset: number, size: number): Promise<LX.Sync.MusicFile.ReadFileResult> => {
  let absPath: string
  let total: number
  try {
    ({ absPath, total } = await statExisting(root, relPath))
  } catch (err: any) {
    log.err('read', `stat failed: ${await describeReadFailure(toAbsPath(root, relPath), root, relPath)} err=${err?.message ?? err}`)
    throw err
  }
  const start = Math.max(0, Math.min(offset, total))
  const length = Math.max(0, Math.min(size, total - start))
  let data = ''
  if (length > 0) {
    try {
      data = await readFileSlice(absPath, start, length)
    } catch (err: any) {
      log.err('read', `read failed: offset=${start} length=${length} size=${total} ${await describeReadFailure(absPath, root, relPath)} err=${err?.message ?? err}`)
      throw err
    }
  }
  log.info('read', `ok relPath=${relPath} absPath=${absPath} offset=${start} length=${length} total=${total} eof=${start + length >= total}`)
  return { data, eof: start + length >= total }
}

/**
 * 写入一个 base64 分片：offset 为 0 时重建文件，之后顺序追加。
 *
 * Android 的单个路径名上限是 255 字节（UTF-8），日文/中文长标题很容易超过，
 * 直接写入会抛 ENAMETOOLONG 让整个文件同步失败。因此落盘时统一压限：
 * 名字取自原始全名的短哈希，所以同名文件在任何一次同步里都得到同一个名字。
 */
export const writeFileChunk = async(root: string, relPath: string, offset: number, data: string, isLast: boolean) => {
  const outRelPath = shortenRelPath(canonicalizeRelPath(relPath))
  const absPath = await resolveDiskPath(root, outRelPath)
  if (offset === 0) {
    const index = absPath.lastIndexOf('/')
    if (index > 0) {
      const dir = absPath.substring(0, index)
      try {
        if (!await existsFile(dir)) await mkdir(dir)
      } catch (err: any) {
        log.err('write', `mkdir failed dir=${dir} relPath=${outRelPath} err=${err?.message ?? err}`)
        throw err
      }
    }
    try {
      await writeFile(absPath, data, 'base64')
    } catch (err: any) {
      log.err('write', `writeFile failed: ${await describeReadFailure(absPath, root, outRelPath)} err=${err?.message ?? err}`)
      throw err
    }
    log.info('write', `create relPath=${outRelPath} bytes=${data.length} isLast=${isLast}`)
    return
  }
  try {
    await appendFile(absPath, data, 'base64')
  } catch (err: any) {
    log.err('write', `appendFile failed: offset=${offset} ${await describeReadFailure(absPath, root, outRelPath)} err=${err?.message ?? err}`)
    throw err
  }
  log.info('write', `append relPath=${outRelPath} offset=${offset} bytes=${data.length} isLast=${isLast}`)
}

/**
 * 删除文件；`withLyric` 为真时同时删除伴生 `.lrc`。
 *
 * 路径校验只做 `assertSafeRelPath`（相对路径/无 `..`），**不限制扩展名**，
 * 因此对端把封面路径传进来、以 `withLyric=false` 调用时就是通用删除
 * （契约 `docs/phase6-sync-sidecar-design.md` §5：音频与 `remoteSidecars` 逐个
 * `musicFile_delete_file(path, false)`，不改 RPC 签名）。
 *
 * 逐段解析磁盘上的实际名称，只删除命中的文件。
 */
export const deleteFileWithLyric = async(root: string, relPath: string, withLyric: boolean) => {
  const outRelPath = shortenRelPath(canonicalizeRelPath(relPath))
  log.info('delete', `relPath=${outRelPath} withLyric=${withLyric}`)
  const targets = [outRelPath]
  if (withLyric) targets.push(shortenRelPath(canonicalizeRelPath(getLyricRelPath(relPath))))
  for (const target of targets) {
    await removeIfExists(await resolveDiskPath(root, target))
  }
}

export const rootExists = async(root: string) => {
  if (!root) return false
  try {
    const info = await stat(root)
    return info.isDirectory
  } catch {
    return false
  }
}

export const relDirOf = getRelDir

const removeIfExists = async(absPath: string) => {
  if (!await existsFile(absPath)) return
  // FileSystem.unlink 会递归删除目录，不能对同名目录执行文件删除。
  if (!(await stat(absPath)).isFile) throw new Error(`拒绝删除非文件路径：${absPath}`)
  await unlink(absPath)
  if (await existsFile(absPath)) throw new Error(`文件删除失败：${absPath}`)
}
