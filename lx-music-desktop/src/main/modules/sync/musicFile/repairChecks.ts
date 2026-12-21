import path from 'node:path'
import type { BaselineKey, FileIndex, RepairComparison, TransferAction } from './diff'

export interface RepairRecord {
  id: string
  time: number
  file: string
  status: string
  pendingSync?: boolean
  before: string
  after: string
  undoOf?: string
}

interface Snapshot {
  id: string
  local: string
  remote: string
}

export interface RepairPreview {
  key: BaselineKey
  results: Map<string, RepairComparison>
  snapshots: Map<string, Snapshot>
  unsupported: number
}

const valid = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// 两端读盘可重叠。同一时刻每台设备只读一个文件，失败后也等另一端结束。
const digestPair = async(local: () => Promise<string>, remote: () => Promise<string>) => {
  const [left, right] = await Promise.allSettled([local(), remote()])
  if (left.status === 'rejected') throw left.reason
  if (right.status === 'rejected') throw right.reason
  return [left.value, right.value]
}

// 只核对当前两端索引交集。记录中的绝对路径和原始标签不发给对端。
export const checkRepairs = async(
  key: BaselineKey, local: FileIndex, remote: FileIndex, records: RepairRecord[],
  readLocal: (file: string) => Promise<string>, readRemote: (file: string) => Promise<string>,
  isCancelled: () => boolean, selected?: ReadonlySet<string>,
): Promise<RepairPreview> => {
  const results = new Map<string, RepairComparison>()
  const snapshots = new Map<string, Snapshot>()
  const preview = { key, results, snapshots, unsupported: 0 }
  if (!records.length) return preview
  const localPaths = new Set(local.files.map(item => item.path))
  const remotePaths = new Set(remote.files.map(item => item.path))
  const latest = new Map<string, RepairRecord>()
  for (const record of records) {
    if (record.status !== 'done' || !record.pendingSync || !path.isAbsolute(record.file)) continue
    const rel = path.relative(key.localRoot, record.file)
    if (path.isAbsolute(rel) || rel.startsWith('..' + path.sep) || !/\.flac$/i.test(rel)) continue
    const name = rel.split(path.sep).join('/').normalize('NFC')
    if (selected && !selected.has(name)) continue
    if (!localPaths.has(name) || !remotePaths.has(name)) continue
    const last = latest.get(name)
    if (!last || last.time < record.time) latest.set(name, record)
  }
  for (const [name, record] of latest) {
    if (isCancelled()) throw new Error('已取消')
    if (remote.repairDigestSupport !== true) {
      preview.unsupported++
      continue
    }
    const [localHash, remoteHash] = await digestPair(async() => readLocal(name), async() => readRemote(name))
    if (!valid(localHash) || !valid(remoteHash)) throw new Error('无效的同步文件摘要：' + name)
    if (isCancelled()) throw new Error('已取消')
    snapshots.set(name, { id: record.id, local: localHash, remote: remoteHash })
    if (localHash === remoteHash) results.set(name, 'equal')
    else if (localHash === record.after && remoteHash === record.before) results.set(name, record.undoOf ? 'undo' : 'repair')
    else results.set(name, 'diverged')
  }
  return preview
}

// 防止两次扫描间切换设备或修改文件后，原冲突选择被复用。
export const checkSelection = (previous: RepairPreview | null, current: RepairPreview, actions: TransferAction[]) => {
  if (!previous || previous.key.pairId !== current.key.pairId || previous.key.localRoot !== current.key.localRoot ||
    previous.key.remoteRoot !== current.key.remoteRoot) throw new Error('同步设备或目录已变化，请重新比较')
  for (const action of actions) {
    const old = previous.snapshots.get(action.path)
    const now = current.snapshots.get(action.path)
    if (!old && !now) continue
    if (!old || !now ||
      old.id !== now.id || old.local !== now.local || old.remote !== now.remote) {
      throw new Error('修复文件或同步设备已变化，请重新比较：' + action.path)
    }
  }
}

// 队列可能很长。轮到该文件时再检查两端，写完重新读取目标，伴生文件走原逻辑。
export const transferChecked = async(
  preview: RepairPreview, name: string, direction: 'upload' | 'download',
  readLocal: () => Promise<string>, readRemote: () => Promise<string>, transfer: () => Promise<void>,
) => {
  const snapshot = preview.snapshots.get(name)
  if (!snapshot) return transfer()
  const [local, remote] = await digestPair(readLocal, readRemote)
  if (local !== snapshot.local || remote !== snapshot.remote) {
    throw new Error('传输前文件已发生变化，请重新比较')
  }
  await transfer()
  const actual = direction === 'upload' ? await readRemote() : await readLocal()
  const expected = direction === 'upload' ? snapshot.local : snapshot.remote
  if (actual !== expected) throw new Error('传输后完整摘要校验失败，请重新比较')
}
