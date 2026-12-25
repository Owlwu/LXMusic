import { log } from '@/utils/log'
import { runBatchMatch, type BatchMatchProgress, type BatchMatchResult, type BatchMatchReview } from './index'

type BatchView =
  | { type: 'starting' }
  | { type: 'progress', progress: BatchMatchProgress }
  | { type: 'review', review: BatchMatchReview }
  | { type: 'canceling' }
  | { type: 'result', result: BatchMatchResult }
  | { type: 'error' }

// 页面只订阅任务。切换歌单或收起弹窗时保留原歌单、确认回调和取消信号。
const listeners = new Set<() => void>()
let snapshot: { listName: string, view: BatchView } | null = null
let controller: AbortController | null = null
let respond: ((confirmed: boolean) => void) | null = null

export const getBatchTask = () => snapshot
export const subscribeBatchTask = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const publish = (next: typeof snapshot) => {
  snapshot = next
  for (const listener of listeners) listener()
}

export const startBatchTask = async(listId: string, listName: string) => {
  if (snapshot) return
  const current = new AbortController()
  controller = current
  const { signal } = current
  const update = (view: BatchView) => { publish({ listName, view }) }
  update({ type: 'starting' })
  try {
    const result = await runBatchMatch({
      listId,
      signal,
      confirmTargets: async review => {
        if (signal.aborted) return false
        return new Promise<boolean>(resolve => {
          respond = resolve
          update({ type: 'review', review })
        })
      },
      onProgress: progress => {
        if (!signal.aborted) update({ type: 'progress', progress })
      },
    })
    update({ type: 'result', result })
  } catch (error: any) {
    log.warn(`batch match failed: ${error?.message ?? error}`)
    update({ type: 'error' })
  } finally {
    if (controller === current) {
      controller = null
      respond = null
    }
  }
}

export const confirmBatchTask = () => {
  respond?.(true)
  respond = null
}

export const cancelBatchTask = () => {
  if (!controller || controller.signal.aborted || !snapshot) return
  controller.abort()
  respond?.(false)
  respond = null
  publish({ listName: snapshot.listName, view: { type: 'canceling' } })
}

export const dismissBatchResult = () => {
  if (snapshot?.view.type === 'result' || snapshot?.view.type === 'error') publish(null)
}
