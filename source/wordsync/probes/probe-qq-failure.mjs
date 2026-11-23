// QQ QRC 失败码 / 请求头敏感性 / 限流表现
// 运行：node docs/source/wordsync/probes/probe-qq-failure.mjs
// 输出：docs/source/wordsync/probes/qq-failure.log
import { get, postJson, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

resetClock()
const q = s => encodeURIComponent(s)
const H = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/' }

const body = (songid) => ({
  comm: { ct: '19', cv: '1859', uin: '0' },
  req: {
    method: 'GetPlayLyricInfo',
    module: 'music.musichallSong.PlayLyricInfo',
    param: {
      format: 'json', crypt: 1, ct: 19, cv: 1873, interval: 0, lrc_t: 0,
      qrc: 1, qrc_t: 0, roma: 1, roma_t: 0, songID: songid,
      trans: 1, trans_t: 0, type: -1,
    },
  },
})

async function musicu(songid, headers, label) {
  const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', body(songid), { headers })
  let j = null
  try { j = JSON.parse(r.text) } catch {}
  const d = j?.req?.data
  const summary = j
    ? `code=${j.code} req.code=${j.req?.code} qrc=${d?.qrc} lyric=${d?.lyric ? 'yes(' + d.lyric.length + ')' : 'no'}`
    : `非 JSON body=${brief(r.text, 80)}`
  log(`  [${label}] status=${r.status} ${r.ms}ms ${summary}${r.headers['retry-after'] ? ' retry-after=' + r.headers['retry-after'] : ''}`)
  return { r, j }
}

async function fcg(songmid, headers, label) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(songmid)}&format=json&nobase64=1&g_tk=5381`
  const r = await get(url, { headers })
  let j = null
  try { j = JSON.parse(r.text) } catch {}
  log(`  [${label}] status=${r.status} ${r.ms}ms code=${j?.code} retcode=${j?.retcode} lyric=${j?.lyric ? j.lyric.length + 'B' : 'no'}${j?.lyric ? ' head=' + brief(j.lyric, 40) : ''}`)
  return { r, j, url }
}

log('=== 1) 正常曲目作为基准（打上花火 songmid=001p3V4c0PQdmd songid=203636496）')
await musicu(203636496, H, 'musicu 带 Referer+UA')
await sleep(500)
await fcg('001p3V4c0PQdmd', H, 'fcg 带 Referer+UA')

log('\n=== 2) 头部敏感性（musicu）')
await sleep(500); await musicu(203636496, { 'User-Agent': UA_DESKTOP }, '无 Referer（只有 UA）')
await sleep(500); await musicu(203636496, { Referer: 'https://y.qq.com/' }, '无 UA（只有 Referer）')
await sleep(500); await musicu(203636496, { 'User-Agent': UA_DESKTOP, Referer: 'https://example.com/' }, 'Referer 错域')
await sleep(500); await musicu(203636496, {}, '全空头')

log('\n=== 3) 头部敏感性（fcg_query_lyric_new，对照一期结论）')
await sleep(500); await fcg('001p3V4c0PQdmd', { 'User-Agent': UA_DESKTOP }, '无 Referer')
await sleep(500); await fcg('001p3V4c0PQdmd', { 'User-Agent': UA_DESKTOP, Referer: 'https://example.com/' }, 'Referer 错域')
await sleep(500); await fcg('001p3V4c0PQdmd', { Referer: 'https://y.qq.com/' }, '无 UA')

log('\n=== 4) 失败码：伪造 songmid / songID')
await sleep(500); await fcg('zzzzzzzzzzzz', H, 'fcg 伪造 songmid')
await sleep(500); await musicu(999999999999, H, 'musicu 伪造 songID')
await sleep(500); await musicu('abc', H, 'musicu songID 非数字')

log('\n=== 5) 无歌词曲目（さいきょうのあそび，一期 fcg 返回 -1901）')
// 先用搜索拿 songid
{
  const s = await get(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=3&p=1&w=${q('さいきょうのあそび')}&cr=1&g_tk=5381`, { headers: H })
  const j = JSON.parse(s.text)
  const list = j.data?.song?.list ?? []
  for (const [i, x] of list.entries()) log(`  候选#${i} ${x.songname} songmid=${x.songmid} songid=${x.songid}`)
  if (list[0]) {
    await sleep(500); await fcg(list[0].songmid, H, 'fcg 无歌词曲目')
    await sleep(500); await musicu(list[0].songid, H, 'musicu 无歌词曲目')
  }
}

log('\n=== 6) 纯音乐占位文本（打上花火 钢琴版 songmid=002J7vpa4A2X3k songid=271874768）')
await sleep(500)
{
  const r = await musicu(271874768, H, 'musicu 纯音乐')
  const d = r.j?.req?.data
  if (d?.lyric) log(`    lyric 片段(hex 头) ${brief(d.lyric, 48)}（长度 ${d.lyric.length}，此处不解密，只看是否给词）`)
}
await sleep(500); await fcg('002J7vpa4A2X3k', H, 'fcg 纯音乐')

log('\n=== 7) 限流表现：连续 12 次 musicu（无间隔，同一曲目）')
{
  const codes = []
  const t0 = Date.now()
  for (let i = 0; i < 12; i++) {
    const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', body(203636496), { headers: H })
    let j = null
    try { j = JSON.parse(r.text) } catch {}
    codes.push({ i, status: r.status, code: j?.code, reqCode: j?.req?.code, ms: r.ms, ra: r.headers['retry-after'] ?? null })
  }
  const total = Date.now() - t0
  log(`  12 次串行总耗时 ${total}ms；状态分布: ${JSON.stringify(codes.reduce((a, c) => { a[c.status] = (a[c.status] ?? 0) + 1; return a }, {}))}`)
  log(`  code 分布: ${JSON.stringify(codes.reduce((a, c) => { a[c.code] = (a[c.code] ?? 0) + 1; return a }, {}))}`)
  log(`  单次耗时: ${codes.map(c => c.ms).join(',')}ms`)
  const bad = codes.filter(c => c.status !== 200 || c.code !== 0)
  log(`  异常次数=${bad.length}${bad.length ? ' ' + JSON.stringify(bad.slice(0, 3)) : '（未触发限流）'}`)
}

log('\n=== 8) 限流表现：连续 8 次 fcg_query_lyric_new（无间隔）')
{
  const codes = []
  for (let i = 0; i < 8; i++) {
    const r = await get(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=001p3V4c0PQdmd&format=json&nobase64=1&g_tk=5381`, { headers: H })
    let j = null
    try { j = JSON.parse(r.text) } catch {}
    codes.push({ status: r.status, code: j?.code, ms: r.ms })
  }
  log(`  状态: ${JSON.stringify(codes.reduce((a, c) => { a[c.status] = (a[c.status] ?? 0) + 1; return a }, {}))} code: ${JSON.stringify(codes.reduce((a, c) => { a[c.code] = (a[c.code] ?? 0) + 1; return a }, {}))}`)
  log(`  单次耗时: ${codes.map(c => c.ms).join(',')}ms`)
}

log('\n完成')
