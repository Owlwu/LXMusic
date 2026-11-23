// 网易云 YRC（逐字）探测：搜索 -> 多套接口变体 -> 是否有 yrc 字段 -> 行格式
// 运行：node docs/source/wordsync/probes/probe-netease-yrc.mjs ["关键词"]
// 输出：docs/source/wordsync/probes/netease-yrc.log
import fs from 'node:fs/promises'
import path from 'node:path'
import { get, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const KW = process.argv[2] ?? '打上花火'

// 带匿名 cookie 的 header（网易云对无 cookie 的请求常常只回行级）
const H_PLAIN = { 'User-Agent': UA_DESKTOP, Referer: 'https://music.163.com/' }
const H_COOKIE = {
  ...H_PLAIN,
  Cookie: 'os=pc; appver=8.9.75; osver=Microsoft-Windows-10-Professional-build-19045-64bit; channel=netease',
}

const YRC_LINE = /^\[(\d+),(\d+)\]/
const YRC_WORD_TAG = /\(\d+,\d+,\d+\)/g

async function search(kw) {
  const url = `https://music.163.com/api/search/get?s=${q(kw)}&type=1&limit=10&offset=0`
  const r = await get(url, { headers: H_PLAIN })
  log(`搜索 status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  const list = j?.result?.songs ?? []
  log(`  code=${j?.code} songs=${list.length}`)
  for (const [i, s] of list.slice(0, 5).entries()) {
    log(`  #${i} id=${s.id} ${s.name} / ${(s.artists ?? []).map(a => a.name).join('/')} duration=${s.duration}ms album=${s.album?.name ?? ''}`)
  }
  return list
}

function describeLyric(j, label) {
  if (!j) return log(`  ${label}: 非 JSON`)
  log(`  ${label}: keys=${Object.keys(j).join(',')}`)
  for (const key of ['lrc', 'tlyric', 'romalrc', 'yrc', 'ytlrc', 'yromalrc', 'klyric']) {
    const v = j[key]
    if (!v) continue
    const text = typeof v === 'string' ? v : (v.lyric ?? '')
    if (!text) { log(`    ${key}: <空>`); continue }
    const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim())
    const withLine = lines.filter(l => YRC_LINE.test(l))
    const wordTags = lines.reduce((n, l) => n + (l.match(YRC_WORD_TAG) ?? []).length, 0)
    log(`    ${key}: len=${text.length} 行=${lines.length} [start,dur]行=${withLine.length} (a,b,c)标签=${wordTags}`)
    for (const l of lines.slice(0, 4)) log(`      | ${brief(l, 150)}`)
    return { key, text, wordTags }
  }
  log(`    （没有任何歌词字段）`)
  return null
}

await fs.mkdir(FIX, { recursive: true })

const songs = await search(KW)
if (!songs.length) { log('无搜索结果'); process.exit(0) }
const song = songs[0]
globalThis.__neId = song.id
console.log(`\n>>> 目标 id=${song.id} ${song.name}`)

// 变体 1：老 api/song/lyric（lv=-1 期望拿到 yrc）
const variants = [
  ['v1 api/song/lyric?lv=-1&kv=-1&tv=-1', `https://music.163.com/api/song/lyric?id=${song.id}&lv=-1&kv=-1&tv=-1`, H_PLAIN],
  ['v2 api/song/lyric?lv=-1&kv=-1&tv=-1&rv=-1&yv=-1', `https://music.163.com/api/song/lyric?id=${song.id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1`, H_PLAIN],
  ['v3 api/song/lyric/v1?lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0（带匿名 Cookie）', `https://music.163.com/api/song/lyric/v1?id=${song.id}&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`, H_COOKIE],
  ['v4 api/song/lyric/v1（无 Cookie）', `https://music.163.com/api/song/lyric/v1?id=${song.id}&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`, H_PLAIN],
  ['v5 lyric/new?id=..&lv=-1&yv=-1&ytv=-1&yrv=-1', `https://music.163.com/api/song/lyric/new?id=${song.id}&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1`, H_PLAIN],
]

let saved = false
for (const [label, url, headers] of variants) {
  await sleep(600)
  log(`\n### ${label}`)
  const r = await get(url, { headers })
  log(`  -> status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  if (r.status !== 200) { log(`  head: ${brief(r.text, 160)}`); continue }
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  const got = describeLyric(j, 'lyric')
  if (got && !saved && got.wordTags > 0) {
    const base = KW.replace(/[\\/:*?"<>|]/g, '_')
    await fs.writeFile(path.join(FIX, `netease-yrc-${base}.decoded.${got.key}.txt`), got.text, 'utf8')
    await fs.writeFile(path.join(FIX, `netease-lyric-response-${base}.envelope.json`), JSON.stringify({ code: j.code, keys: Object.keys(j), yrcSample: (j.yrc?.lyric ?? '').split('\n').slice(0, 6) }, null, 2), 'utf8')
    log(`  已保存 fixtures: netease-yrc-${base}.decoded.${got.key}.txt`)
    saved = true
  }
}

log('\n完成')
