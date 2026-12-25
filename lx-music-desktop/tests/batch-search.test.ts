import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// 保留实际的搜索调度、评分和去重，记录每个来源收到的查询。
const queries = []
const music = { name: '星光 (Live)', singer: '歌手甲', interval: '03:00', meta: { albumName: '演唱会', filePath: '/歌手甲 - 星光.flac' } }
const track = { name: music.name, singer: music.singer, durationSec: 180, albumName: music.meta.albumName }
globalThis.search = async query => {
  queries.push(query)
  return [
    { ...track, id: 'otherArtist', singer: '乙' },
    { ...track, id: 'otherAlbum', albumName: '精选' },
    { ...track, id: 'original' },
  ]
}
const stub = `
  export default { id: 'qq', search: globalThis.search }
  export const log = { debug() {} }, getWordSync = null, request = null, MAX_IMAGE_BYTES = 0, mediaMatchError = null
`
registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('./providers/') || ['@common/utils', '@common/utils/request', './coverFile', './errors'].includes(name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) }
    }
    if (name.startsWith('@common/')) return next(new URL('../src/' + name.slice(1) + '.ts', import.meta.url).href, context)
    return next(name === './normalize' ? './normalize.ts' : name, context)
  },
})

for (const [kind, count] of [['mediaMatch', 3], ['coverMatch', 2]]) {
  const { createQuery, searchCandidates } = await import('../src/main/modules/' + kind + '/matcher.ts')
  const query = createQuery(music)
  const ranked = await searchCandidates(query, undefined, true)
  assert.equal(queries.length, count)
  for (const sent of queries.splice(0)) {
    assert.deepEqual(sent, {
      name: music.name, singer: '', albumName: '', durationSec: null, fileStem: '',
      variants: [music.name, '星光'],
    })
  }
  assert.equal(ranked[0].id, 'original')
  assert.equal(ranked[0].score, 1)
  assert.ok(ranked.find(item => item.id === 'otherArtist').score < 0.9)
  const manual = createQuery(music, '手动关键词 歌手甲')
  await searchCandidates(manual)
  assert.equal(queries.length, count)
  for (const sent of queries.splice(0)) assert.deepEqual(sent.variants, ['手动关键词 歌手甲'])
}
console.log('批量仅按歌名搜索、本地歌手与专辑排序、手动关键词通过')
