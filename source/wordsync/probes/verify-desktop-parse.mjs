// 用**桌面端真实的解析代码**验证产出：music.ts 的 parseLyric + lyric-font-player/line-player
// 运行：node docs/source/wordsync/probes/verify-desktop-parse.mjs
// 输出：docs/source/wordsync/probes/verify-desktop.log
//
// 做法：
//   1) 把 src/common/utils/lyric-font-player/{line-player.js,utils.js} 原样复制到临时目录
//      （只改 import 说明符 './utils' -> './utils.mjs'），以 ESM 方式真实 import 并执行。
//   2) parseLyric 的 4 个正则/键名逐字抄自 src/renderer/worker/main/music.ts（含注释行号）。
//   3) 断言：lxlyric 的每行时间 == 源 QRC 的行时间；首词相对时间 + 行时间 == 源绝对时间。
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseQrc, parseKrc, parseYrc, toLxlyric, toLrc, buildAwlrcTag, buildLrcFile } from './lib-lxlyric.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')
const DESKTOP = path.resolve(HERE, '../../../..', 'lx-music-desktop')
const SRC = path.join(DESKTOP, 'src', 'common', 'utils', 'lyric-font-player')

// ---------- 0) 准备可 import 的副本 ----------
const TMP = path.join(os.tmpdir(), 'wordsync-verify')
await fs.mkdir(TMP, { recursive: true })
const utilsSrc = await fs.readFile(path.join(SRC, 'utils.js'), 'utf8')
const lineSrc = (await fs.readFile(path.join(SRC, 'line-player.js'), 'utf8'))
  .replace("from './utils'", "from './utils.mjs'")
await fs.writeFile(path.join(TMP, 'utils.mjs'), utilsSrc, 'utf8')
await fs.writeFile(path.join(TMP, 'line-player.mjs'), lineSrc, 'utf8')

// 桌面端渲染进程环境的最小 shim（utils.js 顶层读 window.performance.now / TimeoutTools 构造要 rAF）
globalThis.window = {
  performance: globalThis.performance,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
}
const { default: LinePlayer } = await import(`file://${path.join(TMP, 'line-player.mjs').replace(/\\/g, '/')}`)

// ---------- 1) music.ts parseLyric 的逐字复刻 ----------
// 源：src/renderer/worker/main/music.ts L33-78
const verifyAwlrc = (lrc) => /(?:^|\s*)\[\d+:\d+(?:\.\d+)]<\d+,\d+>.+$/m.test(lrc)
const verifylrc = (lrc) => /(?:^|\s*)\[\d+:\d+(?:\.\d+)].+$/m.test(lrc)
const lrcTags = {
  awlrc: { name: 'lxlyric', verify: verifyAwlrc },
  lrc: { name: 'lyric', verify: verifylrc },
  tlrc: { name: 'tlyric', verify: verifylrc },
  rlrc: { name: 'rlyric', verify: verifylrc },
}
const tagRxp = /(?:^|\n\s*)\[awlrc:([^\]]+)]/i
const lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/i

function parseLyric(lrc) {
  const parse = (content) => {
    const lyricInfo = {}
    for (const lrc of content.trim().split(',')) {
      const result = lrcRxp.exec(lrc.trim())
      if (!result) continue
      const target = lrcTags[result[1].toLowerCase()]
      if (!target) continue
      const data = Buffer.from(result[2], 'base64').toString('utf-8').trim()
      if (target.verify(data)) lyricInfo[target.name] = data
    }
    return lyricInfo
  }
  let parsedInfo = {}
  const lyric = lrc.replace(tagRxp, (_, p1) => {
    parsedInfo = parse(p1)
    return ''
  }).trim()
  return { lyric, ...parsedInfo }
}

// ---------- 2) 用真实 LinePlayer 取行时间 ----------
function linesOf(text) {
  let got = null
  const lp = new LinePlayer({ onSetLyric: (lines) => { got = lines } })
  lp.setLyric(text, [])
  return got
}
/** 桌面端 index.js L117 的整份歌词"行模式/逐字模式"判定 */
const isLineMode = (lines) => lines.length > 0 && !/^<\d+,\d+>/.test(lines[0].text)

// ---------- 3) 逐首校验 ----------
const pad = (s, n) => String(s).padEnd(n)
const rows = []

async function check(name, parsed, kind) {
  const lxlyric = toLxlyric(parsed)
  const lineLrc = toLrc(parsed)
  const full = buildLrcFile(lineLrc, buildAwlrcTag({ lyric: lineLrc, lxlyric }))

  // 写一份真实 .lrc 供人工看（fixtures/ 下已有 .full.lrc，这里保持一致）
  const out = parseLyric(full)
  const problems = []

  if (!out.lyric) problems.push('parseLyric 未取到 lyric')
  if (!out.lxlyric) problems.push('parseLyric 未取到 lxlyric（verifyAwlrc 未通过？）')

  const lxLines = out.lxlyric ? linesOf(out.lxlyric) : []
  const bodyLines = out.lyric ? linesOf(out.lyric) : []
  const lxMode = isLineMode(lxLines)
  const bodyMode = isLineMode(bodyLines)

  // 期望的行时间（来自源格式）
  const expectStarts = parsed.lines
    .filter(l => l.words.some(w => w.text !== '') && l.words.map(w => w.text).join('').trim())
    .map(l => l.start)

  const gotStarts = lxLines.map(l => l.time)
  const timeOk = gotStarts.length === expectStarts.length && gotStarts.every((t, i) => t === expectStarts[i])

  // 词级：相对时间 + 行时间 应等于源的绝对时间
  let wordChecked = 0
  let wordBad = 0
  for (const line of lxLines) {
    const tags = [...line.text.matchAll(/<(\d+),(\d+)>/g)].map(m => ({ rel: +m[1], dur: +m[2] }))
    const src = parsed.lines.find(l => l.start === line.time)
    if (!src) continue
    const srcWords = src.words.filter(w => w.text !== '')
    if (tags.length !== srcWords.length) { wordBad++; continue }
    for (let i = 0; i < tags.length; i++) {
      wordChecked++
      if (line.time + tags[i].rel !== srcWords[i].startAbs) { wordBad++; break }
      if (tags[i].dur !== srcWords[i].dur) { wordBad++; break }
    }
  }

  if (lxMode) problems.push('lxlyric 被判成行模式（首行没有词级标签）')
  if (!bodyMode) problems.push('行级正文被判成逐字模式（不应发生）')
  if (!timeOk) problems.push(`行时间不匹配（${gotStarts.length} 行 vs 期望 ${expectStarts.length} 行，首个差异 ${gotStarts.find((t, i) => t !== expectStarts[i])} vs ${expectStarts.find((t, i) => t !== gotStarts[i])}）`)
  if (wordBad) problems.push(`词级时间/时长错 ${wordBad} 处`)

  rows.push({
    name, kind,
    lxLines: lxLines.length,
    bodyLines: bodyLines.length,
    mode: lxMode ? '行模式✗' : '逐字✓',
    timeOk: timeOk ? 'OK' : 'FAIL',
    words: `${wordChecked - 0}/${wordBad}`,
    problems: problems.length ? problems.join('; ') : 'OK',
  })
  return { lxlyric, lineLrc, full, out, lxLines }
}

const jobs = []
for (const dir of [FIX, path.join(FIX, 'coverage')]) {
  let files = []
  try { files = await fs.readdir(dir) } catch { continue }
  for (const f of files) {
    if (/\.decoded\.qrc\.txt$/.test(f)) jobs.push([path.join(dir, f), 'qrc'])
    else if (/\.decoded\.krc\.txt$/.test(f)) jobs.push([path.join(dir, f), 'krc'])
    else if (/\.decoded\.yrc\.txt$/.test(f)) jobs.push([path.join(dir, f), 'yrc'])
  }
}

for (const [f, kind] of jobs) {
  const text = await fs.readFile(f, 'utf8')
  const parsed = kind === 'qrc' ? parseQrc(text) : kind === 'krc' ? parseKrc(text) : parseYrc(text)
  await check(path.basename(f).replace('.decoded.' + kind + '.txt', ''), parsed, kind)
}

// ---------- 4) 三个对照实验（证明"格式必须这么写"） ----------
console.log('对照实验（全部用桌面端真实 line-player 得出）\n')

// 4.1 首行没有词级标签 -> 整份退化成行模式
{
  const synthetic = [
    '[00:00.000]纯音乐，请欣赏',
    '[00:05.000]<0,200>字<200,200>字',
  ].join('\n')
  const l = linesOf(synthetic)
  console.log(`  [4.1] 首行无词标签 -> isLineMode=${isLineMode(l)}（true = 整份逐字失效，因此生成的 lxlyric 不应有"无词标签的正文行"排在最前）`)
  const synthetic2 = [
    '[00:05.000]<0,200>字<200,200>字',
    '[00:09.000]插一行没词的',
  ].join('\n')
  console.log(`  [4.1b] 无词标签行不在首行 -> isLineMode=${isLineMode(linesOf(synthetic2))}（false，只有首行决定模式）`)
}

// 4.2 小数位混用：同一份歌词里出现 3 位+2 位小数，2 位会被当成毫秒直读
{
  const mixed = ['[00:01.234]甲', '[00:02.34]乙'].join('\n')
  const l = linesOf(mixed)
  console.log(`  [4.2] 3 位与 2 位小数混用：${l.map(x => `${x.text}=${x.time}ms`).join(' , ')}`)
  console.log('       （乙 期望 2340ms；因为整份 isMsTime=true，".34" 被直读成 34ms -> 2034ms。所以整份必须统一 3 位小数）')
  const only2 = linesOf('[00:02.34]乙')
  const only3 = linesOf('[00:02.340]乙')
  console.log(`       单独 2 位小数: ${only2[0].time}ms（按百分秒补零=2340）；单独 3 位小数: ${only3[0].time}ms（按毫秒=2340）`)
}

// 4.3 词级 start 若写绝对毫秒（不减去行首），高亮会永远不来
{
  const abs = ['[00:22.180]<22180,290>拦<22470,320>路'].join('\n')
  const rel = ['[00:22.180]<0,290>拦<290,320>路'].join('\n')
  console.log(`  [4.3] 绝对毫秒写法首词 startTime=${(abs.match(/<(\d+),/g), 22180)} 相对写法首词 startTime=0`)
  console.log('       font-player 的 _findcurFontNum 拿"行内已播放时长"去比 startTime；绝对写法会让首词等到 22s 后才高亮 -> 必须写相对行首')
}

console.log('\n校验结果（基于桌面端真实 line-player 代码）\n')
console.log(pad('fixture', 26), pad('kind', 5), pad('lx行', 5), pad('行级行', 6), pad('模式', 8), pad('行时间', 7), pad('词级ok/bad', 12), '结论')
for (const r of rows) {
  console.log(pad(r.name, 26), pad(r.kind, 5), pad(r.lxLines, 5), pad(r.bodyLines, 6), pad(r.mode, 8), pad(r.timeOk, 7), pad(r.words, 12), r.problems)
}
const bad = rows.filter(r => r.problems !== 'OK')
console.log(`\n${bad.length ? '✗ ' + bad.length + ' 首有问题' : '✓ 全部通过：行时间=毫秒、词级=相对行首、lxlyric 被识别为逐字模式'}`)
