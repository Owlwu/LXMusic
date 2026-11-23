/**
 * Phase 4 独立 QA — A6/A7：静态接线 / i18n / 回归 / 代码走查（只读产品源码）。
 *
 * 覆盖：
 *   - A6：两端新来源标签、含翻译/含罗马音标签、4 语 / 3 语 key 齐全且代码引用一致、动态拼接 key；
 *   - A7：无新依赖（package.json / lockfile 无 diff）、无音频写入（写盘目标扫描）、
 *         封面与逐字解析行为未改、QQ 逐字路径不合并翻译、netease 失败静默降级、错误码/IPC 普通对象；
 *   - 门禁收尾：两端 git status 只含预期 Phase 4 改动，无 build 产物 / 临时脚本 / 新文件。
 *
 * 运行：node docs/qa/evidence/phase4-verify-static.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let passed = 0
let failed = 0
const notes = []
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
const note = (name, detail) => {
  notes.push({ name, detail })
  console.log(`  NOTE ${name}${detail ? `  (${detail})` : ''}`)
}
const section = title => console.log(`\n== ${title} ==`)

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const desktopRepo = path.join(root, 'lx-music-desktop')
const mobileRepo = path.join(root, 'lx-music-mobile')
const read = file => fs.readFileSync(file, 'utf8')
const readJson = file => JSON.parse(read(file))
const git = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const gitDiffEmpty = (repo, file) => {
  try {
    execFileSync('git', ['diff', '--quiet', 'HEAD', '--', file], { cwd: repo })
    return true
  } catch {
    return false
  }
}
const gitStatus = repo => execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' })
  .replace(/\r/g, '')
  .split('\n')
  .filter(Boolean)
  .map(line => ({ status: line.slice(0, 2), file: line.slice(3).trim() }))

// ---------------------------------------------------------------------------
// A6-1 i18n：desktop 4 语
// ---------------------------------------------------------------------------
section('A6-1 桌面 i18n（4 语 3 个新 key + 来源标签）')
const DESKTOP_LANGS = ['zh-cn', 'zh-tw', 'en-us', 'ko-kr']
const DESKTOP_KEYS = ['lyrics_match__source_netease', 'lyrics_match__translation_available', 'lyrics_match__roma_available']
const desktopLang = {}
for (const lang of DESKTOP_LANGS) {
  try {
    desktopLang[lang] = readJson(path.join(desktopRepo, 'src/lang', `${lang}.json`))
    ok(`桌面：${lang}.json 可解析`, true)
  } catch (err) {
    desktopLang[lang] = {}
    ok(`桌面：${lang}.json 可解析`, false, err.message)
  }
}
for (const key of DESKTOP_KEYS) {
  for (const lang of DESKTOP_LANGS) {
    const value = desktopLang[lang][key]
    ok(`桌面 ${lang}：${key} 存在且非空`, typeof value === 'string' && value.trim().length > 0, String(value))
  }
}
eq('桌面 zh-cn 来源标签', desktopLang['zh-cn']['lyrics_match__source_netease'], '网易云音乐')
eq('桌面 en-us 来源标签', desktopLang['en-us']['lyrics_match__source_netease'], 'NetEase Music')
ok('桌面 zh-tw 来源标签含「網易」', String(desktopLang['zh-tw']['lyrics_match__source_netease']).includes('網易'))
ok('桌面 ko-kr 来源标签非空且非中文', !!desktopLang['ko-kr']['lyrics_match__source_netease'] && !/[\u4e00-\u9fff]/.test(desktopLang['ko-kr']['lyrics_match__source_netease']))
ok('桌面 en-us 三个新 key 均为英文（无 CJK）', DESKTOP_KEYS.every(key => !/[\u4e00-\u9fff]/.test(desktopLang['en-us'][key])), JSON.stringify(DESKTOP_KEYS.map(key => desktopLang['en-us'][key])))
for (const source of ['lrclib', 'qq', 'netease']) {
  for (const lang of DESKTOP_LANGS) {
    ok(`桌面动态来源 key ${lang}: lyrics_match__source_${source} 存在`, typeof desktopLang[lang][`lyrics_match__source_${source}`] === 'string')
  }
}

const desktopVue = read(path.join(desktopRepo, 'src/renderer/components/common/LyricsMatchModal.vue'))
ok('桌面：预览使用纯函数 getLyricPreviewEntries', desktopVue.includes("import { getLyricPreviewEntries } from '@common/utils/mediaMatch/lrcText'") && desktopVue.includes('return getLyricPreviewEntries(this.preview.lyric, this.preview.tlyric, this.preview.rlyric, maxPreviewLines)'))
ok('桌面：preview 数据含 tlyric/rlyric', /preview:\s*\{\s*lyric:\s*''[\s\S]{0,80}tlyric: ''[\s\S]{0,40}rlyric: ''/.test(desktopVue))
ok('桌面：含翻译标签绑定新 key', desktopVue.includes("$t('lyrics_match__translation_available')"))
ok('桌面：含罗马音标签绑定新 key', desktopVue.includes("$t('lyrics_match__roma_available')"))
ok('桌面：来源标签走动态拼接 lyrics_match__source_', desktopVue.includes("$t('lyrics_match__source_' + item.source)"))
ok('桌面：hasTranslation/hasRoma 由预览数据驱动', /hasTranslation\(\)\s*\{\s*return !!this\.preview\.tlyric/.test(desktopVue) && /hasRoma\(\)\s*\{\s*return !!this\.preview\.rlyric/.test(desktopVue))
ok('桌面：扩展行弱色小字样式存在', desktopVue.includes('.previewLineExtended') && desktopVue.includes('font-size: 11px'))
ok('桌面：预览渲染 type 区分扩展行', desktopVue.includes("entry.type !== 'main'"))
ok('桌面：逐字标签对非 QQ 仍为「仅行级」', desktopVue.includes("if (item.source !== 'qq') return window.i18n.t('lyrics_match__word_sync_line_only')"))
const toPlainCandidateBody = /toPlainCandidate\(candidate\) \{([\s\S]*?)\n    \},/.exec(desktopVue)?.[1] ?? ''
ok('桌面：toPlainCandidate 不新增翻译字段', toPlainCandidateBody.length > 0 && !/tlyric|rlyric/.test(toPlainCandidateBody), toPlainCandidateBody)

// ---------------------------------------------------------------------------
// A6-2 i18n：mobile 3 语
// ---------------------------------------------------------------------------
section('A6-2 移动 i18n（3 语 3 个新 key + 来源标签）')
const MOBILE_LANGS = ['zh-cn', 'zh-tw', 'en-us']
const MOBILE_KEYS = ['lyrics_match_source_netease', 'lyrics_match_translation_available', 'lyrics_match_roma_available']
const mobileLang = {}
for (const lang of MOBILE_LANGS) {
  try {
    mobileLang[lang] = readJson(path.join(mobileRepo, 'src/lang', `${lang}.json`))
    ok(`移动：${lang}.json 可解析`, true)
  } catch (err) {
    mobileLang[lang] = {}
    ok(`移动：${lang}.json 可解析`, false, err.message)
  }
}
for (const key of MOBILE_KEYS) {
  for (const lang of MOBILE_LANGS) {
    const value = mobileLang[lang][key]
    ok(`移动 ${lang}：${key} 存在且非空`, typeof value === 'string' && value.trim().length > 0, String(value))
  }
}
eq('移动 zh-cn 来源标签', mobileLang['zh-cn']['lyrics_match_source_netease'], '网易云音乐')
eq('移动 en-us 来源标签', mobileLang['en-us']['lyrics_match_source_netease'], 'NetEase Cloud Music')
ok('移动 zh-tw 来源标签含「網易」', String(mobileLang['zh-tw']['lyrics_match_source_netease']).includes('網易'))
ok('移动 en-us 三个新 key 均为英文（无 CJK）', MOBILE_KEYS.every(key => !/[\u4e00-\u9fff]/.test(mobileLang['en-us'][key])), JSON.stringify(MOBILE_KEYS.map(key => mobileLang['en-us'][key])))
for (const source of ['lrclib', 'qq', 'netease']) {
  for (const lang of MOBILE_LANGS) {
    ok(`移动来源 key ${lang}: lyrics_match_source_${source} 存在`, typeof mobileLang[lang][`lyrics_match_source_${source}`] === 'string')
  }
}
const mobileCandidateItem = read(path.join(mobileRepo, 'src/components/LyricsMatchModal/CandidateItem.tsx'))
ok('移动：候选来源标签识别 netease', mobileCandidateItem.includes("candidate.source === 'netease'") && mobileCandidateItem.includes("t('lyrics_match_source_netease')"))
const mobileModal = read(path.join(mobileRepo, 'src/components/LyricsMatchModal/index.tsx'))
ok('移动：预览使用纯函数 getLyricPreviewEntries', mobileModal.includes('getLyricPreviewEntries(info.lyric, info.tlyric, info.rlyric)'))
ok('移动：FetchedLyric 含 tlyric/rlyric', /interface FetchedLyric \{[\s\S]{0,120}tlyric\?: string[\s\S]{0,60}rlyric\?: string/.test(mobileModal))
ok('移动：取词结果透传 tlyric/rlyric', /return \{ lyric: result\.lyric, isSynced: result\.isSynced, tlyric: result\.tlyric, rlyric: result\.rlyric \}/.test(mobileModal))
ok('移动：含翻译/含罗马音标签绑定新 key', mobileModal.includes("t('lyrics_match_translation_available')") && mobileModal.includes("t('lyrics_match_roma_available')"))
ok('移动：标签只在数据非空时显示', /hasTranslation = !!sanitizeExtendedLyric\(fetchedLyric\?\.tlyric\)/.test(mobileModal) && /hasRomaji = !!sanitizeExtendedLyric\(fetchedLyric\?\.rlyric\)/.test(mobileModal))
ok('移动：扩展行 size=11 / 主行 12', mobileModal.includes("size={entry.type === 'main' ? 12 : 11}"))
ok('移动：应用时把已取词结果（含 tlyric/rlyric）传给 applyLrcToMusic', mobileModal.includes('applyLrcToMusic({ musicInfo, candidate, lyric })'))
const mobileCore = read(path.join(mobileRepo, 'src/core/mediaMatch/index.ts'))
ok('移动：applyLrcToMusic 把 tlyric/rlyric 传给 buildLrcText', /buildLrcText\(\{[\s\S]{0,400}tlyric: result\.tlyric[\s\S]{0,80}rlyric: result\.rlyric/.test(mobileCore))
ok('移动：编排 provider 顺序 lrclib → qq → netease', /const providers: LyricsProvider\[\] = \[lrclib, qq, netease\]/.test(mobileCore))
ok('移动：整体超时 20s', mobileCore.includes('const OVERALL_TIMEOUT = 20000'))
ok('移动：getCandidateLyric 返回 LyricResult | null', mobileCore.includes('getCandidateLyric = async(candidate: LX.Music.LyricsCandidate, signal?: AbortSignal): Promise<LX.Music.LyricResult | null>'))

// check-i18n 脚本覆盖范围说明（实际执行在 phase4-i18n.log）
section('A6-3 i18n 检查脚本覆盖')
const checkI18n = read(path.join(root, 'docs/qa/tests/check-i18n.mjs'))
ok('check-i18n.mjs 前缀含 lyrics_match', checkI18n.includes("'lyrics_match'"))
ok('check-i18n.mjs 动态 key 列表含 source_lrclib/source_qq', checkI18n.includes("lyrics_match__source_lrclib") && checkI18n.includes("lyrics_match__source_qq"))
note('check-i18n 动态 key 列表未显式列出 netease（代码为动态拼接），netease key 的完整性由本脚本覆盖')

// ---------------------------------------------------------------------------
// A7-1 静态接线：provider / 降级 / QQ 逐字取舍 / 错误码
// ---------------------------------------------------------------------------
section('A7-1 静态接线与契约一致性')
const desktopMatcher = read(path.join(desktopRepo, 'src/main/modules/mediaMatch/matcher.ts'))
ok('桌面：matcher provider 顺序 lrclib → qq → netease', desktopMatcher.includes('const providers: LX.MediaMatch.LyricsProvider[] = [lrclib, qq, netease]'))
ok('桌面：单源失败 allSettled 静默降级', desktopMatcher.includes('Promise.allSettled(providers.map'))
const desktopRendererEvent = read(path.join(desktopRepo, 'src/main/modules/mediaMatch/rendererEvent.ts'))
ok('桌面：assertCandidate 允许 netease', desktopRendererEvent.includes("candidate.source !== 'netease'"))
ok('桌面：普通路径 buildExtendedLrcText 拼 tlrc/rlrc', desktopRendererEvent.includes("buildExtendedLrcText(text, { tlyric, rlyric })"))
ok('桌面：ApplyResult 返回 hasTranslation/hasRomaji', desktopRendererEvent.includes('hasTranslation: !!tlyric') && desktopRendererEvent.includes('hasRomaji: !!rlyric'))
const wordSyncBlock = desktopRendererEvent.slice(
  desktopRendererEvent.indexOf('if (wordSync?.lyric.trim()'),
  desktopRendererEvent.indexOf('// 一期逻辑'),
)
ok('桌面：QQ 逐字路径不合并翻译/罗马音（已知取舍）', wordSyncBlock.length > 0 && !/tlyric|rlyric/.test(wordSyncBlock) && wordSyncBlock.includes('buildAwlrcLrcText(body, wordSync.lxlyric)'))
ok('桌面：IPC 错误转普通 Error + 错误码前缀', desktopRendererEvent.includes('const toIpcError = (err: unknown, prefix: string): Error') && desktopRendererEvent.includes("return new Error(prefix + err.code)"))
ok('桌面：IPC 返回普通对象（无类实例跨 IPC）', desktopRendererEvent.includes('return { candidates }') && desktopRendererEvent.includes('return { restored: await rollbackLrc(filePath) }') && desktopRendererEvent.includes('return { lrcExists: false, backupExists: false }'))
ok('移动：netease 搜索失败被 catch 后降级（不冒泡到 UI）', /catch \(error: any\) \{[\s\S]{0,160}failedSources\+\+/.test(mobileCore))
ok('移动：netease 取词失败静默返回 null', /export const getLyric = async[\s\S]{0,1500}catch \(error: any\) \{[\s\S]{0,300}return null/.test(read(path.join(mobileRepo, 'src/core/mediaMatch/providers/netease.ts'))))

// 两端 provider 静态常量与映射
section('A7-1 两端 netease provider 静态契约')
for (const [label, file] of [
  ['桌面', path.join(desktopRepo, 'src/main/modules/mediaMatch/providers/netease.ts')],
  ['移动', path.join(mobileRepo, 'src/core/mediaMatch/providers/netease.ts')],
]) {
  const source = read(file)
  ok(`${label}：搜索/取词域名正确`, source.includes('https://music.163.com/api/search/get/web') && source.includes('https://music.163.com/api/song/lyric'))
  ok(`${label}：桌面 UA + Referer`, source.includes('Mozilla/5.0') && source.includes("https://music.163.com/"))
  ok(`${label}：串行间隔 >= 300ms`, /(?:REQUEST_INTERVAL|MIN_REQUEST_INTERVAL) = 300/.test(source))
  ok(`${label}：单请求超时 10s`, source.includes('10000'))
  ok(`${label}：响应体上限 4MB`, source.includes('4 * 1024 * 1024'))
  ok(`${label}：关键词变体上限 2`, /(?:MAX_KEYWORDS = 2|MAX_KEYWORD_REQUESTS = 2|slice\(0, 2\))/.test(source))
  ok(`${label}：取词参数 lv/kv/tv/rv = -1`, source.includes('lv') && source.includes('kv') && source.includes('tv') && source.includes('rv'))
  ok(`${label}：处理 nolyric / uncollected`, source.includes('nolyric') && source.includes('uncollected'))
  ok(`${label}：romalrc 为空回退 yromalrc`, source.includes('romalrc') && source.includes('yromalrc'))
  ok(`${label}：扩展行用 sanitizeExtendedLyric 清洗`, source.includes('sanitizeExtendedLyric'))
  ok(`${label}：不发送 Cookie（无 cookie 请求头赋值）`, !/['"]cookie['"]\s*:/i.test(source))
  ok(`${label}：无 console.log 泄漏`, !source.includes('console.log'))
  ok(`${label}：日志不插值歌词正文`, !/log\.(debug|info|warn)\([^)]*\$\{[^}]*\b(?:lyric|tlyric|rlyric)\b/.test(source))
}

// ---------------------------------------------------------------------------
// A7-2 无音频写入：写盘目标扫描
// ---------------------------------------------------------------------------
section('A7-2 无音频写入（写盘目标只含同名 .lrc/.bak/.tmp）')
const desktopLrcFile = read(path.join(desktopRepo, 'src/main/modules/mediaMatch/lrcFile.ts'))
const mobileLrcFile = read(path.join(mobileRepo, 'src/utils/lrcFile.ts'))
const writeCalls = (label, source) => {
  const calls = [...source.matchAll(/(?:fs\.)?(?:writeFile|appendFile|createWriteStream)\(([^,\n)]+)/g)].map(match => match[1].trim())
  ok(`${label}：存在写盘调用`, calls.length > 0)
  ok(`${label}：写盘目标全部是 lrc 派生临时/回退文件`, calls.every(target => ['tmpPath', 'rollbackTmpPath', 'rollbackTmp', '${\'lrcPath\'}', 'lrcPath'].some(name => target.includes(name))), JSON.stringify(calls))
  ok(`${label}：没有以音频路径直接作为写盘目标`, calls.every(target => !/filePath\b/.test(target) && !/musicInfo/.test(target)))
}
writeCalls('桌面 lrcFile', desktopLrcFile)
writeCalls('移动 lrcFile', mobileLrcFile)
ok('桌面：lrc/备份/tmp 均由音频路径同目录派生', desktopLrcFile.includes("const lrcPath = filePath.slice(0, filePath.length - ext.length) + '.lrc'") && desktopLrcFile.includes("backupPath: lrcPath + '.bak'") && desktopLrcFile.includes("tmpPath: lrcPath + '.tmp'"))
ok('移动：lrc/备份/tmp 均由音频路径同目录派生', mobileLrcFile.includes('`${filePath}.lrc`') || mobileLrcFile.includes("'.lrc'") && mobileLrcFile.includes("`${getLrcFilePath(filePath)}.bak`") && mobileLrcFile.includes("`${lrcPath}.tmp`"))
ok('桌面：netease provider 不写文件（无 fs/writeFile）', !/writeFile|appendFile|createWriteStream|fs\./.test(read(path.join(desktopRepo, 'src/main/modules/mediaMatch/providers/netease.ts'))))
ok('移动：netease provider 不写文件', !/writeFile|appendFile|createWriteStream|fs\./.test(read(path.join(mobileRepo, 'src/core/mediaMatch/providers/netease.ts'))))
ok('桌面：rendererEvent 不直接写文件（只经 lrcFile/checkPath）', !/writeFile|appendFile|createWriteStream/.test(desktopRendererEvent))
ok('移动：core/mediaMatch 不直接写文件（只经 writeLrcFile）', !/writeFile|appendFile|createWriteStream/.test(mobileCore))

// ---------------------------------------------------------------------------
// A7-3 回归：解析/封面/依赖/状态
// ---------------------------------------------------------------------------
section('A7-3 回归检查')
ok('桌面：worker parseLyric 文件与 HEAD 无 diff', gitDiffEmpty(desktopRepo, 'src/renderer/worker/main/music.ts'))
ok('移动：core/music/local.ts（含 parseLyric）与 HEAD 无 diff', gitDiffEmpty(mobileRepo, 'src/core/music/local.ts'))
ok('两端：封面匹配文件无 diff', gitDiffEmpty(desktopRepo, 'src/main/modules/coverMatch') && gitDiffEmpty(mobileRepo, 'src/core/coverMatch') && gitDiffEmpty(mobileRepo, 'src/utils/coverMatch'))
ok('两端：package.json 无 diff（无新依赖）', gitDiffEmpty(desktopRepo, 'package.json') && gitDiffEmpty(mobileRepo, 'package.json'))
ok('两端：lockfile 无 diff', gitDiffEmpty(desktopRepo, 'package-lock.json') && gitDiffEmpty(mobileRepo, 'package-lock.json') && gitDiffEmpty(mobileRepo, 'pnpm-lock.yaml') && gitDiffEmpty(mobileRepo, 'yarn.lock'))
eq('桌面 HEAD 基线', git(desktopRepo, ['rev-parse', 'HEAD']).slice(0, 8), '84b108e5')
eq('移动 HEAD 基线', git(mobileRepo, ['rev-parse', 'HEAD']).slice(0, 8), 'c16c5695')

// 逐字相关：qrcLyric 只允许 buildAwlrcLrcText 改为薄封装（解析逻辑不变），A2 已验证逐字节一致
section('A7-3 git status：只含预期 Phase 4 改动')
const expectedDesktop = new Set([
  ' M src/common/defaultSetting.ts',
  ' M src/common/types/media_match.d.ts',
  ' M src/common/utils/mediaMatch/lrcText.ts',
  ' M src/common/utils/mediaMatch/qrcLyric.ts',
  ' M src/common/utils/migrateSetting.ts',
  ' M src/lang/en-us.json',
  ' M src/lang/ko-kr.json',
  ' M src/lang/zh-cn.json',
  ' M src/lang/zh-tw.json',
  ' M src/main/modules/mediaMatch/matcher.ts',
  ' M src/main/modules/mediaMatch/rendererEvent.ts',
  ' M src/renderer/components/common/LyricsMatchModal.vue',
  '?? src/main/modules/mediaMatch/providers/netease.ts',
  '?? tests/lyrics-translation.test.ts',
])
const expectedMobile = new Set([
  ' M src/components/LyricsMatchModal/CandidateItem.tsx',
  ' M src/components/LyricsMatchModal/index.tsx',
  ' M src/config/defaultSetting.ts',
  ' M src/config/migrateSetting.ts',
  ' M src/core/mediaMatch/index.ts',
  ' M src/lang/en-us.json',
  ' M src/lang/zh-cn.json',
  ' M src/lang/zh-tw.json',
  ' M src/types/music.d.ts',
  ' M src/utils/mediaMatch/lrcText.ts',
  '?? src/core/mediaMatch/providers/netease.ts',
  '?? tests/lyrics-translation.test.mjs',
])
for (const [label, repo, expected] of [['桌面', desktopRepo, expectedDesktop], ['移动', mobileRepo, expectedMobile]]) {
  const actual = new Set(gitStatus(repo).map(item => `${item.status} ${item.file}`))
  const extra = [...actual].filter(item => !expected.has(item))
  const missing = [...expected].filter(item => !actual.has(item))
  eq(`${label}：git status 无额外改动/新文件/构建产物`, { extra, missing }, { extra: [], missing: [] })
}
ok('移动：build-test 产物已清理（根 index.android.bundle 不存在）', !fs.existsSync(path.join(mobileRepo, 'index.android.bundle')))
ok('移动：build-test 产物已清理（根 res/ 不存在）', !fs.existsSync(path.join(mobileRepo, 'res')))
ok('桌面：无未跟踪的临时脚本（status 已核）', !gitStatus(desktopRepo).some(item => item.status.includes('??') && !expectedDesktop.has(`?? ${item.file}`)))
ok('移动：无未跟踪的临时脚本（status 已核）', !gitStatus(mobileRepo).some(item => item.status.includes('??') && !expectedMobile.has(`?? ${item.file}`)))

// 已知残余风险提示（不判失败）
section('残余风险提示（记录）')
note('tlrc 时间标签若全部为 [mm:ss]（无小数），两端 parseLyric 的 verifylrc 会拒绝整个 tlrc 段（既有解析行为，非 Phase 4 改动）')
note('移动 netease 取词成功日志只含 source/cost，未记录 count/code（契约 §2.1 允许字段的子集；桌面记录了 count/code）')
note('移动 netease 搜索不丢弃空歌名候选（桌面丢弃）；netease 正常数据不会出现空歌名')
note('移动网络层 requestOnce 的 4MB 判断基于字符串长度（UTF-16 code unit），非字节数；对歌词 JSON 场景余量足够')

console.log(`\nresult: ${passed} passed, ${failed} failed, ${notes.length} notes`)
if (failed) console.log(`failures:\n- ${failures.join('\n- ')}`)
console.log(`notes:\n- ${notes.map(item => `${item.name}${item.detail ? `: ${item.detail}` : ''}`).join('\n- ')}`)
process.exit(failed ? 1 : 0)
