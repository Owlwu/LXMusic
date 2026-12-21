import assert from 'node:assert/strict'
import { createReceiver } from '../../packages/sync-core/receiver.ts'

const a = {}
const b = {}
const meta = { root: '/music', id: 'first', size: 2 }
const events: string[] = []
const receive = createReceiver(async() => ({
  async append(data) {
    if (data === 'Yw==') throw Error('ENOSPC')
    events.push(data)
  },
  async commit() { events.push('commit') },
  async discard() { events.push('discard') },
}), 30)

const start = async(owner: object) => receive(owner, '/music', 'target', 0, 'YQ==', false, meta)
await start(a)
await assert.rejects(start(b), /正在接收/)
await assert.rejects(receive(a, '/music', 'target', 1, 'Yw==', true, { ...meta, digest: 'a'.repeat(64) }), /ENOSPC/)
assert.deepEqual(events.splice(0), ['YQ==', 'discard'])
await start(b)
await new Promise(resolve => setTimeout(resolve, 70))
assert.deepEqual(events.splice(0), ['YQ==', 'discard'])
await start(a)
await receive(a, '/music', 'target', 1, '', false, { ...meta, abort: true })
assert.deepEqual(events.splice(0), ['YQ==', 'discard'])
await assert.rejects(receive(a, '/other', 'target', 0, 'YQ==', false, meta), /目录/)
await assert.rejects(receive(a, '/music', 'target', 0, 'YQ==', true, meta), /传输信息/)
assert.deepEqual(events, [])
console.log('Concurrent writers, disk full, idle timeout, abort and root changes passed')
