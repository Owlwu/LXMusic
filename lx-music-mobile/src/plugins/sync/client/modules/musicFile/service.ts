import { normalizeScope, type WriteMeta } from './diff'
import * as localFs from './localFs'
import log from './logger'

/**
 * 本地音乐文件同步 —— 手机端只实现「对端 RPC」这一半
 *
 * 同步一律由 PC 端发起（PC 扫描两端、生成变更清单、决定传输方向），手机端作为对端提供：
 * 根目录、按 scope 扫描出的索引、分片读写、删除。因此这里不存在 compare/apply，
 * 也没有进度状态与同步基线 —— 那些是「发起方」才需要的东西，全都留在 PC 端。
 */

/** 协议：返回本机根目录（供对端展示与校验） */
export const getRoot = () => localFs.getRootPath()

/** 协议：按对端指定的 scope 扫描本机索引 */
export const getIndex = async(scope: string[]) => {
  const root = localFs.getRootPath()
  log.info('rpc', `getIndex called by peer localRoot=${root} scope=${JSON.stringify(scope ?? [])}`)
  const index = await localFs.scanIndex(root, normalizeScope(scope ?? []))
  return { ...index, repairDigestSupport: true, stagedWriteSupport: true, missingOnlySupport: true }
}

/** 仅在协商支持后按相对路径核对修复文件，拒绝跨根目录请求。 */
export const getDigest = async(relPath: string, expectedRoot: string) => {
  const root = localFs.getRootPath()
  if (!root || root !== expectedRoot) throw new Error('同步目录已变化，请重新扫描')
  return localFs.flacDigest(root, relPath)
}

/** 协议：按偏移读取原文件，无需缓存整份音频。 */
export const readChunk = async(relPath: string, offset: number, size: number, expectedRoot?: string) => {
  const root = localFs.getRootPath()
  if (!root || (expectedRoot && root !== expectedRoot)) throw new Error('同步目录已变化，请重新扫描')
  log.info('rpc', `readChunk called by peer relPath=${relPath} offset=${offset} size=${size} localRoot=${root}`)
  return localFs.readFileChunk(root, relPath, offset, size)
}

/** 协议：写入本机文件分片 */
export const writeChunk = async(relPath: string, offset: number, data: string, isLast: boolean, meta: WriteMeta | undefined, owner: object) => {
  log.info('rpc', `writeChunk called by peer relPath=${relPath} offset=${offset} isLast=${isLast} localRoot=${localFs.getRootPath()}`)
  await localFs.writeFileChunk(localFs.getRootPath(), relPath, offset, data, isLast, meta, owner)
}

/** 协议：删除本机文件 */
export const removeFile = async(relPath: string, withLyric: boolean, expectedRoot?: string) => {
  const root = localFs.getRootPath()
  if (!root || (expectedRoot && root !== expectedRoot)) throw new Error('同步目录已变化，请重新扫描')
  log.info('rpc', `deleteFile called by peer relPath=${relPath} withLyric=${withLyric} localRoot=${localFs.getRootPath()}`)
  await localFs.deleteFileWithLyric(root, relPath, withLyric)
}
