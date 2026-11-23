/**
 * Phase 3 移动端封面匹配 QA 快照：HEAD / git status / 逐文件 SHA256 / 门禁退出码汇总。
 * 只读，不修改任何文件。运行：
 *   node docs/qa/evidence/phase3-snapshot.mjs > docs/qa/evidence/phase3-snapshot.log
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(scriptDir, '../../..')
const repoRoot = path.join(workspaceRoot, 'lx-music-mobile')
const evidenceDir = scriptDir

const run = (cmd, args, cwd = repoRoot) => execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trimEnd()
const sha256 = filePath => createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
const exists = filePath => fs.existsSync(filePath)
const walk = (absolute, base = '') => {
  const out = []
  if (!exists(absolute)) return out
  const stats = fs.statSync(absolute)
  if (stats.isFile()) return [base]
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    out.push(...walk(path.join(absolute, entry.name), base ? `${base}/${entry.name}` : entry.name))
  }
  return out
}

console.log('== Phase 3 mobile cover-match QA snapshot ==')
console.log(`time: ${new Date().toISOString()} (${new Date().toString()})`)
console.log(`workspace: ${workspaceRoot}`)
console.log(`repo:      ${repoRoot}`)

console.log('\n== git ==')
console.log(`HEAD: ${run('git', ['rev-parse', 'HEAD'])}`)
console.log(`short: ${run('git', ['rev-parse', '--short', 'HEAD'])}`)
console.log(`branch: ${run('git', ['rev-parse', '--abbrev-ref', 'HEAD'])}`)
console.log('recent commits:')
console.log(run('git', ['log', '--oneline', '-3']))
const status = run('git', ['status', '--porcelain=v1']).split(/\r?\n/).filter(Boolean)
console.log(`\nstatus entries: ${status.length}`)
for (const line of status) console.log(`  ${line}`)
console.log('\ndiff --stat:')
console.log(run('git', ['diff', '--stat', 'HEAD']))
const untrackedStat = []
for (const line of status) {
  if (!line.startsWith('??')) continue
  const rel = line.slice(3).replace(/\/$/, '')
  const files = walk(path.join(repoRoot, rel), rel)
  for (const file of files) untrackedStat.push(`${file} (${fs.statSync(path.join(repoRoot, file)).size} bytes)`)
}
console.log('\nuntracked files:')
for (const line of untrackedStat) console.log(`  ${line}`)

console.log('\n== product file SHA256 (changed + new) ==')
const productFiles = new Set()
for (const line of run('git', ['diff', '--name-only', 'HEAD']).split(/\r?\n/).filter(Boolean)) productFiles.add(line)
for (const line of status) {
  if (!line.startsWith('??')) continue
  const rel = line.slice(3).replace(/\/$/, '')
  for (const file of walk(path.join(repoRoot, rel), rel)) productFiles.add(file)
}
for (const file of [...productFiles].sort()) {
  const absolute = path.join(repoRoot, file)
  console.log(`${sha256(absolute)}  ${file}  (${fs.statSync(absolute).size} bytes)`)
}
console.log(`product files hashed: ${productFiles.size}`)

console.log('\n== build artifacts cleanup ==')
for (const rel of ['index.android.bundle', 'res']) {
  console.log(`${rel}: ${exists(path.join(repoRoot, rel)) ? 'PRESENT (FAIL)' : 'absent (ok)'}`)
}

console.log('\n== gate exit codes (from evidence logs) ==')
const gateLogs = [
  ['phase3-tsc.log', /TSC_EXIT=(\d+)/],
  ['phase3-lint.log', /LINT_EXIT=(\d+)/],
  ['phase3-test-cover-match.log', /TEST_EXIT=(\d+)/],
  ['phase3-buildtest.log', /BUILDTEST_EXIT=(\d+)/],
  ['phase3-i18n.log', /I18N_EXIT=(\d+)/],
  ['phase3-verify-cover.log', /A1-A4 result: (\d+) passed, (\d+) failed/],
  ['phase3-verify-static.log', /A5\/A6\/A8\/A9\/UI result: (\d+) passed, (\d+) failed/],
]
for (const [file, rxp] of gateLogs) {
  const absolute = path.join(evidenceDir, file)
  if (!exists(absolute)) {
    console.log(`${file}: MISSING`)
    continue
  }
  const text = fs.readFileSync(absolute, 'utf8')
  const match = text.match(rxp)
  if (match) console.log(`${file}: ${match[0]}`)
  else {
    const tail = text.split(/\r?\n/).filter(Boolean).slice(-2).join(' | ')
    console.log(`${file}: (no marker) tail: ${tail}`)
  }
}

console.log('\n== evidence file SHA256 ==')
for (const file of walk(evidenceDir).sort()) {
  const absolute = path.join(evidenceDir, file)
  if (!/\.(mjs|log)$/.test(file)) continue
  if (file === 'phase3-snapshot.log') continue // 本文件正在被重定向写入
  console.log(`${sha256(absolute)}  ${file}  (${fs.statSync(absolute).size} bytes)`)
}

console.log('\n== snapshot result ==')
const expected = [
  ' M src/core/music/local.ts',
  ' M src/lang/en-us.json',
  ' M src/lang/zh-cn.json',
  ' M src/lang/zh-tw.json',
  ' M src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx',
  ' M src/screens/Home/Views/Mylist/MusicList/index.tsx',
  ' M src/types/music.d.ts',
  ' M src/utils/lrcFile.ts',
  '?? src/components/CoverMatchModal/',
  '?? src/core/coverMatch/',
  '?? src/utils/coverFile.ts',
  '?? src/utils/coverMatch/',
  '?? src/utils/localPathCheck.ts',
  '?? tests/',
].sort()
const okStatus = status.slice().sort().join('\n') === expected.join('\n')
const okArtifacts = !exists(path.join(repoRoot, 'index.android.bundle')) && !exists(path.join(repoRoot, 'res'))
console.log(`git status == 14 expected changes: ${okStatus}`)
console.log(`build artifacts removed: ${okArtifacts}`)
console.log(`snapshot: ${okStatus && okArtifacts ? 'ok' : 'FAIL'}`)
