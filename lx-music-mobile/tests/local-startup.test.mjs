import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'

// 用可控的原生队列和后台时钟运行真实切歌代码，验证 Android 队列结束和曲首卡住的恢复。
const calls = []
const timers = new Map()
let queue = []
let state, position, buffered, current, timerId = 0
const music = { id: 'song', meta: {} }
const events = {}
const player = {
  registerPlaybackService: factory => factory()(),
  addEventListener: (event, listener) => { events[event] = listener },
  getCurrentTrack: async () => current,
  add: async tracks => {
    queue.push(...tracks)
    current ??= 0
  },
  getQueue: async () => queue,
  skip: async index => { current = index },
  remove: async indexes => { queue.splice(0, indexes.length); current -= indexes.length },
  pause: async () => calls.push('pause'),
  seekTo: async time => calls.push(time),
  play: async () => {
    assert.equal(current, 0)
    assert.equal(queue.length, 1)
    assert.equal(global.lx.playerTrackId, queue[0].id)
    calls.push('play')
  },
  stop: async () => calls.push('stop'),
  getState: async () => state,
  getDuration: async () => 249.103,
  getBufferedPosition: async () => buffered,
  getPosition: async () => position,
}
const bridgeCalls = []
let retryResult = 'unsupported'
const bridge = async (action, value) => {
  bridgeCalls.push([action, value])
  if (action === 'select') return 'enabled'
  assert.equal(value, global.lx.playerTrackId)
  if (action === 'confirm') return 'saved'
  assert.equal(action, 'retry')
  if (retryResult === 'early') {
    await events.PlaybackState({ state: 3 })
    return 'fallback-active'
  }
  if (retryResult === 'error') throw new Error('native retry failed')
  return retryResult
}
const mocks = {
  'react-native': { Platform: { OS: 'android' }, NativeModules: { TrackPlayerModule: { lxAudioOffload: bridge } } },
  'react-native-track-player': { default: player, State: { Buffering: 6, Playing: 3, Stopped: 1 },
    Event: new Proxy({}, { get: (_, key) => key }) },
  'react-native-background-timer': { default: {
    setTimeout(fn, ms) { assert.equal(ms, 5000); timers.set(++timerId, fn); return timerId },
    clearTimeout(id) { timers.delete(id) },
  } },
  '@/config': { defaultUrl: 'placeholder' },
  '@/store/setting/state': { default: { setting: {} } },
  '@/store/player/state': { default: { playMusicInfo: { musicInfo: music } } },
  '@/utils/runtimeLog': { warn() {}, info() {} },
  '@/utils/stallWatchdog': { markEvent() {} },
  './hook': {},
}
global.app_event = { playerPlaying() {}, play() {}, error: () => calls.push('error'), playerError: () => calls.push('playerError') }
function load(name) {
  const source = readFileSync(new URL('../src/plugins/player/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, id => mocks[id])
  return exports
}
const startup = mocks['./localStartup'] = load('localStartup')
const { playMusic } = mocks['./playList'] = load('playList')
const { setStop } = mocks['./utils'] = load('utils')
global.lx = { playerStatus: {} }
load('service').default()
assert.equal(events.PlaybackTrackChanged, undefined)
assert.equal(typeof events.PlaybackQueueEnded, 'function')
async function start(time = 0, url = 'file:///song.mp3') {
  global.lx.isPlayedStop = false
  global.lx.gettingUrlId = ''
  await setStop()
  assert.equal(global.lx.playerTrackId, '')
  state = 6
  position = 0
  buffered = 249.103
  calls.length = 0
  playMusic(music, url, time)
  await setImmediate()
  assert.equal(queue.length, 1)
  assert.equal(queue[0].url, url)
  assert.equal(global.lx.playerTrackId, queue[0].id)
}
async function tick() {
  assert.equal(timers.size, 1)
  const [[id, fn]] = timers
  timers.delete(id)
  fn()
  await setImmediate()
}
await start()
assert.deepEqual(calls, ['play'])
await tick()
assert.deepEqual(calls, ['play', 'stop', 'play'])
await tick()
assert.deepEqual(calls.slice(3), ['error', 'playerError'])
assert.equal(timers.size, 0)

for (const change of [
  () => { state = 3 }, () => { state = 2 }, () => { position = 1 },
  () => { buffered = 3 }, () => { global.lx.playerTrackId = 'other' },
  () => { global.lx.isPlayedStop = true }, () => { global.lx.gettingUrlId = 'next' },
]) {
  await start()
  change()
  await tick()
  assert.deepEqual(calls, ['play'])
}
// 只有原生重试后当前曲目进入 Playing 才确认。也覆盖 Playing 先于 Promise 的情况。
for (retryResult of ['fallback', 'early', 'restart', 'stale', 'error']) {
  bridgeCalls.length = 0
  await start()
  const id = global.lx.playerTrackId
  await tick()
  if (retryResult === 'error') assert.deepEqual(calls, ['play', 'error', 'playerError'])
  else assert.deepEqual(calls, ['play'])
  if (retryResult === 'stale' || retryResult === 'error') assert.equal(timers.size, 0)
  await events.PlaybackState({ state: 3 })
  const expected = [['select', 'file:///song.mp3'], ['retry', id]]
  if (['fallback', 'early'].includes(retryResult)) expected.push(['confirm', id])
  assert.deepEqual(bridgeCalls, expected)
  assert.equal(timers.size, 0)
}
retryResult = 'fallback'
await start()
await tick()
await tick()
assert.deepEqual(calls, ['play', 'error', 'playerError'])
bridgeCalls.length = 0
await events.PlaybackState({ state: 3 })
assert.deepEqual(bridgeCalls, [])
await start()
await tick()
bridgeCalls.length = 0
await start(0, 'https://example.org/next.mp3')
await events.PlaybackState({ state: 3 })
assert.deepEqual(bridgeCalls, [['select', 'https://example.org/next.mp3']])
retryResult = 'unsupported'

// 真实结束事件只消费一次，手动停止和过期事件均不推进列表。
global.app_event.playerEnded = () => calls.push('ended')
global.app_event.playerEmptied = () => calls.push('emptied')
const end = () => events.PlaybackQueueEnded({ track: 0, position: 249.103 })
await start()
await end()
assert.deepEqual(calls, ['play'])
state = 1
await Promise.all([end(), end()])
assert.deepEqual(calls, ['play', 'ended', 'emptied'])
assert.equal(timers.size, 0)
await start()
state = 1
await Promise.all([end(), setStop()])
assert.deepEqual(calls, ['play', 'stop'])
assert.equal(timers.size, 0)

await start()
player.stop = async () => { calls.push('stop'); startup.cancelLocalStartup() }
await tick()
assert.equal(calls.at(-1), 'stop')
assert.equal(timers.size, 0)
await start(12)
assert.deepEqual(calls, [12, 'play'])
assert.equal(timers.size, 0)
await start(0, 'https://example.org/song.mp3')
assert.deepEqual(calls, ['play'])
assert.equal(timers.size, 0)
// 旧曲已进入原生队列但尚未完成选曲，此时新点播必须胜出。
const originalSkip = player.skip
let release
player.skip = async index => {
  await new Promise(resolve => { release = resolve })
  await originalSkip(index)
}
calls.length = 0
playMusic(music, 'file:///old.mp3', 0)
await setImmediate()
player.skip = originalSkip
playMusic(music, 'file:///latest.mp3', 0)
release()
await setImmediate()
assert.deepEqual(calls, ['play'])
assert.equal(queue[0].url, 'file:///latest.mp3')
await events.PlaybackState({ state: 3 })
assert.equal(timers.size, 0)
console.log('本地切歌启动恢复测试通过')
