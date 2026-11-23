// 补充：pure/isonly/pay 字段与纯音乐歌词表现 + 生成截断 fixtures
import { writeFileSync } from 'node:fs'
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const H = { 'User-Agent': DESKTOP, Referer: 'https://y.qq.com/' }
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const OUT = '..\\fixtures'

const sres = await fetch(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=6&p=1&w=${q('打上花火')}&cr=1&g_tk=5381`, { headers: H })
const sj = await sres.json()
sj.data.song.list.forEach((x, i) => console.log(`${i} ${x.songname} | pure=${x.pure} isonly=${x.isonly} payplay=${x.pay?.payplay} interval=${x.interval} mid=${x.songmid}`))

// 纯音乐候选（钢琴版）歌词表现
const pureItem = sj.data.song.list.find(x => /纯音乐|Inst/i.test(x.songname)) || sj.data.song.list[3]
const lres = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(pureItem.songmid)}&format=json&nobase64=0&g_tk=5381`, { headers: H })
console.log(`\npure item lyric: mid=${pureItem.songmid} name=${pureItem.songname} body=${(await lres.text()).slice(0, 200)}`)
await sleep(600)

// === fixtures ===
const trunc = (s, n = 4) => (s || '').split('\n').slice(0, n).join('\n')

// 1. LRCLIB 搜索结果条目（截断歌词到 4 行）
const lr = await fetch(`https://lrclib.net/api/search?track_name=${q('打上花火')}&artist_name=${q('DAOKO×米津玄師')}`, {
  headers: { 'User-Agent': 'LXMusicLocal/2.11.0 (+https://github.com/lyswhut/lx-music-desktop)', Accept: 'application/json' },
})
const lrj = await lr.json()
const it = lrj[0]
const lrSample = {
  _note: 'LRCLIB /api/search 单条结果，歌词字段已截断为前 4 行（原响应 ~3.3KB/条，数组固定 ≤20 条）',
  id: it.id,
  name: it.name,
  trackName: it.trackName,
  artistName: it.artistName,
  albumName: it.albumName,
  duration: it.duration,
  instrumental: it.instrumental,
  hasWordSync: it.hasWordSync,
  plainLyrics: trunc(it.plainLyrics) + '\n…(截断)',
  syncedLyrics: trunc(it.syncedLyrics) + '\n…(截断)',
  lyricsfile: typeof it.lyricsfile === 'string' ? it.lyricsfile.slice(0, 120) + '…(截断, YAML 原始行级数据)' : it.lyricsfile,
}
writeFileSync(`${OUT}\\lrclib-search-item.sample.json`, JSON.stringify(lrSample, null, 2) + '\n', 'utf8')
console.log('\nwrote lrclib-search-item.sample.json')

// 2. LRCLIB 404 响应
writeFileSync(`${OUT}\\lrclib-get-404.sample.json`,
  JSON.stringify({ _note: 'GET /api/get 精确匹配失败时的响应', body: { message: 'Failed to find specified track', name: 'TrackNotFound', statusCode: 404 } }, null, 2) + '\n', 'utf8')

// 3. QQ 搜索条目
const qqS = sj.data.song.list[0]
const pick = {
  _note: 'QQ client_search_cp 搜索结果单条（已删除 stream/size*/preview/switch 等与歌词无关字段）',
  albumid: qqS.albumid, albummid: qqS.albummid, albumname: qqS.albumname,
  interval: qqS.interval, isonly: qqS.isonly, pure: qqS.pure,
  media_mid: qqS.media_mid, songid: qqS.songid, songmid: qqS.songmid,
  songname: qqS.songname, type: qqS.type, ver: qqS.ver,
  payplay: qqS.pay?.payplay,
  singer: qqS.singer.map(s => ({ id: s.id, mid: s.mid, name: s.name })),
}
writeFileSync(`${OUT}\\qq-search-item.sample.json`, JSON.stringify(pick, null, 2) + '\n', 'utf8')
console.log('wrote qq-search-item.sample.json')

// 4. QQ 歌词解码后截断 + 信封
const ly = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(qqS.songmid)}&format=json&nobase64=0&g_tk=5381`, { headers: H })
const lyj = await ly.json()
const decoded = Buffer.from(lyj.lyric, 'base64').toString('utf8')
writeFileSync(`${OUT}\\qq-lyric-decoded.sample.lrc`, trunc(decoded, 5) + '\n…(截断，完整解码长度 1384 字符/57 个时间标签)\n', 'utf8')
writeFileSync(`${OUT}\\qq-lyric-response.envelope.json`, JSON.stringify({
  _note: 'QQ fcg_query_lyric_new.fcg 响应信封（lyric 只保留前 80 个 base64 字符）',
  retcode: lyj.retcode, code: lyj.code, subcode: lyj.subcode,
  lyric: lyj.lyric.slice(0, 80) + '…(base64 截断)',
  trans: lyj.trans,
}, null, 2) + '\n', 'utf8')
console.log('wrote qq-lyric-decoded.sample.lrc / qq-lyric-response.envelope.json')
