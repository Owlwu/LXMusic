import assert from 'node:assert/strict'
import { analyze, scanTracks, strategies, type Track } from '../src/common/utils/tagScan/index.ts'
import { samples, summarize } from '../src/common/utils/tagScan/report.ts'

const album = '¥¢¥¹¥È¥é¥¨¥¢¤Î°×¤­ÓÀßh ¥ª¥ê¥¸¥Ê¥ë¥µ¥¦¥ó¥É¥È¥é¥Ã¥¯ ¥×¥é¥¹'
const song = { file: '/private/3-02. 深雪.flac', title: '深雪', album, artists: ['ÈÌ', 'Björk'] }
const [result] = analyze([song])
assert.deepEqual(result.findings.map(f => f.status), ['high', 'normal', 'review', 'normal'])
assert.equal(result.findings[0].candidates[0].text, 'アストラエアの白き永遠 オリジナルサウンドトラック プラス')
assert.equal(result.findings[2].candidates[0].text, '忍')
assert.equal(song.artists[0], 'ÈÌ')

const clean: Track = { ...song, album: 'Café', artists: ['José', 'Beyoncé', 'Mötley Crüe', 'Björk', '中文 / 日本語 🎵'] }
assert.ok(analyze([clean])[0].findings.every(f => f.status === 'normal'))
const utf = Buffer.from('日本語').toString('latin1')
const bad = analyze([{ ...clean, title: utf, artists: ['�', 'A\u0001B'] }])[0].findings
assert.equal(bad[1].candidates[0].text, '日本語')
assert.equal(bad[2].status, 'loss')
assert.equal(bad[3].status, 'suspect')
assert.equal(strategies[0].verify('ÈÌ', '般'), false)
const ambiguous = analyze([{ ...clean, title: 'CafÃ©' }])[0].findings[1]
assert.equal(ambiguous.status, 'review')
assert.equal(ambiguous.candidates.length, 2)

const short = { ...song, album: 'Album' }
const anchor = { ...short, file: '/private/2.flac', title: album }
const other = { ...short, file: '/other/3.flac' }
const isolated = analyze([short, other, anchor])
assert.equal(isolated[0].findings[2].status, 'review')
assert.equal(isolated[1].findings[2].status, 'normal')
assert.equal(analyze([anchor, short])[1].findings[2].status, 'review')

let done = 0
const results = await scanTracks(['a', 'b', 'c', 'd', 'e'], async file => {
  if (file === 'b') throw new Error('private/path')
  return clean
}, () => done >= 4, count => { done = count })
const report = summarize(results)
assert.equal(report.scanned, 4)
assert.equal(report.failed, 1)
assert.equal(report.affected, 0)
assert.equal(samples(report.rows).length, 1)
report.rows[0].feedback = 'missed'
assert.equal(samples(report.rows).length, 2)
assert.ok(!JSON.stringify(report).includes('private'))
console.log('Tag scan diagnostics, album isolation, cancellation and local samples passed')
assert.ok(!result.findings[0].reasons.some(reason => reason.includes('UTF-8')))
const many = Array.from({ length: 10000 }, (_, i) => ({ ...(i % 100 ? clean : song), file: '/music/' + i + '.flac' }))
const bulk = summarize(analyze(many))
assert.equal(bulk.affected, 100)
assert.equal(samples(bulk.rows).length, 200)
console.log('10,000-track mixed library passed')
