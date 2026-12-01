/**
 * 二期 QA · A5/B：静态走查 + 关键合同运行时校验（IPC 普通对象 / 错误码映射 / i18n / 写盘面 / 移动端）
 *
 * 运行：node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-static.mjs
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const DESKTOP = path.join(ROOT, 'lx-music-desktop')
const MOBILE = path.join(ROOT, 'lx-music-mobile')

let failed = 0
const fail = msg => { failed++; console.log('FAIL ' + msg) }
const ok = msg => console.log('  ok   ' + msg)
const check = (name, actual, expected) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name)
  else fail(`${name}\n       actual  = ${JSON.stringify(actual)}\n       expected= ${JSON.stringify(expected)}`)
}
const read = rel => fs.readFile(path.join(DESKTOP, rel), 'utf8')
const readMobile = rel => fs.readFile(path.join(MOBILE, rel), 'utf8')

// ---------- 1) 新增模块齐全 + 注册 ----------
console.log('== 模块与注册 ==')
{
  const required = [
    'src/main/modules/coverMatch/index.ts',
    'src/main/modules/coverMatch/rendererEvent.ts',
    'src/main/modules/coverMatch/matcher.ts',
    'src/main/modules/coverMatch/coverFile.ts',
    'src/main/modules/coverMatch/providers/qq.ts',
    'src/main/modules/coverMatch/providers/itunes.ts',
    'src/common/types/cover_match.d.ts',
    'src/common/utils/coverMatch/score.ts',
    'src/common/utils/mediaMatch/qrcLyric.ts',
    'src/common/utils/lyricUtils/qrc.js',
    'src/renderer/components/common/CoverMatchModal.vue',
    'src/renderer/utils/coverMatch.ts',
    'src/renderer/core/music/cover.ts',
    'src/renderer/views/List/MusicList/useCoverMatch.js',
  ]
  const missing = []
  for (const rel of required) {
    try { await fs.stat(path.join(DESKTOP, rel)) } catch { missing.push(rel) }
  }
  check('设计 §2.4/§3.3 新增文件齐全', missing, [])
  const modulesIndex = await read('src/main/modules/index.ts')
  check('主进程注册 registerCoverMatch', modulesIndex.includes('registerCoverMatch()'), true)
  check('IPC 名 cover_match 分组已预置', (await read('src/common/ipcNames.ts')).includes('COVER_MATCH_EVENT_NAME'), true)
}

// ---------- 2) IPC 参数必须为普通对象 ----------
console.log('\n== IPC 参数（structured clone 普通对象）==')
{
  const modal = await read('src/renderer/components/common/CoverMatchModal.vue')
  const lyrModal = await read('src/renderer/components/common/LyricsMatchModal.vue')
  const callSpecs = [
    ['CoverMatchModal', modal, 'coverMatchSearch(', ['musicInfo: this.toPlainMusicInfo()']],
    ['CoverMatchModal', modal, 'coverMatchApply(', ['musicInfo: this.toPlainMusicInfo()', 'candidate: this.toPlainCandidate(candidate)']],
    ['LyricsMatchModal', lyrModal, 'mediaMatchSearch(', ['musicInfo: this.toPlainMusicInfo()']],
    ['LyricsMatchModal', lyrModal, 'mediaMatchGetLyric(', ['candidate: this.toPlainCandidate(candidate)']],
    ['LyricsMatchModal', lyrModal, 'mediaMatchGetWordSync(', ['candidate: this.toPlainCandidate(candidate)']],
    ['LyricsMatchModal', lyrModal, 'mediaMatchApplyLrc(', ['musicInfo: this.toPlainMusicInfo()', 'candidate: this.toPlainCandidate(candidate)']],
  ]
  for (const [label, src, call, expects] of callSpecs) {
    const index = src.indexOf(call)
    const block = index < 0 ? '' : src.slice(index, index + 400)
    const missing = expects.filter(e => !block.includes(e))
    check(`${label} · ${call.slice(0, -1)} 传普通对象`, missing, [])
  }
  // 两个 modal 都必须有 plain 转换实现
  check('CoverMatchModal 有 toPlainCandidate/toPlainMusicInfo', /toPlainCandidate\s*\(candidate\)/.test(modal) && /toPlainMusicInfo\s*\(\)/.test(modal), true)
  check('LyricsMatchModal 的 toPlainCandidate 带 trackId', /trackId: candidate\.trackId/.test(lyrModal), true)
  // 不允许把响应式对象直接塞进 IPC
  const directBad = [
    ['CoverMatchModal', /(?:coverMatchSearch|coverMatchApply)\(\{[^}]*musicInfo:\s*this\.musicInfo\b/s, modal],
    ['LyricsMatchModal', /(?:mediaMatchSearch|mediaMatchApplyLrc)\(\{[^}]*musicInfo:\s*this\.musicInfo\b/s, lyrModal],
    ['LyricsMatchModal', /mediaMatchGetLyric\(\{\s*candidate:\s*candidate\s*\}\)/, lyrModal],
  ].filter(([, rxp, src]) => rxp.test(src)).map(([label]) => label)
  check('未发现直接传响应式对象的 IPC 调用', directBad, [])
}

// ---------- 3) 错误码 -> i18n key 映射完整性 ----------
console.log('\n== 错误码映射 ==')
{
  const coverMain = await read('src/main/modules/coverMatch/rendererEvent.ts')
  const coverRenderer = await read('src/renderer/utils/coverMatch.ts')
  const coverCodes = new Set()
  for (const m of coverMain.matchAll(/coverMatchError\('([a-z_]+)'\)/g)) coverCodes.add(m[1])
  coverCodes.add('download_failed') // CoverMatchError code（不在 coverMatchError 字面量里）
  // 'invalid_file' 是 CoverFileError 内部码，映射到 invalid_music；'unknown' 走 default
  coverCodes.delete('invalid_file')
  coverCodes.delete('unknown')
  const missingCover = [...coverCodes].filter(code => !coverRenderer.includes(`case '${code}':`))
  check(`封面错误码 ${[...coverCodes].sort().join(',')} 都有渲染层映射`, missingCover, [])
  check('封面 invalid_file -> invalid_music 映射存在', /case 'invalid_file': return coverMatchError\('invalid_music'\)/.test(coverMain), true)
  check('封面渲染层有 unknown 兜底', /default: return 'cover_match__err_unknown'/.test(coverRenderer), true)
  const langCoverErr = (await read('src/lang/zh-cn.json'))
  const coverErrKeys = [...coverRenderer.matchAll(/return '(cover_match__err_[a-z0-9_]+)'/g)].map(m => m[1])
  check('封面 err_* i18n key 均存在于 zh-cn', [...new Set(coverErrKeys)].filter(k => !langCoverErr.includes(`"${k}"`)), [])

  const mediaMain = await read('src/main/modules/mediaMatch/rendererEvent.ts')
  const mediaRenderer = await read('src/renderer/utils/mediaMatch.ts')
  const mediaCodes = new Set()
  for (const m of mediaMain.matchAll(/mediaMatchError\('([a-z_]+)'\)/g)) mediaCodes.add(m[1])
  const missingMedia = [...mediaCodes].filter(code => !mediaRenderer.includes(`case '${code}':`))
  check(`歌词错误码 ${[...mediaCodes].sort().join(',')} 都有渲染层映射`, missingMedia, [])
  const lrcCodes = ['no_permission', 'disk_full', 'invalid_file']
  const missingLrc = lrcCodes.filter(code => !mediaRenderer.includes(`case '${code}':`))
  check('lrcFile 错误码（no_permission/disk_full/invalid_file）有映射', missingLrc, [])
  const zh = JSON.parse(await read('src/lang/zh-cn.json'))
  const mediaKeys = [...mediaRenderer.matchAll(/return '(lyrics_match__[a-z0-9_]+)'/g)].map(m => m[1])
  check('歌词映射出的 i18n key 均存在', [...new Set(mediaKeys)].filter(k => !(k in zh)), [])
}

// ---------- 4) i18n 四语（只核对二期新 key） ----------
console.log('\n== i18n 四语（二期新 key）==')
{
  const files = ['zh-cn', 'zh-tw', 'en-us', 'ko-kr']
  const dicts = {}
  for (const f of files) dicts[f] = JSON.parse(await read(`src/lang/${f}.json`))
  const isPhase2Key = k => k.startsWith('cover_match__') || k.startsWith('lyrics_match__word_sync_') || k === 'list__match_cover'
  const baseKeys = Object.keys(dicts['zh-cn']).filter(isPhase2Key).sort()
  check('phase2 key 数量（zh-cn 基准）', baseKeys.length > 0, true)
  for (const f of files.slice(1)) {
    check(`${f} 与 zh-cn 的二期 key 集合一致`, Object.keys(dicts[f]).filter(isPhase2Key).sort(), baseKeys)
  }
  // 代码中实际引用的新 key 必须在四语中都存在
  const srcFiles = [
    'src/renderer/components/common/CoverMatchModal.vue',
    'src/renderer/components/common/LyricsMatchModal.vue',
    'src/renderer/views/List/MusicList/useCoverMatch.js',
    'src/renderer/views/List/MusicList/useMenu.js',
  ]
  const used = new Set()
  for (const rel of srcFiles) {
    const src = await read(rel)
    for (const m of src.matchAll(/(?:\$t|window\.i18n\.t|t)\(\s*'([a-z0-9_]+)'/g)) {
      if (isPhase2Key(m[1]) && !m[1].endsWith('_')) used.add(m[1])
    }
  }
  const missingAny = []
  for (const key of used) {
    for (const f of files) if (!(key in dicts[f])) missingAny.push(`${f}:${key}`)
  }
  check(`代码引用的 ${used.size} 个二期 key 四语齐全`, missingAny, [])
  check('动态 key cover_match__source_qq/itunes 四语齐全', ['qq', 'itunes'].filter(s => files.some(f => !(`cover_match__source_${s}` in dicts[f]))), [])
  // 占位符一致性（{file}）
  check('cover_match__apply_success 四语都含 {file} 占位符', files.filter(f => !dicts[f]['cover_match__apply_success'].includes('{file}')), [])
}

// ---------- 5) 封面候选 URL 白名单 + 路径校验（运行时正则测试） ----------
console.log('\n== 封面候选白名单 / 路径校验 ==')
{
  const src = await read('src/main/modules/coverMatch/rendererEvent.ts')
  const extract = name => {
    const m = new RegExp(`const ${name} = /(.+)/([a-z]*)`).exec(src)
    if (!m) throw new Error('missing ' + name)
    return new RegExp(m[1], m[2])
  }
  const qqUrl = extract('qqCoverUrlRxp')
  const itunesUrl = extract('itunesCoverUrlRxp')
  const albummid = extract('qqAlbummidRxp')

  const qqGood = [
    'https://y.qq.com/music/photo_new/T002R500x500M0000025C2nU1Xf1Z7.jpg',
    'https://y.qq.com/music/photo_new/T002R150x150M0000025C2nU1Xf1Z7.jpg',
    'https://y.qq.com/music/photo_new/T002R500x500M0000025C2nU1Xf1Z7.png',
  ]
  const qqBad = [
    'http://y.qq.com/music/photo_new/T002R500x500M0000025C2nU1Xf1Z7.jpg',
    'https://evil.com/music/photo_new/T002R500x500M0000025C2nU1Xf1Z7.jpg',
    'https://y.qq.com/music/photo_new/T002R1000x1000M0000025C2nU1Xf1Z7.jpg',
    'https://y.qq.com/music/photo_new/T002R500x500M000../etc.jpg',
    'https://y.qq.com/music/photo_new/T002R500x500M000abc/../../x.jpg',
  ]
  check('QQ 合法 URL 通过白名单', qqGood.filter(u => !qqUrl.test(u)), [])
  check('QQ 非法 URL 被拒', qqBad.filter(u => qqUrl.test(u)), [])
  const itunesGood = [
    'https://is1-ssl.mzstatic.com/image/thumb/Music123/v4/abc/600x600bb.jpg',
    'https://a.b.mzstatic.com/image/thumb/x.png',
  ]
  const itunesBad = [
    'http://is1-ssl.mzstatic.com/image/thumb/Music123/v4/abc/600x600bb.jpg',
    'https://evil.com/image/thumb/x.jpg',
    'https://mzstatic.com.evil.com/image/thumb/x.jpg',
    'file:///etc/passwd',
  ]
  check('iTunes 合法 URL 通过白名单', itunesGood.filter(u => !itunesUrl.test(u)), [])
  check('iTunes 非法 URL 被拒', itunesBad.filter(u => itunesUrl.test(u)), [])
  check('albummid 只允许字母数字', ['0025C2nU1Xf1Z7', '../x', 'a-b', ''].filter(v => albummid.test(v)), ['0025C2nU1Xf1Z7'])
  check('QQ 候选 URL 由 albummid 重建（忽略渲染层 URL）', src.includes('buildQqCoverUrl(candidate.id, 500)'), true)
  check('search/apply 前校验本地文件 checkPath', /assertMusicInfo[\s\S]*?checkPath\(musicInfo\.meta\.filePath\)/.test(src) && /assertFileExist[\s\S]*?checkPath\(filePath\)/.test(src), true)
  check('apply 走主进程下载 downloadCoverImage', src.includes('downloadCoverImage(candidate.coverUrl)'), true)
  check('get_state/rollback 均校验路径（checkPath）', (src.match(/checkPath\(/g) ?? []).length >= 3, true)
}

// ---------- 6) 逐字失败降级路径 ----------
console.log('\n== 逐字失败降级 ==')
{
  const provider = await read('src/main/modules/mediaMatch/providers/qq.ts')
  const matcher = await read('src/main/modules/mediaMatch/matcher.ts')
  const rendererEvent = await read('src/main/modules/mediaMatch/rendererEvent.ts')
  const qqParse = await read('src/common/utils/mediaMatch/qqParse.ts')
  const qrc = await read('src/common/utils/lyricUtils/qrc.js')

  check('provider 只在 isUsableWordSync 后缓存/返回', /if \(!isUsableWordSync\(result\)\) return null[\s\S]*?lruPut\(wordSyncCache/.test(provider), true)
  check('provider 解码失败返回 null（不抛）', /if \(!decoded\) \{[\s\S]*?return null/.test(provider), true)
  check('matcher 包裹 try/catch 并降级 null', /getQqWordSync\(candidate, signal\)[\s\S]*?catch[\s\S]*?return null/.test(matcher), true)
  check('apply_lrc：QQ 先试逐字，失败再走一期行级', /wordSync = candidate\.source === 'qq' \? await getCandidateWordSync\(candidate\) : null/.test(rendererEvent) && /一期逻辑/.test(rendererEvent), true)
  check('行级兜底路径不写 [awlrc:]', /applyLrc\(musicInfo\.meta\.filePath, text\)[\s\S]*?hasWordSync: false/.test(rendererEvent), true)
  check('musicu 响应两级 code 都判', /code !== 0 \|\| reqCode !== 0/.test(qqParse), true)
  check('QRC 解码异常返回空串（静默降级）', /catch \{\s*return ''\s*\}/.test(qrc), true)
  check('get_word_sync handler 返回 null 而非抛错', /GetWordSyncParams[\s\S]*?return getCandidateWordSync\(candidate\)/.test(rendererEvent), true)
}

// ---------- 7) 写盘面：不写音频，只写同名 jpg/png/.lrc ----------
console.log('\n== 写盘面 ==')
{
  const targets = [
    'src/main/modules/coverMatch/coverFile.ts',
    'src/main/modules/coverMatch/rendererEvent.ts',
    'src/main/modules/coverMatch/matcher.ts',
    'src/main/modules/coverMatch/providers/qq.ts',
    'src/main/modules/coverMatch/providers/itunes.ts',
    'src/main/modules/mediaMatch/lrcFile.ts',
    'src/main/modules/mediaMatch/rendererEvent.ts',
  ]
  const writes = []
  for (const rel of targets) {
    const src = await read(rel)
    const lines = src.split('\n')
    lines.forEach((line, i) => {
      if (/fs\.(?:writeFile|appendFile|createWriteStream|copyFile|rename|unlink|rm)\(/.test(line)) {
        writes.push(`${rel}:${i + 1}: ${line.trim()}`)
      }
    })
  }
  const badWrites = writes.filter(line => /meta\.filePath|audioPath|\.flac|\.mp3|\.m4a|\.wav/.test(line))
  check('没有任何写/改音频文件的调用', badWrites, [])
  console.log('      写/改/删调用清单：')
  for (const line of writes) console.log('        ' + line)
  const coverWrites = writes.filter(w => w.startsWith('src/main/modules/coverMatch'))
  const lrcWrites = writes.filter(w => w.startsWith('src/main/modules/mediaMatch'))
  const contentWrites = list => list.filter(w => /fs\.writeFile\(/.test(w))
  check('封面内容写入只写 .tmp（tmpPath / rollback.tmp）', contentWrites(coverWrites).filter(w => !/(tmpPath|rollbackTmpPath)/.test(w)), [])
  check('歌词内容写入只写 .tmp（tmpPath / rollback.tmp）', contentWrites(lrcWrites).filter(w => !/(tmpPath|rollbackTmpPath)/.test(w)), [])
  check('封面所有写/改路径来自图片/备份/临时文件（无音频路径）', coverWrites.filter(w => !/(imagePath|targetPath|otherPath|backupPath|backup\.|tmpPath|rollbackTmpPath|stagedNew|stagedPath|staged\.|originalPath|filePath)/.test(w)), [])
  check('歌词所有写/改路径来自 lrc/备份/临时文件（无音频路径）', lrcWrites.filter(w => !/(lrcPath|backupPath|tmpPath|rollbackTmpPath|filePath)/.test(w)), [])
  check('cover 模块不接受 .lrc 文案扩展名作为写入目标（isAudioFilePath 已拒绝）', (await read('src/main/modules/coverMatch/coverFile.ts')).includes('audioExtRxp = /\\.(?:lrc|bak|tmp|jpg|jpeg|png|webp)$/i'), true)

  // 运行时：applyLrc 只在同目录生成同名 .lrc，音频不变
  const lrcFile = await import(pathToFileURL(path.join(DESKTOP, 'src/main/modules/mediaMatch/lrcFile.ts')).href)
  const dir = path.join(os.tmpdir(), `lx-qa-lrc-${Date.now()}-${process.pid}`)
  await fs.mkdir(dir, { recursive: true })
  const audio = path.join(dir, 'T - Song.flac')
  await fs.writeFile(audio, 'fake-audio')
  const body = '[ti:T]\n[00:00.000]你好'
  const res = await lrcFile.applyLrc(audio, body)
  check('applyLrc 写同名 .lrc（同目录同 stem）', res.lrcPath, path.join(dir, 'T - Song.lrc'))
  check('applyLrc 首次不产生 .bak', res.backupCreated, false)
  check('音频内容未变化', await fs.readFile(audio, 'utf8'), 'fake-audio')
  const files = (await fs.readdir(dir)).sort()
  check('目录内只新增同名 .lrc', files, ['T - Song.flac', 'T - Song.lrc'])
  const rollback = await lrcFile.rollbackLrc(audio)
  check('无备份时回退返回 false', rollback, false)
  await fs.rm(dir, { recursive: true, force: true })
}

// ---------- 8) 移动端零改动（仅原有 playback stall 遗留） ----------
console.log('\n== 移动端零改动 ==')
{
  const changed = execFileSync('git', ['-C', MOBILE, 'diff', '--name-only'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const untracked = execFileSync('git', ['-C', MOBILE, 'ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
  const diff = execFileSync('git', ['-C', MOBILE, 'diff'], { encoding: 'utf8' })
  const phase2Hits = [...changed, ...untracked].filter(f => /cover|word|qrc|lxlyric|mediaMatch/i.test(f))
  check('移动端改动文件不含二期功能文件', phase2Hits, [])
  check('移动端 diff 不含 [awlrc:]/qrc/cover_match/wordSync', /awlrc|qrc|cover_match|wordSync|lxlyric/i.test(diff), false)
  const mobileLocal = await readMobile('src/core/music/local.ts')
  check('移动端 parseLyric 仍会剥掉 [awlrc:]（只读兼容基线）', /tagRxp = \/\(\?:\^\|\\n\\s\*\)\\\[awlrc:/.test(mobileLocal), true)
  console.log(`      移动端现存改动（playback stall 遗留）：${[...changed, ...untracked].join(', ')}`)
}

// ---------- 9) 封面缓存击穿（应用后立即刷新） ----------
console.log('\n== 封面刷新链路 ==')
{
  const worker = await read('src/renderer/worker/main/music.ts')
  const cover = await read('src/renderer/core/music/cover.ts')
  check('同名图路径带 ?v=<mtimeMs>', worker.includes('return `${picture}?v=${stats.mtimeMs}`'), true)
  check('refreshPlayCover 重新 getPicPath + setMusicInfo({pic}) + picUpdated', /getPicPath\(/.test(cover) && /setMusicInfo\(\{ pic \}\)/.test(cover) && /picUpdated\(\)/.test(cover), true)
  check('refreshPlayCover 只在当前播放歌曲命中时刷新', /currentMusicInfo\.id != musicInfo\.id/.test(cover), true)
}

// ---------- 10) 菜单可用性 ----------
console.log('\n== 列表菜单 ==')
{
  const menu = await read('src/renderer/views/List/MusicList/useMenu.js')
  check('菜单项 matchCover 存在且受 itemMenuControl 控制', /action: 'matchCover'/.test(menu) && /itemMenuControl\.matchCover = fileExists/.test(menu), true)
  check('可用性 = local + filePath + checkPath', /const fileExists = musicInfo\.source === 'local'[\s\S]*?await checkPath\(musicInfo\.meta\.filePath\)/.test(menu), true)
  check('matchLyrics 行为未回归（同一 fileExists）', /itemMenuControl\.matchLyrics = fileExists/.test(menu), true)
}

console.log(failed ? `\nA5/B result: ${failed} failure(s)` : '\nA5/B result: 全部通过')
process.exit(failed ? 1 : 0)
