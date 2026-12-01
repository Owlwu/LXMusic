/**
 * Phase 4 独立 QA — 快照：两端 HEAD / git status / 逐文件 SHA256 / 门禁退出码汇总。
 *
 * 运行：
 *   node docs/qa/evidence/phase4-snapshot.mjs > docs/qa/evidence/phase4-snapshot.log 2>&1
 * （脚本只读仓库与 evidence 日志，不修改任何产品文件）
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')
const evidenceDir = path.join(root, 'docs/qa/evidence')

const run = (cmd, args, cwd) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim() }
  } catch (err) {
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || String(err.message) }
  }
}
const git = (repo, args) => run('git', args, repo).out
const sha256 = data => createHash('sha256').update(data).digest('hex')
const fileSha = file => fs.existsSync(file) ? sha256(fs.readFileSync(file)) : '(absent)'
const pad = (value, width) => String(value).padEnd(width)

console.log('Phase 4 QA snapshot')
console.log(`time: ${new Date().toISOString()}`)
console.log(`cwd: ${root}`)
console.log(`node: ${process.version}`)
const npmVer = process.platform === 'win32'
  ? run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'npm', '--version'], root).out
  : run('npm', ['--version'], root).out
console.log(`npm: ${npmVer}`)
console.log(`os: ${process.platform} ${process.arch}`)
console.log('')

// ---------------------------------------------------------------------------
// 门禁退出码 / 测试数字汇总（解析原始日志，日志由 cmd 原样重定向）
// ---------------------------------------------------------------------------
const readLog = name => {
  const file = path.join(evidenceDir, name)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}
const gateLogs = [
  'phase4-lint-desktop.log',
  'phase4-tests-desktop.log',
  'phase4-build-desktop.log',
  'phase4-tsc-mobile.log',
  'phase4-lint-mobile.log',
  'phase4-tests-mobile.log',
  'phase4-buildtest-mobile.log',
  'phase4-i18n.log',
  'phase4-verify-provider.log',
  'phase4-verify-lyric.log',
  'phase4-verify-settings.log',
  'phase4-verify-static.log',
]
console.log('== 门禁/验证日志汇总 ==')
const gateSummary = []
for (const name of gateLogs) {
  // webpack 输出含 ANSI 颜色码；解析前先剥离，避免污染退出码/名称
  const text = readLog(name).replace(/\x1b\[[0-9;]*m/g, '')
  const exits = [...text.matchAll(/^\[([^\]]*?)exit code:\s*(\d+)]\s*$/gm)].map(match => ({ name: match[1].trim() || 'main', code: Number(match[2]) }))
  const results = [...text.matchAll(/result:\s*(\d+) passed,\s*(\d+) failed/g)].map(match => ({ passed: Number(match[1]), failed: Number(match[2]) }))
  const i18n = /i18n result: (.+)/.exec(text)?.[1]
  const failedGates = exits.filter(item => item.code !== 0)
  const failedTests = results.filter(item => item.failed !== 0)
  const ok = text.length > 0 && failedGates.length === 0 && failedTests.length === 0 && (!i18n || i18n.includes('全部通过'))
  gateSummary.push({ name, ok, exits, results, i18n })
  console.log(`\n[${name}] ${text ? (ok ? 'PASS' : 'FAIL') : 'MISSING'}`)
  for (const exit of exits) console.log(`  exit ${pad(exit.name, 26)} ${exit.code}`)
  for (const result of results) console.log(`  result                    ${result.passed} passed, ${result.failed} failed`)
  if (i18n) console.log(`  i18n                      ${i18n}`)
}
console.log('')

// ---------------------------------------------------------------------------
// 仓库快照
// ---------------------------------------------------------------------------
const repoSnapshot = (label, repo) => {
  console.log(`== ${label}：${repo} ==`)
  console.log(`HEAD: ${git(repo, ['rev-parse', 'HEAD'])}`)
  console.log(`branch: ${git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])}`)
  console.log(`status:`)
  const status = run('git', ['status', '--porcelain'], repo).out
  console.log(status ? status.split('\n').map(line => `  ${line}`).join('\n') : '  (clean)')
  const files = status ? status.split('\n').filter(Boolean).map(line => ({
    code: line.slice(0, 2).trim() || '??',
    file: line.slice(3).trim(),
  })) : []
  console.log('per-file SHA256 (working tree / HEAD blob):')
  for (const item of files) {
    const working = path.join(repo, item.file)
    const headBlob = item.code === '??' ? { ok: false, out: '' } : run('git', ['show', `HEAD:${item.file}`], repo)
    console.log(`  ${pad(item.code, 3)} ${pad(item.file, 62)} work=${fileSha(working)} head=${headBlob.ok ? sha256(headBlob.out) : '(untracked)'}`)
  }
  const pkg = path.join(repo, 'package.json')
  const pkgDiff = run('git', ['diff', '--stat', 'HEAD', '--', 'package.json'], repo).out
  console.log(`package.json sha256: ${fileSha(pkg)}`)
  console.log(`package.json diff: ${pkgDiff ? pkgDiff : '(none)'}`)
  const diffStat = git(repo, ['diff', '--stat', 'HEAD'])
  console.log('diff --stat HEAD:')
  console.log(diffStat ? diffStat.split('\n').map(line => `  ${line}`).join('\n') : '  (none)')
  console.log('')
}
repoSnapshot('desktop（基线 84b108e5）', path.join(root, 'lx-music-desktop'))
repoSnapshot('mobile（基线 c16c5695）', path.join(root, 'lx-music-mobile'))

console.log('== 构建产物检查 ==')
const desktopBuild = path.join(root, 'lx-music-desktop', 'build')
const mobileBundle = path.join(root, 'lx-music-mobile', 'index.android.bundle')
const mobileRes = path.join(root, 'lx-music-mobile', 'res')
console.log(`desktop build/ 目录存在（gitignored，QA 结束已清理）: ${fs.existsSync(desktopBuild)}`)
console.log(`mobile 根 index.android.bundle 存在: ${fs.existsSync(mobileBundle)}`)
console.log(`mobile 根 res/ 存在: ${fs.existsSync(mobileRes)}`)
console.log('')

const allGatesOk = gateSummary.every(item => item.ok)
console.log(`== 汇总 ==`)
console.log(`门禁/验证日志全部通过: ${allGatesOk}`)
console.log(`QC 断言总数: ${gateSummary.filter(item => item.name.startsWith('phase4-verify')).reduce((sum, item) => sum + item.results.reduce((s, r) => s + r.passed, 0), 0)} passed / ${gateSummary.filter(item => item.name.startsWith('phase4-verify')).reduce((sum, item) => sum + item.results.reduce((s, r) => s + r.failed, 0), 0)} failed`)
process.exit(allGatesOk ? 0 : 1)
