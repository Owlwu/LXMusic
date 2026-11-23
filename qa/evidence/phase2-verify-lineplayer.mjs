/**
 * 二期 QA · A3：用桌面真实 `lyric-font-player`（纯 JS）跑逐字判定
 *
 * 做法与 scout 的 verify-desktop-parse.mjs 相同但独立复跑：
 *  - 把 src/common/utils/lyric-font-player/{line-player,font-player,utils}.js 原样复制到临时目录，
 *    仅把相对 import './utils' 改为 './utils.mjs'（文件内容/算法不变），以 ESM 真实 import 执行；
 *  - 给渲染进程环境补最小 window/document shim（真实代码需要 rAF / Animation / createElement）；
 *  - 断言：lxlyric 被 line-player 正常解析成行；首行以 <a,b> 开头 -> 不是行模式；
 *    font-player 解析后 isLineMode=false，首词 startTime=0，后续词 startTime 为**相对行首**毫秒；
 *  - 反例：把首词写成绝对毫秒 -> font-player 首词 startTime=行首毫秒（会永远等不到高亮）。
 *
 * 运行：node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-lineplayer.mjs
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const DESKTOP = path.join(ROOT, 'lx-music-desktop')
const FIXTURES = path.join(ROOT, 'docs/source/wordsync/fixtures')
const SRC = path.join(DESKTOP, 'src/common/utils/lyric-font-player')

let failed = 0
const fail = msg => { failed++; console.log('FAIL ' + msg) }
const ok = msg => console.log('  ok   ' + msg)
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name)
  else fail(`${name}\n       actual  = ${JSON.stringify(actual)}\n       expected= ${JSON.stringify(expected)}`)
}

// ---------- 0) 复制真实代码（只改 import 说明符） ----------
const TMP = path.join(os.tmpdir(), `lx-qa-lineplayer-${process.pid}`)
await fs.mkdir(TMP, { recursive: true })
for (const name of ['utils', 'line-player', 'font-player']) {
  const code = (await fs.readFile(path.join(SRC, name + '.js'), 'utf8'))
    .replace("from './utils'", "from './utils.mjs'")
  await fs.writeFile(path.join(TMP, name + '.mjs'), code, 'utf8')
}

// ---------- 1) 渲染进程最小 shim ----------
const fakeElement = () => ({
  style: {},
  className: '',
  textContent: '',
  children: [],
  classList: { add() {}, remove() {} },
  appendChild(child) { this.children.push(child); return child },
})
globalThis.window = {
  performance: globalThis.performance,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  Animation: class {
    constructor(effect, timeline) { this.effect = effect; this.timeline = timeline }
    addEventListener() {}
  },
  KeyframeEffect: class {
    constructor(target, frames, options) { Object.assign(this, { target, frames, options }) }
  },
}
globalThis.document = {
  timeline: {},
  createElement: () => fakeElement(),
}

const { default: LinePlayer } = await import(pathToFileURL(path.join(TMP, 'line-player.mjs')).href)
const { default: FontPlayer } = await import(pathToFileURL(path.join(TMP, 'font-player.mjs')).href)

// ---------- 2) 工具 ----------
const norm = t => (t ?? '').replace(/\r\n?/g, '\n')
const parseTimeTag = line => {
  const m = /^\[(\d{1,3}):(\d{2})\.(\d{3})]/.exec(line)
  return m ? Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]) : null
}
/** 桌面 index.js L117：只看第一行文本 */
const isLineMode = lines => lines.length > 0 && !/^<\d+,\d+>/.test(lines[0].text)

const linesOf = text => {
  let got = null
  const lp = new LinePlayer({ onSetLyric: lines => { got = lines } })
  lp.setLyric(norm(text), [])
  return got ?? []
}

const fontPlayerOf = text => {
  const fp = new FontPlayer({ lyric: norm(text), time: 0 })
  return fp
}

// ---------- 3) 真实样本 ----------
const cases = [
  ['qingtian', path.join(FIXTURES, 'qq-qrc-qingtian.lxlyric.txt')],
  ['dashanghuahuo', path.join(FIXTURES, 'qq-qrc-dashanghuahuo.lxlyric.txt')],
]
const coverageDir = path.join(FIXTURES, 'coverage')
for (const file of (await fs.readdir(coverageDir)).sort()) {
  const m = /^(coverage-qq-[^.]+)\.lxlyric\.txt$/.exec(file)
  if (m) cases.push([m[1], path.join(coverageDir, file)])
}

console.log(`\n== 真实 line-player / font-player 逐字判定（${cases.length} 份 lxlyric）==`)
for (const [name, file] of cases) {
  const lxlyric = await fs.readFile(file, 'utf8')
  const lines = linesOf(lxlyric)

  // 行级时间与源标签一致
  const srcTags = norm(lxlyric).split('\n').filter(l => /^\[\d{1,3}:\d{2}\.\d{3}]/.test(l))
  const gotTimes = lines.map(l => l.time)
  const expectTimes = srcTags.map(parseTimeTag)
  check(`${name} · line-player 行数 = 源时间行数`, gotTimes.length, expectTimes.length)
  check(`${name} · line-player 行时间 = 源标签毫秒（3 位小数当毫秒）`, gotTimes, expectTimes)
  check(`${name} · lxlyric 首行以 <a,b> 开头（整份非行模式）`, /^<\d+,\d+>/.test(lines[0]?.text ?? ''), true)
  check(`${name} · 桌面 index 判定的 isLineMode = false`, isLineMode(lines), false)

  // 每个时间行都有词标签（font-player 的行内逐字前提）
  const missingWords = lines.filter(l => !/^<\d+,\d+>/.test(l.text)).length
  check(`${name} · 每个时间行都含 <a,b>（font-player 不会退化为行模式）`, missingWords, 0)

  // font-player 逐行：首词相对 0
  let badFirst = 0
  let badMode = 0
  for (const line of lines) {
    const fp = fontPlayerOf(line.text)
    if (fp.isLineMode) { badMode++; continue }
    if (!fp.fonts.length || fp.fonts[0].startTime !== 0) badFirst++
    // 所有 startTime 必须 < 行时长（相对行首且不超过该行），否则会跨行误高亮
    const rels = fp.fonts.map(f => f.startTime)
    if (rels.some(r => r < 0)) badFirst++
  }
  check(`${name} · font-player 无一行退化为行模式`, badMode, 0)
  check(`${name} · font-player 每行首词 startTime=0（相对行首）`, badFirst, 0)
}

// ---------- 4) 对照实验 ----------
console.log('\n== 对照实验（真实 line-player / font-player）==')
{
  // 4.1 3 位小数被当毫秒；2 位小数是百分秒 -> 混用会把 .34 读成 34ms
  const l3 = linesOf('[00:01.234]甲')
  const l2 = linesOf('[00:02.34]乙')
  const mixed = linesOf('[00:01.234]甲\n[00:02.34]乙')
  check('3 位小数 [00:01.234] -> 1234ms', l3[0].time, 1234)
  check('单独 2 位小数 [00:02.34] -> 2340ms（百分秒补零）', l2[0].time, 2340)
  check('混用后 .34 被当毫秒直读 -> 2034ms（所以整份必须统一 3 位）', mixed[1].time, 2034)
}
{
  // 4.2 首行无词标签 -> 整份行模式；首行有词标签 + 后续行无 -> 仍逐字模式
  const fp1 = fontPlayerOf('[00:00.000]纯音乐，请欣赏\n[00:05.000]<0,200>字<200,200>字')
  check('font-player：首行无词标签 -> isLineMode=true（整份失效）', fp1.isLineMode, true)
  const fp2 = fontPlayerOf('<0,200>字<200,200>字')
  check('font-player：首行有词标签 -> isLineMode=false', fp2.isLineMode, false)
  check('font-player：首词 startTime=0', fp2.fonts[0].startTime, 0)
  check('font-player：第二词 startTime=相对 200ms', fp2.fonts[1].startTime, 200)
}
{
  // 4.3 绝对毫秒 vs 相对行首
  const rel = fontPlayerOf('<0,290>拦<290,320>路')
  const abs = fontPlayerOf('<22180,290>拦<22470,320>路')
  check('相对写法：首词 startTime=0', rel.fonts[0].startTime, 0)
  check('绝对写法：首词 startTime=22180（会等到 22s 后才高亮 -> 必须相对行首）', abs.fonts[0].startTime, 22180)
  const line = linesOf('[00:22.180]<0,290>拦<290,320>路')[0]
  check('该行行时间 = 22180ms', line.time, 22180)
  check('相对写法下 行时间 + 首词 startTime = 源绝对时间 22180', line.time + rel.fonts[0].startTime, 22180)
  check('相对写法下 行时间 + 第二词 startTime = 源绝对时间 22470', line.time + rel.fonts[1].startTime, 22470)
}

await fs.rm(TMP, { recursive: true, force: true })
console.log(failed ? `\nA3 result: ${failed} failure(s)` : '\nA3 result: 全部通过')
process.exit(failed ? 1 : 0)
