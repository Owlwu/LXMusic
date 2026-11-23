/**
 * 真实网络冒烟：各请求一次 LRCLIB / QQ，确认 provider 依赖的接口仍可返回候选。
 * 只输出状态码、候选数、歌词长度/时间标签数，不输出歌词正文。
 * 用法：node docs/qa/tests/run-net-probe.mjs
 */
const UA = 'LXMusicLocal/2.12.6 (+https://github.com/lyswhut/lx-music-desktop)'
const QQ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const timeTagRxp = /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g
let failed = 0
const fail = msg => { failed++; console.log(`FAIL ${msg}`) }

const timed = async (label, fn) => {
  const start = Date.now()
  try {
    const result = await fn()
    console.log(`ok   ${label} (${Date.now() - start}ms)`)
    return result
  } catch (err) {
    console.log(`ERR  ${label} (${Date.now() - start}ms): ${err?.message ?? err}`)
    return null
  }
}

const lrclibSearch = await timed('LRCLIB /api/search 结构化 (打上花火 / DAOKO×米津玄師)', async () => {
  const url = 'https://lrclib.net/api/search?track_name=%E6%89%93%E4%B8%8A%E8%8A%B1%E7%81%AB&artist_name=DAOKO%C3%97%E7%B1%B3%E6%B4%A5%E7%8E%84%E5%B8%AB'
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) })
  const body = await res.json()
  const list = Array.isArray(body) ? body : []
  const synced = list.filter(item => !!item.syncedLyrics).length
  console.log(`     status=${res.status} candidates=${list.length} withSynced=${synced}`)
  if (res.status !== 200 || !list.length) fail('LRCLIB 搜索未返回候选')
  return list
})

await sleep(500)

let qqSearchList = null
qqSearchList = await timed('QQ client_search_cp (w=打上花火)', async () => {
  const url = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=%E6%89%93%E4%B8%8A%E8%8A%B1%E7%81%AB&cr=1&g_tk=5381'
  const res = await fetch(url, { headers: { 'User-Agent': QQ_UA }, signal: AbortSignal.timeout(10000) })
  const json = JSON.parse(await res.text())
  const list = json?.data?.song?.list ?? []
  console.log(`     status=${res.status} code=${json.code} candidates=${list.length}`)
  if (json.code !== 0 || !list.length) fail('QQ 搜索未返回候选')
  return list
})

await sleep(500)

const mid = qqSearchList?.[0]?.songmid ?? '001p3V4c0PQdmd'
await timed(`QQ fcg_query_lyric_new nobase64=1 (songmid=${mid})`, async () => {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${mid}&format=json&nobase64=1&g_tk=5381`
  const res = await fetch(url, {
    headers: { 'User-Agent': QQ_UA, Referer: 'https://y.qq.com/' },
    signal: AbortSignal.timeout(10000),
  })
  const json = JSON.parse(await res.text())
  const lyric = typeof json.lyric === 'string' ? json.lyric : ''
  console.log(`     status=${res.status} code=${json.code} lyricLength=${lyric.length} timeTags=${(lyric.match(timeTagRxp) ?? []).length}`)
  if (json.code !== 0 || lyric.length < 20) fail('QQ 取词失败（注意可能是 -1901/占位文本，需人工确认是否为歌曲本身问题）')
})

console.log(failed ? `\nnet probe: ${failed} failure(s)（网络不可用时仅记录，不视为代码缺陷）` : '\nnet probe: 全部可用')
process.exit(0)
