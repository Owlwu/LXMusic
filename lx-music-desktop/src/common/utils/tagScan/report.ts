import path from 'node:path'
import type { Finding } from './index'

export interface Row extends Finding {
  file: string
  track: number
  feedback?: string
  expected?: string
}

export const summarize = (results: Array<{ file: string, findings: Finding[] }>) => {
  let affected = 0
  let failed = 0
  const counts: Record<string, number> = {}
  const rows: Row[] = []
  results.forEach(({ file, findings }, track) => {
    if (findings.some(f => f.status === 'error')) failed++
    else if (findings.some(f => f.status !== 'normal')) affected++
    for (const finding of findings) {
      counts[finding.status] = (counts[finding.status] ?? 0) + 1
      rows.push({ ...finding, track: track + 1, file: path.basename(file) })
    }
  })
  return { scanned: results.length, failed, affected, counts, rows }
}

export const samples = (rows: Row[]) => rows.filter(row => row.status !== 'normal' || !!row.feedback || !!row.expected)

// 每批由外层 ruleVersion 标识。未标注单列，不能作为正确样本。
interface FeedbackGroup {
  field: string
  status: string
  strategy: string
  version: number
  counts: Record<string, number>
}

export const groupFeedback = (rows: Row[], archived?: FeedbackGroup[]) => {
  const groups = new Map<string, FeedbackGroup>()
  // 历史记录省略未标注的正常明细，保留其原有分组计数。
  for (const group of archived ?? []) {
    if (group.status !== 'normal') continue
    const key = JSON.stringify([group.field, group.status, group.strategy, group.version])
    groups.set(key, { ...group, counts: { unmarked: group.counts.unmarked ?? 0 } })
  }
  for (const row of rows) {
    const { field, status } = row
    const { strategy = 'none', version = 0 } = row.candidates[0] ?? {}
    const key = JSON.stringify([field, status, strategy, version])
    const counts: Record<string, number> = {}
    const group = groups.get(key) ?? { field, status, strategy, version, counts }
    const label = row.feedback ? row.feedback : 'unmarked'
    group.counts[label] = (group.counts[label] ?? 0) + 1
    groups.set(key, group)
  }
  return [...groups.values()]
}

export const feedbackLabels = { correct: '判断正确', falsePositive: '误报', wrongCandidate: '候选错误', missed: '漏报' }
type Feedback = keyof typeof feedbackLabels | ''

export const canMark = (row: Row, value: Feedback) => {
  if (row.status === 'error') return false
  switch (value) {
    case '': case 'correct': return true
    case 'falsePositive': return row.status !== 'normal'
    case 'wrongCandidate': return row.candidates.length > 0
    case 'missed': return row.status === 'normal'
    default: return false
  }
}

export const markRows = (rows: Row[], value: Feedback) => {
  if (!rows.length || !rows.every(row => canMark(row, value))) return false
  for (const row of rows) {
    row.feedback = value
    if (!value || value === 'correct') row.expected = ''
  }
  return true
}
