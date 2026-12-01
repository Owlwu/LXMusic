// QQ 音乐接口探测：搜索 2 种 + 歌词 2 种，分「无头 / 带头」两档，每个组合只发 1 次
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const q = s => encodeURIComponent(s)
const sleep = ms => new Promise(r => setTimeout(r, ms))

function show(label, url, method, status, headers, text, ms, err) {
  const ct = headers?.get?.('content-type') || ''
  const setc = headers?.get?.('set-cookie') || ''
  console.log(`\n### ${label}`)
  console.log(`  ${method} ${url}`)
  console.log(`  -> ${err ? 'ERR ' + err : 'status=' + status} ct=${ct} ${ms}ms len=${text?.length ?? 0}`)
  if (setc) console.log(`  set-cookie: ${setc.slice(0, 200)}`)
  if (text) console.log(`  body: ${text.slice(0, 700).replace(/\s+/g, ' ')}`)
}

async function call(label, url, { method = 'GET', headers = {}, body } = {}) {
  const t0 = Date.now()
  try {
    const res = await fetch(url, { method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(15000) })
    const text = await res.text()
    show(label, url, method, res.status, res.headers, text, Date.now() - t0)
    return { status: res.status, text }
  } catch (e) {
    show(label, url, method, null, null, null, Date.now() - t0, `${e.name}: ${e.message}`)
    return { err: e }
  }
}

const HEADERS_FULL = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/', Accept: 'application/json' }
const KW = '打上花火'
const searchUrl = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=${q(KW)}&cr=1&g_tk=5381`

console.log('========== 1. client_search_cp ==========')
await call('search 无 UA/Referer', searchUrl)
await sleep(600)
await call('search 带 UA+Referer', searchUrl, { headers: HEADERS_FULL })
await sleep(600)
await call('search 带 UA+Referer+Cookie(qqmusic_key 空)', searchUrl, {
  headers: { ...HEADERS_FULL, Cookie: 'uin=; qqmusic_key=; qm_keyst=' },
})

console.log('\n========== 2. musicu.fcg DoSearchForQQMusicDesktop ==========')
const musicu = 'https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=' + q(JSON.stringify({
  comm: { ct: 24, cv: 0 },
  req: { module: 'music.search.SearchCgiService', method: 'DoSearchForQQMusicDesktop', param: { num_per_page: 10, page_num: 1, query: KW, search_type: 0 } },
}))
await call('musicu search 无头', musicu)
await sleep(600)
await call('musicu search 带头', musicu, { headers: HEADERS_FULL })

console.log('\n========== 3. fcg_query_lyric_new.fcg（用第 1 步拿到的 songmid） ==========')
