import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { SYNC_CODE, SYNC_CLOSE_CODE } from '../src/plugins/sync/constants.ts'

let now = 0
const timers = new Map()
const sockets = []
let foreground
let authenticate = async () => ({})
let status
let rpc
class Socket {
  static CLOSING = 2
  readyState = 0
  listeners = {}
  constructor() { sockets.push(this) }
  addEventListener(event, callback) { this.listeners[event] = callback }
  emit(event, data) { this.listeners[event](data) }
  close() { this.readyState = 2 } // Android may never emit close.
}

const mocks = {
  '../constants': { SYNC_CODE, SYNC_CLOSE_CODE },
  '../log': { default: { info() {}, warn() {}, error() {} } },
  '../utils': { aesEncrypt() {} },
  './utils': { parseUrl: host => ({ hostPath: host }) },
  './sync': { callObj: {} },
  './auth': { default: () => authenticate() },
  '@/core/sync': { setSyncStatus(value) { status = { ...value } } },
  '@/utils/tools': { toast() {} },
  'react-native': { AppState: { addEventListener(_, handler) { foreground = () => handler('active') } } },
  message2call: { createMsg2call({ funcsObj }) {
    rpc = funcsObj
    return { createQueueRemote() {}, destroy() {} }
  } },
}

function load(name) {
  const source = readFileSync(new URL('../src/plugins/sync/client/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false },
  })
  const result = {}
  new Function('require', 'exports', 'WebSocket', 'Date', 'setTimeout', 'clearTimeout', outputText)(
    key => mocks[key], result, Socket, { now: () => now },
    (fn, ms) => { timers.set(fn, now + ms); return fn }, fn => timers.delete(fn),
  )
  return result
}
mocks['./client'] = load('client')
const { connectServer, disconnectServer } = load('index')
const tick = async ms => {
  now += ms
  for (const [fn, deadline] of timers) {
    if (deadline > now) continue
    timers.delete(fn)
    fn()
  }
  await Promise.resolve()
}

authenticate = async () => { throw Error(SYNC_CODE.connectServiceFailed) }
await assert.rejects(connectServer('desktop'))
await tick(2000)
assert.deepEqual([...timers.values()], [now + 4000])
authenticate = async () => ({})
foreground()
await tick(0)
assert.equal(sockets.length, 1)
const first = sockets[0]
first.emit('open')
rpc.finished()
await tick(32000)
assert.equal(status.status, true)
first.emit('message', { data: 'ping' })
await tick(69000)
assert.equal(status.status, true)
await tick(1000)
assert.equal(status.status, false)
assert.equal(first.readyState, Socket.CLOSING)
await tick(2000)
assert.equal(sockets.length, 2)
const second = sockets[1]
second.emit('open')
rpc.finished()
first.emit('close', { code: 1000 })
first.emit('error', {})
assert.equal(status.status, true)
assert.equal(timers.size, 1)

// Desktop shutdown sends 1000. Manual disable must cancel all retries.
second.emit('close', { code: 1000 })
await tick(2000)
assert.equal(sockets.length, 3)
await tick(15000)
assert.equal(sockets[2].readyState, Socket.CLOSING)
await disconnectServer()
foreground()
await tick(60000)
assert.equal(timers.size, 0)
assert.equal(sockets.length, 3)

// Late authentication must not replace a newer connection.
let resolveOld
authenticate = () => new Promise(resolve => { resolveOld = resolve })
const pending = connectServer('old')
authenticate = async () => ({})
await connectServer('new')
resolveOld({})
await pending
assert.equal(sockets.length, 4)
assert.equal(sockets[3].data.urlInfo.hostPath, 'new')
sockets[3].emit('open')
now += 90000
foreground()
assert.equal(sockets[3].readyState, Socket.CLOSING)
await disconnectServer()
authenticate = async () => { throw Error(SYNC_CODE.authFailed) }
await assert.rejects(connectServer('desktop'))
assert.equal(timers.size, 0)
console.log('Sync reconnect tests passed')
