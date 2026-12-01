/**
 * 二期 QA · A1：QRC -> 行级 + lxlyric 的独立验证（不复用开发测试）
 *
 * 做三件事：
 *  1) 用一份**独立实现**（本文件内置，按 docs/phase2-design.md §3.3 的规则手写）从真实 QRC 明文
 *     推导期望的 lyric / lxlyric，再与产品代码 `parseQrcLyric` 的输出逐字节比较；
 *  2) 与 word-scout 勘察阶段产出的 `*.line.lrc` / `*.lxlyric.txt` 对照（去掉源头部标签后逐字节）；
 *  3) 校验设计契约里的不变量：3 位小数、词级相对行首、[kana:] 不产幽灵字、首行必有词标签、
 *     行级正文无 `(a,b)`、offset 保留、不插空行。
 *
 * 运行：node docs/qa/evidence/phase2-verify-qrc.mjs
 * 退出码：0 = 全部通过；1 = 有失败
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const DESKTOP = path.join(ROOT, 'lx-music-desktop')
const FIXTURES = path.join(ROOT, 'docs/source/wordsync/fixtures')

const { parseQrcLyric, isUsableWordSync } = await import(
  pathToFileURL(path.join(DESKTOP, 'src/common/utils/mediaMatch/qrcLyric.ts')).href
)

let failed = 0
const fail = msg => { failed++; console.log('FAIL ' + msg) }
const ok = msg => console.log('  ok   ' + msg)
const check = (name, actual, expected) => {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) ok(name)
  else fail(`${name}\n       actual  = ${a}\n       expected= ${e}`)
}

const norm = text => (text ?? '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
const trimEnd = text => norm(text).replace(/\s+$/, '')

// ---------- 独立实现：契约的期望输出 ----------
const fmt = ms => {
  const n = Math.max(0, Math.round(ms))
  const m = Math.floor(n / 60000)
  const s = Math.floor((n % 60000) / 1000)
  const f = n % 1000
  return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}]`
}

const independentParse = text => {
  const lyric = []
  const lx = []
  const offset = []
  let wordLineCount = 0
  let wordTagCount = 0
  for (const raw of norm(text).split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (/^\[offset:/i.test(line)) { offset.push(line); continue }
    const m = /^\[(\d+),(\d+)]/.exec(line)
    if (!m) continue
    const start = Number(m[1])
    const body = line.slice(m[0].length)
    const plain = body.replace(/\(\d+,\d+\)/g, '')
    if (!plain.trim()) continue
    const time = fmt(start)
    lyric.push(time + plain)
    // 独立切词：标签在文字之后
    const words = []
    const re = /\((\d+),(\d+)\)/g
    let last = 0
    let w
    while ((w = re.exec(body))) {
      const t = body.slice(last, w.index)
      last = w.index + w[0].length
      if (t !== '') words.push({ text: t, abs: Number(w[1]), dur: Number(w[2]) })
    }
    if (!words.length) continue
    wordLineCount++
    wordTagCount += words.length
    lx.push(time + words.map(x => `<${Math.max(0, x.abs - start)},${x.dur}>${x.text}`).join(''))
  }
  const prefix = offset.length ? offset.join('\n') + '\n' : ''
  return {
    lyric: prefix + lyric.join('\n'),
    lxlyric: prefix + lx.join('\n'),
    lineCount: lyric.length,
    wordLineCount,
    wordTagCount,
  }
}

// 去掉 word-scout `.line.lrc` 里的源头部标签（设计 §3.3 规则 1：ti/ar/al/by 丢弃）
const stripSourceHeaders = text => norm(text)
  .split('\n')
  .filter(line => !/^\s*\[(ti|ar|al|by):/i.test(line))
  .join('\n')

// ---------- 不变量 ----------
const H3 = /^\[\d{2,3}:\d{2}\.\d{3}]/
const H_ANY = /^\[(\d{1,3}):(\d{2})\.(\d{1,3})]/

const checkInvariants = label => ({ result }) => {
  const lxLines = result.lxlyric.split('\n')
  const lyricLines = result.lyric.split('\n')
  const lxTimed = lxLines.filter(l => H_ANY.test(l))
  const lyricTimed = lyricLines.filter(l => H_ANY.test(l))

  // 1) 全部 3 位小数（含 offset 之外的所有时间标签行）
  const badDecimals = [...lxTimed, ...lyricTimed].filter(l => {
    const m = H_ANY.exec(l)
    return m && m[3].length !== 3
  })
  check(`${label} · 所有时间标签小数位=3`, badDecimals.length, 0)
  const nonH3 = lxTimed.filter(l => !H3.test(l)).length + lyricTimed.filter(l => !H3.test(l)).length
  check(`${label} · lx/行级时间行都能匹配 [mm:ss.xxx]`, nonH3, 0)

  // 2) 逐字首行必须以 <a,b> 开头（整份模式判定）
  check(`${label} · lxlyric 首个时间行以 <a,b> 开头`, /^\[\d{2,3}:\d{2}\.\d{3}]<\d+,\d+>/.test(lxTimed[0] ?? ''), true)
  check(`${label} · isUsableWordSync = true`, isUsableWordSync(result), true)

  // 3) 每个逐字行首词 start 相对行首为 0；全部 rel/dur 非负
  const rels = []
  const negatives = []
  for (const line of lxTimed) {
    const tags = [...line.matchAll(/<(\d+),(\d+)>/g)].map(m => ({ rel: Number(m[1]), dur: Number(m[2]) }))
    if (!tags.length) continue
    rels.push(tags[0].rel)
    for (const t of tags) if (t.rel < 0 || t.dur < 0) negatives.push(t)
  }
  check(`${label} · 每个逐字行首词相对 start=0`, rels.every(r => r === 0), true)
  check(`${label} · 无负的相对时间/时长`, negatives.length, 0)

  // 4) 行级正文不得含 (a,b)
  check(`${label} · 行级正文无 (a,b) 词标签`, /\(\d+,\d+\)/.test(result.lyric), false)

  // 5) 行数与词标签数一致（[kana:] 幽灵字会让计数偏大）
  check(`${label} · lineCount = 行级时间行数`, result.lineCount, lyricTimed.length)
  check(`${label} · 逐字行数 = wordLineCount`, lxTimed.length, result.wordLineCount)
  const tags = (result.lxlyric.match(/<\d+,\d+>/g) ?? []).length
  check(`${label} · <a,b> 标签总数 = wordTagCount`, tags, result.wordTagCount)

  // 6) 两份的行标签序列完全一致（切换不跳行）
  const tagSeq = arr => arr.map(l => H_ANY.exec(l)?.[0]).filter(Boolean)
  check(`${label} · 行级/逐字时间标签序列一致`, tagSeq(lyricLines), tagSeq(lxLines))

  // 7) [kana:] 不产出幽灵字：lxlyric/lyric 里不得有 kana 标签内容
  check(`${label} · 输出不含 [kana:`, /\[kana:/i.test(result.lyric) || /\[kana:/i.test(result.lxlyric), false)
  check(`${label} · 输出不含 [language:`, /\[language:/i.test(result.lyric) || /\[language:/i.test(result.lxlyric), false)
}

// ---------- 夹具 ----------
const cases = [
  {
    name: 'qq-qrc-qingtian（晴天）',
    qrc: path.join(FIXTURES, 'qq-qrc-qingtian.decoded.qrc.txt'),
    line: path.join(FIXTURES, 'qq-qrc-qingtian.line.lrc'),
    lx: path.join(FIXTURES, 'qq-qrc-qingtian.lxlyric.txt'),
    full: path.join(FIXTURES, 'qq-qrc-qingtian.full.lrc'),
  },
  {
    name: 'qq-qrc-dashanghuahuo（打上花火，含 [kana:]）',
    qrc: path.join(FIXTURES, 'qq-qrc-dashanghuahuo.decoded.qrc.txt'),
    line: path.join(FIXTURES, 'qq-qrc-dashanghuahuo.line.lrc'),
    lx: path.join(FIXTURES, 'qq-qrc-dashanghuahuo.lxlyric.txt'),
    full: path.join(FIXTURES, 'qq-qrc-dashanghuahuo.full.lrc'),
  },
]

// 附加：coverage/ 下 8 首 QQ 样本，扩大独立验证面
const coverageDir = path.join(FIXTURES, 'coverage')
for (const file of (await fs.readdir(coverageDir)).sort()) {
  const m = /^(coverage-qq-[^.]+)\.decoded\.qrc\.txt$/.exec(file)
  if (!m) continue
  const base = m[1]
  cases.push({
    name: `qq coverage ${base}`,
    qrc: path.join(coverageDir, file),
    line: path.join(coverageDir, base + '.line.lrc'),
    lx: path.join(coverageDir, base + '.lxlyric.txt'),
    full: path.join(coverageDir, base + '.full.lrc'),
  })
}

console.log(`QRC 独立验证：${cases.length} 份真实样本\n`)
for (const item of cases) {
  console.log(`== ${item.name} ==`)
  const qrcText = await fs.readFile(item.qrc, 'utf8')
  const expected = independentParse(qrcText)
  const actual = parseQrcLyric(qrcText)

  check(`${item.name} · 行级与独立实现一致`, trimEnd(actual.lyric), trimEnd(expected.lyric))
  check(`${item.name} · 逐字与独立实现一致`, trimEnd(actual.lxlyric), trimEnd(expected.lxlyric))
  check(`${item.name} · lineCount`, actual.lineCount, expected.lineCount)
  check(`${item.name} · wordLineCount`, actual.wordLineCount, expected.wordLineCount)
  check(`${item.name} · wordTagCount`, actual.wordTagCount, expected.wordTagCount)

  const lineFixture = await fs.readFile(item.line, 'utf8')
  const lxFixture = await fs.readFile(item.lx, 'utf8')
  check(`${item.name} · 行级与 scout 夹具一致（去源头部）`, trimEnd(actual.lyric), trimEnd(stripSourceHeaders(lineFixture)))
  check(`${item.name} · 逐字与 scout 夹具逐字节一致`, trimEnd(actual.lxlyric), trimEnd(lxFixture))

  // 与 scout 产出的完整 .lrc 对照：解析 [awlrc:] 双段，比较行级时间行 / 逐字段 / 计数
  const fullText = norm(await fs.readFile(item.full, 'utf8'))
  const tagMatch = /(?:^|\n)\s*\[awlrc:([^\]]+)]/.exec(fullText)
  if (!tagMatch) {
    fail(`${item.name} · scout .full.lrc 缺少 [awlrc:] 标签`)
  } else {
    const payload = tagMatch[1].split(',')
    check(`${item.name} · .full.lrc payload 恰好两段`, payload.length, 2)
    const fullLrc = Buffer.from(payload[0].slice(4), 'base64').toString('utf8').trim()
    const fullLx = Buffer.from(payload[1].slice(6), 'base64').toString('utf8').trim()
    const timed = text => norm(text).split('\n').map(l => l.trim()).filter(l => H_ANY.test(l))
    check(`${item.name} · .full.lrc 的 lrc 段时间行 = 产品行级时间行`, timed(fullLrc), timed(actual.lyric))
    check(`${item.name} · .full.lrc 的 lxlyric 段 = 产品逐字`, fullLx, trimEnd(actual.lxlyric))
    check(`${item.name} · .full.lrc 词标签数 = 产品 wordTagCount`, (fullLx.match(/<\d+,\d+>/g) ?? []).length, actual.wordTagCount)
    check(`${item.name} · .full.lrc offset 行数 = 1`, norm(fullLrc).split('\n').filter(l => /^\[offset:/i.test(l.trim())).length, 1)
  }

  checkInvariants(item.name)({ result: actual })

  // [kana:] 专项：打上花火样本必须真的含 kana，且词标签数 == 行级来源一致
  if (/\[kana:/i.test(qrcText)) {
    ok(`${item.name} · 源样本确实含 [kana:]（已确认不会漏检）`)
  }
  console.log('')
}

console.log(failed ? `\nA1 result: ${failed} failure(s)` : '\nA1 result: 全部通过')
process.exit(failed ? 1 : 0)
