// 三源逐字覆盖率实测：QQ QRC / 酷狗 KRC / 网易云 YRC，10 首（华语、日系 ACG、欧美、冷门）
// 运行：node docs/source/wordsync/probes/probe-coverage.mjs
// 输出：docs/source/wordsync/probes/coverage.log + fixtures/coverage-summary.json
//
// 全部串行 + 每次间隔 ≥400ms（不触发限流），每源独立 try/catch，单源失败不影响其他源。
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflate } from 'node:zlib'
import { promisify } from 'node:util'
import { get, postJson, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'
import { decodeQrc, extractLyricContent } from './lib-qrc.mjs'
import { parseQrc, parseKrc, parseYrc, toLxlyric, toLrc, stats, buildAwlrcTag, buildLrcFile } from './lib-lxlyric.mjs'

const inflateAsync = promisify(inflate)
resetClock()
const q = s => encodeURIComponent(s)
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')

const UA = UA_DESKTOP
const H_QQ = { 'User-Agent': UA, Referer: 'https://y.qq.com/' }
const H_KG = { 'User-Agent': UA, Referer: 'https://www.kugou.com/' }
const H_WY = { 'User-Agent': UA, Referer: 'https://music.163.com/', Cookie: 'os=pc; appver=8.9.75; channel=netease' }

const KRC_KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])

const TRACKS = [
  { id: 'jp-acg-1', kw: '打上花火', name: '打上花火', artist: 'DAOKO 米津玄師', tag: '日系 ACG' },
  { id: 'jp-1', kw: '夜に駆ける', name: '夜に駆ける', artist: 'YOASOBI', tag: '日系' },
  { id: 'cn-1', kw: '晴天 周杰伦', name: '晴天', artist: '周杰伦', tag: '华语' },
  { id: 'cn-yue-1', kw: '富士山下 陈奕迅', name: '富士山下', artist: '陈奕迅', tag: '粤语' },
  { id: 'cn-2', kw: '成都 赵雷', name: '成都', artist: '赵雷', tag: '华语民谣' },
  { id: 'en-1', kw: 'Blinding Lights The Weeknd', name: 'Blinding Lights', artist: 'The Weeknd', tag: '欧美' },
  { id: 'en-2', kw: 'Shape of You Ed Sheeran', name: 'Shape of You', artist: 'Ed Sheeran', tag: '欧美' },
  { id: 'jp-obscure-1', kw: 'となりっこいなかっこ', name: 'となりっこいなかっこ', artist: '佐仓绫音', tag: '冷门日文' },
  { id: 'jp-obscure-2', kw: '雪のエルフィンリート', name: '雪のエルフィンリート', artist: 'Ceui', tag: '冷门日文' },
  { id: 'jp-obscure-3', kw: 'さいきょうのあそび', name: 'さいきょうのあそび', artist: '小岩井ことり', tag: '冷门日文' },
]

const results = []

// ---------------- QQ QRC ----------------
async function qqQrc(t) {
  const out = { ok: false, note: '' }
  try {
    const s = await get(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=5&p=1&w=${q(t.kw)}&cr=1&g_tk=5381`, { headers: H_QQ })
    const sj = JSON.parse(s.text)
    const songs = sj.data?.song?.list ?? []
    if (!songs.length) { out.note = '搜索无结果'; return out }
    const song = songs[0]
    out.picked = `${song.songname} / ${song.singer.map(x => x.name).join('/')}`
    await sleep(400)
    const body = {
      comm: { ct: '19', cv: '1859', uin: '0' },
      req: {
        method: 'GetPlayLyricInfo',
        module: 'music.musichallSong.PlayLyricInfo',
        param: {
          format: 'json', crypt: 1, ct: 19, cv: 1873, interval: 0, lrc_t: 0,
          qrc: 1, qrc_t: 0, roma: 1, roma_t: 0, songID: song.songid,
          trans: 1, trans_t: 0, type: -1,
        },
      },
    }
    const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', body, { headers: H_QQ })
    out.ms = r.ms
    let j = null
    try { j = JSON.parse(r.text) } catch {}
    if (!j) { out.note = '非 JSON'; return out }
    out.code = `${j.code}/${j.req?.code}`
    const data = j.req?.data ?? {}
    out.qrcFlag = data.qrc
    if (j.code !== 0 || j.req?.code !== 0) { out.note = `code=${out.code}`; return out }
    if (!data.lyric) { out.note = '无 lyric 字段（可能无版权/无歌词）'; return out }
    const xml = await decodeQrc(data.lyric)
    if (!xml) { out.note = 'QRC 解密失败'; return out }
    const content = extractLyricContent(xml)
    if (!content) { out.note = 'XML 无 LyricContent'; return out }
    const parsed = parseQrc(content)
    const st = stats(parsed)
    out.ok = st.wordTags > 0
    out.raw = content
    out.parsed = parsed
    out.stats = st
    out.hasTrans = !!data.trans
    out.hasRoma = !!data.roma
    if (!out.ok) out.note = `有歌词但无字级标签（行数 ${st.lines}）`
    return out
  } catch (err) {
    out.note = `异常 ${err.message}`
    return out
  }
}

// ---------------- 酷狗 KRC ----------------
async function kgKrc(t) {
  const out = { ok: false, note: '' }
  try {
    const s = await get(`https://songsearch.kugou.com/song_search_v2?keyword=${q(t.kw)}&page=1&pagesize=5&platform=WebFilter&userid=0&clientver=2000`, {
      headers: { ...H_KG, 'x-router': 'songsearch.kugou.com' },
    })
    const sj = JSON.parse(s.text)
    const list = sj?.data?.lists ?? []
    if (!list.length) { out.note = '搜索无结果'; return out }
    const song = list[0]
    out.picked = `${song.SongName} / ${song.SingerName}`
    await sleep(400)
    const durSec = Math.round((song.Duration ?? 0))
    const cs = await get(`https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${q(t.kw)}&duration=${durSec}&hash=${song.FileHash}`, { headers: H_KG })
    const cj = JSON.parse(cs.text)
    const cands = cj.candidates ?? []
    out.candidates = cands.length
    if (!cands.length) { out.note = `无歌词候选（search status=${cj.status} errcode=${cj.errcode}）`; return out }
    const c = cands[0]
    await sleep(400)
    const dl = await get(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${q(c.id)}&accesskey=${q(c.accesskey)}&fmt=krc&charset=utf8`, { headers: H_KG })
    out.ms = dl.ms
    const dj = JSON.parse(dl.text)
    if (!dj.content) { out.note = `无 content（status=${dj.status} errcode=${dj.errcode}）`; return out }
    const buf = Buffer.from(dj.content, 'base64')
    const magic = buf.subarray(0, 4).toString('latin1')
    const body = Buffer.from(buf.subarray(4))
    for (let i = 0; i < body.length; i++) body[i] ^= KRC_KEY[i % 16]
    const raw = (await inflateAsync(body, { finishFlush: 2 })).toString('utf8')
    out.magic = magic
    const parsed = parseKrc(raw)
    const st = stats(parsed)
    out.ok = st.wordTags > 0
    out.raw = raw
    out.parsed = parsed
    out.stats = st
    out.hasLanguage = /^\[language:/m.test(raw)
    if (!out.ok) out.note = `KRC 无字级标签（行数 ${st.lines}）`
    return out
  } catch (err) {
    out.note = `异常 ${err.message}`
    return out
  }
}

// ---------------- 网易云 YRC ----------------
async function wyYrc(t) {
  const out = { ok: false, note: '' }
  try {
    const s = await get(`https://music.163.com/api/search/get?s=${q(t.kw)}&type=1&limit=10&offset=0`, { headers: H_WY })
    const sj = JSON.parse(s.text)
    const list = sj?.result?.songs ?? []
    if (!list.length) { out.note = '搜索无结果'; return out }
    // 优先歌名精确 + 歌手包含
    const artistKw = t.artist.split(/\s+/)[0]
    const song = list.find(x => x.name === t.name && (x.artists ?? []).some(a => a.name.includes(artistKw))) ??
      list.find(x => x.name === t.name) ?? list[0]
    out.picked = `${song.name} / ${(song.artists ?? []).map(a => a.name).join('/')}`
    await sleep(400)
    const r = await get(`https://music.163.com/api/song/lyric?os=pc&id=${song.id}&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1`, { headers: H_WY })
    out.ms = r.ms
    const j = JSON.parse(r.text)
    out.code = j.code
    const yrcRaw = typeof j.yrc === 'string' ? j.yrc : (j.yrc?.lyric ?? '')
    out.hasYrcField = !!yrcRaw
    if (!yrcRaw) { out.note = `无 yrc 字段（keys: ${Object.keys(j).join(',')}）`; return out }
    const parsed = parseYrc(yrcRaw)
    const st = stats(parsed)
    out.ok = st.wordTags > 0
    out.raw = yrcRaw
    out.parsed = parsed
    out.stats = st
    out.hasYtlrc = !!j.ytlrc
    out.hasYromalrc = !!j.yromalrc
    if (!out.ok) out.note = `有 yrc 但无字级标签（行数 ${st.lines}）`
    return out
  } catch (err) {
    out.note = `异常 ${err.message}`
    return out
  }
}

// ---------------- 主循环 ----------------
for (const t of TRACKS) {
  log(`\n==================== ${t.id} [${t.tag}] ${t.name} / ${t.artist}`)

  const qq = await qqQrc(t)
  log(`  QQ  : ok=${qq.ok} 选中=${brief(qq.picked ?? '-', 46)} ${qq.stats ? `行=${qq.stats.lines} 带词行=${qq.stats.wordLines} 词标签=${qq.stats.wordTags} 字数=${qq.stats.chars}` : ''} ${qq.note ? '[' + qq.note + ']' : ''} ${qq.ms ? qq.ms + 'ms' : ''}`)
  await sleep(500)

  const kg = await kgKrc(t)
  log(`  KG  : ok=${kg.ok} 选中=${brief(kg.picked ?? '-', 46)} ${kg.stats ? `行=${kg.stats.lines} 带词行=${kg.stats.wordLines} 词标签=${kg.stats.wordTags} 字数=${kg.stats.chars}` : ''} ${kg.note ? '[' + kg.note + ']' : ''} ${kg.ms ? kg.ms + 'ms' : ''}`)
  await sleep(500)

  const wy = await wyYrc(t)
  log(`  WY  : ok=${wy.ok} 选中=${brief(wy.picked ?? '-', 46)} ${wy.stats ? `行=${wy.stats.lines} 带词行=${wy.stats.wordLines} 词标签=${wy.stats.wordTags} 字数=${wy.stats.chars}` : ''} ${wy.note ? '[' + wy.note + ']' : ''} ${wy.ms ? wy.ms + 'ms' : ''}`)
  await sleep(500)

  results.push({
    id: t.id, tag: t.tag, name: t.name, artist: t.artist,
    qq: { ok: qq.ok, picked: qq.picked, code: qq.code, qrcFlag: qq.qrcFlag, note: qq.note, stats: qq.stats, hasTrans: qq.hasTrans, hasRoma: qq.hasRoma, ms: qq.ms },
    kg: { ok: kg.ok, picked: kg.picked, note: kg.note, stats: kg.stats, magic: kg.magic, hasLanguage: kg.hasLanguage, ms: kg.ms },
    wy: { ok: wy.ok, picked: wy.picked, note: wy.note, stats: wy.stats, hasYrcField: wy.hasYrcField, hasYtlrc: wy.hasYtlrc, hasYromalrc: wy.hasYromalrc, ms: wy.ms },
  })

  // 保存每源真实产物到 fixtures/coverage/（不污染主 fixtures；convert/verify 会一起扫这一层）
  const SAMPLES = path.join(FIX, 'coverage')
  await fs.mkdir(SAMPLES, { recursive: true })
  const base = t.id
  if (qq.ok) {
    await fs.writeFile(path.join(SAMPLES, `coverage-qq-${base}.decoded.qrc.txt`), qq.raw, 'utf8')
  }
  if (kg.ok) {
    await fs.writeFile(path.join(SAMPLES, `coverage-kg-${base}.decoded.krc.txt`), kg.raw, 'utf8')
  }
  if (wy.ok) {
    await fs.writeFile(path.join(SAMPLES, `coverage-wy-${base}.decoded.yrc.txt`), wy.raw, 'utf8')
  }
}

// ---------------- 汇总 ----------------
const fmt = s => s ? `${s.wordTags}/${s.wordLines}行/${s.chars}字` : '-'
log('\n\n==================== 覆盖率汇总 ====================')
log('曲目'.padEnd(34), 'QQ QRC'.padEnd(24), '酷狗 KRC'.padEnd(24), '网易云 YRC')
for (const r of results) {
  log(`${(r.id + ' ' + r.tag).padEnd(34)} ${(fmt(r.qq.stats) + (r.qq.ok ? ' ✓' : ' ✗')).padEnd(24)} ${(fmt(r.kg.stats) + (r.kg.ok ? ' ✓' : ' ✗')).padEnd(24)} ${fmt(r.wy.stats) + (r.wy.ok ? ' ✓' : ' ✗')}`)
}
const cnt = k => results.filter(r => r[k].ok).length
log(`\n命中：QQ ${cnt('qq')}/${results.length}，酷狗 ${cnt('kg')}/${results.length}，网易云 ${cnt('wy')}/${results.length}`)

await fs.writeFile(path.join(FIX, 'coverage-summary.json'), JSON.stringify(results, null, 2), 'utf8')
log('已写 fixtures/coverage-summary.json')
log('完成')
