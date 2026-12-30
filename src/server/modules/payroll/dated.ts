import { isDeepStrictEqual } from 'node:util'
import { AppError } from '../../module.ts'
import type { Db } from '../../db.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { lastLocked, nextMonth } from './run.ts'
import { recalcFrom } from './service.ts'
import { datedFields, datedOf, type OwnWageType, type PayrollSettings, settingsAt, type WageTypeHistory } from './settings.ts'

/** The month a change applies from: the chosen one, otherwise the first open one. Null as long as no month is closed: then there is nothing to keep. */
export function startOf(db: Db, clientId: number, from: string | null | undefined): string | null {
  const last = lastLocked(db, clientId)
  if (!last) return null
  const next = nextMonth(last)
  if (from && from > next) throw new AppError(`Bitte höchstens den nächsten offenen Monat wählen. Spätere Änderungen tragen Sie ein, sobald ${from.slice(5)}/${from.slice(0, 4)} an der Reihe ist.`, 'from')
  return from ?? next
}

/** People whose closed months use the changed values are calculated again with the next run. */
export function markPaid(db: Db, clientId: number, from: string, reason: string, uses: (s: Slip) => boolean): void {
  const rows = db.all<{ employeeId: number; month: string; data: string }>("SELECT s.employeeId, s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND r.status = 'locked' AND s.month >= ? ORDER BY s.month", [clientId, from])
  const marked = new Set<number>()
  for (const row of rows) {
    if (marked.has(row.employeeId) || !uses(JSON.parse(row.data) as Slip)) continue
    marked.add(row.employeeId)
    recalcFrom(db, clientId, row.employeeId, `${row.month}-01`, reason)
  }
}

/** New settings from a month on; closed months before it keep what they had. */
export function changeSettings(db: Db, clientId: number, before: PayrollSettings, next: PayrollSettings, from: string | null | undefined): PayrollSettings {
  if (datedFields.every((k) => isDeepStrictEqual(before[k], next[k]))) return { ...next, before: before.before }
  const start = startOf(db, clientId, from)
  if (!start) return { ...next, before: [] }
  markPaid(db, clientId, start, 'Lohn-Einstellungen geändert', () => true)
  const until = nextMonth(start, -1)
  return { ...next, before: [...before.before.filter((b) => b.until < until), { until, values: datedOf(settingsAt(before, until)) }] }
}

/** Stores a wage type from a month on; an empty `data` leads back to the standard. */
export function changeWageType(db: Db, clientId: number, nr: string, data: string, isNew: boolean, from: string | null | undefined): void {
  const row = db.one<OwnWageType>('SELECT nr, data, hidden, history FROM wageTypes WHERE clientId = ? AND nr = ?', [clientId, nr])
  const start = isNew ? null : startOf(db, clientId, from)
  const old = row?.history ? (JSON.parse(row.history) as WageTypeHistory) : []
  let history: WageTypeHistory = []
  if (start) {
    const until = nextMonth(start, -1)
    const then = old.filter((h) => h.until >= until).sort((a, b) => a.until.localeCompare(b.until))[0]?.data ?? row?.data ?? ''
    history = [...old.filter((h) => h.until < until), { until, data: then }]
    markPaid(db, clientId, start, `Lohnart ${nr} geändert`, (s) => s.lines.some((l) => l.nr === nr))
  }
  db.run('INSERT INTO wageTypes (clientId, nr, data, history) VALUES ($clientId, $nr, $data, $history) ON CONFLICT (clientId, nr) DO UPDATE SET data = excluded.data, history = excluded.history', { clientId, nr, data, history: history.length ? JSON.stringify(history) : null })
}
