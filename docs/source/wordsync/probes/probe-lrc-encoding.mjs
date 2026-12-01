// 写盘→读盘闭环风险：桌面端 getLocalMusicFileLrcLyric 用 jschardet detect(confidence>0.8) + iconv-lite 解码，
// 追加超长 base64 的 [awlrc:] 行后，是否还能正确识别为 UTF-8？
// 运行：node docs/source/wordsync/probes/probe-lrc-encoding.mjs
// 输出：docs/source/wordsync/probes/lrc-encoding.log
// 注意：本脚本复用 lx-music-desktop/node_modules 里的 jschardet / iconv-lite（不在 docs 下新增依赖）
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { parseQrc, parseKrc, parseYrc, toLxlyric, toLrc, buildAwlrcTag, buildLrcFile } from './lib-lxlyric.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const DESKTOP = path.resolve(HERE, '../../../..', 'lx-music-desktop')
const require = createRequire(path.join(DESKTOP, 'package.json'))
const jschardet = require('jschardet')
const iconv = require('iconv-lite')

const detectLikeDesktop = (buf) => {
  const { confidence, encoding } = jschardet.detect(buf)
  const okEncoding = encoding && iconv.encodingExists(encoding)
  const usable = confidence > 0.8 && okEncoding
  const decoded = usable ? iconv.decode(buf, encoding) : null
  return { encoding, confidence: Number(confidence.toFixed(3)), usable, decoded }
}

const pad = (s, n) => String(s).padEnd(n)
console.log('桌面端读盘判定（jschardet confidence>0.8 + iconv.decode）\n')
console.log(pad('文件', 40), pad('字节', 8), pad('探测编码', 12), pad('置信度', 8), pad('可用', 6), pad('往返一致', 8))

const plans = [
  ['qq-qrc-打上花火.decoded.qrc.txt', 'qrc'],
  ['qq-qrc-晴天.decoded.qrc.txt', 'qrc'],
  ['qq-qrc-夜に駆ける.decoded.qrc.txt', 'qrc'],
  ['kugou-krc-打上花火.decoded.krc.txt', 'krc'],
  ['netease-yrc-富士山下.decoded.yrc.txt', 'yrc'],
]

const problems = []
for (const [file, kind] of plans) {
  const text = await fs.readFile(path.join(FIX, file), 'utf8')
  const parsed = kind === 'qrc' ? parseQrc(text) : kind === 'krc' ? parseKrc(text) : parseYrc(text)
  const lxlyric = toLxlyric(parsed)
  const lineLrc = toLrc(parsed)

  // 场景 1：只有行级 LRC（对照）
  const plain = buildLrcFile(lineLrc, '')
  const b1 = Buffer.from(plain, 'utf8')
  const d1 = detectLikeDesktop(b1)

  // 场景 2：行级 LRC + [awlrc:]（二期目标形态）
  const withTag = buildLrcFile(lineLrc, buildAwlrcTag({ lyric: lineLrc, lxlyric }))
  const b2 = Buffer.from(withTag, 'utf8')
  const d2 = detectLikeDesktop(b2)

  const round2 = d2.usable ? d2.decoded === withTag : false
  if (!d2.usable) problems.push(`${file}: 带 awlrc 时 jschardet 判定不可用（encoding=${d2.encoding} confidence=${d2.confidence}）`)
  else if (!round2) problems.push(`${file}: 带 awlrc 时往返解码不一致（encoding=${d2.encoding}）`)

  console.log(pad(file + ' [行级]', 40), pad(b1.length, 8), pad(d1.encoding, 12), pad(d1.confidence, 8), pad(String(d1.usable), 6), pad(String(d1.usable && d1.decoded === plain), 8))
  console.log(pad(file + ' [+awlrc]', 40), pad(b2.length, 8), pad(d2.encoding, 12), pad(d2.confidence, 8), pad(String(d2.usable), 6), pad(String(round2), 8))
}

// 场景 3：纯 ASCII 行级歌词（欧美曲目）+ awlrc —— 最常见的"可能被误判成单字节编码"情况
{
  const text = await fs.readFile(path.join(FIX, 'qq-qrc-打上花火.decoded.qrc.txt'), 'utf8')
  const parsed = parseQrc(text)
  const asciiLrc = '[00:00.000]intro\n[00:10.000]hello world\n[00:20.000]this is a test\n'
  const lx = toLxlyric(parsed)
  const tag = buildAwlrcTag({ lyric: asciiLrc, lxlyric: lx })
  const full = buildLrcFile(asciiLrc, tag)
  const b = Buffer.from(full, 'utf8')
  const d = detectLikeDesktop(b)
  const same = d.usable && d.decoded === full
  console.log(pad('【合成】纯 ASCII 正文 + 日文 lxlyric', 40), pad(b.length, 8), pad(d.encoding, 12), pad(d.confidence, 8), pad(String(d.usable), 6), pad(String(same), 8))
  if (!same) problems.push(`ASCII 正文 + 日文 lxlyric 往返不一致（encoding=${d.encoding} confidence=${d.confidence}）`)
}

// 场景 4：GBK 编码的行级歌词（模拟第三方下载的旧文件）——确认非 UTF-8 路径仍工作
{
  const gbkText = '[ti:晴天]\n[00:00.00]周杰伦 - 晴天\n[00:10.00]故事的小黄花\n'
  const b = iconv.encode(gbkText, 'gbk')
  const d = detectLikeDesktop(b)
  console.log(pad('【对照】GBK 编码的普通 LRC', 40), pad(b.length, 8), pad(d.encoding, 12), pad(d.confidence, 8), pad(String(d.usable), 6), pad(String(d.usable && d.decoded.includes('晴天')), 8))
}

console.log(`\n${problems.length ? '⚠ 发现风险:\n  - ' + problems.join('\n  - ') : '✓ 未发现编码判定问题'}`)
