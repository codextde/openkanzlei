import { z } from 'zod'
import { formatMonth, today } from '../../../core/dates.ts'
import { hourlyRate } from '../../../core/payroll/lines.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { employmentKinds } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId, zMonth } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { reconcile, runPostings } from './booking.ts'
import { takeBack } from './cashOffice.ts'
import { shared } from './compute.ts'
import { currentDays, effective, paidIn } from './effective.ts'
import { isUpdated } from './recheck.ts'
import { handOver, markPaid, plannedPayments, socialPayments } from './payments.ts'
import { findingsOf } from './peopleApi.ts'
import { approveRun, change, checkMonth, computeRun, firmProblems, getRun, isStale, lastLocked, lockRun, nameOf, nextMonth, payDate, problemsOf, reopenRun, type Result, type RunRow, runs, storedRun } from './run.ts'
import { absences, employee, employees } from './service.ts'

const zero = { gross: 0, tax: 0, social: 0, net: 0, payout: 0, cost: 0 }
export type Figures = typeof zero
const plus = (a: Figures, b: Figures): Figures => ({ gross: a.gross + b.gross, tax: a.tax + b.tax, social: a.social + b.social, net: a.net + b.net, payout: a.payout + b.payout, cost: a.cost + b.cost })

/** What was paid with the runs of the month before, for each person. */
function paidBefore(db: Db, client: Client, month: string): Map<number, Figures> {
  const paid = new Map<number, Figures>()
  for (const p of paidIn(db, client.id, nextMonth(month, -1), nextMonth(month, -1))) paid.set(p.employeeId, plus(paid.get(p.employeeId) ?? zero, change(p)))
  return paid
}

/** One line for each person: this month, what is corrected with it, and the month before. */
function rowsOf(db: Db, client: Client, results: Result[], before: Map<number, Figures>, month: string, correction: boolean) {
  const people = new Map(employees(db, client.id, { who: 'all', date: `${month}-28` }).map((e) => [e.id, e]))
  const byPerson = new Map<number, Result[]>()
  for (const r of results) byPerson.set(r.employeeId, [...(byPerson.get(r.employeeId) ?? []), r])
  const rows = [...byPerson].map(([employeeId, list]) => {
    const e = people.get(employeeId)!
    const main = list.find((r) => r.month === month && (correction || !r.before)) ?? null
    const slip = (main ?? list.at(-1)!).slip
    return {
      employeeId, number: e.number, name: nameOf(e), kind: employmentKinds[slip.person.kind], ...list.map(change).reduce(plus, zero),
      last: before.get(employeeId) ?? null,
      corrections: list.filter((r) => r !== main || correction).map((r) => ({ month: r.month, ...change(r) })),
      warnings: [...new Set(list.flatMap((r) => r.slip.warnings))], notes: slip.days.notes,
    }
  })
  return rows.sort((a, b) => a.number - b.number)
}

const view = (run: RunRow) => ({ id: run.id, month: run.month, no: run.no, status: run.status, payDate: run.payDate, approvedAt: run.approvedAt, lockedAt: run.lockedAt, bookedAt: run.bookedAt, paidAt: run.paidAt })

/** The run to work with: a stored one, or the calculation as it would be now. */
function resultsOf(db: Db, client: Client, month: string, runId: number | null, correction: boolean): { run: RunRow | null; results: Result[]; correction: boolean } {
  if (runId) {
    const run = getRun(db, client.id, runId)
    return { run, results: storedRun(db, run), correction: run.no > 1 }
  }
  checkMonth(db, client.id, month, correction)
  return { run: null, results: computeRun(db, client, month, correction), correction }
}
const pick = { month: zMonth, runId: zId.nullable().default(null), correction: z.boolean().default(false) }

export const runApi = {
  /** Months with their runs, for the list on the left and the overview. */
  runs: client('lohn:read', { year: z.number().int() }, (c, i) => {
    const sums = new Map(c.db.all<Figures & { runId: number; people: number }>('SELECT runId, COUNT(DISTINCT employeeId) AS people, SUM(gross) AS gross, SUM(tax) AS tax, SUM(social) AS social, SUM(net) AS net, SUM(payout) AS payout, SUM(cost) AS cost FROM payslips WHERE clientId = ? AND substr(payMonth, 1, 4) = ? GROUP BY runId', [c.clientId, String(i.year)]).map((r) => [r.runId, r]))
    const last = lastLocked(c.db, c.clientId)
    return { next: last ? nextMonth(last) : null, runs: runs(c.db, c.clientId, i.year).map((r) => ({ ...view(r), ...(sums.get(r.id) ?? { ...zero, people: 0 }) })) }
  }),
  month: client('lohn:read', pick, (c, i) => {
    const { month } = i
    const stored = runs(c.db, c.clientId).filter((r) => r.month === month)
    const current = i.runId ? (stored.find((r) => r.id === i.runId) ?? null) : i.correction ? (stored.find((r) => r.no > 1 && r.status === 'approved') ?? null) : (stored[0] ?? null)
    const last = lastLocked(c.db, c.clientId)
    const base = {
      runs: stored.map(view).reverse(), last, waiting: last !== null && c.db.value('SELECT 1 FROM payRecalc WHERE clientId = ? LIMIT 1', [c.clientId]) !== null,
      findings: findingsOf(c.db, c.clientId, month), locked: current?.status === 'locked', updated: isUpdated(c.db, c.client),
    }
    const none = { ...base, run: null, correction: i.correction, firm: [] as string[], rows: [], total: zero, lastTotal: null, stale: false, payDate: payDate(month, shared(c.db, c.client).settings.payDay) }
    let calculated: ReturnType<typeof resultsOf>
    try {
      calculated = resultsOf(c.db, c.client, month, current?.id ?? null, i.correction)
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      return { ...none, problem: error.message }
    }
    const { run, results, correction } = calculated
    const before = paidBefore(c.db, c.client, month)
    const rows = rowsOf(c.db, c.client, results, before, month, correction)
    const names = new Map(rows.map((r) => [r.employeeId, r.name]))
    // The keys of a person stand among the findings already.
    const known = new Set(none.findings.map((f) => `${f.employeeId}:${f.text}`))
    const problems = run ? [] : problemsOf(results, month).filter((p) => !known.has(`${p.employeeId}:${p.text}`)).map((p) => ({ ...p, level: 'stop' as const, field: 'salary' as const, name: names.get(p.employeeId)! }))
    return {
      ...none, findings: [...none.findings, ...problems], firm: run ? [] : firmProblems(c.client, results, month), problem: null, run: run && view(run), correction, rows, total: rows.reduce(plus, zero), lastTotal: before.size ? [...before.values()].reduce(plus, zero) : null,
      stale: run?.status === 'approved' && isStale(c.db, c.client, run), payDate: run?.payDate ?? none.payDate,
    }
  }),
  /** The complete calculation of one person, with the way to every amount. */
  slip: client('lohn:read', { ...pick, employeeId: zId }, (c, i) => {
    const e = employee(c.db, c.clientId, i.employeeId, `${i.month}-28`)
    const list = resultsOf(c.db, c.client, i.month, i.runId, i.correction).results.filter((r) => r.employeeId === i.employeeId)
    if (list.length === 0) throw new AppError('Für diesen Mitarbeiter gibt es in dem Monat keine Abrechnung.', undefined, 404)
    const before = effective(c.db, c.clientId, nextMonth(i.month, -1), nextMonth(i.month, -1), i.employeeId).get(i.employeeId)?.values().next().value ?? null
    return {
      name: nameOf(e), number: e.number, hourly: hourlyRate(e), insurer: insurerName(list.at(-1)!.slip.sv.insurer),
      slips: list.map((r) => ({ month: r.month, slip: r.slip, before: r.before })).sort((a, b) => b.month.localeCompare(a.month)), last: before as Slip | null,
    }
  }),
  approve: client('lohn:write', { month: zMonth, correction: z.boolean().default(false) }, (c, i) => {
    const stops = findingsOf(c.db, c.clientId, i.month).filter((f) => f.level === 'stop')
    if (stops.length) throw new AppError(`Bitte zuerst ergänzen: ${stops.slice(0, 3).map((f) => `${f.name}: ${f.text}`).join(' ')}${stops.length > 3 ? ` Und ${stops.length - 3} weitere.` : ''}`)
    return view(approveRun(c.db, c.client, i.month, { correction: i.correction, userId: c.user.id }))
  }),
  reopen: client('lohn:write', { id: zId }, (c, i) => reopenRun(c.db, c.client, i.id, c.user.id)),
  lock: client('lohn:commit', { id: zId }, (c, i) => {
    const run = getRun(c.db, c.clientId, i.id)
    if (run.month > today().slice(0, 7)) throw new AppError(`${formatMonth(run.month)} hat noch nicht begonnen.`)
    return view(lockRun(c.db, c.client, i.id, c.user.id))
  }),

  postings: client('lohn:read', pick, (c, i) => {
    const { run, results } = resultsOf(c.db, c.client, i.month, i.runId, i.correction)
    const chart = getChart(c.db, c.client)
    const name = (nr: string) => chart.get(nr)?.name ?? ''
    const items = runPostings(c.db, c.client, results).map((p) => ({ ...p, debitName: name(p.debit), creditName: name(p.credit) }))
    return { items, checks: run?.status === 'locked' && run.bookedAt ? reconcile(c.db, c.client, run).checks : null, bookedAt: run?.bookedAt ?? null }
  }),
  payments: client('lohn:read', { runId: zId }, (c, i) => plannedPayments(c.db, c.client, i.runId)),
  pay: client('lohn:commit', { runId: zId, refs: z.array(z.string().max(120)).min(1).max(5000) }, (c, i) => {
    const result = c.db.tx(() => {
      const r = handOver(c.db, c.client, i.runId, plannedPayments(c.db, c.client, i.runId), i.refs, c.user.id)
      c.db.update('payRuns', i.runId, { paidAt: new Date().toISOString() })
      return r
    })
    c.audit('pay', 'payRun', i.runId, result)
    return result
  }),
  takeBack: client('lohn:commit', { runId: zId, ref: z.string().max(120) }, (c, i) => {
    const reference = c.db.tx(() => takeBack(c.db, c.client, i.ref, c.user.id))
    c.audit('reopen', 'payRun', i.runId, { reference })
    return { reference }
  }),
  /** Without a run: the contributions of a month that is still open. Without a date the note is taken back. */
  markPaid: client('lohn:commit', { month: zMonth, runId: zId.nullable(), refs: z.array(z.string().max(120)).min(1).max(5000), date: zDate.nullable() }, (c, i) => {
    const count = c.db.tx(() => markPaid(c.db, c.client, i.runId ? plannedPayments(c.db, c.client, i.runId) : socialPayments(c.db, c.client, i.month), i.refs, i.date, c.user.id))
    if (i.runId) c.db.update('payRuns', i.runId, { paidAt: plannedPayments(c.db, c.client, i.runId).some((p) => p.done) ? new Date().toISOString() : null })
    c.audit(i.date ? 'pay' : 'reopen', 'payment', i.month, { count, date: i.date })
    return { count }
  }),

  /** Cost for each month and person, and the days nobody worked. */
  statistics: client('lohn:read', { year: z.number().int() }, (c, i) => {
    const slips = effective(c.db, c.clientId, `${i.year}-01`, `${i.year}-12`)
    const people = employees(c.db, c.clientId, { who: 'active', date: `${i.year}-12-31` }).filter((e) => slips.has(e.id))
    const months = Array.from({ length: 12 }, (_, m) => `${i.year}-${String(m + 1).padStart(2, '0')}`)
    const all = [...slips.values()].flatMap((s) => [...s.values()])
    const sum = (list: Slip[], f: (s: Slip) => number) => list.reduce((n, s) => n + f(s), 0)
    const costCentres = new Map<string, number>()
    for (const p of paidIn(c.db, c.clientId, `${i.year}-01`, `${i.year}-12`)) {
      for (const [s, sign] of [[p.slip, 1], [p.before, -1]] as const) for (const cost of s ? (s.person.costs.length ? s.person.costs : [{ nr: '', percent: 100 }]) : []) costCentres.set(cost.nr, (costCentres.get(cost.nr) ?? 0) + (sign * s!.cost * cost.percent) / 100)
    }
    return {
      months: months.map((m) => { const list = all.filter((s) => s.month === m); return { month: m, people: list.length, gross: sum(list, (s) => s.gross), cost: sum(list, (s) => s.cost) } }),
      people: people.map((e) => {
        const away = absences(c.db, c.clientId, { employeeId: e.id })
        const list = [...slips.get(e.id)!.values()].map((s) => currentDays(e, s, away))
        const workdays = sum(list, (s) => s.days.workdays)
        return { id: e.id, number: e.number, name: nameOf(e), months: list.length, gross: sum(list, (s) => s.gross), cost: sum(list, (s) => s.cost), hours: Math.round(sum(list, (s) => s.days.paidHours)), workdays, vacation: sum(list, (s) => s.days.vacation), sick: sum(list, (s) => s.days.sick), sickRate: workdays ? Math.round((sum(list, (s) => s.days.sick) / workdays) * 1000) / 10 : 0 }
      }),
      costCentres: [...costCentres].map(([nr, amount]) => ({ nr, name: nr ? (c.db.value<string>('SELECT name FROM costCenters WHERE clientId = ? AND dimension = 1 AND nr = ?', [c.clientId, nr]) ?? '') : 'Ohne Kostenstelle', amount: Math.round(amount) })).sort((a, b) => b.amount - a.amount),
    }
  }),
}
