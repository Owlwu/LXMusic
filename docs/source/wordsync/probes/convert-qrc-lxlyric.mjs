// 把 fixtures 里的 QRC/KRC/YRC 原文转成 lxlyric + 行级 LRC + 完整 .lrc（含 [awlrc:]）
// 运行：node docs/source/wordsync/probes/convert-qrc-lxlyric.mjs
// 产物：docs/source/wordsync/fixtures/<name>.lxlyric.txt / .line.lrc / .full.lrc
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  parseQrc, parseKrc, parseYrc, toLxlyric, toLrc, stats, buildAwlrcTag, buildLrcFile,
} from './lib-lxlyric.mjs'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const FIX = path.join(HERE, '..', 'fixtures')

/** 从 lxlyric 里剥掉词级标签，得到与行级 LRC 应当一致的正文 */
const stripWordTags = lx => lx.replace(/<\d+,\d+>/g, '')

/** 逐行对比两个多行文本是否完全一致 */
const sameLines = (a, b) => {
  const la = a.split('\n')
  const lb = b.split('\n')
  if (la.length !== lb.length) return { ok: false, reason: `行数不同 ${la.length} vs ${lb.length}`, la, lb }
  for (let i = 0; i < la.length; i++) {
    if (la[i] !== lb[i]) return { ok: false, reason: `第 ${i + 1} 行不同`, la, lb }
  }
  return { ok: true }
}

const rows = []

async function convert(entry, kind) {
  const { dir, name: file } = entry
  const text = await fs.readFile(path.join(dir, file), 'utf8')
  const parsed = kind === 'qrc' ? parseQrc(text) : kind === 'krc' ? parseKrc(text) : parseYrc(text)
  const lxlyric = toLxlyric(parsed)
  const lineLrc = toLrc(parsed)
  const st = stats(parsed)
  const tag = buildAwlrcTag({ lyric: lineLrc, lxlyric })
  const full = buildLrcFile(lineLrc, tag)

  const base = file.replace(/\.(decoded\.(qrc|krc|yrc)|decoded)\.txt$/, '').replace(/\.txt$/, '')
  const outBase = base.replace(/\.(qrc|krc|yrc)$/, '')
  await fs.writeFile(path.join(dir, `${outBase}.lxlyric.txt`), lxlyric + '\n', 'utf8')
  await fs.writeFile(path.join(dir, `${outBase}.line.lrc`), lineLrc + '\n', 'utf8')
  await fs.writeFile(path.join(dir, `${outBase}.full.lrc`), full, 'utf8')

  // 不变量 1：lxlyric 去掉词级标签后的"歌词行"必须与行级 LRC 的"歌词行"逐行一致
  const isTagLine = l => /^\[(ti|ar|al|by|offset):/i.test(l)
  const lxBody = lxlyric.split('\n').filter(l => l && !isTagLine(l)).map(stripWordTags)
  const lrcBody = lineLrc.split('\n').filter(l => l && !isTagLine(l))
  const inv1 = sameLines(lxBody.join('\n'), lrcBody.join('\n'))
  // 不变量 2：lxlyric 的每一行（除 [offset:] 标签行）都必须是 [mm:ss.xxx]<...>
  const badLines = lxlyric.split('\n').filter(l => l && !/^\[offset:/i.test(l) && !/^\[\d{2,}:\d{2}\.\d{3}]<\d+,\d+>/.test(l))
  // 不变量 3：每个 <key>:<b64> 段必须是纯 base64（不能出现逗号/方括号，否则 split(',') 与 tagRxp 会断）
  const payload = tag.replace(/^\[awlrc:/, '').replace(/]$/, '')
  const segs = payload ? payload.split(',') : []
  const inv3 = segs.length > 0 && segs.every(s => /^(lrc|tlrc|rlrc|awlrc):[A-Za-z0-9+/=]+$/.test(s))

  rows.push({
    file: path.basename(file),
    kind,
    lines: st.lines,
    wordLines: st.wordLines,
    wordTags: st.wordTags,
    chars: st.chars,
    emptyLines: st.emptyLines,
    lxLines: lxlyric.split('\n').filter(Boolean).length,
    inv1: inv1.ok ? 'OK' : `FAIL(${inv1.reason})`,
    inv2: badLines.length ? `FAIL(${badLines.length})` : 'OK',
    inv3: inv3 ? 'OK' : 'FAIL',
    tagBytes: Buffer.byteLength(tag),
  })
}

const files = []
for (const dir of [FIX, path.join(FIX, 'coverage')]) {
  let list = []
  try { list = await fs.readdir(dir) } catch { continue }
  for (const f of list) files.push({ dir, name: f })
}
const pick = re => files.filter(x => re.test(x.name))
const qrc = pick(/\.decoded\.qrc\.txt$/)
const krc = pick(/\.decoded\.krc\.txt$/)
const yrc = pick(/\.decoded\.yrc\.txt$/)

for (const f of qrc) await convert(f, 'qrc')
for (const f of krc) await convert(f, 'krc')
for (const f of yrc) await convert(f, 'yrc')

console.log('转换结果与不变量检查\n')
const pad = (s, n) => String(s).padEnd(n)
console.log(pad('file', 34), pad('kind', 5), pad('行', 4), pad('带词行', 6), pad('词标签', 7), pad('字数', 5), pad('lx行', 5), pad('inv1', 8), pad('inv2', 6), pad('inv3', 5), 'tagByte')
for (const r of rows) {
  console.log(pad(r.file, 34), pad(r.kind, 5), pad(r.lines, 4), pad(r.wordLines, 6), pad(r.wordTags, 7), pad(r.chars, 5), pad(r.lxLines, 5), pad(r.inv1, 8), pad(r.inv2, 6), pad(r.inv3, 5), r.tagBytes)
}
const failed = rows.filter(r => r.inv1 !== 'OK' || r.inv2 !== 'OK' || r.inv3 !== 'OK')
console.log(`\n${failed.length ? '✗ 有失败项: ' + failed.map(f => f.file).join(', ') : '✓ 全部不变量通过'}`)
