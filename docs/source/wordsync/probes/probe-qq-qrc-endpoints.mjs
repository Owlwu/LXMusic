// QQ 逐字(QRC)接口探测：哪个 endpoint 真正返回 word-level 数据
// 运行：node docs/source/wordsync/probes/probe-qq-qrc-endpoints.mjs
// 输出：docs/source/wordsync/probes/qq-qrc-endpoints.log
import { get, postJson, log, resetClock, brief, sleep, UA_DESKTOP, REFERER_QQ } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const H_QQ = { 'User-Agent': UA_DESKTOP, Referer: REFERER_QQ }

const KW = process.argv[2] ?? '打上花火'

// ---------- 1) 一期搜索拿 songmid / songid ----------
log(`搜索 keyword=${KW}`)
const sres = await get(
  `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=${q(KW)}&cr=1&g_tk=5381`,
  { headers: H_QQ },
)
const sj = JSON.parse(sres.text)
const songs = sj.data?.song?.list ?? []
log(`搜索: status=${sres.status} code=${sj.code} totalnum=${sj.data?.song?.totalnum} got=${songs.length} ${sres.ms}ms`)
for (const [i, s] of songs.slice(0, 5).entries()) {
  log(`  #${i} songmid=${s.songmid} songid=${s.songid} name=${s.songname} singers=${s.singer.map(x => x.name).join('/')} interval=${s.interval}`)
}
const target = songs[0]
if (!target) {
  log('没有候选，退出')
  process.exit(1)
}
const { songmid, songid } = target
log(`目标: songmid=${songmid} songid=${songid} name=${target.songname}`)

// ---------- 2) 判定一个响应里有没有"逐字"特征 ----------
// QRC 明文特征：每行 [startMs,durMs] 后跟 <startMs,durMs>字
const QRC_WORD_LINE = /\[\d+,\d+][^\n]*<\d+,\d+>/
const LRC_LINE = /\[\d{1,3}:\d{1,2}(?:\.\d{1,3})?]/
const summarize = text => {
  if (!text) return 'empty'
  const qrcHit = QRC_WORD_LINE.test(text)
  const lrcHit = LRC_LINE.test(text)
  return `qrcWordLine=${qrcHit} lrcLine=${lrcHit}`
}

// ---------- 3) endpoint 矩阵 ----------
async function probe(label, { url, headers = H_QQ, body, method = 'GET' }) {
  log(`\n### ${label}`)
  log(`  ${method} ${url.length > 200 ? url.slice(0, 200) + '…' : url}`)
  const r = body ? await postJson(url, body, { headers }) : await get(url, { headers })
  log(`  -> status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms ${r.error ? 'err=' + r.error : ''} hdr=${JSON.stringify(r.headers)}`)
  log(`  raw head: ${brief(r.text, 200)}`)
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  if (j) {
    log(`  json keys: ${Object.keys(j).join(',')}`)
    log(`  code=${j.code} retcode=${j.retcode} subcode=${j.subcode}`)
    // 递归找所有字符串字段，报告哪些字段像 QRC / LRC / base64
    const walk = (node, path = '', depth = 0) => {
      if (depth > 4 || node == null) return
      if (typeof node === 'string') {
        if (node.length > 40) {
          const looksB64 = /^[A-Za-z0-9+/=\s]+$/.test(node.slice(0, 120))
          let decoded = ''
          if (looksB64) {
            try { decoded = Buffer.from(node, 'base64').toString('utf8') } catch {}
          }
          const dSum = decoded ? summarize(decoded) : 'n/a'
          log(`   field ${path || '<root>'}: len=${node.length} b64ish=${looksB64}${looksB64 ? ` decodedLen=${decoded.length} [${dSum}]` : ''} head=${brief(node, 60)}`)
          if (decoded && QRC_WORD_LINE.test(decoded)) log(`   >>> ${path} 解码后含 QRC 逐字行！`)
        }
        return
      }
      if (Array.isArray(node)) {
        node.slice(0, 3).forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1))
        return
      }
      if (typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k, depth + 1)
      }
    }
    walk(j)
  } else if (r.text) {
    log(`  非 JSON；本地特征: ${summarize(r.text)}`)
    if (QRC_WORD_LINE.test(r.text)) log('   >>> 明文响应本身就是 QRC 逐字！')
  }
  return r
}

// A) 经典 QRC 下载口（XML，歌词在 <lyric> 里，可能加密）
await sleep(700)
await probe('A lyric_download.fcg?version=15&miniversion=82&lrctype=4&musicid=<songid>', {
  url: `https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=82&lrctype=4&musicid=${songid}`,
})

// A2) 同接口换 musicid=songmid / 加 songmid
await sleep(700)
await probe('A2 lyric_download.fcg?musicid=<songmid>&songmid=<songmid>', {
  url: `https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=82&lrctype=4&musicid=${songmid}&songmid=${songmid}`,
})

// A3) lrctype 取值扫描（只发 3 次，看是否切换歌词类型）
for (const t of [1, 2, 3]) {
  await sleep(600)
  await probe(`A3 lyric_download.fcg?lrctype=${t}&musicid=<songid>`, {
    url: `https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=82&lrctype=${t}&musicid=${songid}`,
  })
}

// B) musicu GetPlayLyricInfo（一期笔记提到 data.qrc）
const musicuBody = {
  comm: { ct: 24, cv: 0, uin: '0', format: 'json' },
  req: {
    module: 'music.musichallSong.PlayLyricInfo',
    method: 'GetPlayLyricInfo',
    param: { songMID: songmid, songID: songid, format: 1 },
  },
}
await sleep(700)
await probe('B musicu GetPlayLyricInfo（format=1）', {
  url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
  body: musicuBody,
  method: 'POST',
})

// B2) 加 crypt=0 / lrc_t=2 / trans=1
await sleep(700)
await probe('B2 musicu GetPlayLyricInfo（crypt=0,lrc_t=2,trans=1）', {
  url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
  body: {
    comm: { ct: 24, cv: 0, uin: '0', format: 'json' },
    req: {
      module: 'music.musichallSong.PlayLyricInfo',
      method: 'GetPlayLyricInfo',
      param: { songMID: songmid, songID: songid, format: 1, crypt: 0, lrc_t: 2, trans: 1 },
    },
  },
  method: 'POST',
})

// C) 一期行级接口（对照组，确认它只有行级）
await sleep(700)
await probe('C fcg_query_lyric_new（行级对照）', {
  url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(songmid)}&format=json&nobase64=1&g_tk=5381`,
})

// D) 老接口 fcg_query_lyric（不带 _new）
await sleep(700)
await probe('D fcg_query_lyric（老接口）', {
  url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric.fcg?songmid=${q(songmid)}&format=json&nobase64=1&g_tk=5381`,
})

log('\n完成')
