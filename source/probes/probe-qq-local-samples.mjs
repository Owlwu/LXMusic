// 本地样本对应 QQ 曲目的歌词可用性 + 无歌词信封 fixture
import { writeFileSync } from 'node:fs'
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const H = { 'User-Agent': DESKTOP, Referer: 'https://y.qq.com/' }
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const OUT = '..\\fixtures'

async function lyric(mid) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(mid)}&format=json&nobase64=0&g_tk=5381`
  const r = await fetch(url, { headers: H })
  const j = await r.json()
  const dec = j.lyric ? Buffer.from(j.lyric, 'base64').toString('utf8') : ''
  const tags = (dec.match(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g) || []).length
  return { status: r.status, code: j.code, retcode: j.retcode, raw: JSON.stringify(j).slice(0, 90), decLen: dec.length, tags, head: dec.split('\n').slice(0, 3) }
}

const mids = [
  ['となりっこいなかっこ (Off Vocal) 本地文件同名', '0018HiPB3y9Ffs'],
  ['となりっこいなかっこ 本家', '004IsZN24A0vSF'],
  ['雪のエルフィンリート-White Eternity- ver.', '001otHVp0toEf2'],
  ['雪のエルフィンリート (桃園にな)', '001csJo94WK6nu'],
  ['さいきょうのあそび (纯音乐)', '003eOUlZ3V3lYb'],
  ['さいきょうのあそび 本家', '0005Y4QZ3Pcs79'],
]
for (const [label, mid] of mids) {
  const l = await lyric(mid)
  console.log(`${label}\n  mid=${mid} status=${l.status} code=${l.code} tags=${l.tags} decLen=${l.decLen} raw=${l.raw}`)
  if (l.head.length) console.log(`  head: ${JSON.stringify(l.head)}`)
  await sleep(600)
}

// 无歌词 / 错误信封 fixture
const cases = {}
for (const [k, mid] of Object.entries({ noLyric_1901: '0005Y4QZ3Pcs79', copyrightOnly_instrumental: '002J7vpa4A2X3k', invalidMid: 'zzzznotexistzzzz' })) {
  const r = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(mid)}&format=json&nobase64=0&g_tk=5381`, { headers: H })
  const j = await r.json()
  const dec = j.lyric ? Buffer.from(j.lyric, 'base64').toString('utf8') : ''
  cases[k] = { _note: `songmid=${mid}`, httpStatus: r.status, contentType: r.headers.get('content-type'), envelope: j, decoded: dec.slice(0, 40) }
  await sleep(600)
}
writeFileSync(`${OUT}\\qq-lyric-edge-cases.json`, JSON.stringify(cases, null, 2) + '\n', 'utf8')
console.log('\nwrote qq-lyric-edge-cases.json')
