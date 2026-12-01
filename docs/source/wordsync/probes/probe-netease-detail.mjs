// 网易云逐字字段细查：逐字段枚举 + yv 参数扫描 + 富文本 lrc 结构
// 运行：node docs/source/wordsync/probes/probe-netease-detail.mjs ["关键词"]
// 输出：docs/source/wordsync/probes/netease-detail.log
import fs from 'node:fs/promises'
import path from 'node:path'
import { get, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const KW = process.argv[2] ?? '晴天'
const H = {
  'User-Agent': UA_DESKTOP,
  Referer: 'https://music.163.com/',
  Cookie: 'os=pc; appver=8.9.75; channel=netease',
}

const YRC_LINE = /^\[(\d+),(\d+)\]/
const YRC_WORD = /\(\d+,\d+,\d+\)/g

async function search(kw) {
  const r = await get(`https://music.163.com/api/search/get?s=${q(kw)}&type=1&limit=5&offset=0`, { headers: H })
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  return j?.result?.songs ?? []
}

/** 逐字段描述（不提前 return） */
function dumpFields(j) {
  if (!j) return log('  非 JSON')
  log(`  keys=${Object.keys(j).join(',')} code=${j.code}${j.message ? ' message=' + j.message : ''}`)
  for (const key of Object.keys(j)) {
    const v = j[key]
    if (v == null) continue
    if (typeof v === 'string') {
      if (!v) continue
      const lines = v.replace(/\r/g, '').split('\n').filter(l => l.trim())
      const lineTagged = lines.filter(l => YRC_LINE.test(l)).length
      const wordTags = lines.reduce((n, l) => n + (l.match(YRC_WORD) ?? []).length, 0)
      const richJson = /^\s*\{/.test(lines[0] ?? '')
      log(`    ${key}: string len=${v.length} 行=${lines.length} [s,d]行=${lineTagged} (a,b,c)=${wordTags}${richJson ? ' [富JSON]' : ''}`)
      for (const l of lines.slice(0, 3)) log(`       | ${brief(l, 130)}`)
    } else if (typeof v === 'object') {
      log(`    ${key}: object keys=${Object.keys(v).join(',')}`)
      for (const [k2, v2] of Object.entries(v)) {
        if (typeof v2 !== 'string' || !v2) continue
        const lines = v2.replace(/\r/g, '').split('\n').filter(l => l.trim())
        const lineTagged = lines.filter(l => YRC_LINE.test(l)).length
        const wordTags = lines.reduce((n, l) => n + (l.match(YRC_WORD) ?? []).length, 0)
        log(`      ${key}.${k2}: len=${v2.length} 行=${lines.length} [s,d]行=${lineTagged} (a,b,c)=${wordTags}`)
        for (const l of lines.slice(0, 3)) log(`         | ${brief(l, 130)}`)
      }
    }
  }
}

await fs.mkdir(FIX, { recursive: true })
const songs = await search(KW)
if (!songs.length) { log('无结果'); process.exit(0) }
const song = songs[0]
log(`目标 id=${song.id} ${song.name} / ${(song.artists ?? []).map(a => a.name).join('/')}`)

// 反复用同一首，扫描 yv 取值
for (const [label, url] of [
  ['A /api/song/lyric/v1?lv=-1&kv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1', `https://music.163.com/api/song/lyric/v1?id=${song.id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1`],
  ['B /api/song/lyric/v1?id&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0', `https://music.163.com/api/song/lyric/v1?id=${song.id}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`],
  ['C /api/song/lyric?id&lv=-1&kv=-1&tv=-1&yv=-1', `https://music.163.com/api/song/lyric?id=${song.id}&lv=-1&kv=-1&tv=-1&yv=-1`],
]) {
  await sleep(600)
  log(`\n### ${label}`)
  const r = await get(url, { headers: H })
  log(`  -> status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  dumpFields(j)
}

// 富 JSON 结构细看（如果是 JSON 行，取一行完整打印结构）
const richRes = await get(`https://music.163.com/api/song/lyric/v1?id=${song.id}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`, { headers: H })
const richJ = (() => { try { return JSON.parse(richRes.text) } catch { return null } })()
const richText = typeof richJ?.lrc === 'string' ? richJ.lrc : (richJ?.lrc?.lyric ?? '')
if (typeof richText === 'string' && /^\s*\{/.test(richText)) {
  log('\n### 富 JSON lrc 的单行结构（找含多个 c 的行）')
  const lines = richText.replace(/\r/g, '').split('\n').filter(l => l.trim())
  let printed = 0
  for (const l of lines) {
    let o
    try { o = JSON.parse(l) } catch { continue }
    if (!Array.isArray(o.c) || o.c.length < 3) continue
    log(`  t=${o.t} c.length=${o.c.length}`)
    log(`  原始: ${brief(l, 400)}`)
    log(`  第一个 c 元素 keys=${Object.keys(o.c[0]).join(',')}`)
    if (++printed >= 2) break
  }
  const base = KW.replace(/[\\/:*?"<>|]/g, '_')
  await fs.writeFile(path.join(FIX, `netease-richlyric-${base}.sample.txt`), lines.slice(0, 12).join('\n') + '\n', 'utf8')
  log(`  已保存 fixtures: netease-richlyric-${base}.sample.txt（前 12 行）`)
}

log('\n完成')
