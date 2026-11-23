// QQ 歌词接口探测：client_search_cp 拿 songmid -> fcg_query_lyric_new.fcg / musicu GetPlayLyricInfo
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const H_FULL = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/', Accept: 'application/json' }
const KW = '打上花火'

const sres = await fetch(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=5&p=1&w=${q(KW)}&cr=1&g_tk=5381`, { headers: H_FULL })
const sj = await sres.json()
const songs = sj.data.song.list
console.log(`search: code=${sj.code} totalnum=${sj.data.song.totalnum} curnum=${sj.data.song.curnum} got=${songs.length}`)
console.log('song[0] keys:', Object.keys(songs[0]).join(','))
const pick = s => ({ songmid: s.songmid, songid: s.songid, media_mid: s.media_mid, name: s.songname, singers: s.singer.map(x => x.name).join('/'), album: s.albumname, interval: s.interval })
songs.forEach((s, i) => console.log(` ${i}`, JSON.stringify(pick(s))))

const target = songs[0]
const decode = b64 => Buffer.from(b64, 'base64').toString('utf8')
const b64ish = t => typeof t === 'string' && t.length > 20 && /^[A-Za-z0-9+/=\s]+$/.test(t.slice(0, 80))

async function lyricProbe(label, url, headers) {
  const t0 = Date.now()
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
  const text = await res.text()
  console.log(`\n### ${label}\n  -> status=${res.status} ct=${res.headers.get('content-type')} ${Date.now() - t0}ms len=${text.length}`)
  console.log(`  raw head: ${text.slice(0, 300).replace(/\s+/g, ' ')}`)
  let j
  try { j = JSON.parse(text) } catch { console.log('  (不是合法 JSON)'); return }
  console.log('  keys:', Object.keys(j).join(','), '| code=', j.code, 'retcode=', j.retcode, 'subcode=', j.subcode)
  for (const k of ['lyric', 'trans', 'roman', 'lyric_t', 'krlyric']) {
    const v = j[k]
    if (typeof v !== 'string') continue
    if (!v) { console.log(`  ${k}: <空>`); continue }
    const decoded = b64ish(v) ? decode(v) : v
    const lines = decoded.split('\n').filter(l => l.trim()).slice(0, 4)
    console.log(`  ${k}: len=${v.length} b64=${b64ish(v)} decodedLen=${decoded.length}`)
    console.log(`  ${k} 前4行: ${JSON.stringify(lines)}`)
    console.log(`  ${k} 是否含HTML实体(&#\\d+;|&quot;): ${/&#\d+;|&quot;|&amp;/.test(decoded)}`)
  }
}

const enc = q(target.songmid)
await lyricProbe('fcg_query_lyric_new 无头', `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc}&format=json&nobase64=0&g_tk=5381`, {})
await sleep(600)
await lyricProbe('fcg_query_lyric_new 带 UA+Referer', `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc}&format=json&nobase64=0&g_tk=5381`, H_FULL)
await sleep(600)
await lyricProbe('fcg_query_lyric_new nobase64=1 带头', `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc}&format=json&nobase64=1&g_tk=5381`, H_FULL)
await sleep(600)
// 不带 format=json（默认 JSONP）
{
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${enc}&g_tk=5381&callback=cb`
  const res = await fetch(url, { headers: H_FULL })
  const t = await res.text()
  console.log(`\n### fcg_query_lyric_new 无 format=json（JSONP）\n  -> status=${res.status} ct=${res.headers.get('content-type')} len=${t.length}`)
  console.log(`  head: ${t.slice(0, 200).replace(/\s+/g, ' ')}`)
}
await sleep(600)

// musicu 歌词接口
const mu = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const body = JSON.stringify({
  comm: { ct: 24, cv: 0 },
  req: {
    module: 'music.musichallSong.PlayLyricInfo',
    method: 'GetPlayLyricInfo',
    param: { songMID: target.songmid, songID: target.songid, format: 1 },
  },
})
const res2 = await fetch(mu, { method: 'POST', headers: { ...H_FULL, 'Content-Type': 'application/json' }, body })
const t2 = await res2.text()
console.log(`\n### musicu GetPlayLyricInfo (POST)\n  -> status=${res2.status} ct=${res2.headers.get('content-type')} len=${t2.length}`)
console.log(`  head: ${t2.slice(0, 400).replace(/\s+/g, ' ')}`)
try {
  const j = JSON.parse(t2)
  console.log('  top keys:', Object.keys(j).join(','), 'code=', j.code)
  const d = j.req?.data
  if (d) {
    console.log('  req.data keys:', Object.keys(d).join(','))
    for (const k of ['lyric', 'trans', 'roman']) {
      const v = d[k]
      if (typeof v !== 'string' || !v) { console.log(`  ${k}: ${typeof v} ${v}`); continue }
      const dec = b64ish(v) ? decode(v) : v
      console.log(`  ${k}: len=${v.length} b64=${b64ish(v)} decodedHead=${JSON.stringify(dec.split('\n').filter(Boolean).slice(0, 3))}`)
    }
  }
} catch { console.log('  (不是合法 JSON)') }
