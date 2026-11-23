// QQ 覆盖率 + 歌词可用性：搜索命中 -> 取歌词 -> 检查时间轴/翻译/实体
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const H = { 'User-Agent': UA, Referer: 'https://y.qq.com/', Accept: 'application/json' }
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))

const decode = b => Buffer.from(b, 'base64').toString('utf8')
const isB64 = t => typeof t === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(t)

async function search(kw) {
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=5&p=1&w=${q(kw)}&cr=1&g_tk=5381`
  const r = await fetch(url, { headers: H })
  const j = await r.json()
  const list = j?.data?.song?.list ?? []
  return { status: r.status, code: j.code, total: j?.data?.song?.totalnum ?? 0, list }
}

async function lyric(songmid) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(songmid)}&format=json&nobase64=0&g_tk=5381`
  const r = await fetch(url, { headers: H })
  const text = await r.text()
  let j = null
  try { j = JSON.parse(text) } catch {}
  if (!j) return { status: r.status, parseFail: true, head: text.slice(0, 120) }
  const raw = j.lyric ?? ''
  const rawHasEntity = /&#\d+;|&quot;|&amp;|&apos;/.test(raw)
  let lyrics = ''
  if (raw) { try { lyrics = isB64(raw) ? decode(raw) : raw } catch (e) { lyrics = '' } }
  const decHasEntity = /&#\d+;|&quot;|&amp;|&apos;/.test(lyrics)
  const timeTags = (lyrics.match(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g) || []).length
  return {
    status: r.status, code: j.code, retcode: j.retcode, subcode: j.subcode,
    ct: r.headers.get('content-type'),
    lyricLen: raw.length, b64: isB64(raw), decodedLen: lyrics.length,
    rawHasEntity, decHasEntity, timeTags,
    transLen: (j.trans ?? '').length,
    head3: lyrics.split('\n').slice(0, 4),
  }
}

const cases = [
  ['冷门1 となりっこいなかっこ', 'となりっこいなかっこ'],
  ['冷门1b 乡间邻人日常', '乡间邻人日常'],
  ['冷门2 雪のエルフィンリート', '雪のエルフィンリート'],
  ['冷门3 さいきょうのあそび', 'さいきょうのあそび'],
  ['主流1 打上花火', '打上花火'],
  ['主流2 夜に駆ける', '夜に駆ける'],
  ['主流3 晴天 周杰伦', '晴天 周杰伦'],
]

for (const [label, kw] of cases) {
  const s = await search(kw)
  console.log(`\n### ${label} | search status=${s.status} code=${s.code} totalnum=${s.total}`)
  if (!s.list.length) { console.log('  (无搜索结果)'); await sleep(600); continue }
  s.list.slice(0, 3).forEach((x, i) =>
    console.log(`  ${i} mid=${x.songmid} | ${x.songname} | ${x.singer.map(v => v.name).join('/')} | ${x.albumname} | ${x.interval}s`))
  const l = await lyric(s.list[0].songmid)
  if (l.parseFail) console.log('  lyric 解析失败:', l.head)
  else console.log(`  lyric: status=${l.status} code=${l.code} retcode=${l.retcode} ct=${l.ct} b64=${l.b64} rawLen=${l.lyricLen} decLen=${l.decodedLen} timeTags=${l.timeTags} rawHasEntity=${l.rawHasEntity} decHasEntity=${l.decHasEntity} transLen=${l.transLen}`)
  if (l.head3) console.log(`  前4行: ${JSON.stringify(l.head3)}`)
  await sleep(600)
}

// 失败表现：不存在的 songmid
console.log('\n### 失败表现：伪造 songmid')
const bad = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=zzzznotexistzzzz&format=json&nobase64=0&g_tk=5381`, { headers: H })
const badText = await bad.text()
console.log(`  status=${bad.status} ct=${bad.headers.get('content-type')} body=${badText.slice(0, 200)}`)
await sleep(600)

// 失败表现：无 Referer、有 UA
console.log('\n### 失败表现：只有 UA 没有 Referer')
const noRef = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=001p3V4c0PQdmd&format=json&nobase64=0&g_tk=5381`, { headers: { 'User-Agent': UA } })
console.log(`  status=${noRef.status} body=${(await noRef.text()).slice(0, 200)}`)
await sleep(600)

// 失败表现：Referer 用别的站点
console.log('\n### 失败表现：Referer 为 https://example.com/')
const wrongRef = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=001p3V4c0PQdmd&format=json&nobase64=0&g_tk=5381`, { headers: { 'User-Agent': UA, Referer: 'https://example.com/' } })
console.log(`  status=${wrongRef.status} body=${(await wrongRef.text()).slice(0, 200)}`)

// client_search_cp 不带 format=json 的表现
console.log('\n### client_search_cp 不带 format=json')
const nofmt = await fetch(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?n=3&p=1&w=${q('打上花火')}&cr=1&g_tk=5381`, { headers: H })
const nofmtText = await nofmt.text()
console.log(`  status=${nofmt.status} ct=${nofmt.headers.get('content-type')} head=${nofmtText.slice(0, 160).replace(/\s+/g, ' ')}`)
