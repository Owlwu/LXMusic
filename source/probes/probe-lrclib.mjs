// LRCLIB 探测脚本（只读网络，不改仓库）。用法: node probe-lrclib.mjs
const UA = 'LXMusicLocal/2.11.0 (+https://github.com/lyswhut/lx-music-desktop)'
const BASE = 'https://lrclib.net/api'

const INTEREST = ['content-type', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining',
  'x-ratelimit-reset', 'ratelimit-limit', 'ratelimit-remaining', 'cf-cache-status', 'server', 'via']

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function probe(label, url, opts = {}) {
  const headers = opts.noUA ? { Accept: 'application/json' } : { 'User-Agent': UA, Accept: 'application/json' }
  const t0 = Date.now()
  let res, text = '', err = null
  try {
    res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) })
    text = await res.text()
  } catch (e) { err = e }
  const ms = Date.now() - t0
  const out = { label, url, ms, err: err ? `${err.name}: ${err.message}` : null }
  if (res) {
    out.status = res.status
    out.remoteAddr = res.headers.get('x-served-by') || ''
    out.headers = {}
    for (const k of INTEREST) { const v = res.headers.get(k); if (v != null) out.headers[k] = v }
    out.len = text.length
    out.bodyHead = text.slice(0, 260)
    try {
      const j = JSON.parse(text)
      if (Array.isArray(j)) {
        out.kind = 'array'
        out.count = j.length
        if (j[0]) out.firstKeys = Object.keys(j[0])
      } else if (j && typeof j === 'object') {
        out.kind = 'object'
        out.keys = Object.keys(j)
      }
    } catch { out.kind = 'not-json' }
  }
  console.log(JSON.stringify(out, null, 1))
  console.log('-'.repeat(70))
  return { out, res, text }
}

const q = s => encodeURIComponent(s)

// 1) 主流日文：结构化参数
await probe('structured 夜に駆ける/YOASOBI', `${BASE}/search?track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}`)
await sleep(400)
// 2) 同上 + album
await probe('structured +album', `${BASE}/search?track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}&album_name=${q('THE BOOK')}`)
await sleep(400)
// 3) q 参数
await probe('q=夜に駆ける YOASOBI', `${BASE}/search?q=${q('夜に駆ける YOASOBI')}`)
await sleep(400)
// 4) 只给 q=歌名
await probe('q=打上花火', `${BASE}/search?q=${q('打上花火')}`)
await sleep(400)
// 5) 主流中文
await probe('structured 晴天/周杰伦', `${BASE}/search?track_name=${q('晴天')}&artist_name=${q('周杰伦')}`)
await sleep(400)
await probe('structured 富士山下/陈奕迅', `${BASE}/search?track_name=${q('富士山下')}&artist_name=${q('陈奕迅')}`)
await sleep(400)
// 6) 冷门日文样本（本地曲库）
await probe('structured となりっこいなかっこ/佐仓绫音', `${BASE}/search?track_name=${q('となりっこいなかっこ')}&artist_name=${q('佐仓绫音')}`)
await sleep(400)
await probe('q=となりっこいなかっこ', `${BASE}/search?q=${q('となりっこいなかっこ')}`)
await sleep(400)
await probe('structured 雪のエルフィンリート', `${BASE}/search?track_name=${q('雪のエルフィンリート')}`)
await sleep(400)
await probe('q=雪のエルフィンリート', `${BASE}/search?q=${q('雪のエルフィンリート')}`)
await sleep(400)
await probe('structured さいきょうのあそび', `${BASE}/search?track_name=${q('さいきょうのあそび')}&artist_name=${q('小岩井ことり')}`)
await sleep(400)
await probe('q=さいきょうのあそび', `${BASE}/search?q=${q('さいきょうのあそび')}`)
await sleep(400)
// 7) 无 UA
await probe('NO-UA structured 夜に駆ける', `${BASE}/search?track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}`, { noUA: true })
await sleep(400)
// 8) 空参数
await probe('empty search', `${BASE}/search`)
await sleep(400)
// 9) /api/get 精确获取
await probe('get 夜に駆ける duration=262', `${BASE}/get?track_name=${q('夜に駆ける')}&artist_name=${q('YOASOBI')}&duration=262`)
await sleep(400)
// 10) 404
await probe('get 不存在曲目', `${BASE}/get?track_name=${q('zzzz不存在zzzz')}&artist_name=${q('nobody')}`)
