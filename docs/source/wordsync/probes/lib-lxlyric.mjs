// QRC / KRC / YRC -> LX lxlyric 的纯函数转换库（无依赖，可直接移植到 TS）
//
// 目标格式（以桌面端代码为准，勿凭记忆改）：
//   .lrc 行级正文：  [mm:ss.xxx]行文本
//   逐字 lxlyric：   [mm:ss.xxx]<相对行首start,dur>字<...>字...
//   [awlrc:] 标签：  [awlrc:lrc:<b64>,awlrc:<b64 lxlyric>]
//
// 依据（两份都在仓库里）：
//   1) src/common/utils/lyricUtils/kg.js：KRC -> lxlyric 的产物形状
//      —— 行标签固定 3 位小数（毫秒），词级标签 <start,dur> 去掉第 3 位。
//   2) src/common/utils/lyric-font-player/{line-player.js,font-player.js}：
//      —— line-player 的 msTimeRxp 只认 \.\d{3} 为"毫秒"，否则按"补零到 3 位"处理
//         （即 .xx 被当作百分秒）；font-player 用 <start,dur> 直接当毫秒喂 Animation。
//      结论：lxlyric 里行标签必须写 3 位小数（毫秒），词级 start 是**相对行首**的毫秒。
//
// 三种源的原始格式差异（本文件负责抹平）：
//   QRC: [行start,行dur] + 字(start,dur)  —— 标签在**文字后面**，start 为绝对毫秒
//   KRC: [行start,行dur] + <start,dur,0>字 —— 标签在**文字前面**，start 为**相对行首**
//   YRC: [行start,行dur] + (start,dur,0)字 —— 标签在**文字前面**，start 为绝对毫秒

const LINE_TAG = /^\[(\d+),(\d+)\]/
/** QRC 词级标签：(start,dur) —— 只匹配"两个数字"，不匹配三位 */
const QRC_WORD_TAG = /\((\d+),(\d+)\)/g
/** KRC/YRC 词级标签：(start,dur,flag) 或 <start,dur,flag> */
const FLAG_WORD_TAG_KRC = /<(\d+),(\d+)(?:,(\d+))?>/g
const FLAG_WORD_TAG_YRC = /\((\d+),(\d+)(?:,(\d+))?\)/g

/** 毫秒 -> lxlyric 行标签（3 位小数 = 毫秒，见文件头） */
export const formatLxTime = (ms) => {
  const n = Math.max(0, Math.round(ms))
  const m = Math.floor(n / 60000)
  const s = Math.floor((n % 60000) / 1000)
  const f = n % 1000
  return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}]`
}

/** 从一行里按"标签在文字之后"（QRC）切词；返回 { words, text, trailing } */
const tokenizeTagAfterText = (body) => {
  const words = []
  let lastEnd = 0
  let trailing = ''
  QRC_WORD_TAG.lastIndex = 0
  let m
  const matches = []
  while ((m = QRC_WORD_TAG.exec(body))) matches.push({ start: +m[1], dur: +m[2], tagStart: m.index, tagEnd: m.index + m[0].length })
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const text = body.slice(lastEnd, cur.tagStart)
    words.push({ start: cur.start, dur: cur.dur, text })
    lastEnd = cur.tagEnd
  }
  trailing = body.slice(lastEnd)
  return { words, trailing }
}

/** 从一行里按"标签在文字之前"（KRC/YRC）切词 */
const tokenizeTagBeforeText = (body, rxp) => {
  rxp.lastIndex = 0
  const matches = []
  let m
  while ((m = rxp.exec(body))) matches.push({ start: +m[1], dur: +m[2], tagStart: m.index, tagEnd: m.index + m[0].length })
  const words = []
  let prefix = matches.length ? body.slice(0, matches[0].tagStart) : body
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const next = matches[i + 1]
    const text = body.slice(cur.tagEnd, next ? next.tagStart : body.length)
    words.push({ start: cur.start, dur: cur.dur, text })
  }
  return { words, prefix }
}

/**
 * 通用解析：把三种源的文本统一成 { tags, lines }
 * lines: [{ start, dur, words: [{ startAbs, dur, text }] }]
 * tags:  非 "数字时间轴" 的 [xxx:yyy] 行（ti/ar/al/by/offset/kana/language…）
 */
const parseCommon = (text, { tagStyle, wordStartRelative }) => {
  const src = (text ?? '').replace(/\r\n?/g, '\n')
  const tags = []
  const lines = []
  for (const raw of src.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) continue
    const lm = LINE_TAG.exec(line.trim())
    if (!lm) {
      if (/^\s*\[[^\]]*]/.test(line)) tags.push(line.trim())
      continue
    }
    const start = +lm[1]
    const dur = +lm[2]
    const body = line.trim().slice(lm[0].length)
    let words
    if (tagStyle === 'after') {
      words = tokenizeTagAfterText(body).words
    } else {
      const { words: w } = tokenizeTagBeforeText(body, tagStyle === 'yrc' ? FLAG_WORD_TAG_YRC : FLAG_WORD_TAG_KRC)
      words = w
    }
    const norm = words.map(w => ({
      startAbs: wordStartRelative ? start + w.start : w.start,
      dur: w.dur,
      text: w.text,
    }))
    lines.push({ start, dur, words: norm })
  }
  return { tags, lines }
}

/** QQ QRC：词级 start 为绝对毫秒，标签在文字之后 */
export const parseQrc = (text) => parseCommon(text, { tagStyle: 'after', wordStartRelative: false })
/** 酷狗 KRC：词级 start 相对行首，标签 <start,dur,flag> 在文字之前 */
export const parseKrc = (text) => parseCommon(text, { tagStyle: 'krc', wordStartRelative: true })
/** 网易云 YRC：词级 start 绝对毫秒，标签 (start,dur,flag) 在文字之前 */
export const parseYrc = (text) => parseCommon(text, { tagStyle: 'yrc', wordStartRelative: false })

/** 行的纯文本（去掉所有词级标签） */
export const lineText = (words) => words.map(w => w.text).join('')

/**
 * 生成 lxlyric：只有"带词级标签且去空白后非空"的行才输出；
 * 词级 start 转为相对行首，负数按 0 截断（与上游 tx parse 一致）。
 * 注意：lxlyric 里只保留 [offset:]（上游 tx parse 对 [offset 行同时写入 lrc 与 lxlrc，
 * 而 [ti:]/[ar:]/[al:]/[by:] 只进行级 LRC）——line-player 会忽略无时间轴的行，多的标签是纯负担。
 */
export const toLxlyric = (parsed) => {
  const out = []
  for (const t of parsed.tags) {
    if (/^\[offset:/i.test(t)) out.push(t)
  }
  for (const line of parsed.lines) {
    const words = line.words.filter(w => w.text !== '')
    if (!words.length) continue
    if (!lineText(words).trim()) continue
    const body = words.map(w => {
      const rel = Math.max(0, Math.round(w.startAbs - line.start))
      return `<${rel},${Math.max(0, Math.round(w.dur))}>${w.text}`
    }).join('')
    out.push(`${formatLxTime(line.start)}${body}`)
  }
  return out.join('\n')
}

/** 生成行级 LRC：与 lxlyric 用同一批行、同一时间标签，保证"逐字/行级"切换不跳行 */
export const toLrc = (parsed) => {
  const out = []
  for (const t of parsed.tags) {
    if (/^\[(ti|ar|al|by|offset):/i.test(t)) out.push(t)
  }
  for (const line of parsed.lines) {
    const text = lineText(line.words.filter(w => w.text !== ''))
    if (!text.trim()) continue
    out.push(`${formatLxTime(line.start)}${text}`)
  }
  return out.join('\n')
}

/** 诊断信息，供覆盖率表格使用 */
export const stats = (parsed) => {
  let wordLines = 0
  let wordTags = 0
  let chars = 0
  let emptyLines = 0
  for (const line of parsed.lines) {
    const text = lineText(line.words)
    if (!text.trim()) { emptyLines++; continue }
    if (line.words.length) { wordLines++; wordTags += line.words.length }
    chars += [...text].length
  }
  return { lines: parsed.lines.length, wordLines, wordTags, chars, emptyLines }
}

/**
 * 拼 [awlrc:...] 标签（顺序与上游 buildAwlyric 一致：lrc, tlrc, rlrc, awlrc）
 * @param {{lyric?:string,tlyric?:string,rlyric?:string,lxlyric?:string}} parts
 */
export const buildAwlrcTag = (parts) => {
  const seg = []
  const push = (key, value) => {
    const v = (value ?? '').trim()
    if (v) seg.push(`${key}:${Buffer.from(v, 'utf8').toString('base64')}`)
  }
  push('lrc', parts.lyric)
  push('tlrc', parts.tlyric)
  push('rlrc', parts.rlyric)
  push('awlrc', parts.lxlyric)
  return seg.length ? `[awlrc:${seg.join(',')}]` : ''
}

/**
 * 拼最终 .lrc 文件文本：正文 + 空行 + [awlrc:] + 结尾换行
 * （与上游 buildLyrics 的 `lrc.trim() + '\n\n' + tag + '\n'` 等价；
 *   tagRxp /(?:^|\n\s*)\[awlrc:([^\]]+)]/ 要求标签独占一行。）
 */
export const buildLrcFile = (body, awlrcTag) => {
  const b = (body ?? '').replace(/\r\n?/g, '\n').trimEnd()
  if (!awlrcTag) return b + '\n'
  return `${b}\n\n${awlrcTag}\n`
}
