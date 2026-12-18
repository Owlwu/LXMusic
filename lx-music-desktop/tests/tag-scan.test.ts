import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyze, readTrack, scanTracks, strategies, type Track } from '../src/common/utils/tagScan/index.ts'
import { canMark, markRows, groupFeedback, samples, summarize } from '../src/common/utils/tagScan/report.ts'

const album = '¥¢¥¹¥È¥é¥¨¥¢¤Î°×¤­ÓÀßh ¥ª¥ê¥¸¥Ê¥ë¥µ¥¦¥ó¥É¥È¥é¥Ã¥¯ ¥×¥é¥¹'
const song = { file: '/private/3-02. 深雪.flac', title: '深雪', album, artists: ['ÈÌ', 'Björk'] }
const [result] = analyze([song])
assert.deepEqual(result.findings.map(f => f.status), ['high', 'normal', 'review', 'normal'])
assert.equal(result.findings[0].candidates[0].text, 'アストラエアの白き永遠 オリジナルサウンドトラック プラス')
assert.equal(result.findings[2].candidates[0].text, '忍')
assert.equal(song.artists[0], 'ÈÌ')

// 以合成样本复现长字段、控制字符、末尾空格和英文后缀，避免记录个人曲库明细。
for (const [original, expected] of [
  ['ÐÇ¿ÕÒô\u0098S ', '星空音楽 '],
  ['´ºÏÄÇï¶¬', '春夏秋冬'],
  ['³¯ÈÕ¤Î¹â(Example)', '朝日の光(Example)'],
]) {
  const artist = analyze([{ ...song, artists: [original] }])[0].findings[2]
  assert.equal(artist.status, 'review')
  assert.equal(artist.candidates[0].text, expected)
}

const repeated = analyze([{ ...song, album: '¥¢¥¹¥È ¥¢¥¹¥È' }])[0].findings
assert.equal(repeated[0].status, 'review')
assert.equal(repeated[2].status, 'normal')
strategies.push({
  id: 'test-only', version: 1,
  detect: original => original === 'sample#',
  signal: original => original === 'sample#' ? 'test signal' : undefined,
  repair: () => ['restored'],
  verify: (original, text) => original === 'sample#' && text === 'restored',
})
assert.equal(analyze([{ ...song, title: 'sample#' }])[0].findings[1].status, 'review')
strategies.pop()
const clean: Track = { ...song, album: 'Café', artists: ['José', 'Beyoncé', 'Mötley Crüe', 'Björk', '中文 / 日本語 🎵'] }
assert.ok(analyze([clean])[0].findings.every(f => f.status === 'normal'))
const multilingual = ['Édith Piaf', 'Sigur Rós', 'ÅÄÖÜ', 'öäüß', 'Íñ', '宇多田ヒカル', '鄧麗君', '林', '★☆ ♫ ♭', 'A×B', 'カナと繁體字', 'Björk 🎵']
assert.ok(analyze([{ ...clean, artists: multilingual }])[0].findings.every(f => f.status === 'normal'))
// 合法分行保留原文；孤立控制字符、空行及分行之外的乱码仍须检查。
for (const sep of ['\n', '\r\n']) {
  const album = 'アニメ主題歌「春」' + sep + '歌：風、雪（合唱）'
  const [finding] = analyze([{ ...clean, album }])[0].findings
  assert.equal(finding.status, 'normal')
  assert.equal(finding.original, album)
}
for (const album of ['A\rB', 'A\nB\u0000', 'A\nB\u008f', 'A\n\nB', 'A\n', '\nB']) {
  assert.equal(analyze([{ ...clean, album }])[0].findings[0].status, 'suspect')
}
const mixed = '\u00e2\u008f\u0153\u00ab'
const [plain, matched] = analyze(['曲目', '合唱 鈴湯'].map(name => ({
  ...clean, file: '/test/' + name + '.flac', artists: [mixed],
}))).map(track => track.findings[2])
for (const finding of [plain, matched]) {
  assert.equal(finding.status, 'review')
  assert.deepEqual(finding.candidates.map(c => c.text), ['鈴湯', '竢忰'])
  assert.equal(finding.candidates[0].strategy, 'win1252-mixed-gbk')
  assert.equal(finding.candidates[1].strategy, 'win1252-mixed-shift-jis')
  assert.equal(finding.original, mixed)
}
assert.ok(matched.candidates[0].score > matched.candidates[1].score)
assert.ok(analyze([{ ...clean, artists: ['Cœur', 'Œuvre', '“夜” • 風', '鈴湯'] }])[0].findings.every(f => f.status === 'normal'))
for (const text of ['\u008f', 'œ\u008f🎵', 'œ\u008f\u0080', 'œ\u008f�']) {
  assert.ok(analyze([{ ...clean, title: text }])[0].findings[1].candidates.length === 0)
}
const utf = Buffer.from('日本語').toString('latin1')
const bad = analyze([{ ...clean, title: utf, artists: ['�', 'A\u0001B'] }])[0].findings
assert.equal(bad[1].candidates[0].text, '日本語')
assert.equal(bad[2].status, 'loss')
assert.equal(bad[3].status, 'suspect')
assert.equal(strategies[0].verify('ÈÌ', '般'), false)
const ambiguous = analyze([{ ...clean, title: 'CafÃ©' }])[0].findings[1]
assert.equal(ambiguous.status, 'review')
assert.equal(ambiguous.candidates.length, 2)
assert.equal(ambiguous.candidates[0].score, 0)
const once = Buffer.from('éclair').toString('latin1')
const twice = Buffer.from(once).toString('latin1')
assert.ok(!analyze([{ ...clean, title: twice }])[0].findings[1].candidates.some(c => c.text === once))
const wrongAlbum = analyze([{ ...song, album: 'A' }, { ...song, title: album, album: 'B' }])
assert.equal(wrongAlbum[0].findings[2].status, 'normal')
const feedback = summarize(analyze([song, clean]))
feedback.rows[0].feedback = 'wrongCandidate'
feedback.rows[1].feedback = 'missed'
const groups = groupFeedback(feedback.rows)
assert.equal(groups.find(g => g.field === 'title')?.counts.missed, 1)
assert.equal(groups.find(g => g.field === 'title')?.counts.unmarked, 1)
assert.equal(groups.find(g => g.status === 'high')?.counts.wrongCandidate, 1)
assert.deepEqual(groupFeedback(samples(feedback.rows), groups).find(g => g.field === 'title')?.counts, { missed: 1, unmarked: 1 })

const annotation = summarize(analyze(Array.from({ length: 20 }, () => song)))
const issues = annotation.rows.filter(r => r.status !== 'normal')
const normal = annotation.rows.filter(r => r.status === 'normal')
assert.equal(markRows(issues, 'wrongCandidate'), true)
assert.equal(samples(annotation.rows).filter(r => r.feedback === 'wrongCandidate').length, 40)
assert.equal(markRows([issues[0], normal[0]], 'missed'), false)
assert.equal(issues[0].feedback, 'wrongCandidate')
assert.equal(markRows(normal, 'missed'), true)
assert.equal(markRows(normal, 'falsePositive'), false)
issues[0].expected = '人工值'
assert.equal(markRows(issues, 'correct'), true)
assert.equal(issues[0].expected, '')
assert.equal(markRows(normal, ''), true)
assert.equal(samples(annotation.rows).length, 40)
assert.equal(canMark({ ...issues[0], status: 'error' }, 'correct'), false)
assert.equal(canMark({ ...issues[0], candidates: [] }, 'wrongCandidate'), false)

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

const digest = async(file: string) => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
const root = fileURLToPath(new URL('../../localmusic/', import.meta.url))
const files = existsSync(root)
  ? readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => /\.(flac|ogg)$/i.test(name)).map(name => path.join(root, name))
  : []
const sample = process.env.LX_TAG_SAMPLE
if (sample) files.push(sample)
if (files.length) {
  const before = []
  for (const file of files) before.push(await digest(file))
  const scanned = await scanTracks(files, readTrack, () => false, () => {})
  assert.equal(summarize(scanned).failed, 0)
  for (const [i, file] of files.entries()) assert.equal(await digest(file), before[i])
  if (sample) assert.deepEqual(scanned.at(-1)?.findings, result.findings.slice(0, 3))
  console.log('SHA-256 unchanged for %d audio files', files.length)
}
