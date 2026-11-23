/**
 * Phase 4 独立 QA — A5：默认显示开关 + 设置迁移（两端真实 defaultSetting + migrateSetting + compareVer）。
 *
 * 做法：
 *   - 复制两端真实 `defaultSetting.ts` / `migrateSetting.ts` 到临时目录；
 *   - 从 `git show HEAD:...` 取 Phase 4 之前的 defaultSetting 作为「老配置」样本；
 *   - 从两端真实 utils 抽出 `compareVer`（避免依赖 electron / 模块大盘），迁移模块只改写这一处导入；
 *   - 断言：默认翻译 true / 罗马音 false；老配置（desktop 2.1.0 / mobile 2.0，及更老的 2.0.0 / 1.9.2）
 *     迁移后翻译 true 且 version 更新；新版本不重复迁移（不覆盖用户已存的 false）；罗马音不被改动；
 *     除 version 与翻译开关外其余设置键保持不变。
 *
 * 运行：node docs/qa/evidence/phase4-verify-settings.mjs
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
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-phase4-qa-settings-'))

const extractCompareVer = (repoDir, relPath, destName) => {
  const source = fs.readFileSync(path.join(repoDir, 'src', relPath), 'utf8')
  const start = source.indexOf('export function compareVer')
  if (start < 0) throw new Error(`compareVer not found in ${relPath}`)
  // 函数体以第一处行首 `}` 结束
  const end = source.indexOf('\n}', start)
  fs.writeFileSync(path.join(tmpRoot, destName), `${source.slice(start, end + 2).trim()}\n`, 'utf8')
}
extractCompareVer(desktopRepo, 'common/utils/index.ts', 'compareVerDesktop.ts')
extractCompareVer(mobileRepo, 'utils/index.ts', 'compareVerMobile.ts')

fs.writeFileSync(path.join(tmpRoot, 'defaultDesktop.ts'), fs.readFileSync(path.join(desktopRepo, 'src/common/defaultSetting.ts'), 'utf8'))
fs.writeFileSync(path.join(tmpRoot, 'defaultMobile.ts'), fs.readFileSync(path.join(mobileRepo, 'src/config/defaultSetting.ts'), 'utf8'))
fs.writeFileSync(
  path.join(tmpRoot, 'headDefaultDesktop.ts'),
  execFileSync('git', ['show', 'HEAD:src/common/defaultSetting.ts'], { cwd: desktopRepo, encoding: 'utf8' }),
)
fs.writeFileSync(
  path.join(tmpRoot, 'headDefaultMobile.ts'),
  execFileSync('git', ['show', 'HEAD:src/config/defaultSetting.ts'], { cwd: mobileRepo, encoding: 'utf8' }),
)

const desktopMigrateSource = fs.readFileSync(path.join(desktopRepo, 'src/common/utils/migrateSetting.ts'), 'utf8')
  .replace(/from '\.\/index'/g, "from './compareVerDesktop.ts'")
fs.writeFileSync(path.join(tmpRoot, 'migrateDesktop.ts'), desktopMigrateSource, 'utf8')
const mobileMigrateSource = fs.readFileSync(path.join(mobileRepo, 'src/config/migrateSetting.ts'), 'utf8')
  .replace(/(['"])@\/utils\1/g, "'./compareVerMobile.ts'")
fs.writeFileSync(path.join(tmpRoot, 'migrateMobile.ts'), mobileMigrateSource, 'utf8')

const load = async file => import(pathToFileURL(path.join(tmpRoot, file)).href)
const defaultDesktop = (await load('defaultDesktop.ts')).default
const defaultMobile = (await load('defaultMobile.ts')).default
const headDefaultDesktop = (await load('headDefaultDesktop.ts')).default
const headDefaultMobile = (await load('headDefaultMobile.ts')).default
const migrateDesktop = (await load('migrateDesktop.ts')).default
const migrateMobile = (await load('migrateMobile.ts')).default
const { compareVer: compareVerDesktop } = await load('compareVerDesktop.ts')
const { compareVer: compareVerMobile } = await load('compareVerMobile.ts')

const diffKeys = (before, after) => {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const changed = []
  for (const key of keys) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(key)
  }
  return changed.sort()
}

// ---------------------------------------------------------------------------
// A5-1 默认值
// ---------------------------------------------------------------------------
section('A5-1 默认显示开关（两端真实 defaultSetting）')
eq('桌面：默认 version', defaultDesktop.version, '2.1.1')
eq('桌面：默认打开翻译', defaultDesktop['player.isShowLyricTranslation'], true)
eq('桌面：罗马音默认仍关', defaultDesktop['player.isShowLyricRoma'], false)
ok('桌面：翻译/罗马音值均为 boolean', typeof defaultDesktop['player.isShowLyricTranslation'] === 'boolean' && typeof defaultDesktop['player.isShowLyricRoma'] === 'boolean')
eq('移动：默认 version', defaultMobile.version, '2.1')
eq('移动：默认打开翻译', defaultMobile['player.isShowLyricTranslation'], true)
eq('移动：罗马音默认仍关', defaultMobile['player.isShowLyricRoma'], false)
ok('移动：翻译/罗马音值均为 boolean', typeof defaultMobile['player.isShowLyricTranslation'] === 'boolean' && typeof defaultMobile['player.isShowLyricRoma'] === 'boolean')

section('A5-1 compareVer 行为前提')
eq('桌面：compareVer(2.1.0, 2.1.1) = -1', compareVerDesktop('2.1.0', '2.1.1'), -1)
eq('桌面：compareVer(2.1.1, 2.1.1) = 0', compareVerDesktop('2.1.1', '2.1.1'), 0)
eq('桌面：compareVer(2.1.1, 2.1.0) = 1', compareVerDesktop('2.1.1', '2.1.0'), 1)
eq('移动：compareVer(2.0, 2.1) = -1', compareVerMobile('2.0', '2.1'), -1)
eq('移动：compareVer(2.1, 2.1) = 0', compareVerMobile('2.1', '2.1'), 0)
eq('移动：compareVer(2.1, 2.0) = 1', compareVerMobile('2.1', '2.0'), 1)

// ---------------------------------------------------------------------------
// A5-2 老配置迁移：desktop 2.1.0 → 2.1.1
// ---------------------------------------------------------------------------
section('A5-2 桌面：老配置 2.1.0 迁移')
eq('HEAD 基线 version = 2.1.0', headDefaultDesktop.version, '2.1.0')
eq('HEAD 基线翻译默认关闭（老用户配置）', headDefaultDesktop['player.isShowLyricTranslation'], false)

const oldDesktop = JSON.parse(JSON.stringify(headDefaultDesktop))
const migratedDesktop = migrateDesktop(oldDesktop)
eq('迁移后翻译 = true（覆盖老的 false）', migratedDesktop['player.isShowLyricTranslation'], true)
eq('迁移后 version = 2.1.1', migratedDesktop.version, '2.1.1')
eq('迁移后罗马音保持 false', migratedDesktop['player.isShowLyricRoma'], false)
eq('迁移仅改动 version + 翻译开关', diffKeys(headDefaultDesktop, migratedDesktop), ['player.isShowLyricTranslation', 'version'])

const oldDesktopRomaOn = { ...JSON.parse(JSON.stringify(headDefaultDesktop)), 'player.isShowLyricRoma': true, 'player.isShowLyricTranslation': false }
const migratedRomaOn = migrateDesktop(oldDesktopRomaOn)
eq('老配置已开罗马音：迁移后罗马音仍 true（不被覆盖）', migratedRomaOn['player.isShowLyricRoma'], true)
eq('老配置已开罗马音：迁移后翻译 true', migratedRomaOn['player.isShowLyricTranslation'], true)

const veryOldDesktop = { version: '2.0.0', 'player.isShowLyricTranslation': false, 'player.isShowLyricRoma': true }
const migratedVeryOld = migrateDesktop(veryOldDesktop)
eq('2.0.0 连续迁移后翻译 true', migratedVeryOld['player.isShowLyricTranslation'], true)
eq('2.0.0 连续迁移后 version 2.1.1', migratedVeryOld.version, '2.1.1')
eq('2.0.0 连续迁移后罗马音仍 true', migratedVeryOld['player.isShowLyricRoma'], true)

// ---------------------------------------------------------------------------
// A5-3 桌面：新版本不重复迁移
// ---------------------------------------------------------------------------
section('A5-3 桌面：新装 / 已迁移版本不重复迁移')
const newInstallDesktop = JSON.parse(JSON.stringify(defaultDesktop))
const migratedNewInstall = migrateDesktop(newInstallDesktop)
eq('新装默认配置迁移：version 不变', migratedNewInstall.version, '2.1.1')
eq('新装默认配置迁移：翻译保持 true', migratedNewInstall['player.isShowLyricTranslation'], true)
eq('新装默认配置迁移：无任何键变化', diffKeys(defaultDesktop, migratedNewInstall), [])

const userOffDesktop = { ...JSON.parse(JSON.stringify(defaultDesktop)), 'player.isShowLyricTranslation': false }
const migratedUserOff = migrateDesktop(userOffDesktop)
eq('已是 2.1.1 且用户关闭翻译：不被强制改回 true（不重复迁移）', migratedUserOff['player.isShowLyricTranslation'], false)
eq('已是 2.1.1：version 不变', migratedUserOff.version, '2.1.1')

// ---------------------------------------------------------------------------
// A5-4 老配置迁移：mobile 2.0 → 2.1
// ---------------------------------------------------------------------------
section('A5-4 移动：老配置 2.0 迁移')
eq('HEAD 基线 version = 2.0', headDefaultMobile.version, '2.0')
eq('HEAD 基线翻译默认关闭（老用户配置）', headDefaultMobile['player.isShowLyricTranslation'], false)

const oldMobile = JSON.parse(JSON.stringify(headDefaultMobile))
const migratedMobile = migrateMobile(oldMobile)
eq('迁移后翻译 = true（覆盖老的 false）', migratedMobile['player.isShowLyricTranslation'], true)
eq('迁移后 version = 2.1', migratedMobile.version, '2.1')
eq('迁移后罗马音保持 false', migratedMobile['player.isShowLyricRoma'], false)
eq('迁移仅改动 version + 翻译开关', diffKeys(headDefaultMobile, migratedMobile), ['player.isShowLyricTranslation', 'version'])

const oldMobileRomaOn = { ...JSON.parse(JSON.stringify(headDefaultMobile)), 'player.isShowLyricRoma': true, 'player.isShowLyricTranslation': false }
const migratedMobileRomaOn = migrateMobile(oldMobileRomaOn)
eq('老配置已开罗马音：迁移后罗马音仍 true', migratedMobileRomaOn['player.isShowLyricRoma'], true)
eq('老配置已开罗马音：迁移后翻译 true', migratedMobileRomaOn['player.isShowLyricTranslation'], true)

// v2.0 之前的真实老配置形状：旧设置对象嵌套在 player 下
const veryOldMobile = { version: '1.9.2', player: { isShowLyricTranslation: false, isShowLyricRoma: true, isSavePlayTime: true } }
const migratedVeryOldMobile = migrateMobile(veryOldMobile)
eq('1.9.2 连续迁移后翻译 true', migratedVeryOldMobile['player.isShowLyricTranslation'], true)
eq('1.9.2 连续迁移后 version 2.1', migratedVeryOldMobile.version, '2.1')
eq('1.9.2 连续迁移后罗马音仍 true（先搬旧字段后不被覆盖）', migratedVeryOldMobile['player.isShowLyricRoma'], true)

// ---------------------------------------------------------------------------
// A5-5 移动：新版本不重复迁移
// ---------------------------------------------------------------------------
section('A5-5 移动：新装 / 已迁移版本不重复迁移')
const newInstallMobile = JSON.parse(JSON.stringify(defaultMobile))
const migratedNewInstallMobile = migrateMobile(newInstallMobile)
eq('新装默认配置迁移：version 不变', migratedNewInstallMobile.version, '2.1')
eq('新装默认配置迁移：翻译保持 true', migratedNewInstallMobile['player.isShowLyricTranslation'], true)
eq('新装默认配置迁移：无任何键变化', diffKeys(defaultMobile, migratedNewInstallMobile), [])

const userOffMobile = { ...JSON.parse(JSON.stringify(defaultMobile)), 'player.isShowLyricTranslation': false }
const migratedUserOffMobile = migrateMobile(userOffMobile)
eq('已是 2.1 且用户关闭翻译：不被强制改回 true（不重复迁移）', migratedUserOffMobile['player.isShowLyricTranslation'], false)
eq('已是 2.1：version 不变', migratedUserOffMobile.version, '2.1')

// 防止迁移函数原地修改 vs 返回新对象（两端实现都先浅拷贝；确认外部对象未被污染）
section('A5-6 迁移不改动传入对象')
const untouched = { version: '2.1.0', 'player.isShowLyricTranslation': false }
migrateDesktop(untouched)
eq('桌面：migrateSetting 不修改传入对象', untouched, { version: '2.1.0', 'player.isShowLyricTranslation': false })
const untouchedMobile = { version: '2.0', 'player.isShowLyricTranslation': false }
migrateMobile(untouchedMobile)
eq('移动：migrateSetting 不修改传入对象', untouchedMobile, { version: '2.0', 'player.isShowLyricTranslation': false })

console.log(`\nresult: ${passed} passed, ${failed} failed`)
if (failed) console.log(`failures:\n- ${failures.join('\n- ')}`)
try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
process.exit(failed ? 1 : 0)
