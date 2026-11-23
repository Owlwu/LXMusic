// 酷狗 KRC 探测：搜索候选 -> 下载 krc -> base64/去 4 字节头/XOR 16 字节密钥/zlib inflate -> 明文
// 运行：node docs/source/wordsync/probes/probe-kugou-krc.mjs ["关键词"]
// 输出：docs/source/wordsync/probes/kugou-krc.log
//
// 解码常量取自本仓库 lx-music-desktop src/common/utils/lyricUtils/kg.js（MIT），
// 那是对 https://github.com/lyswhut/lx-music-desktop/issues/296#issuecomment-683285784 的实现。
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflate } from 'node:zlib'
import { promisify } from 'node:util'
import { get, log, resetClock, brief, sleep, UA_DESKTOP } from './lib-http.mjs'

const inflateAsync = promisify(inflate)
resetClock()
const q = s => encodeURIComponent(s)
const H = {
  'User-Agent': UA_DESKTOP,
  Referer: 'https://www.kugou.com/',
  Accept: 'application/json',
}
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')

const KW = process.argv[2] ?? '打上花火'

// kg.js 里的固定密钥
const ENC_KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])

/** KRC 解码：base64 -> 跳过 "krc1"(4B) -> XOR -> zlib inflate -> UTF-8 */
export async function decodeKrc(b64) {
  const buf = Buffer.from(b64, 'base64')
  if (buf.length < 8) throw new Error('too short')
  const head = buf.subarray(0, 4).toString('latin1')
  const body = Buffer.from(buf.subarray(4))
  for (let i = 0; i < body.length; i++) body[i] ^= ENC_KEY[i % 16]
  const out = await inflateAsync(body, { finishFlush: 2 /* Z_SYNC_FLUSH */ })
  return { head, text: out.toString('utf8') }
}

/** 1) 搜索候选：krcs.kugou.com/search */
async function krcSearch(keyword, durationSec = 0, hash = '') {
  const url = `https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${q(keyword)}&duration=${durationSec || ''}&hash=${hash}`
  const r = await get(url, { headers: H })
  log(`  搜索 status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  let j = null
  try { j = JSON.parse(r.text) } catch { log(`  非 JSON: ${brief(r.text, 120)}`); return [] }
  const cands = j.candidates ?? []
  log(`  status=${j.status} errcode=${j.errcode} candidates=${cands.length}`)
  return cands
}

/** 2) 下载：lyrics.kugou.com/download */
async function krcDownload(id, accesskey) {
  const url = `https://lyrics.kugou.com/download?ver=1&client=pc&id=${q(id)}&accesskey=${q(accesskey)}&fmt=krc&charset=utf8`
  const r = await get(url, { headers: H })
  let j = null
  try { j = JSON.parse(r.text) } catch {}
  return { r, j }
}

await fs.mkdir(FIX, { recursive: true })

// 先试 songsearch_v2 拿 FileHash（可选，用于提升命中；不要求成功）
log('=== A) songsearch.kugou.com/song_search_v2（拿 FileHash）')
{
  const r = await get(`https://songsearch.kugou.com/song_search_v2?keyword=${q(KW)}&page=1&pagesize=5&platform=WebFilter&userid=0&clientver=2000`, {
    headers: { ...H, 'x-router': 'songsearch.kugou.com' },
  })
  log(`  status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms head=${brief(r.text, 160)}`)
  const j = (() => { try { return JSON.parse(r.text) } catch { return null } })()
  const list = j?.data?.lists ?? []
  log(`  code=${j?.error_code} lists=${list.length}`)
  for (const [i, it] of list.entries()) {
    log(`   #${i} ${it.SongName} / ${it.SingerName} FileHash=${it.FileHash} duration=${it.Duration}s album_id=${it.AlbumID}`)
  }
  globalThis.__kugouHash = list[0]?.FileHash ?? ''
  globalThis.__kugouDur = list[0]?.Duration ?? 0
}

log('\n=== B) krcs.kugou.com/search（keyword 版，hash 留空）')
let cands = await krcSearch(KW)
for (const [i, c] of cands.slice(0, 5).entries()) {
  log(`  #${i} id=${c.id} accesskey=${String(c.accesskey).slice(0, 8)}… song=${c.song} singer=${c.singer} duration=${c.duration} (ms?)`)
}
if (!cands.length) { log('  无候选，试 hash+duration 版'); cands = await krcSearch(KW, globalThis.__kugouDur, globalThis.__kugouHash) }

if (!cands.length) {
  log('两轮搜索都没有候选 —— 记录为「不可用」')
  process.exit(0)
}

// 逐个候选尝试下载，直到拿到能解密的 krc
for (const c of cands.slice(0, 3)) {
  log(`\n=== C) download id=${c.id} song=${brief(c.song, 40)}`)
  await sleep(400)
  const { r, j } = await krcDownload(c.id, c.accesskey)
  log(`  status=${r.status} ct=${r.ct} len=${r.len} ${r.ms}ms`)
  if (!j) { log(`  非 JSON: ${brief(r.text, 120)}`); continue }
  log(`  keys=${Object.keys(j).join(',')} status=${j.status} errcode=${j.errcode} fmt=${j.fmt} charset=${j.charset} contentLen=${j.content?.length ?? 0}`)
  if (!j.content) { log('  ✗ 无 content'); continue }

  log(`  content 片段: ${j.content.slice(0, 40)}…`)
  let decoded
  try {
    decoded = await decodeKrc(j.content)
  } catch (err) {
    log(`  ✗ 解码失败: ${err.message}`)
    continue
  }
  log(`  ✓ 头部魔数="${decoded.head}" 明文长度=${decoded.text.length}`)
  const lines = decoded.text.replace(/\r/g, '').split('\n').filter(l => l.trim())
  log(`  行数=${lines.length}`)
  // 打印前 16 行（含头部标签），每行截断
  for (const l of lines.slice(0, 16)) log(`   | ${brief(l, 140)}`)
  const wordTag = /<\d+,\d+,\d+>/g
  const lineTag = /^\[(\d+),(\d+)\]/
  const withWord = lines.filter(l => lineTag.test(l))
  const wordCount = lines.reduce((n, l) => n + (l.match(wordTag) ?? []).length, 0)
  log(`  带 [start,dur] 行=${withWord.length}  <a,b,c> 标签数=${wordCount}`)
  if (withWord.length) log(`  首个带词行: ${brief(withWord[0], 200)}`)
  if (wordCount > 0) {
    const base = KW.replace(/[\\/:*?"<>|]/g, '_')
    await fs.writeFile(path.join(FIX, `kugou-krc-${base}.decoded.krc.txt`), decoded.text, 'utf8')
    await fs.writeFile(path.join(FIX, `kugou-krc-${base}.content.b64.txt`), j.content, 'utf8')
    log(`  已保存 fixtures: kugou-krc-${base}.decoded.krc.txt / .content.b64.txt`)
    break
  }
}

log('\n完成')
