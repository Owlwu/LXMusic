// QQ 附带信息核查：trans（翻译）/ roma（罗马音）解密后是什么形状，能否作为 tlrc / rlyric
// 运行：node docs/source/wordsync/probes/probe-qq-trans-roma.mjs
// 输出：docs/source/wordsync/probes/qq-trans-roma.log
import { postJson, log, UA_DESKTOP, brief, sleep } from './lib-http.mjs'
import { decodeQrc, extractLyricContent } from './lib-qrc.mjs'

const H = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/' }
const CASES = [
  { label: '打上花火', songid: 203636496 },
  { label: '夜に駆ける', songid: 247294300 },
]

for (const c of CASES) {
  log(`\n### ${c.label}`)
  const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    comm: { ct: '19', cv: '1859', uin: '0' },
    req: {
      method: 'GetPlayLyricInfo',
      module: 'music.musichallSong.PlayLyricInfo',
      param: {
        format: 'json', crypt: 1, ct: 19, cv: 1873, interval: 0, lrc_t: 0,
        qrc: 1, qrc_t: 0, roma: 1, roma_t: 0, songID: c.songid, trans: 1, trans_t: 0, type: -1,
      },
    },
  }, { headers: H })
  const j = JSON.parse(r.text)
  const d = j.req?.data ?? {}
  for (const k of ['lyric', 'trans', 'roma']) {
    const raw = d[k]
    if (!raw) { log(`  ${k}: <无>`); continue }
    const xml = await decodeQrc(raw)
    log(`  ${k}: hexLen=${raw.length} 解密len=${xml.length}`)
    log(`    是否 XML 包裹: ${/^<\?xml/.test(xml)}  LyricContent: ${!!extractLyricContent(xml)}`)
    const body = extractLyricContent(xml) || xml
    const lines = body.replace(/\r/g, '').split('\n').filter(l => l.trim())
    log(`    行数=${lines.length} LRC式[mm:ss]行=${lines.filter(l => /^\[\d{1,3}:\d{1,2}/.test(l)).length} QRC式[s,d]行=${lines.filter(l => /^\[\d+,\d+\]/.test(l)).length} 词级标签=${(body.match(/<\d+,\d+>/g) ?? []).length}`)
    for (const l of lines.slice(0, 3)) log(`      | ${brief(l, 120)}`)
    // 关键：trans 的行标签精度（决定能不能直接当 tlrc）
    if (k === 'trans') {
      const bodyLines = lines.filter(l => /^\[\d{1,3}:\d{1,2}/.test(l))
      log(`    正文样例: ${bodyLines.slice(0, 3).map(l => brief(l, 40)).join(' ‖ ')}`)
      const fracLens = [...new Set(bodyLines.map(l => {
        const m = /\.(\d+)]/.exec(l)
        return m ? m[1].length : 0
      }))]
      log(`    标签小数位: ${fracLens.join('/')} 位`)
      const t = bodyLines.map(l => (/^\[(\d{1,3}):(\d{1,2})(?:\.(\d+))?]/.exec(l) ?? [])).filter(x => x.length).map(m => (+m[1]) * 60000 + (+m[2]) * 1000 + (m[3] ? +m[3].padEnd(3, '0') : 0))
      log(`    trans 前 6 个行时间(ms): ${t.slice(0, 6).join(',')}`)
      log(`    -> 与 lxlyric 的 [mm:ss.xxx] 标签字符串**不相等**，故 filterExtendedLyricLabel 会丢弃；要接翻译必须重贴标签`)
    }
  }
  await sleep(600)
}
log('\n完成')
