import { createHash, randomUUID } from 'node:crypto'
import type { WriteMeta } from './diff'

interface Transfer {
  root: string
  size: number
  chunkSize: number
  sourceDigest?: string
  targetDigest?: string
  read: (offset: number, length: number) => Promise<{ data: string, eof: boolean }>
  write: (offset: number, data: string, last: boolean, meta: WriteMeta) => Promise<void>
  onBytes: (bytes: number) => void
  isCancelled: () => boolean
}

/** 以扫描时的长度约束读取。末片附带整个传输流的摘要，接收方落盘核对后再替换。 */
export const transferFile = async(job: Transfer) => {
  if (!Number.isSafeInteger(job.size) || job.size < 0) throw new Error('无效的传输大小')
  const meta: WriteMeta = { id: randomUUID(), root: job.root, size: job.size, targetDigest: job.targetDigest }
  const hash = createHash('sha256')
  let offset = 0
  let started = false
  try {
    for (;;) {
      if (job.isCancelled()) throw new Error('已取消')
      const length = Math.min(job.chunkSize, job.size - offset)
      const { data, eof } = await job.read(offset, length)
      if (job.isCancelled()) throw new Error('已取消')
      const bytes = Buffer.from(data, 'base64')
      if (bytes.length !== length || eof !== (offset + length === job.size)) throw new Error('源文件长度发生变化，请重新比较')
      hash.update(bytes)
      if (eof) {
        meta.digest = hash.digest('hex')
        if (job.sourceDigest && job.sourceDigest !== meta.digest) throw new Error('源文件已修改，请重新比较')
      }
      started = true
      await job.write(offset, data, eof, { ...meta })
      offset += length
      job.onBytes(length)
      if (eof) return
    }
  } catch (err) {
    // 断线时 RPC 可能无法送达，由接收方空闲超时回收。
    if (started) await job.write(offset, '', false, { ...meta, abort: true }).catch(() => {})
    throw err
  }
}
