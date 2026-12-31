import pkg from '../../../../package.json' with { type: 'json' }
import { addDays, addMonths, endOfMonth, formatMonth, makeDate, today } from '../../../core/dates.ts'
import { isBankDay } from '../../../core/bank/target.ts'
import { isCasual } from '../../../core/payroll/casual.ts'
import { insurerRates } from '../../../core/payroll/params.ts'
import { type Slip, slipTax } from '../../../core/payroll/slip.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { planAuthorities } from './authorities.ts'
import { bookRun } from './booking.ts'
import { Case, keepTaxOfYear, lateOf, sameFigures, shared, type Shared } from './compute.ts'
import { refreshNotices } from './notices.ts'
import { refreshPensionNotices } from './pensionNotices.ts'
import { planShortTime } from './shortTime.ts'
import { employee, type Employee, employees } from './service.ts'
import { payrollSettings, refundProblems, settingsAt } from './settings.ts'

export interface RunRow {
  id: number
  clientId: number
  month: string
  /** 1: the monthly run. 2 and more: corrections of the same month. */
  no: number
  status: 'approved' | 'locked'
  payDate: string
  approvedAt: string
  approvedBy: number | null
  lockedAt: string | null
  lockedBy: number | null
  bookedAt: string | null
  paidAt: string | null
}
export const runs = (db: Db, clientId: number, year?: number): RunRow[] => db.all<RunRow>("SELECT * FROM payRuns WHERE clientId = ? AND (? IS NULL OR substr(month, 1, 4) = ?) ORDER BY month DESC, no DESC", [clientId, year ?? null, String(year)])
export function getRun(db: Db, clientId: number, id: number): RunRow {
  const row = db.one<RunRow>('SELECT * FROM payRuns WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
  return row
}
export const lastLocked = (db: Db, clientId: number): string | null => db.value<string>("SELECT MAX(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [clientId])
export const nextMonth = (month: string, step = 1) => addMonths(`${month}-01`, step).slice(0, 7)

export interface Result {
  employeeId: number
  month: string
  slip: Slip
  /** Correction of an earlier month: what was paid then. */
  before: Slip | null
  replaces: number | null
}
/** Amounts a run adds: the whole slip, or the difference to the one it replaces. */
export function change(r: Pick<Result, 'slip' | 'before'>) {
  const of = (s: Slip) => ({ gross: s.gross, tax: slipTax(s), social: s.sv.employee, net: s.net, payout: s.payout, cost: s.cost })
  const now = of(r.slip)
  if (!r.before) return now
  const then = of(r.before)
  return { gross: now.gross - then.gross, tax: now.tax - then.tax, social: now.social - then.social, net: now.net - then.net, payout: now.payout - then.payout, cost: now.cost - then.cost }
}

/** Calculates a month for everybody, corrections of earlier months first. Nothing is stored. */
export function computeRun(db: Db, client: Client, month: string, correction: boolean, all: Shared = shared(db, client)): Result[] {
  const last = endOfMonth(`${month}-01`)
  const withMovement = new Set(db.all<{ employeeId: number }>('SELECT DISTINCT employeeId FROM payMovements WHERE clientId = ? AND month = ?', [client.id, month]).map((r) => r.employeeId))
  const results: Result[] = []
  for (const e of employees(db, client.id, { date: last, who: 'active' })) {
    // Who works by the job has no pay slip without one.
    const employed = e.start <= last && (!e.end || e.end >= `${month}-01`) && !isCasual(e)
    const marked = all.marks.has(e.id)
    if (!marked && (correction || (!employed && !withMovement.has(e.id)))) continue
    const person = new Case(all, e)
    person.through = month
    let late = 0
    for (const m of person.recalcMonths(correction ? month : nextMonth(month, -1))) {
      const otherYear = m.slice(0, 4) !== month.slice(0, 4)
      if (otherYear && correction) continue
      const known = person.known.get(m)
      let slip = person.slip(m, otherYear || !known ? 0 : lateOf(known.slip))
      if (otherYear) {
        const kept = keepTaxOfYear(slip, known?.slip)
        slip = kept.slip
        late += kept.late
      }
      if (sameFigures(known?.slip, slip)) continue
      results.push({ employeeId: e.id, month: m, slip, before: known?.slip ?? null, replaces: known?.id ?? null })
      person.known.set(m, { id: known?.id ?? 0, slip })
    }
    if (!correction && (employed || withMovement.has(e.id) || late)) results.push({ employeeId: e.id, month, slip: person.slip(month, late), before: null, replaces: null })
  }
  return results
}

/** Results of a stored run. */
export function storedRun(db: Db, run: RunRow): Result[] {
  return db
    .all<{ employeeId: number; month: string; data: string; before: string | null; replaces: number | null }>('SELECT s.employeeId, s.month, s.data, s.replaces, b.data AS before FROM payslips s LEFT JOIN payslips b ON b.id = s.replaces WHERE s.runId = ? ORDER BY s.employeeId, s.month', [run.id])
    .map((r) => ({ employeeId: r.employeeId, month: r.month, slip: JSON.parse(r.data) as Slip, before: r.before ? (JSON.parse(r.before) as Slip) : null, replaces: r.replaces }))
}

/** Last bank day of the month, or a day of the next month moved forward to a bank day. */
export function payDate(month: string, payDay: number): string {
  let day = payDay === 0 ? endOfMonth(`${month}-01`) : makeDate(Number(nextMonth(month).slice(0, 4)), Number(nextMonth(month).slice(5)), payDay)
  while (!isBankDay(day)) day = addDays(day, -1)
  return day
}

/** Which month may be calculated next, and why another one may not. */
export function checkMonth(db: Db, clientId: number, month: string, correction: boolean): void {
  const last = lastLocked(db, clientId)
  if (correction) {
    if (month !== last) throw new AppError(last ? `Ein Korrekturlauf geht nur für den letzten festgeschriebenen Monat (${formatMonth(last)}). Ältere Monate korrigiert die nächste Abrechnung von selbst.` : 'Es gibt noch keine festgeschriebene Abrechnung.')
    return
  }
  if (last && month <= last) throw new AppError(`${formatMonth(month)} ist festgeschrieben. Änderungen gehen über einen Korrekturlauf oder die nächste Abrechnung.`)
  if (last && month > nextMonth(last)) throw new AppError(`Zuerst ${formatMonth(nextMonth(last))} abrechnen.`)
}

/** What somebody entered for the month and the program cannot settle; corrections of closed months only show a warning. */
export const problemsOf = (results: Result[], month: string): { employeeId: number; text: string }[] => results.filter((r) => r.month === month && !r.before).flatMap((r) => (r.slip.problems ?? []).map((text) => ({ employeeId: r.employeeId, text })))

/** The same for the firm: what its settings say does not hold for this month. */
export function firmProblems(client: Client, results: Result[], month: string): string[] {
  const levied = results.filter((r) => r.month === month && !r.before).flatMap((r) => r.slip.sv.lines.filter((l) => l.branch === 'u1').map((l) => l.insurer ?? r.slip.sv.insurer))
  return refundProblems(settingsAt(payrollSettings(client), month), [...new Set(levied)].flatMap((id) => insurerRates(id, `${month}-01`) ?? []))
}

/** Stores the calculated month; until it is locked it can be calculated again. */
export function approveRun(db: Db, client: Client, month: string, o: { correction?: boolean; userId?: number | null } = {}): RunRow {
  const correction = o.correction ?? false
  checkMonth(db, client.id, month, correction)
  const all = shared(db, client)
  const results = computeRun(db, client, month, correction, all)
  const [problem, ...rest] = problemsOf(results, month)
  if (problem) throw new AppError(`Bitte zuerst klären: ${nameOf(employee(db, client.id, problem.employeeId))}: ${problem.text}${rest.length ? ` Und ${rest.length} weitere.` : ''}`)
  const [wrong] = firmProblems(client, results, month)
  if (wrong) throw new AppError(wrong)
  // Who works by the job may have none in a month; the next one still follows after it.
  const waiting = !correction && employees(db, client.id, { date: endOfMonth(`${month}-01`), who: 'active' }).some((e) => isCasual(e) && e.start <= endOfMonth(`${month}-01`) && (!e.end || e.end >= `${month}-01`))
  if (results.length === 0 && !waiting) throw new AppError(correction ? 'Es gibt nichts zu korrigieren: Die Daten sind seit der Abrechnung unverändert.' : 'In diesem Monat ist niemand beschäftigt.')
  return db.tx(() => {
    db.run("DELETE FROM payRuns WHERE clientId = ? AND month = ? AND status = 'approved'", [client.id, month])
    const no = (db.value<number>('SELECT MAX(no) FROM payRuns WHERE clientId = ? AND month = ?', [client.id, month]) ?? 0) + 1
    const day = payDate(month, all.settings.payDay)
    const id = db.insert('payRuns', { clientId: client.id, month, no, status: 'approved', payDate: correction && day < today() ? today() : day, approvedAt: new Date().toISOString(), approvedBy: o.userId })
    for (const r of results) db.insert('payslips', { runId: id, clientId: client.id, employeeId: r.employeeId, month: r.month, payMonth: month, ...change(r), data: JSON.stringify(r.slip), replaces: r.replaces || null })
    writeAudit(db, o.userId ?? null, client.id, 'approve', 'payRun', id, { month, no, people: results.length })
    return getRun(db, client.id, id)
  })
}

/** Is the stored run still what the data say? */
export function isStale(db: Db, client: Client, run: RunRow): boolean {
  if (run.status === 'locked') return false
  const now = computeRun(db, client, run.month, run.no > 1)
  const stored = storedRun(db, run)
  return now.length !== stored.length || now.some((r) => !stored.some((s) => s.employeeId === r.employeeId && s.month === r.month && sameFigures(s.slip, r.slip)))
}

/** Remembers the program version the closed months were last compared with. */
export const keepProgram = (db: Db, clientId: number): void => saveClientSetting(db, clientId, 'payrollProgram', { version: pkg.version, at: new Date().toISOString() })

/** Festschreiben: from now on only corrections. Books the wages and notes what has to be reported. */
export function lockRun(db: Db, client: Client, id: number, userId: number | null = null, checked = false): RunRow {
  return db.tx(() => {
    const run = getRun(db, client.id, id)
    if (run.status === 'locked') throw new AppError('Diese Abrechnung ist schon festgeschrieben.')
    if (!checked && isStale(db, client, run)) throw new AppError('Seit der Freigabe haben sich Daten geändert. Bitte noch einmal prüfen und freigeben.')
    if (!lastLocked(db, client.id)) keepProgram(db, client.id)
    db.update('payRuns', id, { status: 'locked', lockedAt: new Date().toISOString(), lockedBy: userId })
    // A correction run leaves earlier years to the next monthly run: their tax falls due there.
    if (run.no > 1) db.run('DELETE FROM payRecalc WHERE clientId = ? AND month >= ?', [client.id, `${run.month.slice(0, 4)}-01`])
    else db.run('DELETE FROM payRecalc WHERE clientId = ?', [client.id])
    bookRun(db, client, getRun(db, client.id, id), userId)
    refreshNotices(db, client)
    refreshPensionNotices(db, client)
    finishDeadline(db, `payroll:${client.id}:${run.month}`, userId)
    planNext(db, client, nextMonth(run.month))
    planAuthorities(db, client, run.month)
    planShortTime(db, client, run.month)
    writeAudit(db, userId, client.id, 'lock', 'payRun', id, { month: run.month, no: run.no })
    return getRun(db, client.id, id)
  })
}

/** The next pay run in the firm's deadline book: two bank days before the money has to arrive. */
export function planNext(db: Db, client: Client, month: string): void {
  let due = payDate(month, shared(db, client).settings.payDay)
  for (let n = 0; n < 2; ) if (isBankDay((due = addDays(due, -1)))) n++
  setDeadline(db, { clientId: client.id, kind: 'payroll', title: `Lohnabrechnung ${formatMonth(month)}`, due, ref: `payroll:${client.id}:${month}` })
}

/** Takes back an approval; nothing was booked or paid yet. */
export function reopenRun(db: Db, client: Client, id: number, userId: number | null = null): void {
  const run = getRun(db, client.id, id)
  if (run.status === 'locked') throw new AppError('Eine festgeschriebene Abrechnung lässt sich nicht öffnen. Änderungen gehen über einen Korrekturlauf.')
  db.remove('payRuns', id)
  writeAudit(db, userId, client.id, 'reopen', 'payRun', id, { month: run.month })
}

export const nameOf = (e: Pick<Employee, 'firstName' | 'lastName'>) => `${e.lastName}, ${e.firstName}`
