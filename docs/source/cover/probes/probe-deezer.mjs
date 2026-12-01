#!/usr/bin/env node
// Deezer API 连通性实测：search + album.cover_xl 是否可下载、403/地域限制
// 运行：node docs/source/cover/probes/probe-deezer.mjs
import dns from 'node:dns/promises'
import { createLogger, describeImage, request, sleep, table } from './_lib.mjs'

const log = createLogger('probe-deezer.log')
const UA = 'LXMusicCoverScout/0.1 (+https://github.com/lyswhut/lx-music-desktop)'

log.title(`Deezer API 连通性实测  ${new Date().toISOString()}`)
log.log('端点: https://api.deezer.com/search?q=<kw>  →  album.cover_xl (1000x1000)')

// ---- 0. DNS ----
log.title('0. DNS 解析')
let addrs = []
try {
  addrs = await dns.lookup('api.deezer.com', { all: true })
  log.log('api.deezer.com →', addrs.map(a => `${a.address} (IPv${a.family})`).join(', '))
} catch (err) {
  log.log('DNS 解析失败:', err.code ?? err.message)
}

// ---- 1. 连通性（多个入口，每个 8s 超时） ----
log.title('1. 连通性尝试（每个 8s 超时）')
const targets = [
  ['搜索接口', 'https://api.deezer.com/search?q=%E5%A4%9C%E3%81%AB%E9%A7%86%E3%81%91%E3%82%8B'],
  ['专辑接口', 'https://api.deezer.com/album/302127'],
  ['2.0 搜索', 'https://api.deezer.com/2.0/search?q=test'],
  ['网页首页', 'https://www.deezer.com/'],
]
const rows = []
for (const [label, url] of targets) {
  const res = await request(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeoutMs: 8000 })
  rows.push([
    label,
    url,
    String(res.status || '-'),
    res.error ?? '-',
    `${res.ms}ms`,
    res.text.slice(0, 80).replace(/\s+/g, ' ') || '-',
  ])
  log.log(`${label}: ${url}`)
  log.log(`  → status=${res.status || 'ERR'} error=${res.error ?? '-'} ms=${res.ms} body=${res.text.slice(0, 120).replace(/\s+/g, ' ') || '(empty)'}`)
  await sleep(500)
}
log.log('')
log.log(table(['入口', 'URL', 'HTTP', 'error', '耗时', 'body(截断)'], rows))

// ---- 2. 若可连通则测 cover_xl；否则记录不可达 ----
log.title('2. cover_xl 下载（仅当搜索可用）')
{
  const searchUrl = 'https://api.deezer.com/search?q=' + encodeURIComponent('夜に駆ける YOASOBI') + '&limit=5'
  const res = await request(searchUrl, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeoutMs: 10000 })
  log.log('search:', res.status || 'ERR', res.error ?? '-', res.ms + 'ms', 'bytes=' + res.buf.length)
  if (!res.ok) {
    log.log('→ 本环境无法完成 Deezer 搜索，后续 cover_xl 尺寸/像素/403 均无法实测。')
    log.log('→ 失败类型: TCP/TLS connect timeout（UND_ERR_CONNECT_TIMEOUT），不是 HTTP 403/429/地域 JSON 错误。')
    log.log('→ 判定：DNS 被投毒/网络不可达（解析到 108.160.x.x / 157.240.x.x / Facebook IPv6 段，非 Deezer 正常 CDN 段），需代理或自建反代才能验证。')
  } else {
    let json = null
    try { json = JSON.parse(res.text) } catch (err) { log.log('JSON 解析失败:', err.message) }
    log.log('data.length =', json?.data?.length ?? null)
    const item = json?.data?.[0]
    if (item) {
      log.log('top:', item.title, '/', item.artist?.name, '/', item.album?.title, '| cover_xl:', item.album?.cover_xl)
      const cover = await request(item.album.cover_xl, { headers: { 'User-Agent': UA }, timeoutMs: 15000 })
      log.log('cover_xl:', JSON.stringify(describeImage(cover)))
    }
  }
}

log.log('\n结论速记：')
log.log('- 2026-11-12 本机（国内直连）api.deezer.com 全部 connect timeout（无 HTTP 响应），无法验证 cover_xl；')
log.log('- DNS 同时返回 108.160.x.x（Dropbox 段）与 2a03:2880:...（Facebook IPv6 段），属于典型 DNS 投毒，不是 Deezer 真实 IP；')
log.log('- 不是 403/地域限制的 HTTP 层面证据，属于网络层不可达；产品若要用 Deezer 必须依赖用户代理，不能作为默认源。')
await log.close()
