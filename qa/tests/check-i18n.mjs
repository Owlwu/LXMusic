/**
 * i18n key 集合比对（两端）：新增 key 是否在各自所有语言包里齐全；
 * 以及新功能代码里实际引用到的 key 是否都存在（含动态拼接的两个前缀）。
 * 用法：node docs/qa/tests/check-i18n.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '../../..')

const prefixes = ['lyrics_match', 'lyric_menu__', 'list__match_lyrics', 'cover_match', 'batch_match__']
let failed = 0
const fail = msg => { failed++; console.log(`FAIL ${msg}`) }

const scanUsedKeys = (repoDir, dirs, rxp) => {
  const used = new Set()
  const walk = p => {
    if (!fs.existsSync(p)) return
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(ts|tsx|js|vue)$/.test(entry.name)) continue
      const text = fs.readFileSync(full, 'utf8')
      for (const match of text.matchAll(rxp)) used.add(match[1])
    }
  }
  for (const d of dirs) walk(path.join(repoDir, d))
  return used
}

for (const repo of ['lx-music-desktop', 'lx-music-mobile']) {
  const repoDir = path.join(root, repo)
  const langDir = path.join(repoDir, 'src/lang')
  const files = fs.readdirSync(langDir).filter(f => /^(zh-cn|zh-tw|en-us|ko-kr)\.json$/.test(f))
  const data = {}
  for (const file of files) {
    try {
      data[file] = JSON.parse(fs.readFileSync(path.join(langDir, file), 'utf8'))
    } catch (err) {
      fail(`${repo}/${file} JSON 解析失败: ${err.message}`)
      data[file] = {}
    }
  }
  const primary = data['zh-cn.json'] ?? {}
  const newKeys = Object.keys(primary).filter(key => prefixes.some(p => key.startsWith(p)))
  console.log(`\n[${repo}] 语言包: ${files.join(', ')}`)
  console.log(`  新增功能 key（以 zh-cn.json 为基准）: ${newKeys.length}`)

  for (const [file, dict] of Object.entries(data)) {
    const missing = newKeys.filter(key => !(key in dict))
    const extra = Object.keys(dict).filter(key => prefixes.some(p => key.startsWith(p)) && !(key in primary))
    if (missing.length) fail(`${repo}/${file} 缺少 key: ${missing.join(', ')}`)
    if (extra.length) console.log(`  note ${repo}/${file} 多出 key（其他语言有/zh-cn 无）: ${extra.join(', ')}`)
  }
  if (!newKeys.length) fail(`${repo} 未找到新增 key`)

  // Phase 6：batch_match__ 的 {占位符} 必须与 zh-cn 一致（防止翻译时丢 {count}/{name}）
  const placeholderList = value => [...String(value).matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
  const batchKeys = newKeys.filter(key => key.startsWith('batch_match__'))
  for (const [file, dict] of Object.entries(data)) {
    if (file === 'zh-cn.json') continue
    for (const key of batchKeys) {
      if (!(key in dict)) continue
      if (placeholderList(dict[key]) !== placeholderList(primary[key])) {
        fail(`${repo}/${file} key "${key}" 占位符不一致: 期望 {${placeholderList(primary[key])}}，实际 {${placeholderList(dict[key])}}`)
      }
    }
  }

  const used = scanUsedKeys(repoDir, ['src'], /(?:\bt|\$t)\('([a-z0-9_]+)'/g)
  // 动态拼接的前缀（如 $t('lyrics_match__source_' + source)）不当作完整 key
  const usedNew = [...used].filter(key => prefixes.some(p => key.startsWith(p)) && !key.endsWith('_'))
  for (const key of usedNew) {
    for (const [file, dict] of Object.entries(data)) {
      if (!(key in dict)) fail(`${repo} 代码引用 key "${key}" 在 ${file} 缺失`)
    }
  }
  // 动态拼接 key
  const dynamic = repo === 'lx-music-desktop'
    ? ['lyrics_match__source_lrclib', 'lyrics_match__source_qq', 'lyrics_match__source_netease', 'lyric_menu__source_embedded', 'lyric_menu__source_lrc', 'lyric_menu__source_none']
    : ['lyrics_match_source_embedded', 'lyrics_match_source_lrc', 'lyrics_match_source_none', 'lyrics_match_source_netease']
  for (const key of dynamic) {
    for (const [file, dict] of Object.entries(data)) {
      if (!(key in dict)) fail(`${repo} 动态 key "${key}" 在 ${file} 缺失`)
    }
  }
  // 代码里出现了但语言包没有的 key（仅统计新前缀）
  const missingInZh = usedNew.filter(key => !(key in primary))
  if (missingInZh.length) fail(`${repo} 代码引用但 zh-cn.json 缺失: ${missingInZh.join(', ')}`)
  console.log(`  代码引用新 key 数量: ${usedNew.length}`)
}

console.log(failed ? `\ni18n result: ${failed} failure(s)` : '\ni18n result: 全部通过')
process.exit(failed ? 1 : 0)
