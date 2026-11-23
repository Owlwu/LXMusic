// 解剖 lyric_download.fcg 的 XML 响应结构：到底哪一段是 QRC(逐字)、是否加密
// 运行：node docs/source/wordsync/probes/probe-qq-qrc-xml.mjs [keyword]
import { get, log, resetClock, brief, sleep, UA_DESKTOP, REFERER_QQ } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const H_QQ = { 'User-Agent': UA_DESKTOP, Referer: REFERER_QQ }
const KW = process.argv[2] ?? '打上花火'

const QRC_WORD_LINE = /\[\d+,\d+][^\n]*<\d+,\d+>/
const LRC_LINE = /\[\d{1,3}:\d{1,2}(?:\.\d{1,3})?]/
const summarize = t => t ? `qrcWordLine=${QRC_WORD_LINE.test(t)} lrcLine=${LRC_LINE.test(t)} len=${t.length}` : 'empty'

const sres = await get(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=3&p=1&w=${q(KW)}&cr=1&g_tk=5381`, { headers: H_QQ })
const songs = JSON.parse(sres.text).data?.song?.list ?? []
const { songmid, songid } = songs[0]
log(`目标 ${songs[0].songname} songmid=${songmid} songid=${songid}`)

/** 粗粒度 XML 遍历：列出所有元素名/属性名/属性值长度（不打印长值） */
function scanXml(xml) {
  // 先剔除注释
  const noComment = xml.replace(/<!--[\s\S]*?-->/g, '')
  const tagRxp = /<([A-Za-z_][\w.-]*)((?:\s+[A-Za-z_][\w.:-]*\s*=\s*"[^"]*")*)\s*\/?>/g
  const attrRxp = /([A-Za-z_][\w.:-]*)\s*=\s*"([^"]*)"/g
  const out = []
  let m
  while ((m = tagRxp.exec(noComment))) {
    const attrs = []
    let a
    while ((a = attrRxp.exec(m[2]))) attrs.push({ name: a[1], value: a[2] })
    attrRxp.lastIndex = 0
    out.push({ tag: m[1], attrs })
  }
  return out
}

function inspectValue(label, v) {
  if (!v) return log(`    ${label}: <empty>`)
  const b64ish = /^[A-Za-z0-9+/=\r\n\s]+$/.test(v.slice(0, 200))
  log(`    ${label}: len=${v.length} b64ish=${b64ish} head=${brief(v, 70)}`)
  if (!b64ish) {
    log(`      明文特征: ${summarize(v)}`)
    if (QRC_WORD_LINE.test(v)) log('      >>> 明文 QRC！')
    return
  }
  let dec = ''
  try { dec = Buffer.from(v, 'base64').toString('utf8') } catch {}
  if (!dec) { log('      base64 解码失败'); return }
  log(`      解码: len=${dec.length} 可打印比=${(printable(dec) * 100).toFixed(1)}% 特征: ${summarize(dec)} head=${brief(dec, 70)}`)
  if (QRC_WORD_LINE.test(dec)) log('      >>> 解码后是明文 QRC！')
}
const printable = t => {
  let ok = 0
  for (const ch of t) { const c = ch.codePointAt(0); if ((c >= 0x20 && c < 0x7f) || c === 10 || c === 13 || c === 9 || c > 0x7f) ok++ }
  return ok / ([...t].length || 1)
}

for (const lrctype of [4, 3]) {
  await sleep(700)
  const url = `https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=82&lrctype=${lrctype}&musicid=${songid}`
  log(`\n### lrctype=${lrctype}`)
  const r = await get(url, { headers: H_QQ })
  log(`  status=${r.status} len=${r.len} ${r.ms}ms`)
  log(`  原始前 600 字（含注释）: ${brief(r.text, 600)}`)
  const nodes = scanXml(r.text)
  log(`  元素数=${nodes.length}`)
  const seen = new Set()
  for (const n of nodes) {
    const key = n.tag + '|' + n.attrs.map(a => a.name).join(',')
    if (seen.has(key)) continue
    seen.add(key)
    log(`  <${n.tag}> attrs=[${n.attrs.map(a => a.name).join(',')}]`)
    for (const a of n.attrs) inspectValue(`${n.tag}@${a.name}`, a.value)
  }
  // 文本节点内容
  const textNodes = [...r.text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/>([^<]{40,})</g)].map(x => x[1].trim())
  if (textNodes.length) {
    log(`  长文本节点 ${textNodes.length} 个:`)
    for (const [i, t] of textNodes.slice(0, 6).entries()) inspectValue(`text#${i}`, t)
  }
}

log('\n完成')
