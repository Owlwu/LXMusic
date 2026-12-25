import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { setImmediate } from 'node:timers/promises'

// 让文件枚举、搜索分别停在可控制的等待点，验证页面切换和取消。
const song = { source: 'local', id: 'a', name: '歌曲', singer: '歌手', meta: { filePath: '/a.mp3' } }
const pending = Promise.withResolvers()
const search = Promise.withResolvers()
globalThis.background = { song, pending, search }
const stub = `
  const { song, pending, search } = globalThis.background
  export const ref = value => ({ value }), reactive = value => value
  export const useI18n = () => key => key, dialog = { confirm: async () => true }
  export const defaultList = {}, loveList = {}, userLists = [], tempList = {}
  export const getListMusics = () => pending.promise, getListMusicsFromCache = () => [song]
  export const mediaMatchGetFileState = async () => ({fileExists: true, hasSidecarLyric: true})
  export const coverMatchSearch = () => search.promise
  export const coverMatchApply = async params => params.onlyIfMissing ? null : {}
  export const mediaMatchApplyLrc = null, mediaMatchGetLyric = null, mediaMatchSearch = null
  export const refreshPlayLyric = null, refreshPlayCover = null, setMusicLyricSource = null
`
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@common/utils/mediaMatch/') || name === '@common/utils/audioFolder') {
      return next(new URL('../src/' + name.slice(1) + '.ts', import.meta.url).href, context)
    }
    if (name.startsWith('@')) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) }
    if (name === './batchScope') return next(name + '.js', context)
    if (name.startsWith('./') && !name.endsWith('.js')) return next(name + '.ts', context)
    return next(name, context)
  },
})
const bg = await import('../src/renderer/views/List/MusicList/useBatchMatch.js')
const options = { listId: 'one', scope: 'list', lyric: true, cover: true }
const page = bg.default()
assert.equal(await page.startBatchMatch(options), true)
assert.equal(bg.batchProgress.phase, 'preparing')
assert.equal(bg.isShowBatchMatch.value, false)
const nextPage = bg.default()
assert.equal(await nextPage.startBatchMatch(options), false)
bg.cancelBatchMatch()
pending.resolve([song])
await setImmediate()
assert.equal(bg.batchProgress.canceled, true)
assert.equal(bg.isBatchRunning.value, false)
assert.equal(await nextPage.startBatchMatch(options), true)
await setImmediate()
assert.equal(bg.batchProgress.phase, 'matching')
bg.isShowBatchMatch.value = true
bg.hideBatchMatch()
assert.equal(bg.isBatchRunning.value, true)
search.resolve({ candidates: [{ ...song, score: 1 }] })
await setImmediate()
assert.equal(bg.isShowBatchMatch.value, false)
assert.equal(bg.batchProgress.phase, 'done')
assert.equal(bg.batchProgress.skipped, 1)
assert.equal(bg.batchProgress.failed, 0)
assert.equal(bg.batchProgress.cover, 0)
bg.hideBatchMatch()
assert.equal(bg.batchProgress.phase, 'idle')
console.log('后台任务跨页面、取消、收起、重复启动保护和跳过已补项通过')
