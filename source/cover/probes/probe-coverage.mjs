#!/usr/bin/env node
// 17 首覆盖测试：iTunes / QQ / MusicBrainz+CAA 逐首命中、候选、封面下载、打分、失败码
// Deezer 在本机不可达（见 probe-deezer.log），因此不逐首请求，只标记 N/A。
// 运行：node docs/source/cover/probes/probe-coverage.mjs
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  createLogger, describeImage, durationScore, normalizeKey, PROBE_DIR, request, saveTemp,
  scoreCandidate, sleep, table, UA_CHROME, UA_SCOUT,
} from './_lib.mjs'

const log = createLogger('probe-coverage.log')

const SONGS = [
  { id: 'zh-1', lang: 'zh', category: '华语流行', name: '晴天', singer: '周杰伦', album: '葉惠美', durationSec: 270 },
  { id: 'zh-2', lang: 'zh', category: '华语流行', name: '富士山下', singer: '陈奕迅', album: "What's Going On...?", durationSec: 259 },
  { id: 'zh-3', lang: 'zh', category: '华语流行', name: '光年之外', singer: '邓紫棋', album: '光年之外', durationSec: 235 },
  { id: 'jp-1', lang: 'jp', category: '日系 ACG/J-Pop', name: '夜に駆ける', singer: 'YOASOBI', album: 'THE BOOK', durationSec: 262 },
  { id: 'jp-2', lang: 'jp', category: '日系 ACG', name: '打上花火', singer: 'DAOKO×米津玄師', album: 'THANK YOU BLUE', durationSec: 289 },
  { id: 'jp-3', lang: 'jp', category: '日系 ACG', name: 'Magia', singer: 'Kalafina', album: '', durationSec: null },
  { id: 'jp-4', lang: 'jp', category: '日系 ACG', name: '残酷な天使のテーゼ', singer: '高橋洋子', album: '', durationSec: null },
  { id: 'jp-5', lang: 'jp', category: '日系偶像', name: 'シンクロニシティ', singer: '乃木坂46', album: '', durationSec: null },
  { id: 'jp-6', lang: 'jp', category: '日系 ACG(无歌手标签)', name: 'なかよし!〇!なかよし!', singer: '', album: '', durationSec: null },
  { id: 'en-1', lang: 'en', category: '欧美流行', name: 'Shape of You', singer: 'Ed Sheeran', album: '÷ (Deluxe)', durationSec: 234 },
  { id: 'en-2', lang: 'en', category: '欧美流行', name: 'Blinding Lights', singer: 'The Weeknd', album: 'After Hours', durationSec: 200 },
  { id: 'en-3', lang: 'en', category: '欧美经典', name: 'Bohemian Rhapsody', singer: 'Queen', album: 'A Night at the Opera', durationSec: 355 },
  { id: 'en-4', lang: 'en', category: '欧美流行', name: 'Rolling in the Deep', singer: 'Adele', album: '21', durationSec: 228 },
  { id: 'ot-1', lang: 'other', category: '冷门 galgame(本地样本)', name: '雪のエルフィンリート', singer: '星辰恋曲的白色永恒', album: '', durationSec: null },
  { id: 'ot-2', lang: 'other', category: '冷门 ACG(本地样本)', name: 'さいきょうのあそび', singer: '小岩井ことり', album: '', durationSec: null },
  { id: 'ot-3', lang: 'other', category: '冷门 ACG(本地样本)', name: 'となりっこいなかっこ', singer: '佐仓绫音', album: '', durationSec: null },
  { id: 'ot-4', lang: 'other', category: '同人(东方)', name: 'Bad Apple!!', singer: 'nomico', album: '', durationSec: null },
]

// 华语/日系走 jp store（实测 cn store 音乐类目返回 0；见 probe-itunes.log），欧美走 us store
const storeFor = (song) => song.lang === 'en' ? 'us' : 'jp'
const queryOf = (song) => ({ name: song.name, singer: song.singer, albumName: song.album, durationSec: song.durationSec })

const toCandidate = (source, raw) => ({
  source,
  id: String(raw.id ?? ''),
  name: String(raw.name ?? ''),
  singer: String(raw.singer ?? ''),
  albumName: String(raw.albumName ?? ''),
  durationSec: Number.isFinite(raw.durationSec) ? raw.durationSec : null,
  coverUrl: raw.coverUrl ?? null,
  albumKey: String(raw.albumKey ?? ''),
})

function rank (song, candidates) {
  const query = queryOf(song)
  return candidates
    .filter(c => c.coverUrl)
    .map(c => ({ ...c, score: scoreCandidate(query, c) }))
    .sort((a, b) => b.score - a.score)
}

function uniqueAlbums (candidates) {
  return new Set(candidates.filter(c => c.coverUrl).map(c => c.albumKey || c.coverUrl)).size
}

const albumMatch = (song, candidate) => {
  if (!song.album) return 'n/a'
  const query = normalizeKey(song.album)
  const album = normalizeKey(candidate.albumName)
  if (!query || !album) return 'no'
  if (query === album) return 'yes'
  if (query.length >= 4 && (query.includes(album) || album.includes(query))) return 'partial'
  return 'no'
}

async function downloadCover (url, headers, timeoutMs = 20000) {
  const res = await request(url, { headers, timeoutMs })
  return { res, desc: describeImage(res) }
}

// ---------------- iTunes ----------------
async function itunesSearch (song) {
  const country = storeFor(song)
  const term = [song.name, song.singer].filter(Boolean).join(' ')
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=10&country=${country}`
  const res = await request(url, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, timeoutMs: 15000 })
  let json = null
  try { json = JSON.parse(res.text) } catch {}
  const results = json?.results ?? []
  return {
    country,
    status: res.status,
    ms: res.ms,
    error: res.error,
    rawCount: results.length,
    candidates: results.map(r => toCandidate('itunes', {
      id: r.trackId,
      name: r.trackName,
      singer: r.artistName,
      albumName: r.collectionName,
      durationSec: r.trackTimeMillis ? r.trackTimeMillis / 1000 : null,
      coverUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '600x600bb') : null,
      albumKey: `itunes:${r.collectionId}`,
    })),
  }
}

// ---------------- QQ ----------------
async function qqSearch (song) {
  const keyword = [song.name, song.singer].filter(Boolean).join(' ')
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=${encodeURIComponent(keyword)}&cr=1&g_tk=5381`
  const res = await request(url, { headers: { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/' }, timeoutMs: 15000 })
  let json = null
  try { json = JSON.parse(res.text) } catch {}
  const list = json?.data?.song?.list ?? []
  return {
    status: res.status,
    code: json?.code ?? null,
    ms: res.ms,
    error: res.error,
    rawCount: list.length,
    candidates: list.map(it => toCandidate('qq', {
      id: it.songmid,
      name: it.songname,
      singer: (it.singer ?? []).map(s => s.name).join(' / '),
      albumName: it.albumname,
      durationSec: Number(it.interval) || null,
      coverUrl: it.albummid ? `https://y.qq.com/music/photo_new/T002R500x500M000${it.albummid}.jpg` : null,
      albumKey: `qq:${it.albummid}`,
    })),
  }
}

// ---------------- MusicBrainz ----------------
let lastMbAt = 0
async function mbSearch (song) {
  const wait = Math.max(0, 1400 - (Date.now() - lastMbAt))
  if (wait) await sleep(wait)
  lastMbAt = Date.now()

  const parts = [`recording:"${song.name}"`]
  if (song.singer) parts.push(`artist:"${song.singer}"`)
  const query = parts.join(' AND ')
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&fmt=json&limit=10`
  let res = await request(url, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, timeoutMs: 20000 })
  let retried = false
  if (res.status === 503) {
    retried = true
    const backoff = (Number(res.headers['retry-after']) || 2) * 1000 + 300
    await sleep(backoff)
    res = await request(url, { headers: { 'User-Agent': UA_SCOUT, Accept: 'application/json' }, timeoutMs: 20000 })
  }
  let json = null
  try { json = JSON.parse(res.text) } catch {}
  const recs = json?.recordings ?? []
  const candidates = recs.map(rec => {
    const releases = rec.releases ?? []
    const release = releases.find(r => song.album && normalizeKey(r.title) === normalizeKey(song.album)) ?? releases[0] ?? null
    return toCandidate('musicbrainz', {
      id: rec.id,
      name: rec.title,
      singer: (rec['artist-credit'] ?? []).map(a => a.name + (a.joinphrase ?? '')).join(''),
      albumName: release?.title ?? '',
      durationSec: rec.length ? rec.length / 1000 : null,
      coverUrl: release?.id ? `https://coverartarchive.org/release/${release.id}/front-500` : null,
      albumKey: `mb:${release?.id ?? rec.id}`,
    })
  })
  return { status: res.status, retried, ms: res.ms, error: res.error, rawCount: recs.length, candidates }
}

// ---------------- 下载 + 汇总 ----------------
const matrix = []
const downloads = []

log.title(`封面源覆盖测试（17 首）  ${new Date().toISOString()}`)
log.log('查询关键词 = 「歌名 歌手」；iTunes store = zh/jp→jp, en→us（cn 实测 0 结果）')
log.log('评分 = 一期 score.ts 同权重（0.5 标题 + 0.3 歌手 + 0.2 时长）；≥0.6 视为可自动选中')
log.log('Deezer：本机网络不可达，表中记 N/A')

for (const song of SONGS) {
  log.log(`\n--- ${song.id} ${song.name} / ${song.singer || '(无歌手)'} [${song.category}] ---`)

  const itunes = await itunesSearch(song)
  await sleep(800)
  const qq = await qqSearch(song)
  const mb = await mbSearch(song)
  await sleep(300)

  const rows = {}
  for (const [source, result, headers, timeoutMs] of [
    ['itunes', itunes, {}, 20000],
    ['qq', qq, { 'User-Agent': UA_CHROME, Referer: 'https://y.qq.com/', Accept: 'image/jpeg' }, 20000],
    ['musicbrainz', mb, { 'User-Agent': UA_SCOUT }, 7000],
  ]) {
    const ranked = rank(song, result.candidates)
    const top = ranked[0] ?? null
    const unique = uniqueAlbums(result.candidates)
    log.log(`  ${source}: HTTP ${result.status || 'ERR'}${result.code != null ? ' code=' + result.code : ''} raw=${result.rawCount} withCover=${result.candidates.filter(c => c.coverUrl).length} uniqueAlbums=${unique} ${result.ms}ms${result.error ? ' err=' + result.error : ''}${result.retried ? ' (503 retried)' : ''}`)

    let cover = null
    if (top) {
      log.log(`    top: ${top.name} | ${top.singer} | album=${top.albumName || '-'} | score=${top.score} | albumMatch=${albumMatch(song, top)}`)
      const dl = await downloadCover(top.coverUrl, headers, timeoutMs)
      cover = { ...dl.desc, requestedUrl: top.coverUrl }
      if (dl.res.buf.length) cover.tempPath = await saveTemp(`cov-${song.id}-${source}.jpg`, dl.res.buf)
      log.log(`    cover: HTTP ${dl.res.status || 'ERR'} ${dl.desc.contentType || '-'} ${dl.desc.width ?? '?'}x${dl.desc.height ?? '?'} ${dl.desc.bytes}B ${dl.desc.ms}ms ${dl.desc.error ? 'err=' + dl.desc.error : ''}`)
    } else {
      log.log('    top: (无可下载封面的候选)')
    }

    rows[source] = {
      status: result.status,
      code: result.code ?? null,
      error: result.error ?? null,
      rawCount: result.rawCount,
      withCover: result.candidates.filter(c => c.coverUrl).length,
      uniqueAlbums: unique,
      top: top ? { name: top.name, singer: top.singer, album: top.albumName, score: top.score, albumMatch: albumMatch(song, top) } : null,
      cover,
      searchMs: result.ms,
    }
    if (cover) downloads.push({ song: song.id, source, ...cover })
  }

  rows.deezer = { status: null, error: 'network-unreachable', note: 'api.deezer.com connect timeout' }
  matrix.push({ song, itunesStore: storeFor(song), sources: rows })
}

// ---------------- 汇总 ----------------
log.title('汇总：各源命中率 / 候选 / 下载')
const summaryRows = []
for (const source of ['itunes', 'qq', 'musicbrainz', 'deezer']) {
  const entries = matrix.map(m => m.sources[source])
  const hits = entries.filter(e => e?.top).length
  const scored = entries.filter(e => e?.top).map(e => e.top.score)
  const covers = downloads.filter(d => d.source === source)
  const ok = covers.filter(c => c.status === 200)
  const avgMs = ok.length ? Math.round(ok.reduce((n, c) => n + c.ms, 0) / ok.length) : 0
  const maxBytes = ok.length ? Math.max(...ok.map(c => c.bytes)) : 0
  const formats = [...new Set(ok.map(c => c.format))].join(',') || '-'
  summaryRows.push([
    source,
    `${hits}/${matrix.length}`,
    scored.length ? (scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(3) : '-',
    String(ok.length),
    `${avgMs}ms`,
    maxBytes ? `${(maxBytes / 1024).toFixed(0)}KB` : '-',
    formats,
  ])
}
log.log(table(['源', '命中(有候选)', 'top 平均分', '成功下载', '平均下载', '最大体积', '格式'], summaryRows))

log.log('\n逐首 top 候选（分数 / 专辑匹配 / 封面）')
const matrixRows = matrix.map(m => {
  const cells = ['itunes', 'qq', 'musicbrainz'].map(source => {
    const s = m.sources[source]
    if (!s?.top) return `${source}: -`
    const cover = s.cover
    return `${source}: ${s.top.score}${s.top.albumMatch === 'yes' ? '✓' : s.top.albumMatch === 'partial' ? '~' : '✗'}${cover?.status === 200 ? ` ${cover.width}x${cover.height}/${(cover.bytes / 1024).toFixed(0)}KB` : ' noimg'}`
  })
  return [m.song.id, m.song.name, m.itunesStore, ...cells]
})
log.log(table(['id', '歌名', 'store', 'iTunes', 'QQ', 'MusicBrainz'], matrixRows))

const lowScore = matrix.flatMap(m => ['itunes', 'qq', 'musicbrainz']
  .map(source => ({ id: m.song.id, source, top: m.sources[source]?.top }))
  .filter(x => x.top && x.top.score < 0.6))
log.log('\ntop 分数 < 0.6（需人工确认）:')
for (const item of lowScore) log.log(`  - ${item.id} ${item.source}: ${item.top.name} / ${item.top.singer} = ${item.top.score}`)

const albumWrong = matrix.flatMap(m => ['itunes', 'qq', 'musicbrainz']
  .map(source => ({ id: m.song.id, source, top: m.sources[source]?.top }))
  .filter(x => x.top && x.top.albumMatch === 'no'))
log.log('\ntop 候选专辑名不匹配（可能封面对但专辑标注不同 / 也可能是错专辑）:')
for (const item of albumWrong) log.log(`  - ${item.id} ${item.source}: album=${item.top.album}`)

const byCategory = {}
for (const m of matrix) {
  byCategory[m.song.category] ??= { total: 0, itunes: 0, qq: 0, mb: 0 }
  byCategory[m.song.category].total++
  for (const [source, key] of [['itunes', 'itunes'], ['qq', 'qq'], ['musicbrainz', 'mb']]) {
    if (m.sources[source]?.top) byCategory[m.song.category][key]++
  }
}
log.log('\n按类别命中（有候选即算）:')
log.log(table(['类别', '样本', 'iTunes', 'QQ', 'MusicBrainz'],
  Object.entries(byCategory).map(([cat, v]) => [cat, String(v.total), `${v.itunes}/${v.total}`, `${v.qq}/${v.total}`, `${v.mb}/${v.total}`])))

await writeFile(path.join(PROBE_DIR, 'coverage-matrix.json'), JSON.stringify({ generatedAt: new Date().toISOString(), songs: matrix }, null, 2))
log.log(`\n已写 coverage-matrix.json（${matrix.length} 首）`)

log.log('\n结论速记（详见 docs/source/cover/README.md）:')
log.log('- iTunes：欧美/日系覆盖好，华语依赖 jp store；top 候选常混入 Live/翻唱/合辑 → 必须打分 + 时长。')
log.log('- QQ：华语/日系 ACG 覆盖最好，albummid 直出 500/800 真封面，无签名无 Referer 要求。')
log.log('- MusicBrainz+CAA：搜索需 UA + 1 req/s，503 常见；CAA 有封面时 302 到 archive.org，本机大量 timeout。')
await log.close()
