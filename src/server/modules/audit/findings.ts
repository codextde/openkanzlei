import type { CheckKey, Severity } from '../../../core/audit/checks.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { type CheckResult, runChecks } from './analysis.ts'

export type FindingStatus = 'open' | 'clear' | 'error'
interface Row {
  id: number
  kind: CheckKey
  key: string
  severity: Severity
  title: string
  reason: string
  entryIds: string
  amount: number
  status: FindingStatus
  note: string | null
  decidedAt: string | null
  by: string | null
  gone: number
}
export interface FindingView extends Omit<Row, 'entryIds' | 'gone'> {
  entries: number
  /** The bookings have been corrected since; status and note stay as proof. */
  gone: boolean
}
const stateOf = (db: Db, fy: FiscalYear) => JSON.stringify(db.one('SELECT COUNT(*) AS entries, COALESCE(MAX(id), 0) AS last FROM entries WHERE clientId = ? AND fiscalYearId = ?', [fy.clientId, fy.id]))
const maxEntries = 2000

/** Runs the checks and keeps what people wrote on earlier findings. */
export function runAnalysis(db: Db, client: Client, fy: FiscalYear, userId: number | null, payroll: boolean): { found: number; fresh: number } {
  const { findings, checks, entries } = runChecks(db, client, fy, payroll)
  if (!entries) throw new AppError('In diesem Jahr ist noch nichts gebucht.')
  const now = new Date().toISOString()
  const before = new Map(db.all<{ id: number; kind: string; key: string; entryIds: string; status: FindingStatus }>('SELECT id, kind, key, entryIds, status FROM auditFindings WHERE fiscalYearId = ?', [fy.id]).map((r) => [`${r.kind}|${r.key}`, r]))
  let fresh = 0
  const seen = new Map<string, number>()
  for (const f of findings) {
    const times = (seen.get(`${f.check}|${f.key}`) ?? 0) + 1
    seen.set(`${f.check}|${f.key}`, times)
    const key = times === 1 ? f.key : `${f.key}#${times}`
    const id = `${f.check}|${key}`
    const known = before.get(id)
    const entryIds = f.entryIds.slice(0, maxEntries)
    const values = { severity: f.severity, title: f.title, reason: f.reason, entryIds: JSON.stringify(entryIds), amount: f.amount, gone: 0 }
    if (!known) {
      fresh++
      db.insert('auditFindings', { clientId: client.id, fiscalYearId: fy.id, kind: f.check, key, ...values, createdAt: now })
      continue
    }
    // Cleared once, but bookings came on top: the question is open again, the note stays.
    const old = new Set(json<number[]>(known.entryIds, []))
    const more = known.status === 'clear' && entryIds.some((e) => !old.has(e))
    if (more) fresh++
    db.update('auditFindings', known.id, { ...values, ...(more ? { status: 'open' } : {}) })
    before.delete(id)
  }
  for (const left of before.values()) {
    // Not looked at is not solved.
    if (left.kind === 'employeeBank' && !payroll) continue
    if (left.status === 'open') db.remove('auditFindings', left.id)
    else db.update('auditFindings', left.id, { gone: 1 })
  }
  db.run('INSERT OR REPLACE INTO auditRuns (fiscalYearId, clientId, entries, state, checks, at, userId) VALUES (?, ?, ?, ?, ?, ?, ?)', [fy.id, client.id, entries, stateOf(db, fy), JSON.stringify(checks), now, userId])
  return { found: findings.length, fresh }
}

export interface Analysis {
  run: { at: string; by: string | null; entries: number; stale: boolean; checks: (CheckResult & { found: number })[] } | null
  findings: FindingView[]
}
const rank: Record<Severity, number> = { high: 0, medium: 1, low: 2 }
export function getAnalysis(db: Db, fy: FiscalYear, payroll: boolean): Analysis {
  const run = db.one<{ at: string; by: string | null; entries: number; state: string; checks: string }>('SELECT r.at, r.entries, r.state, r.checks, u.name AS "by" FROM auditRuns r LEFT JOIN users u ON u.id = r.userId WHERE r.fiscalYearId = ? AND r.clientId = ?', [fy.id, fy.clientId])
  if (!run) return { run: null, findings: [] }
  const findings = readRows('Auffälligkeit', db.all<Row>('SELECT f.*, u.name AS "by" FROM auditFindings f LEFT JOIN users u ON u.id = f.decidedBy WHERE f.fiscalYearId = ? AND f.clientId = ? ORDER BY f.id', [fy.id, fy.clientId]).filter((f) => payroll || f.kind !== 'employeeBank').sort((a, b) => a.gone - b.gone || rank[a.severity] - rank[b.severity] || b.amount - a.amount), ({ entryIds, gone, id, kind, key, severity, title, reason, amount, status, note, decidedAt, by }) => ({ id, kind, key, severity, title, reason, amount, status, note, decidedAt, by, gone: gone === 1, entries: json<number[]>(entryIds, []).length }))
  const checks = readRow('Datenanalyse', run, (r) => json<CheckResult[]>(r.checks, [])).filter((c) => payroll || c.key !== 'employeeBank').map((c) => ({ ...c, found: findings.filter((f) => f.kind === c.key && !f.gone).length }))
  return { run: { at: run.at, by: run.by, entries: run.entries, stale: run.state !== stateOf(db, fy), checks }, findings }
}

export interface EntryLine {
  id: number
  date: string
  debit: string
  credit: string
  debitName: string
  creditName: string
  doc1: string | null
  text: string | null
  amount: number
  documentId: number | null
}
/** Bookings of a list of ids, in the order of the journal; ids of other clients fall out. */
export function linesOf(db: Db, client: Client, ids: number[]): EntryLine[] {
  const chart = getChart(db, client)
  const name = (nr: string) => chart.get(nr)?.name ?? ''
  return db.all<Omit<EntryLine, 'debitName' | 'creditName'>>("SELECT id, date, CASE side WHEN 'S' THEN account ELSE contra END AS debit, CASE side WHEN 'S' THEN contra ELSE account END AS credit, doc1, text, CASE WHEN reversal THEN -amount ELSE amount END AS amount, documentId FROM entries WHERE clientId = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY date, id", [client.id, JSON.stringify(ids)])
    .map((e) => ({ ...e, debitName: name(e.debit), creditName: name(e.credit) }))
}
export function findingLines(db: Db, client: Client, id: number, payroll: boolean): EntryLine[] {
  const row = db.one<{ entryIds: string; kind: string }>('SELECT entryIds, kind FROM auditFindings WHERE id = ? AND clientId = ?', [id, client.id])
  if (!row || (row.kind === 'employeeBank' && !payroll)) throw new AppError('Diese Auffälligkeit gibt es nicht.', undefined, 404)
  return linesOf(db, client, readRow('Auffälligkeit', { id, ...row }, (r) => json<number[]>(r.entryIds, [])))
}
export function decide(db: Db, client: Client, ids: number[], status: FindingStatus, note: string | null, userId: number, table: 'auditFindings' | 'auditSourceFindings' = 'auditFindings'): number {
  const now = new Date().toISOString()
  if (status === 'clear' && !note?.trim() && db.value(`SELECT 1 FROM ${table} WHERE clientId = ? AND id IN (SELECT value FROM json_each(?)) AND severity <> 'low' AND COALESCE(note, '') = '' LIMIT 1`, [client.id, JSON.stringify(ids)])) throw new AppError('Bitte kurz festhalten, warum die Buchung in Ordnung ist.', 'note')
  const open = status === 'open'
  return db.run(`UPDATE ${table} SET status = $status, note = COALESCE($note, note), decidedAt = $at, decidedBy = $by WHERE clientId = $client AND id IN (SELECT value FROM json_each($ids))`, { status, note: note?.trim() ?? null, at: open ? null : now, by: open ? null : userId, client: client.id, ids: JSON.stringify(ids) }).changes
}
