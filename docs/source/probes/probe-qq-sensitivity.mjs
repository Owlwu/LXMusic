// 参数/头部敏感性测试（每个组合 1 次，共 6 次）
const q = s => encodeURIComponent(s)
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const REF = 'https://y.qq.com/'
const MID = '001p3V4c0PQdmd'
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function t(label, url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
  const txt = await r.text()
  console.log(`${label}\n  status=${r.status} len=${txt.length} head=${txt.slice(0, 150).replace(/\s+/g, ' ')}`)
  await sleep(500)
}

console.log('== 搜索参数 ==')
await t('search 无 cr/g_tk（带 Referer+UA）',
  `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=3&p=1&w=${q('打上花火')}`,
  { 'User-Agent': DESKTOP, Referer: REF })
await t('search 无 Referer 无 UA',
  `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=3&p=1&w=${q('打上花火')}&cr=1&g_tk=5381`, {})

console.log('\n== 歌词头/参数 ==')
await t('lyric 无 g_tk（有 Referer+UA）',
  `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${MID}&format=json&nobase64=0`,
  { 'User-Agent': DESKTOP, Referer: REF })
await t('lyric 有 Referer 无 UA',
  `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${MID}&format=json&nobase64=0&g_tk=5381`,
  { Referer: REF })
await t('lyric UA=okhttp/4.9.2 + Referer',
  `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${MID}&format=json&nobase64=0&g_tk=5381`,
  { 'User-Agent': 'okhttp/4.9.2', Referer: REF })
await t('lyric Referer=https://y.qq.com（无尾斜杠）',
  `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${MID}&format=json&nobase64=0&g_tk=5381`,
  { 'User-Agent': DESKTOP, Referer: 'https://y.qq.com' })

// 检查解码后正文里是否出现任何 '&'
console.log('\n== 实体检查（多首） ==')
for (const mid of ['001p3V4c0PQdmd', '003WFMXk4O5ywc', '0039MnYb0qxYhV']) {
  const r = await fetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${mid}&format=json&nobase64=1&g_tk=5381`,
    { headers: { 'User-Agent': DESKTOP, Referer: REF } })
  const j = await r.json()
  const s = j.lyric || ''
  const amps = [...s.matchAll(/&[#a-zA-Z0-9]{1,8};/g)].map(m => m[0])
  console.log(`  mid=${mid} code=${j.code} len=${s.length} ampSeq=${JSON.stringify([...new Set(amps)])} hasNewline=${/[\\n]/.test(s.slice(0, 200))}`)
  await sleep(500)
}
