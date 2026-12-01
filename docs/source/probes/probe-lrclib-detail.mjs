// 详情行 + 429 压力探测（有限度：1 轮并发）
const UA = 'LXMusicLocal/2.11.0 (+https://github.com/lyswhut/lx-music-desktop)'
const BASE = 'https://lrclib.net/api'
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const H = { 'User-Agent': UA, Accept: 'application/json' }

const shape = it => ({
  t: it.trackName, a: it.artistName, al: it.albumName, d: it.duration,
  inst: it.instrumental, ws: it.hasWordSync,
  synced: typeof it.syncedLyrics === 'string' && it.syncedLyrics.length > 0,
  plain: typeof it.plainLyrics === 'string' && it.plainLyrics.length > 0,
  lfBytes: it.lyricsfile ? it.lyricsfile.length : 0, // 只记长度，不打印正文（避免整篇歌词落盘）
})

const cases = [
  ['structured 夜に駆ける/YOASOBI', `track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}`],
  ['structured +album THE BOOK', `track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}&album_name=${q('THE BOOK')}`],
  ['structured 晴天/周杰伦', `track_name=${q('晴天')}&artist_name=${q('周杰伦')}`],
  ['structured 富士山下/陈奕迅', `track_name=${q('富士山下')}&artist_name=${q('陈奕迅')}`],
  ['q=夜に駆ける YOASOBI', `q=${q('夜に駆ける YOASOBI')}`],
  ['q=打上花火', `q=${q('打上花火')}`],
  ['structured 打上花火/DAOKO', `track_name=${q('打上花火')}&artist_name=${q('DAOKO×米津玄師')}`],
]

for (const [label, qs] of cases) {
  const res = await fetch(`${BASE}/search?${qs}`, { headers: H })
  const j = await res.json()
  const rows = j.map(shape)
  const syncedCount = rows.filter(r => r.synced).length
  console.log(`\n### ${label}  status=${res.status} count=${rows.length} synced=${syncedCount}`)
  rows.slice(0, 8).forEach((r, i) => console.log(`${i} | ${r.t} | ${r.a} | ${r.al} | ${r.d}s | inst=${r.inst} ws=${r.ws} synced=${r.synced} plain=${r.plain} lfBytes=${r.lfBytes}`))
  await sleep(500)
}

// 429 探测：一轮 10 并发（带唯一 query 防缓存命中，避免污染常用查询）
console.log('\n### burst 10 concurrent (unique q)')
const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
  fetch(`${BASE}/search?q=${q('rateprobe' + Date.now() + '-' + i)}`, { headers: H })
    .then(async r => ({ i, status: r.status, ra: r.headers.get('retry-after'), rl: r.headers.get('x-ratelimit-remaining'), body: (await r.text()).slice(0, 120) }))
    .catch(e => ({ i, err: e.name + ': ' + e.message }))))
results.forEach(r => console.log(JSON.stringify(r)))
