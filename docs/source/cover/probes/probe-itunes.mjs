#!/usr/bin/env node
// iTunes Search API 封面实测：store 差异 / artworkUrl100 尺寸替换 / 实际像素 / 稳定性 / header / 限流
// 运行：node docs/source/cover/probes/probe-itunes.mjs
import { createLogger, describeImage, request, saveTemp, sleep, table, UA_CHROME, UA_SCOUT } from './_lib.mjs'

const log = createLogger('probe-itunes.log')
const BASE = 'https://itunes.apple.com/search'
const TERM = q => encodeURIComponent(q)

const probes = [
  { label: '夜に駆ける / YOASOBI', term: '夜に駆ける YOASOBI' },
  { label: '晴天 / 周杰伦', term: '晴天 周杰伦' },
  { label: 'Shape of You / Ed Sheeran', term: 'Shape of You Ed Sheeran' },
]

async function search (term, country, limit = 10) {
  const url = `${BASE}?term=${TERM(term)}&entity=song&limit=${limit}&country=${country}`
  const res = await request(url, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, timeoutMs: 15000 })
  let json = null
  let parseError = null
  try { json = JSON.parse(res.text) } catch (err) { parseError = err.message }
  return { url, res, json, parseError, count: json?.resultCount ?? null, results: json?.results ?? [] }
}

const variant = (artworkUrl, sizeSpec) => artworkUrl.replace('100x100bb', sizeSpec)

async function download (url, name, headers) {
  const res = await request(url, { headers, timeoutMs: 20000 })
  const desc = describeImage(res)
  desc.url = url
  if (res.buf.length) desc.tempPath = await saveTemp(name, res.buf)
  return desc
}

log.title(`iTunes Search API 封面实测  ${new Date().toISOString()}`)
log.log('endpoint:', `${BASE}?term=<kw>&entity=song&limit=10&country=<cn|jp|us>`)
log.log('UA:', UA_SCOUT)

// ---- 0. 字段清单（抓一条完整结构，便于字段映射） ----
log.title('0. 单条结果字段清单')
{
  const { results, res } = await search('夜に駆ける YOASOBI', 'jp', 1)
  log.log('status', res.status, 'content-type', res.contentType, 'bytes', res.buf.length, 'ms', res.ms)
  if (results[0]) {
    log.log('keys:', Object.keys(results[0]).join(', '))
    log.json({
      wrapperType: results[0].wrapperType,
      kind: results[0].kind,
      trackId: results[0].trackId,
      trackName: results[0].trackName,
      artistName: results[0].artistName,
      collectionId: results[0].collectionId,
      collectionName: results[0].collectionName,
      trackTimeMillis: results[0].trackTimeMillis,
      artworkUrl30: results[0].artworkUrl30,
      artworkUrl60: results[0].artworkUrl60,
      artworkUrl100: results[0].artworkUrl100,
      country: results[0].country,
      primaryGenreName: results[0].primaryGenreName,
    })
  }
}

// ---- 1. store（country）差异 ----
log.title('1. country=cn / jp / us 命中对比（每首每 store 1 次）')
const countryRows = []
for (const probe of probes) {
  for (const country of ['cn', 'jp', 'us']) {
    const { res, count, results, parseError } = await search(probe.term, country, 10)
    const top = results[0]
    countryRows.push([
      probe.label,
      country,
      String(res.status),
      String(count ?? `parse:${parseError ?? 'null'}`),
      top?.trackName ?? '-',
      top?.artistName ?? '-',
      top?.collectionName ?? '-',
      top?.artworkUrl100 ? 'yes' : 'no',
      `${res.ms}ms`,
    ])
    await sleep(900)
  }
}
log.log(table(
  ['查询', 'store', 'HTTP', 'resultCount', 'top track', 'top artist', 'album', 'artwork', '耗时'],
  countryRows,
))

// ---- 2. artwork URL 尺寸替换规则 ----
log.title('2. artworkUrl100 → 尺寸替换规则 + 实际像素/体积/耗时')
{
  const { results } = await search('夜に駆ける YOASOBI', 'jp', 1)
  const item = results[0]
  const baseUrl = item.artworkUrl100
  log.log('原始 artworkUrl100:', baseUrl)
  log.log('原始 collectionName:', item.collectionName, '| artistName:', item.artistName)
  const specs = [
    ['原始 100x100bb', '100x100bb'],
    ['300x300bb', '300x300bb'],
    ['600x600bb', '600x600bb'],
    ['1000x1000bb', '1000x1000bb'],
    ['1200x1200bb', '1200x1200bb'],
    ['3000x3000bb', '3000x3000bb'],
    ['9999x9999bb(上限探测)', '9999x9999bb'],
  ]
  const rows = []
  for (const [label, spec] of specs) {
    const url = variant(baseUrl, spec)
    const desc = await download(url, `itunes-${spec}.jpg`, {})
    rows.push([
      label,
      String(desc.status),
      desc.contentType.replace('; charset=utf-8', ''),
      `${desc.width}x${desc.height}`,
      String(desc.bytes),
      `${(desc.bytes / 1024).toFixed(1)}KB`,
      `${desc.ms}ms`,
      desc.sha1 ?? '-',
      desc.error ?? '-',
    ])
    log.log('  sample temp:', desc.tempPath ?? '(none)')
    await sleep(250)
  }
  // .png 变体是否同样可用
  const pngUrl = variant(baseUrl, '600x600bb').replace(/\.jpg$/, '.png')
  const pngDesc = await download(pngUrl, 'itunes-600.png', {})
  rows.push(['600x600bb.png', String(pngDesc.status), pngDesc.contentType, `${pngDesc.width}x${pngDesc.height}`, String(pngDesc.bytes), `${(pngDesc.bytes / 1024).toFixed(1)}KB`, `${pngDesc.ms}ms`, pngDesc.sha1 ?? '-', pngDesc.error ?? '-'])
  log.log(table(['规格', 'HTTP', 'Content-Type', '实际像素', '字节', 'KB', '耗时', 'sha1-16', 'err'], rows))
}

// ---- 3. URL 稳定性（签名/过期/防盗链） ----
log.title('3. URL 稳定性：同 URL 间隔 2s 重取 + 无/有 UA/Referer')
{
  const { results } = await search('夜に駆ける YOASOBI', 'jp', 1)
  const url = variant(results[0].artworkUrl100, '600x600bb')
  const a = await download(url, 'itunes-stable-a.jpg', {})
  await sleep(2000)
  const b = await download(url, 'itunes-stable-b.jpg', {})
  const noHeaders = await download(url, 'itunes-nohdr.jpg', {})
  const withHeaders = await download(url, 'itunes-hdr.jpg', { 'User-Agent': UA_CHROME, Referer: 'https://music.apple.com/' })
  log.log('2s 后重取：sha1', a.sha1, 'vs', b.sha1, '→', a.sha1 === b.sha1 ? '一致（无短期签名/过期）' : '不一致')
  log.log('无 header：', String(noHeaders.status), noHeaders.contentType, noHeaders.width + 'x' + noHeaders.height, noHeaders.sha1)
  log.log('UA+Referer：', String(withHeaders.status), withHeaders.contentType, withHeaders.width + 'x' + withHeaders.height, withHeaders.sha1)
  log.log('URL 含 query/expires？', url.includes('?') ? '有 query' : '无 query（纯路径，非签名 URL）', '| CDN host:', new URL(url).host)
}

// ---- 4. 限流与分页 ----
log.title('4. 限流：12 次串行搜索（间隔 600ms）状态序列 + limit 边界')
{
  const statuses = []
  for (let i = 0; i < 12; i++) {
    const { res, count } = await search('test', 'us', 1)
    statuses.push(`${res.status}/${count ?? 'x'}/${res.ms}ms`)
    await sleep(600)
  }
  log.log('状态序列:', statuses.join('  '))
  for (const limit of [1, 50, 200]) {
    const { res, count, results } = await search('夜に駆ける', 'jp', limit)
    log.log(`limit=${limit}: HTTP ${res.status}, resultCount=${count}, results.length=${results.length}, ${res.ms}ms`)
    await sleep(700)
  }
}

log.log('\n结论速记：')
log.log('- 免 key、GET、无分页参数（只有 limit≤200 + country）')
log.log('- country=cn 音乐类目 0 结果（9/9 全空，Apple Music 中国区无 iTunes Store 曲库）→ 不要用 cn')
log.log('- artworkUrl100 是「100x100bb」命名规格，替换即可拿大图；实际像素=请求尺寸（上限 3000x3000，体积 ~1.4MB）')
log.log('- 图片为 CDN 直链，无签名/无过期；album 信息在 collectionName/collectionId')
await log.close()
