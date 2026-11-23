#!/usr/bin/env node
// 生成每源 1-2 条搜索/URL 响应样例（裁剪字段，不含图片二进制）
// 运行：node docs/source/cover/probes/probe-fixtures.mjs
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { FIXTURE_DIR, createLogger, describeImage, request, sleep, UA_CHROME, UA_SCOUT } from './_lib.mjs'

const log = createLogger('probe-fixtures.log')
const write = async (name, value) => {
  const file = path.join(FIXTURE_DIR, name)
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
  log.log('wrote', file)
}

log.title(`fixtures 生成  ${new Date().toISOString()}`)

// ---------------- iTunes ----------------
{
  const term = encodeURIComponent('夜に駆ける YOASOBI')
  const res = await request(`https://itunes.apple.com/search?term=${term}&entity=song&limit=2&country=jp`, {
    headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' },
  })
  const json = JSON.parse(res.text)
  const item = json.results[0]
  await write('itunes-search.sample.json', {
    _note: 'iTunes Search API 响应（裁剪：只保留封面与匹配相关字段）',
    request: { url: res.finalUrl, status: res.status, contentType: res.contentType, bytes: res.buf.length, ms: res.ms },
    response: {
      resultCount: json.resultCount,
      results: [{
        wrapperType: item.wrapperType,
        kind: item.kind,
        trackId: item.trackId,
        trackName: item.trackName,
        artistName: item.artistName,
        collectionId: item.collectionId,
        collectionName: item.collectionName,
        trackTimeMillis: item.trackTimeMillis,
        country: item.country,
        primaryGenreName: item.primaryGenreName,
        artworkUrl30: item.artworkUrl30,
        artworkUrl60: item.artworkUrl60,
        artworkUrl100: item.artworkUrl100,
      }],
    },
  })

  // artwork 尺寸变体（只下 600/1200，记录真实像素与体积，不保存图片）
  const variants = []
  for (const spec of ['600x600bb', '1200x1200bb']) {
    const url = item.artworkUrl100.replace('100x100bb', spec)
    const img = await request(url, { timeoutMs: 20000 })
    variants.push({ spec, url, ...describeImage(img) })
    await sleep(300)
  }
  await write('itunes-artwork-variants.sample.json', {
    _note: 'artworkUrl100 替换 "100x100bb" 后的实际响应（未保存图片；tempPath 略）',
    sourceArtworkUrl100: item.artworkUrl100,
    variants: variants.map(({ finalUrl, ...rest }) => ({ ...rest, finalUrl })),
  })
}

// ---------------- QQ ----------------
{
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=3&p=1&w=${encodeURIComponent('打上花火')}&cr=1&g_tk=5381`
  const res = await request(url, { headers: { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' } })
  const json = JSON.parse(res.text)
  const item = json.data.song.list[0]
  await write('qq-cover-search.sample.json', {
    _note: 'QQ client_search_cp 响应（裁剪：删除 stream/size*/preview 等与封面无关字段）',
    request: { url, status: res.status, contentType: res.contentType, bytes: res.buf.length, ms: res.ms },
    response: {
      code: json.code,
      data: {
        song: {
          curnum: json.data.song.curnum,
          curpage: json.data.song.curpage,
          totalnum: json.data.song.totalnum,
          list: [{
            songmid: item.songmid,
            songid: item.songid,
            songname: item.songname,
            singer: (item.singer ?? []).map(s => ({ mid: s.mid, name: s.name })),
            albumid: item.albumid,
            albummid: item.albummid,
            albumname: item.albumname,
            interval: item.interval,
            pure: item.pure,
            pay: item.pay,
          }],
        },
      },
    },
  })

  // URL 变体（含 404 / header 敏感性结论）
  const albummid = item.albummid
  const variants = []
  for (const spec of ['T002R150x150M000', 'T002R300x300M000', 'T002R500x500M000', 'T002R800x800M000', 'T002R1000x1000M000']) {
    const coverUrl = `https://y.qq.com/music/photo_new/${spec}${albummid}.jpg`
    const img = await request(coverUrl, { headers: { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/', Accept: 'image/jpeg' }, timeoutMs: 20000 })
    variants.push({ spec, url: coverUrl, ...describeImage(img) })
    await sleep(250)
  }
  await write('qq-cover-url-variants.sample.json', {
    _note: '同 albummid 的 photo_new 尺寸变体（1000x1000 实测 404；R800 真实 800x800）',
    albummid,
    variants: variants.map(({ finalUrl, ...rest }) => ({ ...rest, finalUrl })),
  })
}

// ---------------- MusicBrainz ----------------
let releaseId = null
{
  const query = encodeURIComponent('recording:"夜に駆ける" AND artist:"YOASOBI"')
  const url = `https://musicbrainz.org/ws/2/recording?query=${query}&fmt=json&limit=3`
  const res = await request(url, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' } })
  const json = JSON.parse(res.text)
  const rec = json.recordings[0]
  releaseId = rec.releases?.[0]?.id ?? null
  await write('musicbrainz-recording.sample.json', {
    _note: 'MusicBrainz recording 搜索响应（裁剪：只保留封面/匹配字段；releases 只保留 2 条）',
    request: { url, status: res.status, contentType: res.contentType, ms: res.ms },
    response: {
      count: json.count,
      offset: json.offset,
      recordings: [{
        id: rec.id,
        score: rec.score,
        title: rec.title,
        length: rec.length,
        'artist-credit': (rec['artist-credit'] ?? []).map(a => ({ name: a.name, joinphrase: a.joinphrase })),
        releases: (rec.releases ?? []).slice(0, 2).map(r => ({
          id: r.id,
          title: r.title,
          date: r.date,
          country: r.country,
          status: r.status,
          'release-group': r['release-group'] ? { 'primary-type': r['release-group']['primary-type'], 'secondary-types': r['release-group']['secondary-types'] } : null,
        })),
      }],
    },
  })
}
await sleep(1500)

// ---------------- Cover Art Archive ----------------
{
  // 用知名专辑（÷ Deluxe）确认「有封面」的响应链路
  const release = '61d03a4b-be0c-452d-8344-7c473ad7bfe8'
  const metaRes = await request(`https://coverartarchive.org/release/${release}`, {
    headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' },
    redirect: 'manual',
    timeoutMs: 15000,
  })
  let meta = null
  try { meta = JSON.parse(metaRes.text) } catch {}
  if (meta?.images) {
    await write('musicbrainz-caa-release.sample.json', {
      _note: 'Cover Art Archive /release/<mbid> JSON（裁剪：images 只留 1 条；thumbnails 只留 250/500/1200）',
      release,
      request: { status: metaRes.status, contentType: metaRes.contentType, ms: metaRes.ms },
      response: {
        release: meta.release,
        images: (meta.images ?? []).slice(0, 1).map(img => ({
          front: img.front,
          types: img.types,
          comment: img.comment,
          thumbnails: {
            250: img.thumbnails?.['250'] ?? null,
            500: img.thumbnails?.['500'] ?? null,
            1200: img.thumbnails?.['1200'] ?? null,
          },
          image: img.image,
        })),
      },
    })
  } else {
    // 本机：metadata 也 307 到 archive.org 的 index.json（不可达），无法取得 images JSON
    await write('musicbrainz-caa-release-redirect.sample.json', {
      _note: 'CAA /release/<mbid> 不直接返回 JSON：307 → archive.org/download/mbid-<id>/index.json；本机 archive.org 不可达',
      release,
      request: { url: `https://coverartarchive.org/release/${release}`, status: metaRes.status, contentType: metaRes.contentType, ms: metaRes.ms },
      location: metaRes.headers.location ?? null,
      directFetchError: metaRes.error ?? 'redirect-not-followed',
    })
  }

  // 302/307 链路 + 直连 archive.org 的结果（本机不可达的关键证据）
  const manual = await request(`https://coverartarchive.org/release/${release}/front-500`, {
    headers: { 'User-Agent': UA_SCOUT },
    redirect: 'manual',
    timeoutMs: 25000,
  })
  const target = manual.headers.location ?? null
  let direct = null
  if (target) {
    const archive = await request(target, { headers: { 'User-Agent': UA_SCOUT }, timeoutMs: 10000 })
    direct = { status: archive.status, error: archive.error, contentType: archive.contentType, bytes: archive.buf.length, ms: archive.ms }
  }
  await write('musicbrainz-caa-front500-redirect.sample.json', {
    _note: 'CAA /front-500 重定向到 archive.org；本机直连 archive.org 超时（2026-11-12 实测）',
    request: { url: `https://coverartarchive.org/release/${release}/front-500`, status: manual.status, contentType: manual.contentType, ms: manual.ms },
    location: target,
    directFetch: direct,
  })
}

// ---------------- Deezer（不可达证据） ----------------
{
  const url = 'https://api.deezer.com/search?q=test'
  const res = await request(url, { headers: { 'User-Agent': UA_SCOUT }, timeoutMs: 8000 })
  await write('deezer-unreachable.sample.json', {
    _note: 'Deezer 在本次测试网络下不可达：无 HTTP 响应，不是 403/地域 JSON；DNS 解析到 108.160.x.x（非 Deezer 段）',
    attempts: [{ url, status: res.status, error: res.error, errorMessage: res.errorMessage, ms: res.ms, bytes: res.buf.length }],
  })
}

log.log('\nfixtures 生成完毕')
await log.close()
