// 边界：QQ「纯音乐」在 musicu 下返回什么（96 个 hex 字符，解密后是占位文本）
// 运行：node docs/source/wordsync/probes/probe-qq-placeholder.mjs
// 输出：docs/source/wordsync/probes/qq-placeholder.log
import { postJson, log, UA_DESKTOP, brief } from './lib-http.mjs'
import { decodeQrc, extractLyricContent } from './lib-qrc.mjs'

const H = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/' }
const CASES = [
  { label: '打上花火 (钢琴版|纯音乐)', songid: 271874768 },
  { label: 'さいきょうのあそび (纯音乐)', songid: 310648248 },
]

for (const c of CASES) {
  log(`### ${c.label} songID=${c.songid}`)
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
  log(`  code=${j.code}/${j.req?.code} qrc=${d.qrc} lyricLen=${d.lyric?.length ?? 0}`)
  if (!d.lyric) { log('  无 lyric'); continue }
  const xml = await decodeQrc(d.lyric)
  log(`  解密 len=${xml.length}`)
  log(`  解密全文: ${JSON.stringify(brief(xml, 300))}`)
  const content = extractLyricContent(xml)
  log(`  LyricContent: ${JSON.stringify(content)}`)
  // 有没有时间轴 / 字级标签
  log(`  含 [s,d] 行=${/^\[\d+,\d+\]/m.test(content)} 含词级标签=${/<\d+,\d+>|\(\d+,\d+\)/.test(content)}`)
}
log('完成')
