// 网易云 YRC 格式解剖：明文 [s,d](s,d,0) 的语义 + 富 JSON 是否带词级时间
// 运行：node docs/source/wordsync/probes/probe-netease-yrc-format.mjs
// 输出：docs/source/wordsync/probes/netease-yrc-format.log
import fs from 'node:fs/promises'
import path from 'node:path'
import { get, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

resetClock()
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const H = { 'User-Agent': UA_DESKTOP, Referer: 'https://music.163.com/', Cookie: 'os=pc; appver=8.9.75; channel=netease' }

const ID = process.argv[2] ?? '65766' // 富士山下 / 陈奕迅
const NAME = process.argv[3] ?? '富士山下'

const LINE = /^\[(\d+),(\d+)\]/
const WORD = /\((\d+),(\d+),(\d+)\)/g

await fs.mkdir(FIX, { recursive: true })

// A) 明文 YRC（老接口 + yv=-1）
log('=== A) /api/song/lyric?os=pc&yv=-1 明文 yrc')
const a = await get(`https://music.163.com/api/song/lyric?os=pc&id=${ID}&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1`, { headers: H })
const aj = JSON.parse(a.text)
log(`  keys=${Object.keys(aj).join(',')} code=${aj.code}`)
for (const k of ['yrc', 'ytlrc', 'yromalrc', 'lrc', 'tlyric', 'klyric']) {
  const v = aj[k]
  const t = typeof v === 'string' ? v : (v?.lyric ?? '')
  log(`  ${k}: ${t ? `len=${t.length}` : '<无>'}`)
}
const yrcText = typeof aj.yrc === 'string' ? aj.yrc : (aj.yrc?.lyric ?? '')
if (yrcText) {
  const lines = yrcText.replace(/\r/g, '').split('\n').filter(l => l.trim())
  log(`  行数=${lines.length}`)
  log('  前 8 行:')
  for (const l of lines.slice(0, 8)) log(`   | ${brief(l, 150)}`)

  // 统计语义：字级 start 是"绝对 ms"还是"相对行首"
  let absCount = 0
  let relCount = 0
  let zeroAtNonZeroLine = 0
  let lineCount = 0
  let wordTotal = 0
  let emptyLines = 0
  const samples = []
  for (const l of lines) {
    const lm = LINE.exec(l)
    if (!lm) { samples.push({ kind: 'noLineTag', line: l }); continue }
    lineCount++
    const lineStart = +lm[1]
    const body = l.slice(lm[0].length)
    const ws = [...body.matchAll(WORD)].map(m => ({ start: +m[1], dur: +m[2], flag: +m[3], text: '' }))
    wordTotal += ws.length
    if (!ws.length) { emptyLines++; continue }
    if (lineStart > 0 && ws[0].start === 0) zeroAtNonZeroLine++
    if (ws[0].start >= lineStart) absCount++
    else if (ws[0].start === 0) relCount++
    if (samples.length < 6 && lineStart > 5000) {
      samples.push({ kind: 'line', lineStart, lineDur: +lm[2], firstWordStart: ws[0].start, text: brief(body, 80) })
    }
  }
  log(`  带 [s,d] 行=${lineCount} 词级标签=${wordTotal} 无词标签行=${emptyLines} 无行标签行=${lines.length - lineCount}`)
  log(`  首词 start >= 行 start 的行数=${absCount}；行 start>0 但首词 start=0 的行数=${zeroAtNonZeroLine}`)
  log(`  → 判定: ${zeroAtNonZeroLine > absCount / 2 ? '相对行首(relative)' : '绝对毫秒(absolute)'}`)
  for (const s of samples) log(`   sample: ${JSON.stringify(s)}`)

  await fs.writeFile(path.join(FIX, `netease-yrc-${NAME}.decoded.yrc.txt`), yrcText, 'utf8')
  log(`  已保存 fixtures: netease-yrc-${NAME}.decoded.yrc.txt`)
}

// B) 富 JSON（/api/song/lyric/v1），确认 c[] 里是否有词级时间
log('\n=== B) /api/song/lyric/v1 富 JSON 的 c[] 结构')
await sleep(500)
const b = await get(`https://music.163.com/api/song/lyric/v1?id=${ID}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`, { headers: H })
const bj = JSON.parse(b.text)
log(`  keys=${Object.keys(bj).join(',')}`)
const rich = typeof bj.lrc?.lyric === 'string' ? bj.lrc.lyric : ''
if (rich) {
  const rlines = rich.replace(/\r/g, '').split('\n').filter(l => l.trim())
  log(`  行数=${rlines.length}`)
  const jsonLine = rlines.find(l => l.trim().startsWith('{') && l.includes('"c"'))
  log(`  首个 JSON 行 keys: ${jsonLine ? Object.keys(JSON.parse(jsonLine)).join(',') : 'n/a'}`)
  // 找一行 c 长度 > 5 的（真正的歌词行）
  let found = 0
  for (const l of rlines) {
    let o
    try { o = JSON.parse(l) } catch { continue }
    if (!Array.isArray(o.c) || o.c.length < 5) continue
    log(`  t=${o.t} c.length=${o.c.length} 每个 c 元素 keys=${[...new Set(o.c.flatMap(x => Object.keys(x)))].join('|')}`)
    log(`  原始前 300: ${brief(l, 300)}`)
    if (++found >= 2) break
  }
  if (!found) log('  （没有 c 长度 > 5 的行：富 JSON 只用于制作人/credit 行）')
}

log('\n完成')
