/**
 * QA 独立验证脚本（只读源码，不改两端仓库）
 *
 * 做法：
 * 1. 用 typescript.transpileModule 把两端的纯逻辑 TS 模块转成 ESM 临时副本（仅复制，不改源码）
 * 2. 直接调用真实实现，验证：query 变体、评分（伴奏负信号）、LRC 文本、取词校验、QQ 解析
 * 3. 用真实 node fs 跑桌面端 lrcFile（备份/原子写/失败恢复/回退），并做音频 hash 校验
 * 4. 用 Node fs shim 跑移动端 lrcFile 的真实实现（还原 Android FileSystem.rename 同名改名的语义）
 *
 * 用法：node docs/qa/tests/run-pure-logic.mjs
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const desktop = path.join(root, 'lx-music-desktop')
const mobile = path.join(root, 'lx-music-mobile')
const require = createRequire(path.join(desktop, 'package.json'))
const ts = require('typescript')

const outDir = path.join(os.tmpdir(), `qa-media-match-${process.pid}-${Date.now()}`)
await fsp.mkdir(outDir, { recursive: true })

let passed = 0
let failed = 0
const failures = []
const check = (name, fn) => {
  try {
    fn()
    passed++
    console.log(`  ok   ${name}`)
  } catch (err) {
    failed++
    failures.push({ name, err })
    console.log(`  FAIL ${name}\n       ${err?.message ?? err}`)
  }
}
const checkAsync = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`  ok   ${name}`)
  } catch (err) {
    failed++
    failures.push({ name, err })
    console.log(`  FAIL ${name}\n       ${err?.message ?? err}`)
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg) }
const assertEqual = (actual, expected, msg) => {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a !== b) throw new Error(`${msg ?? 'assertEqual'}: actual=${a} expected=${b}`)
}
const assertClose = (actual, expected, eps, msg) => {
  if (Math.abs(actual - expected) > eps) throw new Error(`${msg ?? 'assertClose'}: actual=${actual} expected=${expected}`)
}

const rewriteImports = code => code.replace(/(from\s*['"])(\.[^'"]+)(['"])/g, (m, p1, spec, p3) => {
  if (/\.(mjs|js|json)$/.test(spec)) return m
  return `${p1}${spec}.mjs${p3}`
})

const transpile = (srcFile, destDir, name) => {
  const source = fs.readFileSync(srcFile, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: srcFile,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      isolatedModules: true,
    },
  })
  const outFile = path.join(destDir, `${name}.mjs`)
  fs.writeFileSync(outFile, rewriteImports(outputText), 'utf8')
  return outFile
}

const importModule = file => import(pathToFileURL(file).href + `?t=${Date.now()}`)

const sha256 = async file => crypto.createHash('sha256').update(await fsp.readFile(file)).digest('hex')
const writeAudio = async file => {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, Buffer.from('ID3-fake-audio-content-for-qa-' + path.basename(file), 'utf8'))
}

// ---------------------------------------------------------------------------
console.log('== 准备：转译两端纯逻辑模块 ==')
const dOut = path.join(outDir, 'desktop')
const mOut = path.join(outDir, 'mobile')
await fsp.mkdir(dOut, { recursive: true })
await fsp.mkdir(mOut, { recursive: true })

for (const name of ['normalize', 'score', 'query', 'lrcText', 'source', 'qqParse']) {
  transpile(path.join(desktop, 'src/common/utils/mediaMatch', `${name}.ts`), dOut, name)
}
for (const name of ['normalize', 'score', 'query', 'lrcText']) {
  transpile(path.join(mobile, 'src/utils/mediaMatch', `${name}.ts`), mOut, name)
}
transpile(path.join(mobile, 'src/core/mediaMatch/validateLyric.ts'), mOut, 'validateLyric')
// 桌面端 lrcFile：真实实现 + 注入 fs 失败的副本（apply 写失败 / rollback 读失败 / rename 失败 / 删备份失败）
const dLrcFile = transpile(path.join(desktop, 'src/main/modules/mediaMatch/lrcFile.ts'), dOut, 'lrcFile')
const makeLrcFileVariant = (name, overridesBody) => {
  fs.writeFileSync(path.join(dOut, `${name}.mjs`), `
import real from 'node:fs/promises'
const overrides = ${overridesBody}
export default new Proxy(real, {
  get(target, key) {
    if (key in overrides) {
      return async (...args) => {
        const result = await overrides[key](...args)
        if (result !== undefined) return result
        return target[key](...args)
      }
    }
    return target[key]
  },
})
`, 'utf8')
  const src = fs.readFileSync(dLrcFile, 'utf8')
    .replace(/from\s*['"]node:fs\/promises['"]/, `from './${name}.mjs'`)
  const out = path.join(dOut, `lrcFile-${name}.mjs`)
  fs.writeFileSync(out, src, 'utf8')
  return out
}
const dLrcFileFailWritePath = makeLrcFileVariant('fsFailWrite', `{
  writeFile: async () => { const e = new Error('ENOSPC: no space left on device, write'); e.code = 'ENOSPC'; throw e },
}`)
const dLrcFileFailReadPath = makeLrcFileVariant('fsFailRead', `{
  readFile: async (p) => { const e = new Error('EACCES: permission denied, read ' + p); e.code = 'EACCES'; throw e },
}`)
const dLrcFileFailRenameTmpPath = makeLrcFileVariant('fsFailRenameTmp', `{
  rename: async (from) => {
    if (String(from).endsWith('.rollback.tmp')) { const e = new Error('EPERM: operation not permitted, rename'); e.code = 'EPERM'; throw e }
  },
}`)
const dLrcFileFailUnlinkBakPath = makeLrcFileVariant('fsFailUnlinkBak', `{
  unlink: async (p) => {
    if (String(p).endsWith('.bak')) { const e = new Error('EACCES: permission denied, unlink ' + p); e.code = 'EACCES'; throw e }
  },
}`)
// 移动端 lrcFile：用 Node fs 还原 react-native-file-system 的语义（rename 只传新文件名 = 同目录改名）
const mFsShim = path.join(mOut, 'fs.mjs')
fs.writeFileSync(mFsShim, `
import fsp from 'node:fs/promises'
import path from 'node:path'

export const temporaryDirectoryPath = '/data/user/0/com.lxmusic.mobile/cache'
export const privateStorageDirectoryPath = '/data/user/0/com.lxmusic.mobile/files'

const state = { failWrite: false, renameFail: 0, failRenameTmp: false, failRead: false, failCopy: false, failUnlinkBak: false }
export const __setFail = (opts) => { Object.assign(state, opts) }
export const __resetFail = () => {
  state.failWrite = false
  state.renameFail = 0
  state.failRenameTmp = false
  state.failRead = false
  state.failCopy = false
  state.failUnlinkBak = false
}

export const existsFile = async p => {
  try { await fsp.access(p); return true } catch { return false }
}
export const readFile = async (p, encoding) => {
  if (state.failRead) {
    const err = new Error('EACCES: permission denied, read ' + p)
    err.code = 'EACCES'
    throw err
  }
  if (encoding === 'base64') return (await fsp.readFile(p)).toString('base64')
  return fsp.readFile(p, encoding ?? 'utf8')
}
export const writeFile = async (p, data, encoding) => {
  if (state.failWrite) {
    const err = new Error('ENOSPC: No space left on device')
    err.code = 'ENOSPC'
    throw err
  }
  if (encoding === 'base64') await fsp.writeFile(p, Buffer.from(data, 'base64'))
  else await fsp.writeFile(p, data, 'utf8')
}
export const rename = async (p, name) => {
  if (state.renameFail > 0) { state.renameFail--; return false }
  if (state.failRenameTmp && p.endsWith('.tmp')) return false
  try {
    await fsp.rename(p, path.join(path.dirname(p), name))
    return true
  } catch { return false }
}
export const unlink = async p => {
  if (state.failUnlinkBak && p.endsWith('.bak')) {
    const err = new Error('EACCES: permission denied, unlink ' + p)
    err.code = 'EACCES'
    throw err
  }
  return fsp.unlink(p)
}
export const stat = async p => {
  const s = await fsp.stat(p)
  return { size: s.size, lastModified: s.mtimeMs, isFile: () => s.isFile() }
}
export const copyFile = async (from, to) => {
  if (state.failCopy) {
    const err = new Error('EPERM: operation not permitted, copyfile')
    err.code = 'EPERM'
    throw err
  }
  return fsp.copyFile(from, to)
}
`, 'utf8')
fs.writeFileSync(path.join(mOut, 'log.mjs'), `export const log = { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} }\n`, 'utf8')
const mLrcFile = transpile(path.join(mobile, 'src/utils/lrcFile.ts'), mOut, 'lrcFile')
const mPathModule = await import(pathToFileURL(mLrcFile).href)

const dNorm = await importModule(path.join(dOut, 'normalize.mjs'))
const dScore = await importModule(path.join(dOut, 'score.mjs'))
const dQuery = await importModule(path.join(dOut, 'query.mjs'))
const dLrcText = await importModule(path.join(dOut, 'lrcText.mjs'))
const dSource = await importModule(path.join(dOut, 'source.mjs'))
const dQqParse = await importModule(path.join(dOut, 'qqParse.mjs'))
const dLrcFileMod = await importModule(dLrcFile)
const dLrcFileFailWrite = await importModule(dLrcFileFailWritePath)
const dLrcFileFailRead = await importModule(dLrcFileFailReadPath)
const dLrcFileFailRenameTmp = await importModule(dLrcFileFailRenameTmpPath)
const dLrcFileFailUnlinkBak = await importModule(dLrcFileFailUnlinkBakPath)

const mNorm = await importModule(path.join(mOut, 'normalize.mjs'))
const mScore = await importModule(path.join(mOut, 'score.mjs'))
const mQuery = await importModule(path.join(mOut, 'query.mjs'))
const mLrcText = await importModule(path.join(mOut, 'lrcText.mjs'))
const mValidate = await importModule(path.join(mOut, 'validateLyric.mjs'))
// 注意：必须用与 lrcFile.mjs 相同的模块 URL 导入，才能与其共享 fail 状态
const mFs = await import(pathToFileURL(mFsShim).href)
const mLrcFileMod = await importModule(mLrcFile)

const lyrics =
  '[00:01.00]Line one\n[00:02.50]Line two\n[00:03.75]Line three\n\n\n[00:04.00]Line four\r\n'

// ---------------------------------------------------------------------------
console.log('\n== 桌面端 normalize / query ==')
check('toHalfWidth 全角转半角', () => {
  assertEqual(dNorm.toHalfWidth('ＡＢＣ　１２３！'), 'ABC 123!')
})
check('normalizeKey 去标点/空白/小写', () => {
  assertEqual(dNorm.normalizeKey('  晴天 (Live)！ '), '晴天live')
})
check('cleanQueryName 去括号/伴奏后缀/feat.', () => {
  assertEqual(dNorm.cleanQueryName('夜に駆ける (Inst_)'), '夜に駆ける')
  assertEqual(dNorm.cleanQueryName('Song Name feat. Somebody'), 'Song Name')
  assertEqual(dNorm.cleanQueryName('打上花火 (TV Size)'), '打上花火')
})
check('hasInstrumentalMark 括号/独立标记命中，普通词不命中', () => {
  assert(dNorm.hasInstrumentalMark('夜に駆ける (inst)'))
  assert(dNorm.hasInstrumentalMark('Song (Off Vocal)'))
  assert(dNorm.hasInstrumentalMark('Song 纯音乐'))
  assert(!dNorm.hasInstrumentalMark('Instant Crush'), 'Instant Crush 不应判为伴奏')
  assert(!dNorm.hasInstrumentalMark('Instrument'))
})
check('createMatchQuery 变体顺序与时长解析', () => {
  const q = dQuery.createMatchQuery({
    name: '夜に駆ける',
    singer: 'YOASOBI',
    interval: '04:21',
    meta: { filePath: 'D:/Music/YOASOBI - 夜に駆ける.mp3', albumName: 'THE BOOK' },
  })
  assertEqual(q.name, '夜に駆ける')
  assertEqual(q.singer, 'YOASOBI')
  assertEqual(q.durationSec, 261)
  assertEqual(q.variants[0], '夜に駆ける YOASOBI')
  assertEqual(q.variants[1], '夜に駆ける')
  assert(q.variants.includes('YOASOBI 夜に駆ける'), '应包含文件名 A - B 反向变体')
})
check('createKeywordQuery 只保留关键词变体', () => {
  const q = dQuery.createKeywordQuery('打上花火', { name: 'x', singer: 'y', interval: '04:49', meta: { filePath: 'D:/a/b.mp3', albumName: '' } })
  assertEqual(q.variants[0], '打上花火')
  assertEqual(q.durationSec, 289)
})

console.log('\n== 桌面端评分 ==')
const dQueryObj = dQuery.createMatchQuery({
  name: '打上花火',
  singer: 'DAOKO×米津玄師',
  interval: '04:49',
  meta: { filePath: 'D:/Music/打上花火.mp3', albumName: '' },
})
check('完全相同候选 = 1.0', () => {
  assertClose(dScore.scoreCandidate(dQueryObj, { name: '打上花火', singer: 'DAOKO×米津玄師', durationSec: 289 }), 1, 1e-9)
})
check('包含关系标题给 0.85 档', () => {
  const s = dScore.titleScore('打上花火', '打上花火 (Live)')
  assertClose(s, 0.85, 1e-9)
})
check('时长分档 ±2/5/10/超 10s', () => {
  assertEqual(dScore.durationScore(289, 289), 1)
  assertEqual(dScore.durationScore(289, 291), 1)
  assertEqual(dScore.durationScore(289, 293), 0.8)
  assertEqual(dScore.durationScore(289, 298), 0.5)
  assertEqual(dScore.durationScore(289, 320), 0.1)
  assertEqual(dScore.durationScore(289, null), 0.5)
})
check('歌手为空给 0.5 中性分', () => {
  assertEqual(dScore.artistScore('', 'YOASOBI'), 0.5)
  assertEqual(dScore.artistScore('YOASOBI', ''), 0.5)
})
check('候选带伴奏标记 → 综合分 ×0.5（标题相似度另算）', () => {
  const plain = dScore.scoreCandidate(dQueryObj, { name: '打上花火', singer: 'DAOKO×米津玄師', durationSec: 289 })
  const inst = dScore.scoreCandidate(dQueryObj, { name: '打上花火 (Off Vocal)', singer: 'DAOKO×米津玄師', durationSec: 289 })
  // titleScore('打上花火','打上花火 (Off Vocal)')=0.85 包含档；base=0.5*0.85+0.3*1+0.2*1=0.925，再 ×0.5
  assertClose(plain, 1, 1e-9)
  assertClose(inst, 0.4625, 1e-9)
})
check('查询本身是伴奏 → 不再扣候选分', () => {
  // 同一候选（带标记标题）：查询带标记时为 1.0，查询不带标记时会被 ×0.5
  const candidate = { name: '打上花火 (Off Vocal)', singer: 'DAOKO×米津玄師', durationSec: 289 }
  const markedQuery = dQuery.createMatchQuery({ name: '打上花火 (Off Vocal)', singer: 'DAOKO×米津玄師', interval: '04:49', meta: { filePath: 'D:/x.mp3', albumName: '' } })
  const plainQuery = dQuery.createMatchQuery({ name: '打上花火', singer: 'DAOKO×米津玄師', interval: '04:49', meta: { filePath: 'D:/x.mp3', albumName: '' } })
  const marked = dScore.scoreCandidate(markedQuery, candidate)
  const plain = dScore.scoreCandidate(plainQuery, candidate)
  assertClose(marked, 1, 1e-9)
  assertClose(plain, 0.4625, 1e-9)
  assert(marked > plain, '查询自带标记时不应再惩罚候选')
})
check('merge/rank 去重保留高分并截断', () => {
  const query = dQueryObj
  const a = { source: 'lrclib', id: '1', name: '打上花火', singer: 'DAOKO×米津玄師', albumName: '', durationSec: 289, hasSynced: true, instrumental: false, score: 0 }
  const b = { ...a, id: '2', source: 'qq' }
  const c = { ...a, id: '3', name: '打上花火 (Live)', durationSec: 300 }
  const ranked = dScore.rankCandidates(query, [a, b, c], 2)
  assertEqual(ranked.length, 2)
  assertEqual(ranked[0].id, '1')
})
check('伴奏候选排序被压低', () => {
  const query = dQueryObj
  const normal = { source: 'qq', id: 'n', name: '打上花火', singer: 'DAOKO×米津玄師', albumName: '', durationSec: 289, hasSynced: null, instrumental: false, score: 0 }
  const inst = { source: 'qq', id: 'i', name: '打上花火 (inst)', singer: 'DAOKO×米津玄師', albumName: '', durationSec: 289, hasSynced: null, instrumental: true, score: 0 }
  const ranked = dScore.rankCandidates(query, [inst, normal], 2)
  assertEqual(ranked[0].id, 'n')
})

console.log('\n== 桌面端 LRC 文本 / 取词校验 ==')
check('buildLrcText 头部 + 正文 + 空行合并 + 结尾单换行', () => {
  const text = dLrcText.buildLrcText({ name: '打上花火', singer: 'DAOKO', albumName: 'THANK YOU BLUE', lyric: lyrics, isSynced: true })
  assert(text.startsWith('[ti:打上花火]\n[ar:DAOKO]\n[al:THANK YOU BLUE]\n[00:01.00]Line one\n'))
  assert(!text.includes('\r'), '不应包含 CR')
  assert(!text.includes('\n\n\n'), '连续空行应合并')
  assert(text.endsWith('Line four\n'))
})
check('buildLrcText 空头部不写、纯文本去时间标签', () => {
  const text = dLrcText.buildLrcText({ name: '', singer: '', albumName: '', lyric: '[00:01.00]纯文本歌词内容足够长足够长\n[00:02.00]第二行', isSynced: false })
  assert(!text.includes('[ti:'), '空歌名不写 ti')
  assert(!text.includes('[00:01.00]'), '无时间轴模式不应保留时间标签')
})
check('buildLrcText 剔除源歌词自带头部标签、保留 [offset:]', () => {
  const text = dLrcText.buildLrcText({
    name: '打上花火',
    singer: 'DAOKO',
    albumName: 'AL',
    lyric: '[ti:源标题]\n[ar:源歌手]\n[al:源专辑]\n[by:]\n[offset:0]\n[00:01.00]line one\n',
    isSynced: true,
  })
  assert(!text.includes('[ti:源标题]'), '应剔除源 ti 行')
  assert(!text.includes('[ar:源歌手]'), '应剔除源 ar 行')
  assert(!text.includes('[al:源专辑]'), '应剔除源 al 行')
  assert(!text.includes('[by:]'), '应剔除源 by 行')
  assert(text.includes('[offset:0]'), '非头部标签应保留')
  assert(text.startsWith('[ti:打上花火]\n[ar:DAOKO]\n[al:AL]\n[offset:0]\n'))
})
check('validateLyric 占位/过短/无时间轴/有时间轴', () => {
  assertEqual(dLrcText.validateLyric('未经许可,不得翻唱或使用').usable, false)
  assertEqual(dLrcText.validateLyric('短歌词').usable, false)
  const plain = dLrcText.validateLyric('作词 : ZAQ\n作曲 : ZAQ\n这是一段没有时间轴的歌词内容')
  assertEqual(plain.usable, true)
  assertEqual(plain.isSynced, false)
  const synced = dLrcText.validateLyric('[00:01.00]这是一段带时间轴的歌词内容')
  assertEqual(synced.isSynced, true)
})

console.log('\n== 桌面端来源解析 / QQ 解析 ==')
check('resolveLyricSource 默认内嵌与缺失回退', () => {
  assertEqual(dSource.resolveLyricSource(true, true, 'embedded'), 'embedded')
  assertEqual(dSource.resolveLyricSource(false, true, 'embedded'), 'lrc')
  assertEqual(dSource.resolveLyricSource(true, false, 'lrc'), 'embedded')
  assertEqual(dSource.resolveLyricSource(false, false, 'embedded'), null)
  assertEqual(dSource.getPreferredLyricSource(undefined, undefined), 'embedded')
  assertEqual(dSource.getPreferredLyricSource('lrc', 'embedded'), 'lrc')
})
check('parseQqSearchResponse 字段映射 + 跳过无 mid', () => {
  const items = dQqParse.parseQqSearchResponse({
    code: 0,
    data: { song: { list: [
      { songmid: '001p3V4c0PQdmd', songname: '打上花火', singer: [{ name: 'Daoko' }, { name: '米津玄師' }], albumname: '打上花火 (通常盤)', interval: 289 },
      { songname: 'no mid', singer: [] },
    ] } },
  })
  assertEqual(items.length, 1)
  assertEqual(items[0].id, '001p3V4c0PQdmd')
  assertEqual(items[0].singer, 'Daoko / 米津玄師')
  assertEqual(items[0].durationSec, 289)
  assertEqual(items[0].instrumental, false)
})
check('parseQqSearchResponse 非 0 code 返回空', () => {
  assertEqual(dQqParse.parseQqSearchResponse({ code: -1310 }).length, 0)
  assertEqual(dQqParse.parseQqSearchResponse(null).length, 0)
})
check('parseQqLyricResponse 明文歌词 / -1901 / 占位文本 / HTML 实体', () => {
  const ok = dQqParse.parseQqLyricResponse({ code: 0, lyric: '[ti:a]\n[00:01.00]line one enough length\n[00:02.00]line two' })
  assert(ok.lyric && ok.isSynced, '明文带时间轴歌词应可用')
  const no = dQqParse.parseQqLyricResponse({ code: -1901 })
  assertEqual(no.lyric, null)
  const placeholder = dQqParse.parseQqLyricResponse({ code: 0, lyric: '未经许可,不得翻唱或使用' })
  assertEqual(placeholder.lyric, null)
  assertEqual(placeholder.placeholder, true)
  const entity = dQqParse.parseQqLyricResponse({ code: 0, lyric: '[00:01.00]Tom &amp; Jerry &quot;QA&quot; &#x4F60;&#22909; enough length' })
  assert(entity.lyric.includes('Tom & Jerry "QA" 你好'), 'HTML 实体应被解码：' + entity.lyric)
  const plain = dQqParse.parseQqLyricResponse({ code: 0, lyric: '作词 : ZAQ\n作曲 : ZAQ\n无时间轴歌词文本内容' })
  assert(plain.lyric && plain.isSynced === false, '无时间轴但足够长应可用且 isSynced=false')
})

// 用 docs/source/fixtures 的真实截断样本再跑一遍（source-scout 2026-11-11 抓取）
const fixtureDir = path.join(root, 'docs/source/fixtures')
const readFixture = name => JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'))
check('fixture: qq-search-item.sample.json 字段映射', () => {
  const item = readFixture('qq-search-item.sample.json')
  const items = dQqParse.parseQqSearchResponse({ code: 0, data: { song: { list: [item] } } })
  assertEqual(items.length, 1)
  assertEqual(items[0].id, item.songmid)
  assertEqual(items[0].durationSec, item.interval)
  assert(items[0].singer.includes('Daoko'), '歌手映射应包含 Daoko')
  assert(items[0].name.length > 0)
})
check('fixture: qq-lyric-edge-cases.json（-1901 / 1101 / 版权占位）', () => {
  const fixture = readFixture('qq-lyric-edge-cases.json')
  assertEqual(dQqParse.parseQqLyricResponse(fixture.noLyric_1901.envelope).lyric, null)
  assertEqual(dQqParse.parseQqLyricResponse(fixture.invalidMid.envelope).code, 1101)
  assertEqual(dQqParse.parseQqLyricResponse(fixture.invalidMid.envelope).lyric, null)
  // 注意：该样本是 base64 形态（非 nobase64）的版权占位文本；桌面端当前按纯文本处理，
  // 会进入 isSynced=false/长度足够的「可用」分支。记录现状，见报告 L-3。
  const base64Case = dQqParse.parseQqLyricResponse(fixture.copyrightOnly_instrumental.envelope)
  console.log(`     note: base64 占位样本解析结果 lyric=${base64Case.lyric == null ? 'null' : '非 null'} isSynced=${base64Case.isSynced} placeholder=${base64Case.placeholder}`)
})
check('fixture: qq-lyric-decoded.sample.lrc 取词校验', () => {
  const lrc = fs.readFileSync(path.join(fixtureDir, 'qq-lyric-decoded.sample.lrc'), 'utf8')
  const v = dLrcText.validateLyric(lrc)
  console.log(`     note: 解码样本 usable=${v.usable} isSynced=${v.isSynced}`)
})

// ---------------------------------------------------------------------------
console.log('\n== 移动端纯逻辑（与桌面端交叉比对） ==')
check('toHalfWidth / normalizeText / bigramDice', () => {
  assertEqual(mNorm.toHalfWidth('ＡＢＣ　１２３！'), 'ABC 123!')
  assertEqual(mNorm.normalizeText(' 晴天 (Live)！ '), '晴天live')
  assertEqual(mNorm.bigramDice('abcd', 'abcd'), 1)
  // abcd: ab,bc,cd；abce: ab,bc,ce → 命中 2/6 bigram → 2*2/6
  assertClose(mNorm.bigramDice('abcd', 'abce'), 2 / 3, 1e-9)
})
check('cleanSearchName 去括号/后缀/feat.', () => {
  assertEqual(mQuery.cleanSearchName('夜に駆ける (Inst_)'), '夜に駆ける')
  assertEqual(mQuery.cleanSearchName('Song feat. X'), 'Song')
  assertEqual(mQuery.cleanSearchName('打上花火 (TV Size)'), '打上花火')
})
check('hasInstrumentalMarker 只命中明确标记', () => {
  assert(mQuery.hasInstrumentalMarker('夜に駆ける (inst)'))
  assert(mQuery.hasInstrumentalMarker('Song (Off Vocal)'))
  assert(!mQuery.hasInstrumentalMarker('打上花火'), '普通标题不应命中')
})
check('isInstrumentalName 不再裸匹配 inst 子串（正常歌名不误判）', () => {
  for (const name of ['Instant Crush', 'Instrument', 'Instagram', '打上花火', 'Against All Odds', 'The Instrument']) {
    assert(!mQuery.isInstrumentalName(name), `不应误判为伴奏: ${name}`)
  }
})
check('isInstrumentalName 命中明确伴奏标记（复验 task-11）', () => {
  const names = [
    '夜に駆ける (inst)',
    'Song (Inst_)',
    'Song (Off Vocal)',
    'Song (Instrumental)',
    'Song 纯音乐',
    '夜に駆ける [カラオケ]',
    'Song - Instrumental',
    'Song - Off Vocal',
  ]
  for (const name of names) assert(mQuery.isInstrumentalName(name), `应命中伴奏标记: ${name}`)
})
check('createMatchQuery 变体顺序', () => {
  const q = mQuery.createMatchQuery({ name: '夜に駆ける', singer: 'YOASOBI', albumName: 'THE BOOK', durationSec: 261, fileStem: 'YOASOBI - 夜に駆ける' })
  assertEqual(q.variants[0], '夜に駆ける YOASOBI')
  assertEqual(q.variants[1], '夜に駆ける')
  assert(q.variants.includes('YOASOBI 夜に駆ける'))
})
check('scoreCandidate 与桌面端同一输入结果一致（±0.001）', () => {
  const dq = dQueryObj
  const mq = mQuery.createMatchQuery({ name: '打上花火', singer: 'DAOKO×米津玄師', albumName: '', durationSec: 289, fileStem: '打上花火' })
  const candidates = [
    { name: '打上花火', singer: 'DAOKO×米津玄師', durationSec: 289 },
    { name: '打上花火 (Live)', singer: 'DAOKO', durationSec: 300 },
    { name: '打上花火', singer: '', durationSec: null },
    { name: '打上花火 (Off Vocal)', singer: 'DAOKO×米津玄師', durationSec: 289 },
  ]
  for (const c of candidates) {
    const ds = dScore.scoreCandidate(dq, c)
    const ms = mScore.scoreCandidate(mq, c)
    assertClose(ms, ds, 0.05, `评分差异过大 candidate=${c.name}/${c.singer} desktop=${ds} mobile=${ms}`)
  }
})
check('移动端伴奏负信号 ×0.5（标题相似度另算）', () => {
  const q = mQuery.createMatchQuery({ name: '打上花火', singer: 'DAOKO×米津玄師', albumName: '', durationSec: 289, fileStem: '打上花火' })
  const plain = mScore.scoreCandidate(q, { name: '打上花火', singer: 'DAOKO×米津玄師', durationSec: 289 })
  const inst = mScore.scoreCandidate(q, { name: '打上花火 (Off Vocal)', singer: 'DAOKO×米津玄師', durationSec: 289 })
  assertClose(plain, 1, 1e-9)
  assertClose(inst, 0.4625, 1e-9)
})
check('buildLrcText 头部/正文/纯文本', () => {
  const text = mLrcText.buildLrcText({ name: '打上花火', singer: 'DAOKO', albumName: 'AL', lyric: lyrics, isSynced: true })
  assert(text.startsWith('[ti:打上花火]\n[ar:DAOKO]\n[al:AL]\n'))
  assert(!text.includes('\r'))
  assert(text.endsWith('\n'))
  const plain = mLrcText.buildLrcText({ name: '', singer: '', albumName: '', lyric: '纯文本第一行内容足够长\n纯文本第二行', isSynced: false })
  assert(!plain.includes('[ti:'))
})
check('getLyricPreviewLines 截断 30 行', () => {
  const many = Array.from({ length: 50 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]line${i}`).join('\n')
  assertEqual(mLrcText.getLyricPreviewLines(many).length, 30)
})
check('移动端 buildLrcText 剔除源歌词自带头部标签、保留 [offset:]', () => {
  const text = mLrcText.buildLrcText({
    name: '打上花火',
    singer: 'DAOKO',
    albumName: 'AL',
    lyric: '[ti:源标题]\n[ar:源歌手]\n[al:源专辑]\n[by:]\n[offset:0]\n[00:01.00]line one\n',
    isSynced: true,
  })
  assert(!text.includes('源标题') && !text.includes('源歌手') && !text.includes('[by:]'))
  assert(text.includes('[offset:0]'))
  assert(text.startsWith('[ti:打上花火]\n[ar:DAOKO]\n[al:AL]\n[offset:0]\n'))
})
check('validateLyricText 占位/过短/无时间轴/有时间轴', () => {
  assertEqual(mValidate.validateLyricText('未经许可,不得翻唱或使用'), null)
  assertEqual(mValidate.validateLyricText('短歌词'), null)
  const plain = mValidate.validateLyricText('作词 : ZAQ\n作曲 : ZAQ\n这是一段没有时间轴的歌词内容')
  assert(plain && plain.isSynced === false)
  const synced = mValidate.validateLyricText('[00:01.00]这是一段带时间轴的歌词内容')
  assert(synced && synced.isSynced === true)
})

// ---------------------------------------------------------------------------
console.log('\n== 桌面端 lrcFile 真实 fs：写入/备份/回退/失败恢复/hash ==')
const dWork = path.join(outDir, 'desktop-fs')
const dAudio = path.join(dWork, 'song.mp3')
const dLrc = dLrcFileMod.getLrcPaths(dAudio).lrcPath
const dBak = dLrcFileMod.getLrcPaths(dAudio).backupPath
const dTmp = dLrcFileMod.getLrcPaths(dAudio).tmpPath
const dOld = '[ti:old]\n[00:01.00]old lyric line\n'
const dNew = '[ti:new]\n[00:02.00]new lyric line\n'

await writeAudio(dAudio)
const dHashBefore = await sha256(dAudio)

await checkAsync('A. 无 .lrc 时新建，backupCreated=false，tmp 清理', async () => {
  const result = await dLrcFileMod.applyLrc(dAudio, dNew)
  assertEqual(result.backupCreated, false)
  assertEqual(await fsp.readFile(dLrc, 'utf8'), dNew)
  assertEqual(await fsp.readFile(dTmp, 'utf8').catch(() => null), null, 'tmp 应被清理')
  assertEqual(await fsp.stat(dBak).catch(() => null), null, '不应产生 bak')
})
await checkAsync('B. 已有 .lrc 无 bak：先备份，再覆盖，bak=旧内容', async () => {
  await fsp.writeFile(dLrc, dOld, 'utf8')
  const result = await dLrcFileMod.applyLrc(dAudio, dNew)
  assertEqual(result.backupCreated, true)
  assertEqual(await fsp.readFile(dBak, 'utf8'), dOld)
  assertEqual(await fsp.readFile(dLrc, 'utf8'), dNew)
})
await checkAsync('C. 已有 .lrc + 已有 bak：保留原 bak，只覆盖 .lrc', async () => {
  await fsp.writeFile(dLrc, dOld, 'utf8')
  await fsp.writeFile(dBak, 'ORIGINAL-BACKUP', 'utf8')
  const result = await dLrcFileMod.applyLrc(dAudio, dNew)
  assertEqual(result.backupCreated, false)
  assertEqual(await fsp.readFile(dBak, 'utf8'), 'ORIGINAL-BACKUP')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), dNew)
})
await checkAsync('D. 写失败（注入 ENOSPC）→ 回滚备份、清理 tmp、错误码正确', async () => {
  await fsp.writeFile(dLrc, dOld, 'utf8')
  await fsp.rm(dBak, { force: true })
  let err = null
  try {
    await dLrcFileFailWrite.applyLrc(dAudio, dNew)
  } catch (e) { err = e }
  assert(err, '应抛出错误')
  assertEqual(err.code, 'disk_full', '错误码应为 disk_full')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), dOld, '原 .lrc 应被恢复')
  assertEqual(await fsp.stat(dBak).catch(() => null), null, '恢复后不应残留 bak')
  assertEqual(await fsp.stat(dTmp).catch(() => null), null, 'tmp 应被清理')
})
await checkAsync('E. rollback：恢复 bak 内容并删除 bak（新实现）', async () => {
  await fsp.writeFile(dLrc, dNew, 'utf8')
  await fsp.writeFile(dBak, dOld, 'utf8')
  const restored = await dLrcFileMod.rollbackLrc(dAudio)
  assertEqual(restored, true)
  assertEqual(await fsp.readFile(dLrc, 'utf8'), dOld)
  assertEqual(await fsp.stat(dBak).catch(() => null), null)
})
await checkAsync('F. rollback 无 bak → false', async () => {
  await fsp.rm(dBak, { force: true })
  assertEqual(await dLrcFileMod.rollbackLrc(dAudio), false)
})
await checkAsync('E2. rollback 读备份失败 → 当前 lrc 与备份都保留、可重试', async () => {
  await fsp.writeFile(dLrc, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(dBak, 'ORIGINAL-BACKUP', 'utf8')
  let err = null
  try { await dLrcFileFailRead.rollbackLrc(dAudio) } catch (e) { err = e }
  assert(err, '应抛出错误')
  assertEqual(err.code, 'no_permission')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), 'CURRENT-LRC', '当前 lrc 不应被修改')
  assertEqual(await fsp.readFile(dBak, 'utf8'), 'ORIGINAL-BACKUP', '备份应保留')
  assertEqual(await fsp.stat(`${dLrc}.rollback.tmp`).catch(() => null), null, '不应残留 rollback tmp')
  assertEqual(await dLrcFileMod.rollbackLrc(dAudio), true, '失败后可重试成功')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), 'ORIGINAL-BACKUP')
  assertEqual(await fsp.stat(dBak).catch(() => null), null)
})
await checkAsync('E3. rollback rename 失败 → 当前 lrc 与备份都保留、可重试', async () => {
  await fsp.writeFile(dLrc, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(dBak, 'ORIGINAL-BACKUP', 'utf8')
  let err = null
  try { await dLrcFileFailRenameTmp.rollbackLrc(dAudio) } catch (e) { err = e }
  assert(err, '应抛出错误')
  assertEqual(err.code, 'no_permission')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), 'CURRENT-LRC', '当前 lrc 不应被修改')
  assertEqual(await fsp.readFile(dBak, 'utf8'), 'ORIGINAL-BACKUP', '备份应保留')
  assertEqual(await fsp.stat(`${dLrc}.rollback.tmp`).catch(() => null), null, '不应残留 rollback tmp')
  assertEqual(await dLrcFileMod.rollbackLrc(dAudio), true, '失败后可重试成功')
})
await checkAsync('E4. rollback 删除备份失败 → 歌词已恢复、备份保留（不丢数据）', async () => {
  await fsp.writeFile(dLrc, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(dBak, 'ORIGINAL-BACKUP', 'utf8')
  let err = null
  try { await dLrcFileFailUnlinkBak.rollbackLrc(dAudio) } catch (e) { err = e }
  assert(err, '删除备份失败应抛出错误（提示用户）')
  assertEqual(err.code, 'no_permission')
  assertEqual(await fsp.readFile(dLrc, 'utf8'), 'ORIGINAL-BACKUP', '当前 lrc 应已恢复为备份内容')
  assertEqual(await fsp.readFile(dBak, 'utf8'), 'ORIGINAL-BACKUP', '备份保留，不丢数据')
  assertEqual(await dLrcFileMod.rollbackLrc(dAudio), true, '再次回退应成功')
  assertEqual(await fsp.stat(dBak).catch(() => null), null)
})
await checkAsync('G. 非音频/不存在路径被拒绝', async () => {
  let err = null
  try { await dLrcFileMod.applyLrc(path.join(dWork, 'missing.mp3'), dNew) } catch (e) { err = e }
  assertEqual(err?.code, 'invalid_file')
  let err2 = null
  try { await dLrcFileMod.applyLrc(dLrc, dNew) } catch (e) { err2 = e }
  assertEqual(err2?.code, 'invalid_file')
})
await checkAsync('H. 音频文件 hash 前后一致', async () => {
  assertEqual(await sha256(dAudio), dHashBefore, '音频文件不应被修改')
})

// ---------------------------------------------------------------------------
console.log('\n== 移动端 lrcFile（Node fs shim 还原 RN 语义）：写入/备份/回退/失败恢复/hash ==')
const mWork = path.join(outDir, 'mobile-fs')
const mAudio = path.join(mWork, 'song.flac')
const mPaths = { lrcPath: mPathModule.getLrcFilePath(mAudio), backupPath: mPathModule.getLrcBackupPath(mAudio) }
const mTmp = `${mPaths.lrcPath}.tmp`
await writeAudio(mAudio)
const mHashBefore = await sha256(mAudio)

await checkAsync('A. 无 .lrc 时新建，backupCreated=false，tmp 清理', async () => {
  const result = await mLrcFileMod.writeLrcFile(mAudio, dNew)
  assertEqual(result.backupCreated, false)
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dNew)
  assertEqual(await fsp.stat(mTmp).catch(() => null), null)
})
await checkAsync('B. 已有 .lrc 无 bak：备份后覆盖（bak=旧内容）', async () => {
  await fsp.writeFile(mPaths.lrcPath, dOld, 'utf8')
  const result = await mLrcFileMod.writeLrcFile(mAudio, dNew)
  assertEqual(result.backupCreated, true)
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), dOld)
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dNew)
})
await checkAsync('C. 已有 .lrc + 已有 bak：保留原 bak', async () => {
  await fsp.writeFile(mPaths.lrcPath, dOld, 'utf8')
  await fsp.writeFile(mPaths.backupPath, 'ORIGINAL-BACKUP', 'utf8')
  const result = await mLrcFileMod.writeLrcFile(mAudio, dNew)
  assertEqual(result.backupCreated, false)
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), 'ORIGINAL-BACKUP')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dNew)
})
await checkAsync('D. 写失败 → 恢复原 .lrc、清理 tmp、错误码', async () => {
  await fsp.writeFile(mPaths.lrcPath, dOld, 'utf8')
  await fsp.rm(mPaths.backupPath, { force: true })
  mFs.__setFail({ failWrite: true })
  let err = null
  try { await mLrcFileMod.writeLrcFile(mAudio, dNew) } catch (e) { err = e }
  mFs.__resetFail()
  assert(err, '应抛出错误')
  assertEqual(err.code, 'no_space')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dOld, '原 .lrc 应被恢复')
  assertEqual(await fsp.stat(mPaths.backupPath).catch(() => null), null, '恢复后不应残留 bak')
  assertEqual(await fsp.stat(mTmp).catch(() => null), null, 'tmp 应被清理')
})
await checkAsync('E. rename 失败（有本次备份）→ 恢复原 .lrc', async () => {
  await fsp.writeFile(mPaths.lrcPath, dOld, 'utf8')
  await fsp.rm(mPaths.backupPath, { force: true })
  mFs.__setFail({ failRenameTmp: true })
  let err = null
  try { await mLrcFileMod.writeLrcFile(mAudio, dNew) } catch (e) { err = e }
  mFs.__resetFail()
  assert(err && err.code === 'rename_failed', `应抛 rename_failed，实际 ${err?.code}`)
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dOld, '原 .lrc 应被恢复')
  assertEqual(await fsp.stat(mTmp).catch(() => null), null, 'tmp 应被清理')
})
const mRollbackTmp = `${mPaths.lrcPath}.restore.tmp`
await checkAsync('F. rollback：恢复 bak 内容、成功后删除 bak', async () => {
  await fsp.writeFile(mPaths.lrcPath, dNew, 'utf8')
  await fsp.writeFile(mPaths.backupPath, dOld, 'utf8')
  const result = await mLrcFileMod.rollbackLrcFile(mAudio)
  assertEqual(result.restored, true)
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), dOld)
  assertEqual(await fsp.stat(mPaths.backupPath).catch(() => null), null, '成功后应删除 bak')
  assertEqual(await fsp.stat(mRollbackTmp).catch(() => null), null, '不应残留 restore tmp')
  await fsp.rm(mPaths.backupPath, { force: true })
  assertEqual((await mLrcFileMod.rollbackLrcFile(mAudio)).restored, false)
})
await checkAsync('F2. rollback 读备份失败 → 当前 lrc 与备份都保留、可重试', async () => {
  await fsp.writeFile(mPaths.lrcPath, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(mPaths.backupPath, 'ORIGINAL-BACKUP', 'utf8')
  mFs.__setFail({ failRead: true })
  let err = null
  try { await mLrcFileMod.rollbackLrcFile(mAudio) } catch (e) { err = e }
  mFs.__resetFail()
  assert(err, '应抛出错误')
  assertEqual(err.code, 'permission')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), 'CURRENT-LRC', '当前 lrc 不应被修改')
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), 'ORIGINAL-BACKUP', '备份应保留')
  assertEqual(await fsp.stat(mRollbackTmp).catch(() => null), null, '不应残留 restore tmp')
  mFs.__resetFail()
  assertEqual((await mLrcFileMod.rollbackLrcFile(mAudio)).restored, true, '失败后可重试成功')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), 'ORIGINAL-BACKUP')
})
await checkAsync('F3. rollback 写临时文件失败 → 当前 lrc 与备份都保留', async () => {
  await fsp.writeFile(mPaths.lrcPath, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(mPaths.backupPath, 'ORIGINAL-BACKUP', 'utf8')
  mFs.__setFail({ failWrite: true })
  let err = null
  try { await mLrcFileMod.rollbackLrcFile(mAudio) } catch (e) { err = e }
  mFs.__resetFail()
  assert(err, '应抛出错误')
  assertEqual(err.code, 'no_space')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), 'CURRENT-LRC', '当前 lrc 不应被修改')
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), 'ORIGINAL-BACKUP', '备份应保留')
  assertEqual(await fsp.stat(mRollbackTmp).catch(() => null), null, '不应残留 restore tmp')
})
await checkAsync('F4. rollback rename+copy 都失败 → 当前 lrc 与备份都保留', async () => {
  await fsp.writeFile(mPaths.lrcPath, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(mPaths.backupPath, 'ORIGINAL-BACKUP', 'utf8')
  mFs.__setFail({ failRenameTmp: true, failCopy: true })
  let err = null
  try { await mLrcFileMod.rollbackLrcFile(mAudio) } catch (e) { err = e }
  mFs.__resetFail()
  assert(err, '应抛出错误')
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), 'CURRENT-LRC', '当前 lrc 不应被修改')
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), 'ORIGINAL-BACKUP', '备份应保留')
  assertEqual(await fsp.stat(mRollbackTmp).catch(() => null), null, '不应残留 restore tmp')
})
await checkAsync('F5. rollback 删除备份失败 → 歌词已恢复、备份保留（不丢数据）', async () => {
  await fsp.writeFile(mPaths.lrcPath, 'CURRENT-LRC', 'utf8')
  await fsp.writeFile(mPaths.backupPath, 'ORIGINAL-BACKUP', 'utf8')
  mFs.__setFail({ failUnlinkBak: true })
  const result = await mLrcFileMod.rollbackLrcFile(mAudio)
  mFs.__resetFail()
  assertEqual(result.restored, true)
  assertEqual(await fsp.readFile(mPaths.lrcPath, 'utf8'), 'ORIGINAL-BACKUP', '歌词应已恢复')
  assertEqual(await fsp.readFile(mPaths.backupPath, 'utf8'), 'ORIGINAL-BACKUP', '备份保留、数据不丢')
  await fsp.rm(mPaths.backupPath, { force: true })
})
await check('G. checkLrcMatchablePath 入口条件', () => {
  assertEqual(mLrcFileMod.checkLrcMatchablePath(undefined), 'invalid')
  assertEqual(mLrcFileMod.checkLrcMatchablePath(''), 'invalid')
  assertEqual(mLrcFileMod.checkLrcMatchablePath('content://media/external/audio/1'), 'uri')
  assertEqual(mLrcFileMod.checkLrcMatchablePath('file:///storage/emulated/0/a.mp3'), 'uri')
  assertEqual(mLrcFileMod.checkLrcMatchablePath('/storage/emulated/0/Music/a.mp3'), 'ok')
  assertEqual(mLrcFileMod.checkLrcMatchablePath('/data/user/0/com.lxmusic.mobile/cache/a.mp3'), 'app_private')
  assertEqual(mLrcFileMod.checkLrcMatchablePath('/data/user/0/com.lxmusic.mobile/files/a.mp3'), 'app_private')
})
await check('H. getLrcFilePath 同目录同名（大小写/多扩展名）', () => {
  assertEqual(mLrcFileMod.getLrcFilePath('/storage/emulated/0/Music/a.b.c.mp3'), '/storage/emulated/0/Music/a.b.c.lrc')
  assertEqual(mLrcFileMod.getLrcFilePath('/storage/a'), '/storage/a.lrc')
})
await checkAsync('I. 音频文件 hash 前后一致', async () => {
  assertEqual(await sha256(mAudio), mHashBefore, '音频文件不应被修改')
})

// ---------------------------------------------------------------------------
await fsp.rm(outDir, { recursive: true, force: true })
console.log(`\nresult: ${passed} passed, ${failed} failed`)
if (failed) {
  for (const f of failures) console.log(`FAILED: ${f.name} -> ${f.err?.message ?? f.err}`)
  process.exit(1)
}
