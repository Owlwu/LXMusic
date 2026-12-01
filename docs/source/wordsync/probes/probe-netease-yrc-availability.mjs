// 网易云 yrc 字段可用性判定：按"歌名+歌手"精确挑中主版本，再扫 yv 取值
// 运行：node docs/source/wordsync/probes/probe-netease-yrc-availability.mjs
// 输出：docs/source/wordsync/probes/netease-yrc-availability.log
import { get, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const H = {
  'User-Agent': UA_DESKTOP,
  Referer: 'https://music.163.com/',
  Cookie: 'os=pc; appver=8.9.75; channel=netease',
}

const CASES = [
  { kw: '晴天 周杰伦', wantName: '晴天', wantArtist: '周杰伦' },
  { kw: '富士山下 陈奕迅', wantName: '富士山下', wantArtist: '陈奕迅' },
  { kw: '夜に駆ける YOASOBI', wantName: '夜に駆ける', wantArtist: 'YOASOBI' },
]

const YRC_LINE = /^\[(\d+),(\d+)\]/
const YRC_WORD = /\(\d+,\d+,\d+\)/g

async function search(kw) {
  const r = await get(`https://music.163.com/api/search/get?s=${q(kw)}&type=1&limit=10&offset=0`, { headers: H })
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  return j?.result?.songs ?? []
}

const pick = (list, { wantName, wantArtist }) => {
  const exact = list.filter(s => s.name === wantName && (s.artists ?? []).some(a => a.name.includes(wantArtist)))
  return exact[0] ?? list.find(s => s.name.includes(wantName)) ?? list[0]
}

/** 扫描多个接口/参数组合，返回哪些组合出现了 yrc */
async function probeSong(song, tag) {
  const id = song.id
  log(`\n### [${tag}] id=${id} ${song.name} / ${(song.artists ?? []).map(a => a.name).join('/')} (${song.duration}ms)`)
  const urls = [
    ['v1 yv=-1', `https://music.163.com/api/song/lyric/v1?id=${id}&lv=-1&kv=-1&tv=-1&rv=-1&yv=-1&ytv=-1&yrv=-1`],
    ['v1 yv=0 ', `https://music.163.com/api/song/lyric/v1?id=${id}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`],
    ['old yv=-1', `https://music.163.com/api/song/lyric?os=pc&id=${id}&lv=-1&kv=-1&tv=-1&yv=-1`],
  ]
  let any = false
  for (const [label, url] of urls) {
    await sleep(400)
    const r = await get(url, { headers: H })
    const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
    const keys = j ? Object.keys(j) : []
    const hasYrc = keys.includes('yrc')
    if (hasYrc) any = true
    const yrcText = typeof j?.yrc === 'string' ? j.yrc : (j?.yrc?.lyric ?? '')
    const lines = yrcText ? yrcText.replace(/\r/g, '').split('\n').filter(l => l.trim()) : []
    const lineTagged = lines.filter(l => YRC_LINE.test(l)).length
    const words = lines.reduce((n, l) => n + (l.match(YRC_WORD) ?? []).length, 0)
    log(`  ${label}: status=${r.status} keys=[${keys.join(',')}] hasYrc=${hasYrc} yrcLen=${yrcText.length} [s,d]行=${lineTagged} (a,b,c)=${words}`)
    if (hasYrc && lines.length) {
      for (const l of lines.slice(0, 3)) log(`     yrc| ${brief(l, 140)}`)
    }
    // 顺带看 klyric / lt_lyric 之类是否带词级
    for (const alt of ['klyric', 'lyric', 'lrc']) {
      const v = j?.[alt]
      const t = typeof v === 'string' ? v : (v?.lyric ?? '')
      if (!t) continue
      const w = (t.match(YRC_WORD) ?? []).length
      if (w) log(`     ${alt} 里也有 (a,b,c) 标签 ${w} 个`)
    }
  }
  return any
}

let hits = 0
for (const c of CASES) {
  const list = await search(c.kw)
  if (!list.length) { log(`\n[${c.kw}] 无搜索结果`); continue }
  log(`\n[${c.kw}] 前 4 个: ${list.slice(0, 4).map(s => `${s.id}:${s.name}/${(s.artists ?? []).map(a => a.name).join('&')}`).join(' | ')}`)
  const song = pick(list, c)
  if (await probeSong(song, c.kw)) hits++
}

log(`\n结论：${hits}/${CASES.length} 首在公开 GET 接口下拿到 yrc 字段`)
log('完成')
