/** 同一连接顺序发送，每个文件使用独立 id。旧发起端不传 meta，仍隔离写入。 */
export interface WriteMeta {
  id: string
  root: string
  size: number
  digest?: string
  targetDigest?: string
  abort?: boolean
}

export interface Stage {
  append: (data: string, offset: number) => Promise<void>
  commit: (size: number, digest?: string, targetDigest?: string) => Promise<void>
  discard: () => Promise<void>
}

interface Session {
  target: string
  meta?: WriteMeta
  stage: Stage
  bytes: number
  timer?: ReturnType<typeof setTimeout>
}

const validDigest = (s: string | undefined) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)

const decodedSize = (data: string) => {
  if (typeof data !== 'string' || data.length % 4 || data.length > 1024 * 1024 * 2 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('分片编码无效')
  return data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
}

export const createReceiver = (open: (target: string, root: string) => Promise<Stage>, ttl = 90000) => {
  const sessions = new Map<object, Session>()
  const busy = new Set<object>()
  const locked = new Set<string>()

  const drop = async(owner: object, session: Session) => {
    clearTimeout(session.timer)
    sessions.delete(owner)
    locked.delete(session.target)
    await session.stage.discard()
  }

  return async(owner: object, root: string, target: string, offset: number, data: string, last: boolean, meta?: WriteMeta) => {
    if (busy.has(owner)) throw new Error('分片正在写入')
    busy.add(owner)
    let session = sessions.get(owner)
    try {
      if (meta?.abort) {
        if (session && session.target === target && session.meta?.id === meta.id) await drop(owner, session)
        return
      }
      if (session && offset === 0 && (!meta || meta.id !== session.meta?.id)) {
        await drop(owner, session)
        session = undefined
      }
      if (session && (session.target !== target || session.meta?.id !== meta?.id)) throw new Error('分片不属于当前传输')
      if (session) clearTimeout(session.timer)
      if (!root || (meta && (!meta.id || meta.root !== root || !Number.isSafeInteger(meta.size) ||
        meta.size < 0 || (last && !validDigest(meta.digest)) ||
        (meta.targetDigest !== undefined && !validDigest(meta.targetDigest))))) throw new Error('传输信息或同步目录无效')
      if (typeof last !== 'boolean' || offset !== (session?.bytes ?? 0)) throw new Error('分片偏移不连续')
      const bytes = decodedSize(data)
      const end = offset + bytes
      if ((!bytes && (!last || offset > 0)) || (meta !== undefined && (end > meta.size || last !== (end === meta.size))) ||
        (session !== undefined && (session.meta?.size !== meta?.size || session.meta?.targetDigest !== meta?.targetDigest))) {
        throw new Error('文件长度与传输计划不符')
      }
      if (!session) {
        if (locked.has(target)) throw new Error('文件正在接收中')
        locked.add(target)
        try {
          session = { target, stage: await open(target, root), bytes: 0, meta }
          sessions.set(owner, session)
        } catch (err) {
          locked.delete(target)
          throw err
        }
      }
      await session.stage.append(data, offset)
      session.bytes = end
      if (last) {
        await session.stage.commit(end, meta?.digest, meta?.targetDigest)
        sessions.delete(owner)
        locked.delete(target)
      } else {
        const current = session
        current.timer = setTimeout(() => {
          if (sessions.get(owner) === current && !busy.has(owner)) void drop(owner, current).catch(() => {})
        }, ttl)
      }
    } catch (err) {
      if (session && sessions.get(owner) === session && session.meta?.id === meta?.id) {
        await drop(owner, session).catch(() => {})
      }
      throw err
    } finally {
      busy.delete(owner)
    }
  }
}
