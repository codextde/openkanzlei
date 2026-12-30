import { addDays, endOfMonth, formatMonth } from '../../../core/dates.ts'
import type { Claim } from '../../../core/payroll/attach.ts'
import { calculate, type LastYear, type Loan } from '../../../core/payroll/calculate.ts'
import { commuterProblems } from '../../../core/payroll/commuter.ts'
import { inboundProblems } from '../../../core/payroll/inbound.ts'
import { type InsurerAnswer, otherJobs } from '../../../core/payroll/jobs.ts'
import { buildLines, type Entry, type LineInput, type Plan } from '../../../core/payroll/lines.ts'
import type { Subsidy } from '../../../core/payroll/maternity.ts'
import { type MonthAbsence, type MonthDays, monthDays } from '../../../core/payroll/month.ts'
import { hasRates } from '../../../core/payroll/params.ts'
import { retirementPhase } from '../../../core/payroll/partialRetirement.ts'
import { pensionSupplement } from '../../../core/payroll/pension.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import { chargedTo, emptyYear, isConversion, type PayLine, type Slip, slipTax, taxOf, type YearState, yearState } from '../../../core/payroll/slip.ts'
import type { Tariff } from '../../../core/payroll/tariff.ts'
import { calculated, counted, type WageType } from '../../../core/payroll/wagetypes.ts'
import { round } from '../../../core/money.ts'
import { averageHints } from '../../../core/payroll/averages.ts'
import { exemptPay, noExempt } from '../../../core/payroll/abroad.ts'
import { lastMonthOf, monthBasis } from '../../../core/payroll/abroadDays.ts'
import { tradeMinimum } from '../../../core/payroll/constructionRates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { abroadFacts, abroadWarnings, exemptYear, foreignCover, insuredHere, specialTax, uninsured } from './abroad.ts'
import { constructionOf } from './construction.ts'
import { maternitySubsidy } from './maternity.ts'
import { absences, type Change, changes, type Employee, type Movement, recordAt } from './service.ts'
import { levyRates, payrollSettings, type PayrollSettings, payTo, ratesFor, wageTypes } from './settings.ts'
import { sickPayTopUp } from './sickTopUp.ts'
import { tariffMonth } from './tariffMonth.ts'
import { tariffs } from './tariffTables.ts'

export interface Recurring {
  id: number
  employeeId: number
  nr: string
  quantity: number | null
  rate: number | null
  amount: number | null
  /** Months it is paid in ("6,11"); every month when missing. */
  months: string | null
  start: string
  end: string | null
  cost: string | null
  text: string | null
}
export type PlanRow = Plan & { employeeId: number; start: string; end: string | null }
export type ClaimRow = Omit<Claim, 'open'> & { employeeId: number; total: number | null; paidBefore: number; start: string; end: string | null; notes: string | null }
export interface LoanRow {
  id: number
  employeeId: number
  text: string
  amount: number
  rate: number
  paidBefore: number
  start: string
}
/** Figures from another program when a client changes in the middle of a year. */
export interface Carry extends YearState {
  /** Sums for the certificate, by its lines: "3", "4", "22a". */
  lines: Record<string, number>
}

export interface SlipRow {
  id: number
  runId: number
  employeeId: number
  month: string
  payMonth: string
  data: string
  replaces: number | null
}
export interface Known {
  id: number
  slip: Slip
}

/** How a month differs from the real one: what a certificate leaves out or adds. */
export interface Fiction {
  /** Absences that count as paid. */
  paid?: (a: MonthAbsence) => boolean
  /** Agreed pay: without the entries of the month. */
  agreed?: boolean
  lines?: (l: PayLine) => boolean
  /** Without the rules of the Übergangsbereich. */
  ordinary?: boolean
  /** Pay as agreed on this day, as after a lasting change (§ 21 Abs. 4 MuSchG). */
  level?: string
  /** Without the entries for short-time work and what an employer adds to replacement benefits. */
  full?: boolean
}
const payFields = ['salary', 'payKind', 'week', 'tariff'] as const satisfies (keyof EmployeeRecord)[]
const replaced = new Set(['6000', '6001', '6002', '6010', '6030', '6031'])

/** Everything that decides about the pay of one person, loaded once. */
export class Case {
  readonly history: Change[]
  readonly known = new Map<string, Known>()
  /** Month of the run: what is known by then decides about the days worked abroad. */
  through: string
  readonly #recurring: Recurring[]
  readonly #plans: PlanRow[]
  readonly #claims: ClaimRow[]
  readonly #loans: LoanRow[]
  readonly #movements: Movement[]
  readonly #absences: MonthAbsence[]
  readonly #carry: Map<number, Carry>
  readonly #answers: Map<string, InsurerAnswer>

  constructor(
    readonly shared: Shared,
    readonly employee: Pick<Employee, 'id' | 'number'>,
  ) {
    const { db, client } = shared
    const id = employee.id
    const rows = <T>(table: string) => db.all<T>(`SELECT * FROM ${table} WHERE employeeId = ? ORDER BY id`, [id])
    this.history = changes(db, id)
    this.through = shared.lockedMonths.at(-1) ?? ''
    this.#recurring = rows('payRecurring')
    this.#plans = rows('payPlans')
    this.#claims = rows('payClaims')
    this.#loans = rows('payLoans')
    this.#movements = rows('payMovements')
    this.#absences = absences(db, client.id, { employeeId: id })
    this.#carry = new Map(db.all<{ year: number; data: string }>('SELECT year, data FROM payCarry WHERE employeeId = ?', [id]).map((r) => [r.year, JSON.parse(r.data) as Carry]))
    this.#answers = new Map(db.all<{ month: string; data: string }>('SELECT month, data FROM payInsurerAnswers WHERE employeeId = ?', [id]).map((r) => [r.month, JSON.parse(r.data) as InsurerAnswer]))
    // The latest locked calculation of every month counts.
    for (const row of db.all<{ id: number; month: string; data: string }>("SELECT s.id, s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' ORDER BY s.id", [id])) {
      this.known.set(row.month, { id: row.id, slip: JSON.parse(row.data) as Slip })
    }
  }

  record(month: string): EmployeeRecord {
    return this.recordOn(endOfMonth(`${month}-01`))
  }
  recordOn(day: string): EmployeeRecord {
    return recordAt(this.history, day)
  }

  year(year: number, before = '9999-12'): YearState {
    const slips = [...this.known].filter(([m]) => m.startsWith(`${year}-`) && m < before).map(([, k]) => k.slip)
    return yearState(slips, this.#carry.get(year) ?? emptyYear())
  }

  /** The year before for the Märzklausel: also what was charged to it in January and February. */
  #lastYear(year: number, before: string, start: string): LastYear {
    const charged = [...this.known].filter(([m, { slip }]) => m >= `${year + 1}-01` && m < before && slip.sv.marchRule).map(([, { slip }]) => slip.sv.once)
    const first = [...this.known.keys()].filter((m) => m.startsWith(`${year}-`)).sort()[0]
    const then = this.record(`${year}-12`)
    const { personGroup, contributionGroup } = then
    return { state: chargedTo(this.year(year), charged, contributionGroup), personGroup, contributionGroup, insurer: payTo(then), missing: !this.#carry.has(year) && (!first || (first > `${year}-01` && first > start.slice(0, 7))) }
  }

  #paid(key: 'claimId' | 'loanId', id: number, before: string): number {
    let sum = 0
    for (const [month, { slip }] of this.known) if (month < before) for (const l of slip.lines) if (l[key] === id) sum += l.amount
    return sum
  }
  claims(month: string): Claim[] {
    const last = endOfMonth(`${month}-01`)
    return this.#claims.filter((c) => c.start <= last && (!c.end || c.end >= `${month}-01`)).map((c) => ({ ...c, open: c.total === null ? null : Math.max(0, c.total - c.paidBefore - this.#paid('claimId', c.id, month)) }))
  }
  loans(month: string): Loan[] {
    return this.#loans.filter((l) => l.start <= endOfMonth(`${month}-01`)).map((l) => ({ id: l.id, text: l.text, rate: l.rate, open: Math.max(0, l.amount - l.paidBefore - this.#paid('loanId', l.id, month)) }))
  }

  #recurringOf(month: string, level?: string): Recurring[] {
    const first = `${month}-01`
    const own = this.#recurring.filter((r) => r.start <= endOfMonth(first) && (!r.end || r.end >= first))
    if (!level) return own
    const lasting = this.#recurring.filter((r) => !r.months && !r.end && r.start <= level)
    return [...lasting, ...own.filter((r) => !lasting.some((l) => l.nr === r.nr))]
  }
  /** Pay of another day with the tax features of the month. */
  #recordAs(month: string, level: string): EmployeeRecord {
    const [own, then] = [this.record(month), recordAt(this.history, level)]
    const { kind, personGroup, contributionGroup } = then
    return { ...own, ...Object.fromEntries(payFields.map((k) => [k, then[k]])), ...(kind === own.kind ? {} : { kind, personGroup, contributionGroup }) }
  }

  /** The subsidy to the maternity benefit for the protected days of a month. */
  #subsidy(month: string, days: MonthDays): Subsidy | null {
    const { from, to } = days.maternity
    if (!from || !to) return null
    const starts = [...this.history.filter((c, i) => i > 0 && payFields.some((k) => k in c.patch)).map((c) => c.validFrom), ...this.#recurring.filter((r) => !r.months && !r.end).map((r) => r.start)]
    return maternitySubsidy({ person: this, absences: this.#absences, month, from, to, days: days.maternity.calendar, changes: [...new Set(starts)].filter((d) => d > from && d <= to).sort() })
  }

  /** The calculation of a month with the data as they are now, or as it would have been for a certificate. */
  slip(month: string, lateTaxable = 0, other: Fiction = {}): Slip {
    if (!hasRates(month)) throw new AppError(`Für ${month.slice(0, 4)} liegen noch keine Lohnsteuer- und Beitragswerte vor. Bitte das Programm aktualisieren.`)
    const { settings, client } = this.shared
    const e = other.level ? this.#recordAs(month, other.level) : this.record(month)
    const history = other.level ? [{ ...this.history[0]!, patch: e }] : this.history
    const last = endOfMonth(`${month}-01`)
    const year = Number(month.slice(0, 4))
    const absent = other.paid ? this.#absences.filter((a) => !other.paid!(a)) : this.#absences
    const days = monthDays(e, month, absent, insuredHere(e))
    const foreign = foreignCover(e, days)
    const stays = abroadFacts(e, { record: (m) => this.record(m), state: client.state, absences: absent })
    const segments = segmentsOf(history, month, e)
    const recurring = this.#recurringOf(month, other.level)
    const inMonth = (r: Recurring) => !r.months || r.months.split(',').includes(String(Number(month.slice(5))))
    const state = this.year(year, month)
    const plans = this.#plans.filter((p) => p.start <= last && (!p.end || p.end >= `${month}-01`))
    const tariff = tariffMonth({ client, settings, tariffs: this.shared.tariffs, history, absences: absent, known: this.known, month, segments, level: other.level })
    const common = { month, employee: e, partial: tariff?.calendar || retirementPhase(e, month) === 'leave' ? 'calendar' : settings.partial, plans, canteen: settings.canteen, year: state, wageType: (nr: string) => this.shared.types.get(nr) } satisfies Partial<LineInput>
    const entries: Entry[] = [...(days.calendar ? recurring.filter(inMonth) : []), ...(other.agreed ? [] : this.#movements.filter((m) => m.month === month && !(other.full && replaced.has(m.nr)) && !(other.level && e.payKind === 'salary' && m.nr === '1010')))]
    const own = recurring.filter((r) => r.nr === '6031' && inMonth(r) && days.calendar)
    const topUpEntries = other.full || other.agreed ? [] : own.length > 1 ? own : entries.filter((m) => m.nr === '6031').slice(0, 1)
    const top = topUpEntries.length > 0 && sickPayTopUp({ person: this, e, month, days, absences: absent, entries: topUpEntries, table: this.shared.tariffs.find((t) => t.id === e.tariff?.table) })
    const built = buildLines({ ...common, days, segments, entries, sickTopUp: top ? top.topUp : null, maternity: this.#subsidy(month, days), construction: constructionOf(this, e, month), tariff })

    // A normal month: no absences, no movements, one-time pay spread over the year.
    const normal = buildLines({ ...common, days: monthDays({ ...e, start: `${month}-01`, end: null }, month), segments: [{ from: `${month}-01`, salary: e.salary }], entries: recurring.filter((r) => !r.months), tariff: tariff && { ...tariff, yearly: null, ...(tariff.official ? { official: { ...tariff.official, yearly: null } } : {}), allowances: tariff.allowances.map((a) => ({ ...a, segments: a.segments.slice(-1) })) } }).lines
    const counts = normal.filter((l) => l.kind === 'earning' || l.kind === 'benefit')
    const hourly = e.payKind === 'hourly' && !normal.some((l) => l.full) ? round((weekHours(e) * 13 * e.salary) / 3) - counts.filter((l) => l.nr === '1010' || l.nr.startsWith('105') || l.nr.startsWith('106')).reduce((n, l) => n + l.amount, 0) : 0
    const yearly = recurring.filter((r) => r.months && this.shared.types.get(r.nr)?.sv === 'einmal').reduce((n, r) => n + (r.amount ?? 0) * r.months!.split(',').length, tariff?.yearlyUsual ?? 0)
    const conversions = normal.filter(isConversion)
    const usualTaxable = counts.filter((l) => l.tax === 'laufend').reduce((n, l) => n + l.amount, 0) + hourly - conversions.reduce((n, l) => n + l.amount, 0)
    const regularSv = counts.filter((l) => l.sv === 'laufend' || l.sv === 'pauschal').reduce((n, l) => n + l.amount, 0) + hourly - conversions.filter((l) => l.sv === 'frei').reduce((n, l) => n + l.amount, 0)
    const usual = weekHours(e) || e.payKind === 'salary' ? regularSv + Math.round(yearly / 12) : built.lines.filter((l) => l.kind === 'earning' && l.sv !== 'frei' && l.sv !== 'einmal').reduce((n, l) => n + l.amount, 0)

    const insurer = ratesFor(e, month)
    const warnings = [...built.warnings, ...(top ? top.warnings : []), ...averageHints(days, month, this.#movements), ...commuterProblems(e.commuter, e, month), ...inboundProblems(e.inbound, month), ...abroadWarnings(e, days, built.lines.some((l) => l.sv === 'einmal' && l.amount > 0))]
    if (e.personGroup && !insurer && (!foreign || foreign.insured)) warnings.push('Die Krankenkasse fehlt. Gerechnet ist mit dem durchschnittlichen Zusatzbeitrag.')
    // One-time pay is taxed with the pay of the whole year (§ 39b Abs. 3 EStG).
    const first = [...this.known.keys(), month].filter((m) => m.startsWith(`${year}-`)).sort()[0]!
    if (e.taxMode === 'elstam' && !this.#carry.has(year) && first > `${year}-01` && e.start < `${first}-01` && built.lines.some((l) => (l.tax === 'sonstig' || l.sv === 'einmal') && l.amount > 0)) {
      warnings.push(`Die Monate vor ${formatMonth(first)} sind hier nicht abgerechnet. Ohne den Vortrag aus dem anderen Lohnprogramm (beim Mitarbeiter unter „Mehr“) stimmen Steuer und Beiträge auf die Einmalzahlung nicht.`)
    }
    const short = e.limitedUntil !== null && e.limitedUntil <= addDays(e.start, 27)
    const lastMonth = e.end && e.end < `${year}-12-31` ? Number(e.end.slice(5, 7)) : 12
    const slip = calculate({
      offHours: built.offHours, tradeMinimum: tradeMinimum(settings.construction.trade, e.minWageGroup, month),
      abroad: stays && monthBasis(stays, month, this.through > month ? this.through : month), foreign, special: specialTax(e, month),
      month, employee: foreign && !foreign.insured ? uninsured(e) : e, days, lines: other.lines ? built.lines.filter(other.lines) : built.lines, fictive: built.fictive, ordinary: other.ordinary ?? false, state: e.workState ?? client.state, insurer,
      u1: short ? null : (levyRates(settings, insurer)?.satz ?? null), insolvency: settings.insolvency, jobs: otherJobs(e.jobs, month, days, this.#answers.get(month) ?? null),
      year: state, lastYear: month.slice(5) <= '03' && e.start < `${year}-01-01` ? this.#lastYear(year - 1, month, e.start) : null,
      usualTaxable: Math.max(0, usualTaxable), usualPay: Math.max(0, usual),
      monthsLeft: Math.max(0, (e.end && e.end.slice(0, 4) < String(year) ? 0 : lastMonth) - Number(month.slice(5))),
      retirementBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && s.partialRetirement ? [{ month: m, pay: s.partialRetirement }] : [])),
      ...(e.sea ? { seaBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && m >= e.start.slice(0, 7) && s.sea?.pay ? [{ month: m, pay: s.sea.pay, days: s.sea.days }] : [])).sort((a, b) => a.month.localeCompare(b.month)) } : {}),
      creditBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && s.timeCredit ? [{ month: m, pay: s.timeCredit }] : [])),
      claims: this.claims(month), loans: this.loans(month), lateTaxable, settle: month.endsWith('-12') && !Object.keys(other).length ? this.#settle(year, e) : null, warnings,
    })
    if (built.construction) slip.construction = built.construction
    if (tariff?.grade) slip.grade = tariff.grade
    // Names and accounts the client has changed for calculated wage types.
    slip.lines = slip.lines.map((l) => {
      const own = this.shared.types.get(l.nr)
      return own?.own && (calculated.has(l.nr) || counted.has(l.nr)) ? { ...l, name: own.name, accounts: own.accounts } : l
    })
    return slip
  }

  /** § 42b Abs. 1 EStG: only for people whose tax features were the same all year and who had no replacement benefits. */
  #settle(year: number, e: EmployeeRecord): { wage: number; soli: number; church: number } | null {
    // Not after pay that was exempt under a treaty or the Auslandstätigkeitserlass (§ 42b Abs. 1 Satz 3 Nr. 6 EStG).
    if (exemptYear(e, String(year)) || e.commuter || e.inbound || !this.shared.settles(year) || e.taxMode !== 'elstam' || !e.taxIdNumber || e.start > `${year}-01-01` || (e.end && e.end < `${year}-12-31`)) return null
    const slips = [...this.known].filter(([m]) => m.startsWith(`${year}-`) && m < `${year}-12`).map(([, k]) => k.slip)
    if (slips.length !== 11) return null
    const features = (r: EmployeeRecord) => JSON.stringify([r.taxClass, r.factor, r.allowance, r.addition, r.church, r.contributionGroup, r.privateHealth, r.insurer, r.parent])
    const pv = (s: Slip) => `${s.sv.childless}${s.sv.children}`
    if (e.taxClass === null || e.taxClass > 4 || e.factor || e.allowance || e.addition) return null
    if (slips.some((s) => features(this.record(s.month)) !== features(e) || pv(s) !== pv(slips.at(-1)!) || s.days.gapU > 0 || s.lines.some((l) => l.lstb === '15' || l.lstb === '15a') || s.days.notes.length > 0)) return null
    if (new Set((e.kind === 'companyPension' ? [...slips.map((s) => s.month), `${year}-12`] : []).map((m) => pensionSupplement(e.insurer, m))).size > 1) return null
    // A lump sum or a new base of the Versorgungsfreibetrag needs the tax return.
    if (new Set(slips.map((s) => JSON.stringify(s.pension?.parts.map((p) => [p.ref, p.year, p.base])))).size > 1 || slips.some((s) => s.pension?.parts.some((p) => p.single || p.year === null))) return null
    if (new Set(slips.map((s) => ratesFor(e, s.month)?.supplement)).size > 1) return null
    return slips.reduce((n, s) => ({ wage: n.wage + taxOf(s).wage, soli: n.soli + taxOf(s).soli, church: n.church + taxOf(s).church }), { wage: 0, soli: 0, church: 0 })
  }

  /** Months to calculate again: from the first change up to the last locked month. */
  recalcMonths(until: string): string[] {
    let from = this.shared.marks.get(this.employee.id)?.[0]!.month ?? this.through
    // Once the year or the employment is over, all its months are split by the days really worked (BMF 08.10.2024, Rn. 17).
    const e = this.record(from)
    if (exemptYear(e, from.slice(0, 4)) && this.through >= lastMonthOf(e, from.slice(0, 4))) from = `${from.slice(0, 4)}-01`
    const start = this.history[0]!.validFrom.slice(0, 7)
    return this.shared.lockedMonths.filter((m) => m >= from && m >= start && m <= until && (this.known.has(m) || this.record(m).start <= endOfMonth(`${m}-01`)))
  }
}

/** Pay that changes inside the month applies from the day of the change. */
function segmentsOf(history: Change[], month: string, e: EmployeeRecord): LineInput['segments'] {
  const first = `${month}-01`
  const inside = history.filter((c, i) => i > 0 && 'salary' in c.patch && c.validFrom > first && c.validFrom <= endOfMonth(first))
  if (inside.length === 0 || e.payKind === 'hourly') return [{ from: first, salary: e.salary }]
  return [{ from: first, salary: recordAt(history, first).salary }, ...[...new Set(inside.map((c) => c.validFrom))].map((from) => ({ from, salary: recordAt(history, from).salary }))]
}

/** What all people of a client have in common. */
export interface Shared {
  db: Db
  client: Client
  settings: PayrollSettings
  types: Map<string, WageType>
  tariffs: Tariff[]
  lockedMonths: string[]
  marks: Map<number, { month: string; reason: string }[]>
  /** The employer settles the wage tax of a year in December. */
  settles(year: number): boolean
}
export function shared(db: Db, client: Client): Shared {
  const marks: Shared['marks'] = new Map()
  for (const row of db.all<{ employeeId: number; month: string; reason: string }>('SELECT employeeId, month, reason FROM payRecalc WHERE clientId = ? ORDER BY month', [client.id])) marks.set(row.employeeId, [...(marks.get(row.employeeId) ?? []), row])
  const settings = payrollSettings(client)
  return {
    db, client, settings, types: wageTypes(db, client.id), tariffs: tariffs(db, client.id), marks,
    // § 42b Abs. 1 Satz 2 EStG: ten people or more at the end of the year oblige the employer.
    settles: (year) =>
      settings.yearSettlement === 'always' ||
      (settings.yearSettlement === 'auto' && (db.value<number>("SELECT COUNT(*) FROM employees WHERE clientId = $id AND state = 'active' AND start <= $day AND (\"end\" IS NULL OR \"end\" >= $day)", { id: client.id, day: `${year}-12-31` }) ?? 0) >= 10),
    lockedMonths: db.all<{ month: string }>("SELECT DISTINCT month FROM payRuns WHERE clientId = ? AND status = 'locked' ORDER BY month", [client.id]).map((r) => r.month),
  }
}

const figures = (s: Slip) => JSON.stringify([s.gross, s.taxable, s.tax.regular, s.tax.once, s.tax.churches, s.tax.flat, s.tax.settled, s.sv.lines, s.net, s.payout, s.cost, s.lines.map((l) => [l.nr, l.amount, l.cost, l.payee, l.vatValue, l.vat7]), s.person.costs, s.days.sv, s.construction, s.abroad])
export const sameFigures = (a: Slip | undefined, b: Slip): boolean => (a ? figures(a) === figures(b) : b.lines.length === 0)

/** Contributions stay with the month they belong to; tax for an earlier year is taken now (R 39b.2 Abs. 2 LStR). */
export function keepTaxOfYear(next: Slip, before: Slip | undefined): { slip: Slip; late: number } {
  const zero = { wage: 0, soli: 0, church: 0 }
  const tax = before?.tax ?? { regular: zero, once: zero, churches: [], flat: next.tax.flat, settled: zero }
  const taxable = before?.taxable ?? { regular: 0, once: 0, free: 0 }
  const change = slipTax(next) - slipTax({ tax })
  const pay = (s: Slip) => s.taxable.regular + s.taxable.once + exemptPay(s.abroad)
  const foreign = next.abroad?.foreign ?? 0
  const abroad = before?.abroad || foreign ? { ...(before?.abroad ?? noExempt), foreign } : undefined
  return {
    slip: { ...next, abroad, days: { ...next.days, tax: before?.days.tax ?? next.days.tax }, tax: { ...tax, flat: next.tax.flat }, taxable, net: next.net + change, payout: next.payout + change, how: { ...next.how, wage: ['Die Steuer des Vorjahres bleibt. Der Unterschied wird im Monat der Zahlung versteuert.'] } },
    // A new split of the same pay after the end of the year is for the tax return of the employee (§ 41c Abs. 3 EStG).
    late: pay(next) - (before ? pay(before) : 0),
  }
}
