// 紧凑版：只输出每首搜索结果的前 8 行摘要（不打印歌词正文）
const UA = 'LXMusicLocal/2.11.0 (+https://github.com/lyswhut/lx-music-desktop)'
const BASE = 'https://lrclib.net/api'
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const H = { 'User-Agent': UA, Accept: 'application/json' }

const cases = [
  ['structured 夜に駆ける/YOASOBI', `track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}`],
  ['structured 夜に駆ける/YOASOBI/THE BOOK', `track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}&album_name=${q('THE BOOK')}`],
  ['structured 晴天/周杰伦', `track_name=${q('晴天')}&artist_name=${q('周杰伦')}`],
  ['structured 富士山下/陈奕迅', `track_name=${q('富士山下')}&artist_name=${q('陈奕迅')}`],
  ['q=夜に駆ける YOASOBI', `q=${q('夜に駆ける YOASOBI')}`],
  ['q=打上花火', `q=${q('打上花火')}`],
  ['structured 打上花火/DAOKO×米津玄師', `track_name=${q('打上花火')}&artist_name=${q('DAOKO×米津玄師')}`],
]

for (const [label, qs] of cases) {
  const t0 = Date.now()
  const res = await fetch(`${BASE}/search?${qs}`, { headers: H })
  const arr = await res.json()
  const rows = arr.map(it => ({
    t: it.trackName, a: it.artistName, al: it.albumName, d: it.duration,
    inst: it.instrumental, ws: it.hasWordSync,
    synced: !!it.syncedLyrics, plain: !!it.plainLyrics,
    lfBytes: it.lyricsfile ? it.lyricsfile.length : 0,
  }))
  console.log(`\n### ${label} | status=${res.status} | ${Date.now() - t0}ms | count=${rows.length} | synced=${rows.filter(r => r.synced).length}`)
  rows.slice(0, 6).forEach((r, i) =>
    console.log(`  ${i} ${r.t} / ${r.a} / ${r.al} / ${r.d}s / inst=${r.inst} ws=${r.ws} synced=${r.synced} plain=${r.plain} lfBytes=${r.lfBytes}`))
  await sleep(500)
}
