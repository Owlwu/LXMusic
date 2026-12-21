import assert from 'node:assert/strict'
import { adjacentIndex, adjacentHistory, createNextTrackCache } from '../src/core/player/queue.ts'

const pick = (mode, index, step = 1, automatic = true) =>
  adjacentIndex(mode, index, 3, step, automatic, (min, max) => max - 1)
assert.equal(pick('list', 2), -1)
assert.equal(pick('listLoop', 2), 0)
assert.equal(pick('list', 0, -1), 2)
assert.equal(pick('singleLoop', 1), 1)
assert.equal(pick('none', 1), -1)
assert.equal(pick('random', 0), 2)
for (const mode of ['singleLoop', 'none', 'list']) {
  assert.equal(pick(mode, 0, -1, false), 2)
  assert.equal(pick(mode, 2, 1, false), 0)
}
for (const step of [1, -1]) {
  const history = ['a', 'removed1', 'removed2', 'b'].map(id => ({ musicInfo: { id }, listId: 'L' }))
  const item = adjacentHistory(history, step === 1 ? 'a' : 'b', 'L', [{ id: 'a' }, { id: 'b' }], step,
    index => history.splice(index, 1))
  assert.equal(item.musicInfo.id, step === 1 ? 'b' : 'a')
  assert.deepEqual(history.map(entry => entry.musicInfo.id), ['a', 'b'])
}
const cache = createNextTrackCache()
const pending = cache.snapshot()
assert.equal(cache.save(pending, 'first'), 'first')
assert.equal(cache.save(pending, 'second'), 'first')
cache.reset()
assert.equal(cache.save(pending, 'late'), null)
assert.equal(cache.snapshot().value, null)
console.log('Queue modes, manual navigation and deleted history passed')
