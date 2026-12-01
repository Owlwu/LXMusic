/**
 * 二期 QA · A2：`buildAwlrcLrcText` 产物 -> 桌面/移动端 `parseLyric` 回读（独立复刻，不 import 产品解析函数）
 *
 * 说明：
 *  - 桌面 `parseLyric` 在 `src/renderer/worker/main/music.ts`（依赖 electron/worker，无法直接 import），
 *    本文件按源码逐行复刻，并断言源码里仍存在关键正则（防止复刻与产品代码漂移）。
 *  - 移动端 `parseLyric` 在 `lx-music-mobile/src/core/music/local.ts`，同样复刻并断言关键正则存在。
 *  - 用真实 QRC 明文 + `parseQrcLyric` + `buildLrcText` 生成真实 `.lrc`，再回读。
 *
 * 运行：node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-awlrc.mjs
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const DESKTOP = path.join(ROOT, 'lx-music-desktop')
const MOBILE = path.join(ROOT, 'lx-music-mobile')
const FIXTURES = path.join(ROOT, 'docs/source/wordsync/fixtures')

const { parseQrcLyric, buildAwlrcLrcText } = await import(
  pathToFileURL(path.join(DESKTOP, 'src/common/utils/mediaMatch/qrcLyric.ts')).href
)
const { buildLrcText } = await import(
  pathToFileURL(path.join(DESKTOP, 'src/common/utils/mediaMatch/lrcText.ts')).href
)

let failed = 0
const fail = msg => { failed++; console.log('FAIL ' + msg) }
const ok = msg => console.log('  ok   ' + msg)
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name)
  else fail(`${name}\n       actual  = ${JSON.stringify(actual)}\n       expected= ${JSON.stringify(expected)}`)
}

// ---------- 0) 复刻保真：关键正则必须仍存在于产品源码 ----------
const desktopSrc = await fs.readFile(path.join(DESKTOP, 'src/renderer/worker/main/music.ts'), 'utf8')
const mobileSrc = await fs.readFile(path.join(MOBILE, 'src/core/music/local.ts'), 'utf8')
const requiredSnippets = [
  'const tagRxp = /(?:^|\\n\\s*)\\[awlrc:([^\\]]+)]/i',
  'const lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/i',
  'return /(?:^|\\s*)\\[\\d+:\\d+(?:\\.\\d+)]<\\d+,\\d+>.+$/m.test(lrc)',
  'return /(?:^|\\s*)\\[\\d+:\\d+(?:\\.\\d+)].+$/m.test(lrc)',
  "name: 'lxlyric'",
  "name: 'lyric'",
]
for (const [label, src] of [['桌面 worker/main/music.ts', desktopSrc], ['移动端 core/music/local.ts', mobileSrc]]) {
  const missing = requiredSnippets.filter(s => !src.includes(s))
  check(`${label} · 关键解析正则/键名与复刻一致`, missing, [])
}

// ---------- 1) 桌面 parseLyric 复刻（源码 L40-86） ----------
const createParseLyric = () => {
  const verifyAwlrc = lrc => /(?:^|\s*)\[\d+:\d+(?:\.\d+)]<\d+,\d+>.+$/m.test(lrc)
  const verifylrc = lrc => /(?:^|\s*)\[\d+:\d+(?:\.\d+)].+$/m.test(lrc)
  const lrcTags = {
    awlrc: { name: 'lxlyric', verify: verifyAwlrc },
    lrc: { name: 'lyric', verify: verifylrc },
    tlrc: { name: 'tlyric', verify: verifylrc },
    rlrc: { name: 'rlyric', verify: verifylrc },
  }
  const tagRxp = /(?:^|\n\s*)\[awlrc:([^\]]+)]/i
  const lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/i
  const parse = content => {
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
  return lrc => {
    let parsedInfo = {}
    const lyric = lrc.replace(tagRxp, (_, p1) => {
      parsedInfo = parse(p1)
      return ''
    }).trim()
    return { lyric, ...parsedInfo }
  }
}
const parseLyricDesktop = createParseLyric()
const parseLyricMobile = createParseLyric() // 移动端实现与桌面逐字一致（源码已断言）

const b64 = text => Buffer.from(text, 'utf8').toString('base64')
const timedTags = text => (text.match(/^\[(\d{1,3}:\d{2}\.\d{3})]/gm) ?? [])
const wordTags = text => (text.match(/<\d+,\d+>/g) ?? []).length

// ---------- 2) 真实 QRC -> .lrc 往返 ----------
const cases = [
  ['qq-qrc-qingtian', path.join(FIXTURES, 'qq-qrc-qingtian.decoded.qrc.txt')],
  ['qq-qrc-dashanghuahuo', path.join(FIXTURES, 'qq-qrc-dashanghuahuo.decoded.qrc.txt')],
]
const coverageDir = path.join(FIXTURES, 'coverage')
for (const file of (await fs.readdir(coverageDir)).sort()) {
  const m = /^(coverage-qq-[^.]+)\.decoded\.qrc\.txt$/.exec(file)
  if (m) cases.push([m[1], path.join(coverageDir, file)])
}

console.log(`\n== 真实 QRC -> buildAwlrcLrcText -> parseLyric（${cases.length} 份）==`)
for (const [name, file] of cases) {
  const qrcText = await fs.readFile(file, 'utf8')
  const parsed = parseQrcLyric(qrcText)
  const body = buildLrcText({
    name: '测试歌曲',
    singer: '测试歌手',
    albumName: '测试专辑',
    lyric: parsed.lyric,
    isSynced: true,
  })
  const full = buildAwlrcLrcText(body, parsed.lxlyric)
  const out = parseLyricDesktop(full)

  // 文件布局
  check(`${name} · 文件以单个换行结尾`, full.endsWith(']\n') && !full.endsWith(']\n\n'), true)
  check(`${name} · UTF-8 无 BOM`, full.charCodeAt(0) !== 0xFEFF, true)
  const sep = full.indexOf('\n\n[awlrc:')
  check(`${name} · 正文与标签之间恰好一个空行`, sep > 0 && full[sep + 2] === '[', true)
  const tagLine = full.slice(sep + 2).replace(/\n$/, '')
  check(`${name} · 标签独占一行且无尾随内容`, /^\[awlrc:[^\]]+]$/.test(tagLine), true)
  check(`${name} · 标签前正文不含 [awlrc:`, full.slice(0, sep).includes('[awlrc:'), false)

  // payload 两段
  const payload = tagLine.slice('[awlrc:'.length, -1)
  const segments = payload.split(',')
  check(`${name} · payload 恰好两段`, segments.length, 2)
  check(`${name} · 第一段 key=lrc`, segments[0].startsWith('lrc:'), true)
  check(`${name} · 第二段 key=awlrc`, segments[1].startsWith('awlrc:'), true)
  check(`${name} · lrc 段解码 = 正文`, Buffer.from(segments[0].slice(4), 'base64').toString('utf8'), body.trim())
  check(`${name} · awlrc 段解码 = lxlyric`, Buffer.from(segments[1].slice(6), 'base64').toString('utf8'), parsed.lxlyric.trim())

  // 回读
  check(`${name} · 回读正文 = 写入正文`, out.lyric, body.trim())
  check(`${name} · 回读 lxlyric = 写入逐字`, out.lxlyric, parsed.lxlyric.trim())
  check(`${name} · 回读正文不含 [awlrc:]`, /\[awlrc:/i.test(out.lyric), false)
  check(`${name} · 回读正文不含词级 <a,b>`, /<\d+,\d+>/.test(out.lyric), false)
  check(`${name} · 回读正文时间标签 = 逐字时间标签（切换不跳行）`, timedTags(out.lyric), timedTags(out.lxlyric))
  check(`${name} · 回读 lxlyric 词标签数 = 源 wordTagCount`, wordTags(out.lxlyric), parsed.wordTagCount)
  check(`${name} · 回读正文带 [ti:/[ar:/[al:] 头部`, /\[ti:测试歌曲]/.test(out.lyric) && /\[ar:测试歌手]/.test(out.lyric) && /\[al:测试专辑]/.test(out.lyric), true)

  // 移动端只读：同一份文件同样能剥掉标签，正文一致（移动端只消费 lyric，行级正常）
  const mobileOut = parseLyricMobile(full)
  check(`${name} · 移动端回读正文 = 桌面正文`, mobileOut.lyric, out.lyric)
  check(`${name} · 移动端回读正文不含 [awlrc:]`, /\[awlrc:/i.test(mobileOut.lyric), false)
}

// ---------- 3) 标签边界行为 ----------
console.log('\n== [awlrc:] 标签边界 ==')
const lx = '[00:00.000]<0,100>你<100,100>好'
const body = '[ti:边界]\n[00:00.000]你好'
const good = `[awlrc:lrc:${b64(body)},awlrc:${b64(lx)}]`

// 3.1 只解析第一个标签（replace 非 global）
// 注：第一段故意只写取逐字的段（不带 lrc 段），否则 lrc 段会覆盖正文、看不到残留的第二个标签
{
  const first = `[awlrc:awlrc:${b64(lx)}]`
  const second = `[awlrc:lrc:${b64('[00:09.000]第二份正文')},awlrc:${b64('[00:09.000]<0,100>第二份')}]`
  const text = `${body}\n\n${first}\n${second}\n`
  const out = parseLyricDesktop(text)
  check('两个标签只解析第一个：lxlyric 来自第一段', out.lxlyric, lx)
  check('两个标签只解析第一个：正文来自文件正文', out.lyric.startsWith(body), true)
  check('第二个标签因 replace 非 global 而残留在正文', out.lyric.includes('[awlrc:lrc:'), true)
  check('第二个标签里的 lrc 段未生效（正文仍是第一份）', out.lyric.includes('第二份正文'), false)
}

// 3.2 标签不独占一行 -> 不会被剥离（会露到 UI）
{
  const inline = `${body}${good}`
  const out = parseLyricDesktop(inline)
  check('同行内联标签不会被剥离（证明必须独占一行）', out.lyric.includes('[awlrc:'), true)
  check('同行内联标签：lxlyric 未被解析', out.lxlyric, undefined)
}

// 3.3 单段：payload 内每段必须带 `key:` 前缀（lrcRxp 要求）
//     正确写法 `[awlrc:awlrc:<b64>]`；`[awlrc:<b64>]`（裸 base64）会被静默丢弃。
{
  const single = `${body}\n\n[awlrc:awlrc:${b64(lx)}]\n`
  const out = parseLyricDesktop(single)
  check('单段 awlrc（带 key）：正文 = 文件正文', out.lyric, body)
  check('单段 awlrc（带 key）：lxlyric 正常', out.lxlyric, lx)

  const bare = `${body}\n\n[awlrc:${b64(lx)}]\n`
  const bareOut = parseLyricDesktop(bare)
  check('单段裸 base64（[awlrc:<b64>]）不被解析（与勘察 README §6.2 的表述不一致）', bareOut.lxlyric, undefined)
}

// 3.4 verify 不通过的分段被静默丢弃
{
  const badLx = '这不是逐字歌词'
  const text = `${body}\n\n[awlrc:lrc:${b64(body)},awlrc:${b64(badLx)}]\n`
  const out = parseLyricDesktop(text)
  check('只含行级的 awlrc 段被 verify 丢弃（不产生 lxlyric）', out.lxlyric, undefined)
  check('lrc 段仍生效', out.lyric, body)
}

// 3.5 空正文段 + 合法逐字段：标签仍被剥离，逐字保留
{
  const text = `${body}\n\n[awlrc:lrc:${b64('')},awlrc:${b64(lx)}]\n`
  const out = parseLyricDesktop(text)
  check('空 lrc 段不覆盖正文', out.lyric, body)
  check('空 lrc 段 + 合法逐字段：lxlyric 保留', out.lxlyric, lx)
}

// 3.6 UTF-8 往返（中文/日文/emoji）
{
  const unicodeBody = '[ti:日本語テスト]\n[00:00.000]晴天 ☀ 日本語 🎵'
  const unicodeLx = '[00:00.000]<0,100>晴<100,100>天<200,100> ☀<300,100> 日<400,100>本<500,100>語'
  const full = buildAwlrcLrcText(unicodeBody, unicodeLx)
  const out = parseLyricDesktop(full)
  check('UTF-8（中日文/emoji）正文往返一致', out.lyric, unicodeBody)
  check('UTF-8（中日文/emoji）逐字往返一致', out.lxlyric, unicodeLx)
}

// 3.7 正文尾部空白/CRLF 归一
{
  const full = buildAwlrcLrcText('\r\n[00:00.000]你好  \r\n\r\n', '[00:00.000]<0,100>你<100,100>好')
  const out = parseLyricDesktop(full)
  check('CRLF 输入归一，正文无尾随空白', /[ \r\n]$/.test(out.lyric), false)
  check('CRLF 输入归一，正文内容正确', out.lyric, '[00:00.000]你好')
}

console.log(failed ? `\nA2 result: ${failed} failure(s)` : '\nA2 result: 全部通过')
process.exit(failed ? 1 : 0)
