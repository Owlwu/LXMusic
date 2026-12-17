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
