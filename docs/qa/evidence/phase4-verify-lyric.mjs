/**
 * Phase 4 独立 QA — A2/A3/A4：扩展段拼装 + 真实 parseLyric 回读 + 跨端交叉回读 + 清洗 + 预览。
 *
 * 做法（独立于开发测试）：
 *   - 复制两端真实 `lrcText.ts` / `qrcLyric.ts` 到临时目录（只补 `.ts` 相对导入扩展名）；
 *   - 用 `git show HEAD:...` 取 Phase 4 之前的同名源码作为基线，对「无扩展数据」输出做逐字节比对；
 *   - 从两端真实文件抽出 `parseLyric`（desktop worker/main/music.ts、mobile core/music/local.ts），
 *     用真实解析器回读 `[awlrc:lrc,tlrc,rlrc]`；
 *   - 交叉回读：mobile 写入 → desktop 解析；desktop 写入 → mobile 解析；
 *   - A3 清洗 / A4 预览插行对同一输入双端对照，并显式记录允许的既有差异。
 *
 * 运行：node docs/qa/evidence/phase4-verify-lyric.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

let passed = 0
let failed = 0
const failures = []
const ok = (name, cond, detail) => {
  if (cond) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    failures.push(name)
    console.log(`  FAIL ${name}${detail === undefined ? '' : `\n       ${detail}`}`)
  }
}
const eq = (name, actual, expected) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    failures.push(name)
    console.log(`  FAIL ${name}\n       actual   = ${a}\n       expected = ${b}`)
  }
}
const section = title => console.log(`\n== ${title} ==`)

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const desktopRepo = path.join(root, 'lx-music-desktop')
const mobileRepo = path.join(root, 'lx-music-mobile')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-phase4-qa-lyric-'))
fs.mkdirSync(tmpRoot, { recursive: true })

const relFix = code => code.replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.ts'")

const copyModule = (repoDir, relPath, destName, extraTransforms = []) => {
  const code = fs.readFileSync(path.join(repoDir, 'src', relPath), 'utf8')
  const out = extraTransforms.reduce((value, fn) => fn(value), code)
  fs.writeFileSync(path.join(tmpRoot, destName), out, 'utf8')
}
const copyHeadModule = (repoDir, relPath, destName, extraTransforms = []) => {
  const code = execFileSync('git', ['show', `HEAD:src/${relPath.replace(/\\/g, '/')}`], { cwd: repoDir, encoding: 'utf8' })
  const out = extraTransforms.reduce((value, fn) => fn(value), code)
  fs.writeFileSync(path.join(tmpRoot, destName), out, 'utf8')
}

// 当前实现
copyModule(desktopRepo, 'common/utils/mediaMatch/lrcText.ts', 'desktopLrcText.ts')
copyModule(desktopRepo, 'common/utils/mediaMatch/qrcLyric.ts', 'desktopQrcLyric.ts', [
  code => code.replace(/from '\.\/lrcText'/g, "from './desktopLrcText.ts'"),
  relFix,
])
copyModule(mobileRepo, 'utils/mediaMatch/lrcText.ts', 'mobileLrcText.ts')
// HEAD 基线
copyHeadModule(desktopRepo, 'common/utils/mediaMatch/lrcText.ts', 'headDesktopLrcText.ts')
copyHeadModule(desktopRepo, 'common/utils/mediaMatch/qrcLyric.ts', 'headDesktopQrcLyric.ts', [relFix])
copyHeadModule(mobileRepo, 'utils/mediaMatch/lrcText.ts', 'headMobileLrcText.ts')

// 真实 parseLyric 抽取
const extractParseLyric = (repoDir, relPath, startMarker, endMarker, destName) => {
  const source = fs.readFileSync(path.join(repoDir, 'src', relPath), 'utf8')
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  if (start < 0 || end < 0) throw new Error(`parseLyric not found in ${relPath}`)
  fs.writeFileSync(path.join(tmpRoot, destName), `${source.slice(start, end).trim()}\n`, 'utf8')
}
extractParseLyric(
  desktopRepo,
  'renderer/worker/main/music.ts',
  'export const parseLyric',
  'export const getMusicFileLyric',
  'parseDesktop.ts',
)
extractParseLyric(
  mobileRepo,
  'core/music/local.ts',
  'export const parseLyric',
  'export const getPreferredLyricSource',
  'parseMobile.ts',
)

const load = async file => import(pathToFileURL(path.join(tmpRoot, file)).href)
const desktopLrc = await load('desktopLrcText.ts')
const headDesktopLrc = await load('headDesktopLrcText.ts')
const mobileLrc = await load('mobileLrcText.ts')
const headMobileLrc = await load('headMobileLrcText.ts')
const desktopQrc = await load('desktopQrcLyric.ts')
const headDesktopQrc = await load('headDesktopQrcLyric.ts')
const parseDesktop = (await load('parseDesktop.ts')).parseLyric
const parseMobile = (await load('parseMobile.ts')).parseLyric

// ---------------------------------------------------------------------------
// 夹具（QA 自建）
// ---------------------------------------------------------------------------
const SYNCED_LYRIC = '[ti:源标题]\n[ar:源歌手]\n[al:源专辑]\n[by:上传者]\n[offset:0]\n[00:00.00]第一行\n[00:25.50]第二行\n[00:30.00]第三行\n'
const CRLF_LYRIC = '[ti:x]\r\n[00:01.00]甲\r\n<0,300>乙\r\n[00:02.50]丙\r\n\r\n\r\n'
const PLAIN_LYRIC = '没有时间轴的第一行\n没有时间轴的第二行\n'
const WORD_LYRIC = '[00:01.00]<0,300>逐字甲<300,200>逐字乙\n[00:02.00]<0,100>逐字丙\n'
const TLYRIC_RAW = '[by:翻译]\r\n[00:00.00]第一行翻译\r\n[00:25.50]第二行翻译\r\n[00:30.00]//\r\n'
const TLYRIC_CLEAN = '[00:00.00]第一行翻译\n[00:25.50]第二行翻译'
const ROMA_RAW = '[00:00.00]dai ichi gyou\n[00:25.50]dai ni gyou\n[00:30.00]dai san gyou\n'
const ROMA_CLEAN = ROMA_RAW.trimEnd()
const BASE_CANDIDATE = {
  name: 'Lemon',
  singer: '米津玄師',
  albumName: 'STRAY SHEEP',
  lyric: SYNCED_LYRIC,
  isSynced: true,
}

const extractSegments = text => {
  const match = /\n\n\[awlrc:([^\]]+)]\n$/.exec(text)
  if (!match) return null
  return match[1].split(',').map(part => {
    const index = part.indexOf(':')
    return {
      name: part.slice(0, index),
      value: Buffer.from(part.slice(index + 1), 'base64').toString('utf8'),
    }
  })
}
const segmentNames = text => (extractSegments(text) ?? []).map(item => item.name)
const segmentValue = (text, name) => (extractSegments(text) ?? []).find(item => item.name === name)?.value

// ---------------------------------------------------------------------------
// A2-1 无扩展数据：与 git HEAD 基线逐字节一致
// ---------------------------------------------------------------------------
section('A2-1 无扩展数据时输出与 HEAD 基线逐字节一致')
const noExtCases = [
  ['同步歌词', BASE_CANDIDATE],
  ['CRLF + 源头部 + 词级标签', { ...BASE_CANDIDATE, lyric: CRLF_LYRIC }],
  ['无时间轴纯文本', { ...BASE_CANDIDATE, lyric: PLAIN_LYRIC, isSynced: false }],
  ['空元数据', { name: '', singer: '', albumName: '', lyric: SYNCED_LYRIC, isSynced: true }],
  ['词级标签剔除', { ...BASE_CANDIDATE, lyric: WORD_LYRIC }],
  ['空歌词', { ...BASE_CANDIDATE, lyric: '' }],
]
for (const [label, input] of noExtCases) {
  const desktopNow = desktopLrc.buildLrcText(input)
  const desktopHead = headDesktopLrc.buildLrcText(input)
  ok(`桌面：${label} buildLrcText 与 HEAD 逐字节一致`, desktopNow === desktopHead, JSON.stringify({ now: desktopNow, head: desktopHead }))
  const mobileNow = mobileLrc.buildLrcText(input)
  const mobileHead = headMobileLrc.buildLrcText(input)
  ok(`移动：${label} buildLrcText 与 HEAD 逐字节一致`, mobileNow === mobileHead, JSON.stringify({ now: mobileNow, head: mobileHead }))
}
ok('桌面：buildExtendedLrcText(body) 原样返回', desktopLrc.buildExtendedLrcText(headDesktopLrc.buildLrcText(BASE_CANDIDATE)) === headDesktopLrc.buildLrcText(BASE_CANDIDATE))
ok('桌面：buildExtendedLrcText(body, 空串扩展) 原样返回', desktopLrc.buildExtendedLrcText(headDesktopLrc.buildLrcText(BASE_CANDIDATE), { tlyric: '', rlyric: '' }) === headDesktopLrc.buildLrcText(BASE_CANDIDATE))
ok('移动：buildExtendedLrcText(body) 原样返回', mobileLrc.buildExtendedLrcText(headMobileLrc.buildLrcText(BASE_CANDIDATE)) === headMobileLrc.buildLrcText(BASE_CANDIDATE))
ok('移动：buildLrcText 空 tlyric/rlyric 输出与无扩展一致', mobileLrc.buildLrcText({ ...BASE_CANDIDATE, tlyric: '', rlyric: '' }) === headMobileLrc.buildLrcText(BASE_CANDIDATE))

// 桌面 buildAwlrcLrcText 兼容（逐字旧输出不变）
const wordLyric = '[00:01.00]<0,300>逐字甲<300,200>逐字乙\n[00:02.00]<0,100>逐字丙'
const desktopBody = headDesktopLrc.buildLrcText(BASE_CANDIDATE)
ok('桌面：buildAwlrcLrcText 与 HEAD 基线逐字节一致', desktopQrc.buildAwlrcLrcText(desktopBody, wordLyric) === headDesktopQrc.buildAwlrcLrcText(desktopBody, wordLyric))
ok('桌面：buildAwlrcLrcText 空逐字时仍保留旧输出', desktopQrc.buildAwlrcLrcText(desktopBody, '') === headDesktopQrc.buildAwlrcLrcText(desktopBody, ''))
eq('桌面：buildAwlrcLrcText 段顺序固定 lrc → awlrc', segmentNames(desktopQrc.buildAwlrcLrcText(desktopBody, wordLyric)), ['lrc', 'awlrc'])

// ---------------------------------------------------------------------------
// A2-2 有翻译/罗马音：扩展段存在、base64/顺序/空段
// ---------------------------------------------------------------------------
section('A2-2 扩展段：存在性 / base64 / 顺序 / 空段')
const desktopBase = headDesktopLrc.buildLrcText(BASE_CANDIDATE)
const desktopExtended = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: TLYRIC_RAW, rlyric: ROMA_RAW })
ok('桌面：扩展标签独占一行并以换行结尾', /\n\n\[awlrc:[^\]]+]\n$/.test(desktopExtended))
eq('桌面：段顺序 lrc → tlrc → rlrc', segmentNames(desktopExtended), ['lrc', 'tlrc', 'rlrc'])
eq('桌面：lrc 段 = 正文去尾部空白', segmentValue(desktopExtended, 'lrc'), desktopBase.trimEnd())
eq('桌面：tlrc 段 = 清洗后的翻译', segmentValue(desktopExtended, 'tlrc'), TLYRIC_CLEAN)
eq('桌面：rlrc 段 = 清洗后的罗马音', segmentValue(desktopExtended, 'rlrc'), ROMA_CLEAN)
eq('桌面：扩展文件正文前缀与基线一致', desktopExtended.slice(0, desktopBase.trimEnd().length), desktopBase.trimEnd())
ok('桌面：扩展标签只出现一次', (desktopExtended.match(/\[awlrc:/g) ?? []).length === 1)

const mobileBase = headMobileLrc.buildLrcText(BASE_CANDIDATE)
const mobileExtended = mobileLrc.buildLrcText({ ...BASE_CANDIDATE, tlyric: TLYRIC_RAW, rlyric: ROMA_RAW })
ok('移动：扩展标签独占一行并以换行结尾', /\n\n\[awlrc:[^\]]+]\n$/.test(mobileExtended))
eq('移动：段顺序 lrc → tlrc → rlrc', segmentNames(mobileExtended), ['lrc', 'tlrc', 'rlrc'])
eq('移动：lrc 段 = 正文去尾部空白', segmentValue(mobileExtended, 'lrc'), mobileBase.trimEnd())
eq('移动：tlrc 段 = 清洗后的翻译', segmentValue(mobileExtended, 'tlrc'), TLYRIC_CLEAN)
eq('移动：rlrc 段 = 清洗后的罗马音', segmentValue(mobileExtended, 'rlrc'), ROMA_CLEAN)
eq('移动：扩展文件正文前缀与基线一致', mobileExtended.slice(0, mobileBase.trimEnd().length), mobileBase.trimEnd())
ok('移动：扩展标签只出现一次', (mobileExtended.match(/\[awlrc:/g) ?? []).length === 1)

// 只翻译 / 只罗马音 / 空翻译 / 空罗马音
const desktopOnlyT = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: TLYRIC_RAW })
eq('桌面：只有翻译时只写 lrc + tlrc', segmentNames(desktopOnlyT), ['lrc', 'tlrc'])
const desktopOnlyR = desktopLrc.buildExtendedLrcText(desktopBase, { rlyric: ROMA_RAW })
eq('桌面：只有罗马音时只写 lrc + rlrc', segmentNames(desktopOnlyR), ['lrc', 'rlrc'])
const desktopEmptyExt = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: '[by:x]\n//\n[offset:1]\n', rlyric: '  \n' })
ok('桌面：空扩展数据不写 [awlrc:] 且与基线逐字节一致', desktopEmptyExt === desktopBase)
const mobileOnlyT = mobileLrc.buildLrcText({ ...BASE_CANDIDATE, tlyric: TLYRIC_RAW })
eq('移动：只有翻译时只写 lrc + tlrc', segmentNames(mobileOnlyT), ['lrc', 'tlrc'])
const mobileOnlyR = mobileLrc.buildLrcText({ ...BASE_CANDIDATE, rlyric: ROMA_RAW })
eq('移动：只有罗马音时只写 lrc + rlrc', segmentNames(mobileOnlyR), ['lrc', 'rlrc'])
ok('移动：空扩展数据不写 [awlrc:] 且与基线逐字节一致', mobileLrc.buildLrcText({ ...BASE_CANDIDATE, tlyric: '[by:x]\n//\n', rlyric: '  \n' }) === mobileBase)

// 桌面逐字 + 翻译/罗马音共存顺序
const desktopWordExtended = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: TLYRIC_RAW, rlyric: ROMA_RAW, lxlyric: wordLyric })
eq('桌面：逐字 + 翻译 + 罗马音顺序 lrc → tlrc → rlrc → awlrc', segmentNames(desktopWordExtended), ['lrc', 'tlrc', 'rlrc', 'awlrc'])
eq('桌面：逐字段值正确', segmentValue(desktopWordExtended, 'awlrc'), wordLyric)

// ---------------------------------------------------------------------------
// A2-3 真实 parseLyric 回读 + 跨端交叉回读
// ---------------------------------------------------------------------------
section('A2-3 真实 parseLyric 回读（桌面 / 移动 / 交叉）')
const expectBody = desktopBase.trimEnd()
for (const [label, text] of [
  ['桌面写入', desktopExtended],
  ['移动写入', mobileExtended],
]) {
  const desktopParsed = parseDesktop(text)
  const mobileParsed = parseMobile(text)
  for (const [endLabel, parsed] of [['桌面解析', desktopParsed], ['移动解析', mobileParsed]]) {
    eq(`${label} → ${endLabel}：正文回读`, parsed.lyric, expectBody)
    eq(`${label} → ${endLabel}：tlyric 回读`, parsed.tlyric, TLYRIC_CLEAN)
    eq(`${label} → ${endLabel}：rlyric 回读`, parsed.rlyric, ROMA_CLEAN)
    ok(`${label} → ${endLabel}：正文不残留 [awlrc:]`, !/[[]awlrc:/.test(parsed.lyric))
  }
}
const desktopNoExtParsedByMobile = parseMobile(desktopBase)
eq('无扩展段：移动解析无 tlyric', desktopNoExtParsedByMobile.tlyric, undefined)
eq('无扩展段：移动解析无 rlyric', desktopNoExtParsedByMobile.rlyric, undefined)
eq('无扩展段：移动解析正文为基线正文', desktopNoExtParsedByMobile.lyric, desktopBase.trimEnd())
const mobileNoExtParsedByDesktop = parseDesktop(mobileBase)
eq('无扩展段：桌面解析无 tlyric', mobileNoExtParsedByDesktop.tlyric, undefined)
eq('无扩展段：桌面解析无 rlyric', mobileNoExtParsedByDesktop.rlyric, undefined)

const desktopWordFile = desktopQrc.buildAwlrcLrcText(desktopBody, wordLyric)
const wordParsedByMobile = parseMobile(desktopWordFile)
eq('桌面逐字文件 → 移动解析 lxlyric', wordParsedByMobile.lxlyric, wordLyric)
eq('桌面逐字文件 → 移动解析无 tlyric', wordParsedByMobile.tlyric, undefined)
eq('桌面逐字文件 → 移动解析正文', wordParsedByMobile.lyric, desktopBody.trimEnd())

const desktopBoth = parseDesktop(mobileExtended)
const mobileBoth = parseMobile(desktopExtended)
eq('交叉回读：mobile 写 → desktop 解析 = desktop 写 → mobile 解析（正文）', desktopBoth.lyric, mobileBoth.lyric)
eq('交叉回读：tlyric 一致', desktopBoth.tlyric, mobileBoth.tlyric)
eq('交叉回读：rlyric 一致', desktopBoth.rlyric, mobileBoth.rlyric)

// 时间标签无小数时既有解析行为（残余风险，记录而非判定实现错误）
section('A2-3 残余风险：tlrc 时间标签格式与既有 parseLyric 校验')
const noFractionTrans = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: '[00:00]翻译甲\n[00:25]翻译乙\n' })
const noFractionParsed = parseDesktop(noFractionTrans)
eq('既有行为：tlrc 全部行无小数时间 → verifylrc 拒绝整个段（翻译丢失）', noFractionParsed.tlyric, undefined)
const mixedFraction = desktopLrc.buildExtendedLrcText(desktopBase, { tlyric: '[00:00]翻译甲\n[00:25.50]翻译乙\n' })
eq('既有行为：tlrc 至少一行有小数时间 → 整段可回读', parseDesktop(mixedFraction).tlyric, '[00:00]翻译甲\n[00:25.50]翻译乙')
const twoDigitFraction = mobileLrc.buildLrcText({ ...BASE_CANDIDATE, tlyric: '[00:00.12]甲\n[00:25.50]乙' })
eq('两/三位小数时间标签均可回读', parseDesktop(twoDigitFraction).tlyric, '[00:00.12]甲\n[00:25.50]乙')

// ---------------------------------------------------------------------------
// A3 清洗
// ---------------------------------------------------------------------------
section('A3 sanitizeExtendedLyric 清洗（两端对照）')
const SANITIZE_INPUT = [
  '[ti:标题]',
  '[ar:歌手]',
  '[al:专辑]',
  '[by:上传者]',
  '[offset:123]',
  '[kana:かな]',
  '[language:ja]',
  '[00:01.00]第一行',
  '[00:02]无小数',
  '[00:03.50]//',
  '[00:04.50]   ',
  '没有时间标签',
  '',
  '   ',
  '[00:05.500][00:06.00]双时间标签',
  '[100:00.00]三位分钟',
].join('\r\n')
const desktopSanitized = desktopLrc.sanitizeExtendedLyric(SANITIZE_INPUT)
const mobileSanitized = mobileLrc.sanitizeExtendedLyric(SANITIZE_INPUT)
eq('桌面：只保留时间轴行 + 正文非空 + 保留原时间标签/顺序', desktopSanitized, [
  '[00:01.00]第一行',
  '[00:02]无小数',
  '[00:05.500][00:06.00]双时间标签',
  '[100:00.00]三位分钟',
].join('\n'))
eq('移动：只保留时间轴行 + 正文非空 + 保留原时间标签/顺序', mobileSanitized, [
  '[00:01.00]第一行',
  '[00:02]无小数',
  '[00:05.500][00:06.00]双时间标签',
].join('\n'))
ok('既有差异：三位分钟 [100:00.00] 桌面保留 / 移动丢弃（记录，不影响正常数据）', desktopSanitized.includes('[100:') && !mobileSanitized.includes('[100:'))
eq('桌面：空输入返回空串', desktopLrc.sanitizeExtendedLyric(''), '')
eq('移动：空输入返回空串', mobileLrc.sanitizeExtendedLyric(''), '')
eq('桌面：仅元信息/占位返回空串', desktopLrc.sanitizeExtendedLyric('[ti:x]\n//\n[00:01.00]//\n'), '')
eq('移动：仅元信息/占位返回空串', mobileLrc.sanitizeExtendedLyric('[ti:x]\n//\n[00:01.00]//\n'), '')

// ---------------------------------------------------------------------------
// A4 预览插行
// ---------------------------------------------------------------------------
section('A4 getLyricPreviewEntries 插行 / 上限 / 时间归一（两端对照）')
// 既有差异：桌面预览保留空行（输入以 \n 结尾时会在末尾补一个 '' 主行），移动端过滤空行。
// 本脚本对桌面输出显式断言该尾部空行，并同时断言「去掉尾部空行后两端完全一致」。
const stripTrailingBlank = entries => {
  const copy = entries.slice()
  while (copy.length && copy[copy.length - 1].type === 'main' && copy[copy.length - 1].text === '') copy.pop()
  return copy
}
const cleanMain = '[ti:x]\n[00:01.00]A\n[00:02.50]B\n[00:03.00]C\n'
const cleanT = '[00:01.00]TA\n[00:02.500]TB\n'
const cleanR = '[00:02.50]RB\n[00:09.00]NOT-MATCH\n'
const desktopEntries = desktopLrc.getLyricPreviewEntries(cleanMain, cleanT, cleanR, 30)
const mobileEntries = mobileLrc.getLyricPreviewEntries(cleanMain, cleanT, cleanR, 30)
const expectedCleanEntries = [
  { text: '[00:01.00]A', type: 'main' },
  { text: 'TA', type: 'translation' },
  { text: '[00:02.50]B', type: 'main' },
  { text: 'TB', type: 'translation' },
  { text: 'RB', type: 'roma' },
  { text: '[00:03.00]C', type: 'main' },
]
eq('桌面：主行后插翻译再罗马音、无对应不插（末尾补空行 = 既有行为）', desktopEntries, [...expectedCleanEntries, { text: '', type: 'main' }])
eq('移动：主行后插翻译再罗马音、无对应不插', mobileEntries, expectedCleanEntries)
eq('两端：去掉桌面尾部空行后输出完全一致', stripTrailingBlank(desktopEntries), mobileEntries)
eq('桌面：输入不以 \\n 结尾时不补尾部空行', desktopLrc.getLyricPreviewEntries(cleanMain.trimEnd(), cleanT, cleanR, 30), expectedCleanEntries)

const mainNoTime = '无时间轴主行\n[00:02.00]B\n'
const noTimeTrans = '[00:02.00]TB\n'
const expectedNoTime = [
  { text: '无时间轴主行', type: 'main' },
  { text: '[00:02.00]B', type: 'main' },
  { text: 'TB', type: 'translation' },
]
eq('桌面：主行无时间标签不插（末尾补空行）', desktopLrc.getLyricPreviewEntries(mainNoTime, noTimeTrans, '', 30), [...expectedNoTime, { text: '', type: 'main' }])
eq('移动：主行无时间标签不插', mobileLrc.getLyricPreviewEntries(mainNoTime, noTimeTrans, '', 30), expectedNoTime)

let manyMain = ''
let manyT = ''
for (let i = 1; i <= 16; i++) {
  const mm = String(Math.floor(i / 60)).padStart(2, '0')
  const ss = String(i % 60).padStart(2, '0')
  manyMain += `[${mm}:${ss}.00]line${i}\n`
  manyT += `[${mm}:${ss}.00]t${i}\n`
}
const desktopLimited = desktopLrc.getLyricPreviewEntries(manyMain, manyT, '', 30)
const mobileLimited = mobileLrc.getLyricPreviewEntries(manyMain, manyT, '', 30)
eq('桌面：最多 30 行（含扩展行）', desktopLimited.length, 30)
eq('移动：最多 30 行（含扩展行）', mobileLimited.length, 30)
eq('桌面：第 30 行为翻译行（截断在扩展行）', desktopLimited[29], { text: 't15', type: 'translation' })
eq('移动：第 30 行为翻译行（截断在扩展行）', mobileLimited[29], { text: 't15', type: 'translation' })
eq('桌面：maxLines=0 返回空', desktopLrc.getLyricPreviewEntries(manyMain, manyT, '', 0), [])
eq('移动：maxLines=0 返回空', mobileLrc.getLyricPreviewEntries(manyMain, manyT, '', 0), [])
eq('桌面：maxLines=5 含扩展行', desktopLrc.getLyricPreviewEntries(manyMain, manyT, '', 5).length, 5)
eq('移动：maxLines=5 含扩展行', mobileLrc.getLyricPreviewEntries(manyMain, manyT, '', 5).length, 5)

// 时间归一：主行 .50 / 翻译 .500；主行 .500 / 翻译 .50
const normMain = '[00:02.50]B\n[00:03.500]C\n'
const normT = '[00:02.500]TB\n[00:03.50]TC\n'
const expectedNorm = [
  { text: '[00:02.50]B', type: 'main' },
  { text: 'TB', type: 'translation' },
  { text: '[00:03.500]C', type: 'main' },
  { text: 'TC', type: 'translation' },
]
eq('桌面：.xx 与 .xxx 按毫秒归一（末尾补空行）', desktopLrc.getLyricPreviewEntries(normMain, normT, '', 30), [...expectedNorm, { text: '', type: 'main' }])
eq('移动：.xx 与 .xxx 按毫秒归一', mobileLrc.getLyricPreviewEntries(normMain, normT, '', 30), expectedNorm)

// 允许的既有差异：桌面预览保留 [offset:] 与空行，移动过滤
section('A4 既有差异：offset / 空行（记录）')
const diffMain = '[ti:x]\n[offset:0]\n\n[00:01.00]A\n\n[00:02.00]B\n'
const desktopDiffEntries = desktopLrc.getLyricPreviewEntries(diffMain, '', '', 30)
const mobileDiffEntries = mobileLrc.getLyricPreviewEntries(diffMain, '', '', 30)
eq('桌面：预览保留 [offset:0] 与空行（既有行为，含末尾空行）', desktopDiffEntries, [
  { text: '[offset:0]', type: 'main' },
  { text: '', type: 'main' },
  { text: '[00:01.00]A', type: 'main' },
  { text: '', type: 'main' },
  { text: '[00:02.00]B', type: 'main' },
  { text: '', type: 'main' },
])
eq('移动：预览剔除 [offset:] 与空行（既有行为）', mobileDiffEntries, [
  { text: '[00:01.00]A', type: 'main' },
  { text: '[00:02.00]B', type: 'main' },
])
const sharedMain = '[ti:x]\n[00:01.00]A\n[00:02.00]B\n'
eq('两端：同一干净输入去掉桌面尾部空行后完全一致', stripTrailingBlank(desktopLrc.getLyricPreviewEntries(sharedMain, '[00:01.00]TA\n', '', 30)), mobileLrc.getLyricPreviewEntries(sharedMain, '[00:01.00]TA\n', '', 30))

// 真实 netease 风格夹具：两端一致（去掉 offset，避免命中已知差异）
const realMain = '[ti:打上花火]\n[ar:DAOKO / 米津玄師]\n[00:00.00]打上花火\n[00:12.34]あの日見渡した渚を\n[00:18.90]今も思い出すんだ\n'
const realT = '[00:00.00]升起的烟花\n[00:12.34]那天眺望过的海岸\n[00:18.90]至今仍能想起\n'
const realR = '[00:00.00]uchiage hanabi\n[00:12.34]ano hi miwatashita nagisa wo\n[00:18.90]ima mo omoidasunda\n'
const desktopReal = desktopLrc.getLyricPreviewEntries(realMain, realT, realR, 30)
const mobileReal = mobileLrc.getLyricPreviewEntries(realMain, realT, realR, 30)
eq('两端：真实风格夹具去掉尾部空行后输出一致', stripTrailingBlank(desktopReal), mobileReal)
eq('真实风格夹具：扩展行数量（3 翻译 + 3 罗马音）', desktopReal.filter(entry => entry.type !== 'main').length, 6)
eq('真实风格夹具：移动端同样 6 条扩展行', mobileReal.filter(entry => entry.type !== 'main').length, 6)

// 预览不展示 [awlrc:] 标签行（解析后的 lyric 传入）
eq('桌面：预览不包含扩展标签', desktopLrc.getLyricPreviewEntries(parseDesktop(desktopExtended).lyric, '', '', 30).some(entry => entry.text.includes('[awlrc:')), false)
eq('移动：预览不包含扩展标签', mobileLrc.getLyricPreviewEntries(parseMobile(mobileExtended).lyric, '', '', 30).some(entry => entry.text.includes('[awlrc:')), false)

// ---------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------
console.log(`\nresult: ${passed} passed, ${failed} failed`)
if (failed) console.log(`failures:\n- ${failures.join('\n- ')}`)
try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
process.exit(failed ? 1 : 0)
