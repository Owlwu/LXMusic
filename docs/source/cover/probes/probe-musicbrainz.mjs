#!/usr/bin/env node
// MusicBrainz + Cover Art Archive 可选源实测：搜索 / release → front-500 / UA / 限流 / 404 / 302 链路
// 运行：node docs/source/cover/probes/probe-musicbrainz.mjs
import { createLogger, describeImage, request, saveTemp, sleep, table, UA_SCOUT } from './_lib.mjs'

const log = createLogger('probe-musicbrainz.log')
const MB = 'https://musicbrainz.org/ws/2'
const CAA = 'https://coverartarchive.org'

const mbSearch = async (query, limit = 5, headers = { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, entity = 'recording') => {
  const url = `${MB}/${entity}?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`
  const res = await request(url, { headers, timeoutMs: 20000 })
  let json = null
  let parseError = null
  try { json = JSON.parse(res.text) } catch (err) { parseError = err.message }
  return { url, res, json, parseError }
}

/** 503 = 服务器忙 / 限流：按 Retry-After（有则用，无则 2s）退避重试 1 次 */
const mbSearchRetry = async (query, limit = 5, entity = 'recording') => {
  let out = await mbSearch(query, limit, undefined, entity)
  if (out.res.status === 503) {
    const wait = (Number(out.res.headers['retry-after']) || 2) * 1000 + 300
    log.log(`  >> 503，退避 ${wait}ms 后重试 1 次`)
    await sleep(wait)
    out = await mbSearch(query, limit, undefined, entity)
  }
  return out
}

const pickRelease = (rec) => rec?.releases?.[0] ?? null

async function caaFront (releaseId, size = 'front-500', headers = { 'User-Agent': UA_SCOUT }) {
  const url = `${CAA}/release/${releaseId}/${size}`
  const res = await request(url, { headers, redirect: 'follow', timeoutMs: 25000 })
  const desc = describeImage(res)
  desc.url = url
  return { res, desc }
}

log.title(`MusicBrainz + Cover Art Archive 实测  ${new Date().toISOString()}`)
log.log('搜索:', `${MB}/recording?query=<recording:"名" AND artist:"歌手">&fmt=json&limit=5`)
log.log('封面:', `${CAA}/release/<mbid>/front-500`)
log.log('UA:', UA_SCOUT, '| 官方要求 1 req/s')

// ---- 0. 搜索 4 首（含 1 首冷门 miss） ----
log.title('0. recording 搜索（串行，间隔 1.5s）')
const queries = [
  ['夜に駆ける / YOASOBI', 'recording:"夜に駆ける" AND artist:"YOASOBI"'],
  ['晴天 / 周杰伦', 'recording:"晴天" AND artist:"周杰伦"'],
  ['Shape of You / Ed Sheeran', 'recording:"Shape of You" AND artist:"Ed Sheeran"'],
  ['雪のエルフィンリート / 星辰恋曲的白色永恒', 'recording:"雪のエルフィンリート" AND artist:"星辰恋曲的白色永恒"'],
]
const mbRows = []
const hits = []
for (const [label, query] of queries) {
  const { res, json, parseError } = await mbSearchRetry(query, 5)
  const count = json?.count ?? null
  const recs = json?.recordings ?? []
  log.log(`${label}: HTTP ${res.status}, count=${count}, recs=${recs.length}, ${res.ms}ms${parseError ? ', parseError=' + parseError : ''}`)
  if (!res.ok) {
    log.log('  body:', res.text.slice(0, 160).replace(/\s+/g, ' '))
    log.log('  retry-after:', res.headers['retry-after'] ?? '(无)', '| x-ratelimit-remaining:', res.headers['x-ratelimit-remaining'] ?? '(无)')
  }
  const first = recs[0]
  if (first) {
    const release = pickRelease(first)
    log.log(`  #0 ${first.title} | score=${first.score} | artist=${(first['artist-credit'] ?? []).map(a => a.name + (a.joinphrase ?? '')).join('')} | length=${first.length}ms | releases=${first.releases?.length ?? 0}`)
    log.log(`     release: ${release?.title ?? '-'} | id=${release?.id ?? '-'} | date=${release?.date ?? '-'} | country=${release?.country ?? '-'} | status=${release?.status ?? '-'} | type=${release?.['release-group']?.['primary-type'] ?? '-'}`)
    if (release?.id) hits.push({ label, recordingId: first.id, releaseId: release.id, releaseTitle: release.title })
  } else {
    log.log('  #0 (无结果)')
  }
  mbRows.push([label, String(res.status), String(count ?? '-'), String(recs.length), String(res.ms) + 'ms'])
  await sleep(1500)
}

log.log('')
log.log(table(['查询', 'HTTP', 'count', 'recs', '耗时'], mbRows))
log.log('命中 release:', hits.length + '/' + queries.length)

// ---- 1. CAA front-500 ----
log.title('1. Cover Art Archive /front-500（逐首 top release）')
const caaRows = []
for (const hit of hits) {
  const { res, desc } = await caaFront(hit.releaseId, 'front-500')
  if (res.buf.length) desc.tempPath = await saveTemp(`caa-${hit.releaseId}-front-500.jpg`, res.buf)
  log.log(`${hit.label} → HTTP ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.width ?? '?'}x${desc.height ?? '?'} ${desc.bytes}B ${desc.ms}ms sha1=${desc.sha1 ?? '-'} err=${desc.error ?? '-'} final=${desc.finalUrl}`)
  caaRows.push([hit.label, String(res.status || 'ERR'), desc.contentType, `${desc.width ?? '?'}x${desc.height ?? '?'}`, String(desc.bytes), String(desc.ms) + 'ms', desc.error ?? '-'])
  await sleep(400)
}
{
  const { res, desc } = await caaFront('00000000-0000-0000-0000-000000000000', 'front-500')
  log.log(`不存在的 release → HTTP ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.bytes}B ${desc.ms}ms err=${desc.error ?? '-'}`)
  caaRows.push(['(fake release)', String(res.status || 'ERR'), desc.contentType, `${desc.width ?? '?'}x${desc.height ?? '?'}`, String(desc.bytes), String(desc.ms) + 'ms', desc.error ?? '-'])
}
log.log('')
log.log(table(['样本', 'HTTP', 'Content-Type', '像素', '字节', '耗时', 'error'], caaRows))

// ---- 1b. CAA 重定向链路：为什么「有封面」时反而拿不到 ----
log.title('1b. CAA 重定向链路（redirect: manual，验证 302 → archive.org）')
{
  // 用 release 搜索找一个确定有封面的知名专辑（不依赖 recording 的 releases[0]）
  const { res: mbRes, json: mbJson } = await mbSearchRetry(
    'release:"÷ (Deluxe Edition)" AND artist:"Ed Sheeran"',
    3,
    'release',
  )
  const release = mbJson?.releases?.[0]
  log.log(`release 搜索: HTTP ${mbRes.status}, count=${mbJson?.count}, ${mbRes.ms}ms → ${release?.title} / ${release?.id}`)
  await sleep(1200)
  if (release?.id) {
    const manual = await request(`${CAA}/release/${release.id}/front-500`, {
      headers: { 'User-Agent': UA_SCOUT },
      redirect: 'manual',
      timeoutMs: 25000,
    })
    log.log(`  /front-500 (manual): HTTP ${manual.status}, ${manual.ms}ms, Location=${manual.headers.location ?? '(none)'}, content-type=${manual.contentType}`)
    if (manual.headers.location) {
      const target = manual.headers.location
      log.log(`  跟随 Location 直连: ${target}`)
      const archive = await request(target, { headers: { 'User-Agent': UA_SCOUT }, timeoutMs: 15000 })
      log.log(`  → HTTP ${archive.status || 'ERR'} ${archive.contentType || '-'} ${archive.buf.length}B ${archive.ms}ms err=${archive.error ?? '-'}`)
    }
    const direct404 = await request(`${CAA}/release/00000000-0000-0000-0000-000000000000/front-500`, { headers: { 'User-Agent': UA_SCOUT }, timeoutMs: 15000 })
    log.log(`  CAA 无效 release 对照: HTTP ${direct404.status}, ${direct404.ms}ms（说明 CAA 域名本身可达）`)
  }
}

// ---- 2. 尺寸 / UA 敏感性 ----
log.title('2. CAA 尺寸与 UA 敏感性（取第一个命中 release）')
if (hits[0]) {
  const releaseId = hits[0].releaseId
  for (const size of ['front-250', 'front-500', 'front-1200', 'front']) {
    const { res, desc } = await caaFront(releaseId, size)
    log.log(`  ${size}: ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.width ?? '?'}x${desc.height ?? '?'} ${desc.bytes}B ${desc.ms}ms final=${desc.finalUrl} err=${desc.error ?? '-'}`)
    await sleep(500)
  }
  const { res: noUa, desc: noUaDesc } = await caaFront(releaseId, 'front-500', {})
  log.log(`  无 UA: ${noUa.status || 'ERR'} ${noUaDesc.contentType || '-'} ${noUaDesc.bytes}B ${noUaDesc.ms}ms err=${noUaDesc.error ?? '-'}`)
  await sleep(500)

  const jsonRes = await request(`${CAA}/release/${releaseId}`, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, timeoutMs: 25000 })
  let json = null
  try { json = JSON.parse(jsonRes.text) } catch {}
  log.log(`  /release/${releaseId} JSON: HTTP ${jsonRes.status}, ${jsonRes.ms}ms, images=${json?.images?.length ?? '-'}`)
  if (json?.images?.[0]) {
    const img = json.images[0]
    log.log('  image[0]: front=' + img.front + ' types=' + JSON.stringify(img.types) + ' has1200=' + !!img.thumbnails?.['1200'] + ' image=' + String(img.image).slice(0, 100))
  }
}

// ---- 3. MB UA / 限流 ----
log.title('3. UA 与限流（MusicBrainz）')
{
  const noUa = await mbSearch('recording:"Shape of You" AND artist:"Ed Sheeran"', 1, {})
  log.log('无 UA 搜索:', noUa.res.status || 'ERR', noUa.res.text.slice(0, 140).replace(/\s+/g, ' '), noUa.res.ms + 'ms')
  await sleep(1200)

  // 一次正常请求的完整限流响应头
  {
    const ok = await mbSearch('recording:"打上花火" AND artist:"DAOKO"', 1)
    const rateHeaders = Object.entries(ok.res.headers).filter(([k]) => /rate|retry|limit/i.test(k))
    log.log('正常搜索 HTTP', ok.res.status, '限流相关响应头:', JSON.stringify(Object.fromEntries(rateHeaders)) || '(无)')
    await sleep(1200)
  }

  // 连续 2 次（无间隔）观察 503 / Retry-After
  const t0 = Date.now()
  const a = await mbSearch('recording:"晴天" AND artist:"周杰伦"', 1)
  const b = await mbSearch('recording:"Magia" AND artist:"Kalafina"', 1)
  log.log(`背靠背 2 次：HTTP ${a.res.status} (${a.res.ms}ms), HTTP ${b.res.status} (${b.res.ms}ms), 总 ${Date.now() - t0}ms`)
  for (const [label, r] of [['a', a], ['b', b]]) {
    const ra = r.res.headers['retry-after'] ?? r.res.headers['x-ratelimit-remaining'] ?? null
    log.log(`  ${label}: retry-after=${r.res.headers['retry-after'] ?? '(无)'} x-ratelimit-remaining=${r.res.headers['x-ratelimit-remaining'] ?? '(无)'} content-type=${r.res.contentType}`)
    if (!r.res.ok) log.log(`  ${label} body: ${r.res.text.slice(0, 200).replace(/\s+/g, ' ')}`)
  }
  await sleep(2000)
}

log.log('\n结论速记：')
log.log('- MusicBrainz 搜索必须带 UA；无 UA → 403 JSON（"has not identified its user-agent"）。')
log.log('- 限流头 x-ratelimit-limit 每次不同（400/1900 都见过，按节点/时间窗），503 常见且不可预测 → 只能降级，不能当主源。')
log.log('- CAA /front-500 免 key：有封面 307 → archive.org；无封面 404。本机 307 后 archive.org 大量 connect timeout。')
log.log('- MB release 常缺封面；只适合做「欧美/元数据完整曲目」的可选回退源。')
await log.close()
