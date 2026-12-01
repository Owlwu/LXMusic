// 重建 wordsync 的全部 fixtures（可复跑，唯一需要联网的 fixtures 脚本）
// 运行：node docs/source/wordsync/probes/probe-fixtures.mjs
// 产物（docs/source/wordsync/fixtures/）：
//   qq-qrc-<slug>.envelope.json       musicu 原始响应信封（hex 截断到 200 字符，便于看清结构）
//   qq-qrc-<slug>.raw.hex.txt         完整 hex（可离线解密，约 10~14KB）
//   qq-qrc-<slug>.decoded.qrc.txt     解密后的 QRC 明文（XML 里的 LyricContent）
//   qq-lrc-<slug>.line.lrc            一期 fcg_query_lyric_new 的行级 LRC（对照用）
//   kugou-krc-<slug>.content.b64.txt  酷狗 download 返回的 content（base64）
//   kugou-krc-<slug>.decoded.krc.txt  KRC 解密后明文
//   netease-yrc-<slug>.decoded.yrc.txt 网易云 yrc 明文
//   coverage-summary.json             覆盖率结果（由 probe-coverage.mjs 生成）
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflate } from 'node:zlib'
import { promisify } from 'node:util'
import { get, postJson, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'
import { decodeQrc, extractLyricContent } from './lib-qrc.mjs'

const inflateAsync = promisify(inflate)
resetClock()
const q = s => encodeURIComponent(s)
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const H_QQ = { 'User-Agent': UA_DESKTOP, Referer: 'https://y.qq.com/' }
const H_KG = { 'User-Agent': UA_DESKTOP, Referer: 'https://www.kugou.com/' }
const H_WY = { 'User-Agent': UA_DESKTOP, Referer: 'https://music.163.com/', Cookie: 'os=pc; appver=8.9.75; channel=netease' }
const KRC_KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])

await fs.mkdir(FIX, { recursive: true })

const musicuBody = songid => ({
  comm: { ct: '19', cv: '1859', uin: '0' },
  req: {
    method: 'GetPlayLyricInfo',
    module: 'music.musichallSong.PlayLyricInfo',
    param: {
      format: 'json', crypt: 1, ct: 19, cv: 1873, interval: 0, lrc_t: 0,
      qrc: 1, qrc_t: 0, roma: 1, roma_t: 0, songID: songid, trans: 1, trans_t: 0, type: -1,
    },
  },
})

// ---------- QQ：两首（日文 / 中文） ----------
const QQ_CASES = [
  { slug: 'dashanghuahuo', kw: '打上花火', songmid: '001p3V4c0PQdmd', songid: 203636496 },
  { slug: 'qingtian', kw: '晴天 周杰伦', songmid: '0039MnYb0qxYhV', songid: 97773 },
]

for (const c of QQ_CASES) {
  log(`\n### QQ ${c.kw} (songmid=${c.songmid} songid=${c.songid})`)
  const r = await postJson('https://u.y.qq.com/cgi-bin/musicu.fcg', musicuBody(c.songid), { headers: H_QQ })
  const j = JSON.parse(r.text)
  const data = j.req?.data ?? {}
  log(`  code=${j.code}/${j.req?.code} qrc=${data.qrc} lyricLen=${data.lyric?.length ?? 0}`)
  if (!data.lyric) { log('  ✗ 无 lyric，跳过'); continue }

  // 信封：保留结构 + hex 截断
  const envelope = {
    _note: 'musicu GetPlayLyricInfo 响应信封；lyric/trans/roma 为 hex(3DES+zlib) 密文，此处各截断到 200 字符',
    code: j.code, reqCode: j.req?.code,
    data: {
      ...Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + `…(truncated, total ${v.length})` : v])),
    },
  }
  await fs.writeFile(path.join(FIX, `qq-qrc-${c.slug}.envelope.json`), JSON.stringify(envelope, null, 2), 'utf8')
  await fs.writeFile(path.join(FIX, `qq-qrc-${c.slug}.raw.hex.txt`), data.lyric, 'utf8')

  const xml = await decodeQrc(data.lyric)
  const content = extractLyricContent(xml) || xml
  await fs.writeFile(path.join(FIX, `qq-qrc-${c.slug}.decoded.qrc.txt`), content, 'utf8')
  log(`  ✓ 保存 raw.hex(${data.lyric.length}) + decoded(${content.length})`)
  log(`  QRC/XML 判定: ${/^<\?xml/.test(xml) ? 'XML 包裹' : '纯文本'}；词级标签数=${(content.match(/\(\d+,\d+\)/g) ?? []).length}`)

  // 一期行级 LRC 对照
  await sleep(500)
  const lr = await get(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${q(c.songmid)}&format=json&nobase64=1&g_tk=5381`, { headers: H_QQ })
  const lj = JSON.parse(lr.text)
  if (lj.lyric) {
    await fs.writeFile(path.join(FIX, `qq-lrc-${c.slug}.line.lrc`), lj.lyric.replace(/\r/g, ''), 'utf8')
    log(`  ✓ 行级 LRC（fcg）${lj.lyric.length}B，时间标签 ${(lj.lyric.match(/\[\d{1,2}:\d{2}/g) ?? []).length} 个`)
  }
  await sleep(500)
}

// ---------- 酷狗：打上花火 ----------
log('\n### 酷狗 打上花火')
{
  const s = await get(`https://songsearch.kugou.com/song_search_v2?keyword=${q('打上花火')}&page=1&pagesize=3&platform=WebFilter&userid=0&clientver=2000`, {
    headers: { ...H_KG, 'x-router': 'songsearch.kugou.com' },
  })
  const sj = JSON.parse(s.text)
  const song = sj?.data?.lists?.[0]
  if (song) {
    log(`  搜索: ${song.SongName} / ${song.SingerName} hash=${song.FileHash} Duration=${song.Duration}s`)
    await sleep(500)
    const cs = await get(`https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${q('打上花火')}&duration=${Math.round(song.Duration)}&hash=${song.FileHash}`, { headers: H_KG })
    const cj = JSON.parse(cs.text)
    const cand = cj.candidates?.[0]
    log(`  krcs 候选=${cj.candidates?.length ?? 0}`)
    if (cand) {
      await sleep(500)
      const dl = await get(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${q(cand.id)}&accesskey=${q(cand.accesskey)}&fmt=krc&charset=utf8`, { headers: H_KG })
      const dj = JSON.parse(dl.text)
      if (dj.content) {
        await fs.writeFile(path.join(FIX, 'kugou-krc-dashanghuahuo.content.b64.txt'), dj.content, 'utf8')
        const buf = Buffer.from(dj.content, 'base64')
        const magic = buf.subarray(0, 4).toString('latin1')
        const body = Buffer.from(buf.subarray(4))
        for (let i = 0; i < body.length; i++) body[i] ^= KRC_KEY[i % 16]
        const raw = (await inflateAsync(body, { finishFlush: 2 })).toString('utf8')
        await fs.writeFile(path.join(FIX, 'kugou-krc-dashanghuahuo.decoded.krc.txt'), raw, 'utf8')
        log(`  ✓ base64(${dj.content.length}) 魔数=${magic} 明文=${raw.length}B 词标签=${(raw.match(/<\d+,\d+,\d+>/g) ?? []).length}`)
      } else log(`  ✗ 无 content（status=${dj.status}）`)
    }
  } else log('  ✗ 搜索无结果')
}

// ---------- 网易云：富士山下 ----------
log('\n### 网易云 富士山下 (id=65766)')
{
  await sleep(500)
  const r = await get(`https://music.163.com/api/song/lyric?os=pc&id=65766&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1`, { headers: H_WY })
  const j = JSON.parse(r.text)
  const yrc = typeof j.yrc === 'string' ? j.yrc : (j.yrc?.lyric ?? '')
  log(`  code=${j.code} keys=${Object.keys(j).join(',')} yrcLen=${yrc.length}`)
  if (yrc) {
    await fs.writeFile(path.join(FIX, 'netease-yrc-fushishanxia.decoded.yrc.txt'), yrc, 'utf8')
    log(`  ✓ yrc 明文 ${yrc.length}B 词标签=${(yrc.match(/\(\d+,\d+,\d+\)/g) ?? []).length}`)
  }
  const lrc = j.lrc?.lyric ?? ''
  if (lrc) {
    await fs.writeFile(path.join(FIX, 'netease-lrc-fushishanxia.line.lrc'), lrc, 'utf8')
    log(`  ✓ 行级 lrc ${lrc.length}B`)
  }
}

log('\n完成：fixtures 已重建')
