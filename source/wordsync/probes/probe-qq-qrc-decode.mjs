// QQ QRC 取词 + 解密 + 格式确认（音乐u GetPlayLyricInfo，qrc:1 & crypt:1）
// 运行：node docs/source/wordsync/probes/probe-qq-qrc-decode.mjs ["关键词:a,b,c"]
// 输出：docs/source/wordsync/probes/qq-qrc-decode.log
// 说明：歌词正文只打印前若干行摘录，不打印完整 hex/base64。
import fs from 'node:fs/promises'
import path from 'node:path'
import { get, postJson, log, resetClock, brief, sleep, UA_DESKTOP, REFERER_QQ } from './lib-http.mjs'
import { decodeQrc, extractLyricContent } from './lib-qrc.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const H_QQ = { 'User-Agent': UA_DESKTOP, Referer: REFERER_QQ, 'Content-Type': 'application/json' }
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')

const KWS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['打上花火', '夜に駆ける', '晴天']

const printable = t => {
  if (!t) return 0
  let ok = 0
  for (const ch of t) { const c = ch.codePointAt(0); if ((c >= 0x20 && c < 0x7f) || c === 10 || c === 13 || c === 9 || c > 0x7f) ok++ }
  return ok / ([...t].length || 1)
}

const QRC_LINE = /^\[(\d+),(\d+)\]/m
const QRC_WORD = /\((\d+),(\d+)\)/g
const isHex = s => typeof s === 'string' && s.length > 32 && /^[0-9a-fA-F]+$/.test(s.slice(0, 64))

async function search(kw) {
  const r = await get(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=5&p=1&w=${q(kw)}&cr=1&g_tk=5381`, { headers: H_QQ })
  try {
    const j = JSON.parse(r.text)
    return j.data?.song?.list ?? []
  } catch {
    return []
  }
}

/** 文档化的官方客户端取词配方（等价 lx-music-desktop 历史 tx/lyric.js） */
function musicuBody(songid) {
  return {
    comm: { ct: '19', cv: '1859', uin: '0' },
    req: {
      method: 'GetPlayLyricInfo',
      module: 'music.musichallSong.PlayLyricInfo',
      param: {
        format: 'json',
        crypt: 1,
        ct: 19,
        cv: 1873,
        interval: 0,
        lrc_t: 0,
        qrc: 1,
        qrc_t: 0,
        roma: 1,
        roma_t: 0,
        songID: songid,
        trans: 1,
        trans_t: 0,
        type: -1,
      },
    },
  }
}

async function fetchQrc(songid) {
  const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', musicuBody(songid), { headers: H_QQ })
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  return { r, j }
}

function qrcStats(text) {
  const lines = text.split('\n').filter(l => l.trim())
  let lineTagged = 0
  let wordTags = 0
  let firstLine = ''
  for (const l of lines) {
    const m = QRC_LINE.exec(l)
    if (!m) continue
    lineTagged++
    if (!firstLine) firstLine = l
    wordTags += (l.match(QRC_WORD) ?? []).length
  }
  return { total: lines.length, lineTagged, wordTags, firstLine }
}

await fs.mkdir(FIX, { recursive: true })

for (const KW of KWS) {
  log(`\n================ 关键词: ${KW}`)
  const songs = await search(KW)
  if (!songs.length) { log('  搜索无结果'); continue }
  const s = songs[0]
  log(`  候选#0 ${s.songname} / ${s.singer.map(x => x.name).join('/')} songmid=${s.songmid} songid=${s.songid} interval=${s.interval}`)

  await sleep(400)
  const { r, j } = await fetchQrc(s.songid)
  log(`  POST musicu -> status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  if (!j) { log('  非 JSON，跳过'); continue }
  log(`  code=${j.code} req.code=${j.req?.code} req.data keys=${Object.keys(j.req?.data ?? {}).join(',')}`)
  const data = j.req?.data ?? {}
  log(`  songID=${data.songID} qrc=${data.qrc} crypt=${data.crypt} songType=${data.songType}`)

  for (const field of ['lyric', 'trans', 'roma']) {
    const raw = data[field]
    if (typeof raw !== 'string' || !raw) { log(`  ${field}: <无>`); continue }
    log(`\n  --- ${field}: len=${raw.length} hex=${isHex(raw)} ---`)
    if (!isHex(raw)) {
      log(`    ${field} 不是 hex（${brief(raw, 80)}），可能是明文/base64`)
      continue
    }
    // 只打印 hex 头尾，避免刷屏
    log(`    hex 片段: ${raw.slice(0, 32)}…${raw.slice(-16)}`)
    const xml = await decodeQrc(raw)
    log(`    解密+inflate: xmlLen=${xml.length} 可打印比=${(printable(xml) * 100).toFixed(1)}%`)
    if (!xml) { log('    ✗ 解密失败（空）'); continue }
    log(`    xml 头: ${brief(xml, 160)}`)
    const content = extractLyricContent(xml)
    log(`    LyricContent len=${content.length}`)
    if (!content) { log('    ✗ 没有 LyricContent 属性'); continue }
    const st = qrcStats(content)
    log(`    QRC 行数=${st.total} 带行时间标签=${st.lineTagged} 字级标签数=${st.wordTags}`)
    log(`    首行样例: ${brief(st.firstLine, 160)}`)
    // 只打印前 6 行做人工核对
    const head = content.split('\n').filter(l => l.trim()).slice(0, 6)
    for (const l of head) log(`      | ${brief(l, 150)}`)

    if (field === 'lyric' && st.wordTags > 0) {
      const base = KW.replace(/[\\/:*?"<>|]/g, '_')
      await fs.writeFile(path.join(FIX, `qq-qrc-${base}.raw.hex.txt`), raw, 'utf8')
      await fs.writeFile(path.join(FIX, `qq-qrc-${base}.decoded.qrc.txt`), content, 'utf8')
      log(`    已保存 fixtures: qq-qrc-${base}.raw.hex.txt (${raw.length} chars) / qq-qrc-${base}.decoded.qrc.txt`)
    }
  }
}

log('\n完成')
