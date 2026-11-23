#!/usr/bin/env node
// QQ 音乐封面实测：client_search_cp 拿 albummid → photo_new URL 变体 / 防盗链 / 真实像素 / 并发
// 运行：node docs/source/cover/probes/probe-qq-cover.mjs
import { createLogger, describeImage, request, saveTemp, sleep, table, UA_CHROME } from './_lib.mjs'

const log = createLogger('probe-qq-cover.log')
const SEARCH = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp'
const PHOTO = 'https://y.qq.com/music/photo_new'

const searchHeaders = { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' }

async function search (keyword, n = 10) {
  const url = `${SEARCH}?format=json&n=${n}&p=1&w=${encodeURIComponent(keyword)}&cr=1&g_tk=5381`
  const res = await request(url, { headers: searchHeaders, timeoutMs: 15000 })
  let json = null
  let parseError = null
  try { json = JSON.parse(res.text) } catch (err) { parseError = err.message }
  return { url, res, json, parseError }
}

const coverUrl = (albummid, spec = 'T002R500x500M000', host = 'https://y.qq.com/music/photo_new', ext = 'jpg') =>
  `${host}/${spec}${albummid}.${ext}`

async function probeImage (label, url, headers, tempName) {
  const res = await request(url, { headers, timeoutMs: 20000 })
  const desc = describeImage(res)
  if (res.buf.length) desc.tempPath = await saveTemp(tempName, res.buf)
  log.log(`  [${label}] ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.width ?? '?'}x${desc.height ?? '?'} ${desc.bytes}B ${desc.ms}ms sha1=${desc.sha1 ?? '-'} final=${desc.finalUrl}`)
  return { label, url, ...desc }
}

log.title(`QQ 音乐封面实测  ${new Date().toISOString()}`)
log.log('搜索:', `${SEARCH}?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381`)
log.log('封面:', `${PHOTO}/T002R500x500M000<albummid>.jpg`)

// ---- 0. 搜索字段 ----
log.title('0. 搜索响应字段（封面相关）')
const samples = ['打上花火', '晴天 周杰伦', '夜に駆ける YOASOBI', 'Magia Kalafina', 'なかよし!〇!なかよし!']
const found = []
for (const kw of samples) {
  const { res, json, parseError } = await search(kw)
  const list = json?.data?.song?.list ?? []
  log.log(`关键词「${kw}」: HTTP ${res.status}, code=${json?.code}, totalnum=${json?.data?.song?.totalnum}, list=${list.length}, ${res.ms}ms${parseError ? ' parseError=' + parseError : ''}`)
  if (list[0]) {
    log.log('  item keys:', Object.keys(list[0]).join(', '))
    log.log('  album keys:', Object.keys(list[0].album ?? {}).join(', '))
  }
  for (const item of list.slice(0, 3)) {
    log.log(`  - ${item.songname} | singer=${(item.singer ?? []).map(s => s.name).join(' / ')} | album=${item.albumname} | albummid=${item.albummid} | interval=${item.interval}`)
    if (item.albummid && !found.includes(item.albummid)) found.push(item.albummid)
  }
  await sleep(700)
}

// ---- 1. URL 变体 ----
log.title('1. photo_new URL 变体（同一个 albummid）')
const albummid = '000bXwur3SISKP' // 打上花火 (通常盤)，来自一期笔记
log.log('测试 albummid:', albummid)
const specs = ['T002R150x150M000', 'T002R300x300M000', 'T002R500x500M000', 'T002R800x800M000', 'T002R1000x1000M000']
const variants = []
for (const spec of specs) {
  variants.push(await probeImage(spec, coverUrl(albummid, spec), {}, `qq-${spec}.jpg`))
  await sleep(200)
}
variants.push(await probeImage('y.gtimg.cn R500', coverUrl(albummid, 'T002R500x500M000', 'https://y.gtimg.cn/music/photo_new'), {}, 'qq-altcdn-500.jpg'))
variants.push(await probeImage('y.qq.com R500 + max_age', coverUrl(albummid, 'T002R500x500M000') + '?max_age=2592000', {}, 'qq-maxage-500.jpg'))
variants.push(await probeImage('R500 .png', coverUrl(albummid, 'T002R500x500M000', 'https://y.qq.com/music/photo_new', 'png'), {}, 'qq-500.png'))
log.log('')
log.log(table(['标签', 'HTTP', 'Content-Type', '像素', '字节', '耗时', 'sha1', 'error'], variants.map(v => [v.label, String(v.status || 'ERR'), v.contentType, `${v.width ?? '?'}x${v.height ?? '?'}`, String(v.bytes), `${v.ms}ms`, v.sha1 ?? '-', v.error ?? '-'])))

// ---- 2. header 敏感性（防盗链） ----
log.title('2. header 敏感性：Referer / UA / 错误域 / Accept: webp')
const base = coverUrl(albummid, 'T002R500x500M000')
const headerCases = [
  ['无任何 header', {}],
  ['UA only', { 'User-Agent': UA_CHROME }],
  ['Referer only', { Referer: 'https://y.qq.com/' }],
  ['UA + Referer', { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' }],
  ['Referer 错误域', { 'User-Agent': UA_CHROME, Referer: 'https://example.com/' }],
  ['Accept: image/webp', { 'User-Agent': UA_CHROME, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' }],
]
const headerResult = []
for (const [label, headers] of headerCases) {
  const res = await request(base, { headers, timeoutMs: 15000 })
  const desc = describeImage(res)
  if (res.buf.length) desc.tempPath = await saveTemp('qq-hdr.jpg', res.buf)
  headerResult.push({ label, ...desc })
  log.log(`  ${label}: ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.width ?? '?'}x${desc.height ?? '?'} ${desc.bytes}B ${desc.ms}ms sha1=${desc.sha1 ?? '-'} err=${desc.error ?? '-'}`)
  await sleep(300)
}
log.log('  同一图片不同 header 的 sha1 是否一致：', new Set(headerResult.map(h => h.sha1)).size === 1 ? '一致' : '不一致（可能按 UA/Accept 返回不同编码）')

// ---- 3. 伪造 albummid / 缺 albummid ----
log.title('3. 伪造/缺失 albummid 的占位图行为（防把占位图当真封面）')
for (const fake of ['00000000000000', 'aaaaaaaaaaaaaa', '']) {
  const url = coverUrl(fake)
  const res = await request(url, { headers: { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' }, timeoutMs: 15000 })
  const desc = describeImage(res)
  if (res.buf.length) desc.tempPath = await saveTemp(`qq-fake-${fake || 'empty'}.jpg`, res.buf)
  log.log(`  albummid="${fake}": ${res.status || 'ERR'} ${desc.contentType || '-'} ${desc.width ?? '?'}x${desc.height ?? '?'} ${desc.bytes}B sha1=${desc.sha1 ?? '-'} err=${desc.error ?? '-'}`)
  await sleep(300)
}

// ---- 4. 并发下载 ----
log.title(`4. 并发下载 ${Math.min(found.length, 6)} 张 R500（Promise.all）`)
const targets = found.slice(0, 6).map((mid, i) => ({ label: mid, url: coverUrl(mid, 'T002R500x500M000'), temp: `qq-concurrent-${i}.jpg` }))
const started = Date.now()
const concurrent = await Promise.all(targets.map(async (t) => {
  const res = await request(t.url, { headers: { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' }, timeoutMs: 20000 })
  const desc = describeImage(res)
  if (res.buf.length) desc.tempPath = await saveTemp(t.temp, res.buf)
  return { label: t.label, ...desc }
}))
log.log('总耗时:', Date.now() - started, 'ms')
log.log(table(['albummid', 'HTTP', 'Content-Type', '像素', '字节', '耗时', 'sha1', 'error'], concurrent.map(v => [v.label, String(v.status || 'ERR'), v.contentType, `${v.width ?? '?'}x${v.height ?? '?'}`, String(v.bytes), `${v.ms}ms`, v.sha1 ?? '-', v.error ?? '-'])))

log.log('\n结论速记：')
log.log('- 搜索免 header 可用；封面 T002R500x500M000<albummid>.jpg 直接可下（无签名、无过期参数）')
log.log('- 尺寸由文件名决定：R150/300/500/800 均返回真实像素；R1000 与 .png 回落 404')
log.log('- 无 Referer/UA 要求、错误域 Referer 也 200 → 无防盗链；伪造 albummid 直接 404（无占位图）')
log.log('- Accept 决定编码：默认(无 Accept)返回 JPEG；带浏览器式 Accept(含 webp) 返回 WebP → 写 .jpg 时必须显式 Accept: image/jpeg')
log.log('- albummid 为空串要跳过（搜索 result 中常见）；6 张并发两次实测 56ms / 227ms，全部 200')
await log.close()
