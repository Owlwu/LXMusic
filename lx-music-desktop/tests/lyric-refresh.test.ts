import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// 保留实际的来源解析、文件读取调度和播放器刷新逻辑，替代 Electron IPC 与 Vue store。
const song = { id: 'playing', meta: { filePath: '/music/song.flac', lyricSource: 'embedded' } }
const playMusicInfo = { musicInfo: song }
const display = { lrc: '', lxlrc: 'old words', tlrc: 'old translation', rlrc: 'old romanization' }
let updates = 0
let files = { embedded: { lyric: 'embedded' }, lrc: { lyric: 'matched' } }
const worker = { getMusicFileLyric: async() => files }
globalThis.window = {
  lx: { worker: { main: worker } },
  app_event: { lyricUpdated: () => updates++ },
  playMusicInfo,
  setMusicInfo: data => Object.assign(display, data),
}

const stub = `
  export const { playMusicInfo, setMusicInfo } = window
  export const appSetting = {}
  export const getCachedLyricInfo = async () => ({ isEdited: true, lyric: 'edited' })
  export const buildLyricInfo = info => ({ ...info, rawlrcInfo: info })
  export const toRaw = value => value
  export const encodePath = null, updateListMusics = null, getLocalFilePath = null
`
const modules = {
  '@common/utils/mediaMatch/source': '../src/common/utils/mediaMatch/source.ts',
  '@renderer/core/music': '../src/renderer/core/music/local.ts',
}
registerHooks({
  resolve(name, context, next) {
    if (modules[name]) return { shortCircuit: true, url: new URL(modules[name], import.meta.url).href }
    if (name.startsWith('@') || name === './utils') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) }
    return next(name, context)
  },
})
const { refreshPlayLyric } = await import('../src/renderer/core/music/lyricSource.ts')
await refreshPlayLyric()
assert.equal(display.lrc, 'edited')
const copy = { id: 'folder', meta: { filePath: '/music/./song.flac' } }
await refreshPlayLyric(copy, 'lrc')
assert.equal(song.meta.lyricSource, 'lrc')
assert.deepEqual(display, { lrc: 'matched', lxlrc: '', tlrc: '', rlrc: '', rawlrc: 'matched' })
await refreshPlayLyric({ id: song.id, meta: { filePath: '/music/other.flac' } }, 'embedded')
assert.equal(updates, 2)
assert.equal(song.meta.lyricSource, 'lrc')

const pending = Promise.withResolvers()
worker.getMusicFileLyric = () => pending.promise
const old = refreshPlayLyric(copy)
worker.getMusicFileLyric = async() => files
await refreshPlayLyric(copy, 'embedded')
pending.resolve({ lrc: { lyric: 'late' } })
await old
assert.equal(display.lrc, 'embedded')
assert.equal(updates, 3)

files = { embedded: null, lrc: null }
await refreshPlayLyric(copy)
assert.equal(display.lrc, '')
assert.equal(updates, 4)
const loading = refreshPlayLyric(copy)
playMusicInfo.musicInfo = { id: 'next', meta: { filePath: '/music/next.flac' } }
await loading
assert.equal(updates, 4)
console.log('Lyric source, cache, replacement, deletion and track changes passed')
