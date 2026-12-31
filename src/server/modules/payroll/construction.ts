import { addMonths, diffDays, endOfMonth, formatMonth } from '../../../core/dates.ts'
import { type ConstructionInput, type FundMonth, isSevere, painterNow, roleOf } from '../../../core/payroll/construction.ts'
import { type HolidayAccount, holidayAccount, type HolidayCarry, holidayRest } from '../../../core/payroll/constructionHoliday.ts'
import { painterAccount, painterRest } from '../../../core/payroll/constructionPainter.ts'
import { type Fund, fundData, holidayFunds } from '../../../core/payroll/constructionRates.ts'
import { type Due, dueBy } from '../../../core/payroll/due.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { placeOf } from '../practice/place.ts'
import type { Case } from './compute.ts'
import { effective, paidIn, type PaidSlip } from './effective.ts'
import { nameOf } from './run.ts'
import { absences, type Employee, employee, employees, isLocked, recalcFrom, recordAt } from './service.ts'
import { payrollSettings } from './settings.ts'

type Slips = Iterable<[month: string, slip: Slip]>
const months = (slips: Slips, year: number, before = '9999-12'): FundMonth[] =>
  [...slips].filter(([m, s]) => m.startsWith(`${year}-`) && m < before && s.construction?.staff === 'worker').map(([, s]) => s.construction!)

export function carries(db: Db, employeeId: number): Map<number, HolidayCarry> {
  return new Map(readRows('Vortrag des Urlaubskontos', db.all<{ id: number; year: number; data: string }>('SELECT employeeId AS id, year, data FROM payHolidayCarry WHERE employeeId = ?', [employeeId]), (r) => [r.year, JSON.parse(r.data) as HolidayCarry]))
}
/** Holiday account of a year from the locked months, up to a month when one is given. */
function accountOf(slips: [string, Slip][], carry: Map<number, HolidayCarry>, year: number, person: { fund: Fund; e: EmployeeRecord; month: string }, before?: string): HolidayAccount {
  const start = carry.get(year) ?? null
  const painter = person.fund === 'maler'
  const own = (y: number, end?: string) => months(slips, y, end).filter((m) => m.fund === person.fund)
  const earlier = !start && (carry.has(year - 1) || own(year - 1).length > 0 || (painter && (carry.has(year - 2) || own(year - 2).length > 0)))
  const previous = earlier ? accountOf(slips, carry, year - 1, person) : null
  const rest = previous ? (painter ? painterRest(previous) : holidayRest(previous)) : { days: 0, pay: 0 }
  return painter ? painterAccount(year, own(year, before), start, rest, painterNow(person.e, person.month)) : holidayAccount(year, own(year, before), start, rest, isSevere(person.e, person.month), person.fund)
}

/** Holiday account at the start of a month, from the slips known then; null: the fund keeps none for this person. */
export function holidayBefore(db: Db, client: Client, e: EmployeeRecord & { id: number }, month: string, slips: [string, Slip][]): HolidayAccount | null {
  const { fund } = payrollSettings(client).construction
  if (fund === 'none' || !holidayFunds.includes(fund) || roleOf(e) !== 'worker') return null
  return accountOf([...new Map(slips)], carries(db, e.id), Number(month.slice(0, 4)), { fund, e, month }, month)
}

/** What the calculation of a month needs to know about the fund. */
export function constructionOf(c: Case, e: EmployeeRecord, month: string): ConstructionInput | undefined {
  const settings = c.shared.settings.construction
  if (settings.fund === 'none' || month < settings.from) return undefined
  const first = `${month}-01`
  const longUnpaid = absences(c.shared.db, c.shared.client.id, { employeeId: c.employee.id }).some((a) => a.kind === 'unpaid' && a.start <= endOfMonth(first) && a.end >= first && diffDays(a.start, a.end) >= 14)
  const holiday = holidayFunds.includes(settings.fund) && roleOf(e) === 'worker' ? accountOf([...c.known].map(([m, k]) => [m, k.slip]), carries(c.shared.db, c.employee.id), Number(month.slice(0, 4)), { fund: settings.fund, e, month }, month) : null
  return { settings, longUnpaid, holiday, retires: recordAt(c.history, endOfMonth(addMonths(first, 1))).partialRetirement?.start ?? null }
}

export interface HolidayRow {
  id: number
  number: number
  name: string
  account: HolidayAccount
  carry: HolidayCarry | null
  /** Left the firm: the fund pays the rest on request. */
  end: string | null
  /** Unused holiday pay for hours of sickness, by the year it was earned in, and its last day. */
  sick: { year: number; pay: number; until: string }[]
}
/** Holiday accounts of everybody who takes part, with the locked months of the year. */
export function holidayAccounts(db: Db, client: Client, year: number): HolidayRow[] {
  const { fund } = payrollSettings(client).construction
  if (fund === 'none' || !holidayFunds.includes(fund)) return []
  const slips = effective(db, client.id, `${year - 2}-01`, `${year}-12`)
  return employees(db, client.id, { who: 'active', date: `${year}-12-31` }).flatMap((e) => {
    if (roleOf(e) !== 'worker' || (e.end && e.end < `${year}-01-01`)) return []
    const carry = carries(db, e.id)
    const own = [...(slips.get(e.id) ?? [])]
    const of = (y: number) => accountOf(own, carry, y, { fund, e, month: `${year}-12` })
    const [account, before, earlier] = [of(year), of(year - 1), of(year - 2)]
    const sick = [{ year: year - 2, pay: Math.min(earlier.sick, before.lastOpen.pay), until: `${year}-03-31` }, { year: year - 1, pay: Math.min(before.sick, account.lastOpen.pay), until: `${year + 1}-03-31` }].filter((s) => s.pay > 0)
    return [{ id: e.id, number: e.number, name: nameOf(e), account, carry: carry.get(year) ?? null, end: e.end, sick }]
  })
}

/** Start values of a year from another program or employer. Locked months with leave are calculated again. */
export function saveHolidayCarry(db: Db, client: Client, employeeId: number, year: number, data: HolidayCarry | null): void {
  const e = employee(db, client.id, employeeId)
  if (roleOf(e) !== 'worker') throw new AppError('Ein Urlaubskonto gibt es nur für gewerbliche Arbeitnehmer.')
  if (data) db.run('INSERT INTO payHolidayCarry (employeeId, clientId, year, data) VALUES (?, ?, ?, ?) ON CONFLICT (employeeId, year) DO UPDATE SET data = excluded.data', [employeeId, client.id, year, JSON.stringify(data)])
  else db.run('DELETE FROM payHolidayCarry WHERE employeeId = ? AND year = ?', [employeeId, year])
  recalcFrom(db, client.id, employeeId, `${year}-01`, 'Urlaubskonto geändert')
}

export interface FundRow {
  employeeId: number
  number: number
  name: string
  /** Month the figures belong to; an earlier one for corrections. */
  month: string
  data: FundMonth
  person: Pick<Employee, 'birthDate' | 'start' | 'end'>
  contribution: number
  refund: number
  levyEmployer: number
  levyEmployee: number
}
export interface FundReport {
  month: string
  fund: string
  due: Due
  payable: Due
  account: string
  rows: FundRow[]
  corrections: FundRow[]
  /** Employees nobody has assigned yet. */
  open: string[]
  totals: { gross: number; contribution: number; refund: number; levy: number; levyBase: number }
  final: boolean
  submittedAt: string | null
  ticket: string | null
}
const sumOf = (s: Slip | null, test: RegExp) => s?.lines.reduce((n, l) => (test.test(l.nr) ? n + l.amount : n), 0) ?? 0
const contributions = /^520\d$/
const levy = /^52[12]0$/

/** Everything a month reports to the fund, from the locked runs of the month. */
export function fundReport(db: Db, client: Client, month: string): FundReport | null {
  const settings = payrollSettings(client).construction
  if (settings.fund === 'none') return null
  const fund = fundData(settings.fund)
  const latest = new Map<string, PaidSlip>()
  for (const p of paidIn(db, client.id, month, month)) latest.set(`${p.employeeId}:${p.month}`, { ...p, before: latest.get(`${p.employeeId}:${p.month}`)?.before ?? p.before })
  const people = new Map(employees(db, client.id, { who: 'active', date: endOfMonth(`${month}-01`) }).map((e) => [e.id, e]))
  const all = [...latest.values()].flatMap((p): FundRow[] => {
    const e = people.get(p.employeeId)
    const data = p.slip.construction
    if (!e || !data || (p.month !== month && JSON.stringify(data) === JSON.stringify(p.before?.construction))) return []
    return [{
      employeeId: e.id, number: e.number, name: nameOf(e), month: p.month, data, person: { birthDate: e.birthDate, start: e.start, end: e.end },
      contribution: sumOf(p.slip, contributions), refund: -sumOf(p.slip, /^5240$/), levyEmployer: sumOf(p.slip, /^5210$/), levyEmployee: sumOf(p.slip, /^5220$/),
    }]
  }).sort((a, b) => a.name.localeCompare(b.name, 'de') || a.month.localeCompare(b.month))
  const rows = all.filter((r) => r.month === month)
  // Corrections of earlier months count with their difference.
  const differs = (test: RegExp) => [...latest.values()].reduce((n, p) => n + sumOf(p.slip, test) - sumOf(p.before, test), 0)
  const state = db.one<{ submittedAt: string; ticket: string | null }>('SELECT submittedAt, ticket FROM payFundReports WHERE clientId = ? AND month = ?', [client.id, month])
  return {
    month, fund: fund.name, due: nextMonthDay(db, client, month, 15), payable: nextMonthDay(db, client, month, fund.faellig), account: settings.account, rows, corrections: all.filter((r) => r.month !== month),
    open: [...people.values()].filter((e) => roleOf(e) === 'open' && e.start <= endOfMonth(`${month}-01`) && (!e.end || e.end >= `${month}-01`)).map(nameOf),
    totals: { gross: rows.reduce((n, r) => n + (r.data.staff === 'worker' ? r.data.gross : 0), 0), contribution: differs(contributions), refund: -differs(/^5240$/), levy: differs(levy), levyBase: rows.reduce((n, r) => n + r.data.levyBase, 0) },
    final: isLocked(db, client.id, month), submittedAt: state?.submittedAt ?? null, ticket: state?.ticket ?? null,
  }
}
export function submitFundReport(db: Db, client: Client, month: string, v: { ticket: string | null; date: string; userId: number }): void {
  if (!fundReport(db, client, month)?.final) throw new AppError('Der Monat ist noch nicht festgeschrieben.')
  db.run('INSERT INTO payFundReports (clientId, month, submittedAt, submittedBy, ticket) VALUES (?, ?, ?, ?, ?) ON CONFLICT (clientId, month) DO UPDATE SET submittedAt = excluded.submittedAt, submittedBy = excluded.submittedBy, ticket = excluded.ticket', [client.id, month, v.date, v.userId, v.ticket])
}

const nextMonthDay = (db: Db, client: Client, month: string, day: number) => dueBy(`${addMonths(`${month}-01`, 1).slice(0, 8)}${String(day).padStart(2, '0')}`, placeOf(db, client.id))

/** What a run leaves to pay to the fund: contributions less refunds, and the levy on its own account (§ 18 VTV). */
export function fundPayments(db: Db, client: Client, run: { id: number; month: string }, results: { slip: Slip; before: Slip | null }[]) {
  const settings = payrollSettings(client).construction
  if (settings.fund === 'none') return []
  const fund = fundData(settings.fund)
  const sum = (test: RegExp) => results.reduce((n, r) => n + sumOf(r.slip, test) - sumOf(r.before, test), 0)
  const date = nextMonthDay(db, client, run.month, fund.faellig).due
  const label = [settings.account && `Betriebskonto ${settings.account}`, formatMonth(run.month)].filter(Boolean).join(' ')
  const one = (part: string, amount: number, iban: string, text: string) => ({ name: fund.name, amount, date, iban: iban || null, text: `${text} ${label}`, ref: `payroll:${run.id}:fund:${part}`, other: amount < 0 ? 'Guthaben, die Kasse überweist es' : settings.debit ? 'Zieht die Kasse per Lastschrift ein' : null })
  return [one('contribution', sum(/^52(0\d|40)$/), settings.iban || fund.iban || '', 'Sozialkassenbeitrag'), one('levy', sum(levy), settings.levyIban || fund.umlageIban || '', 'Winterbeschäftigungs-Umlage')].filter((p) => p.amount !== 0)
}
