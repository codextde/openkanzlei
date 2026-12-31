import { addDays, addMonths, endOfMonth, formatMonth } from '../../../core/dates.ts'
import type { Claim } from '../../../core/payroll/attach.ts'
import { unlevied } from '../../../core/payroll/aag.ts'
import { calculate, type Loan } from '../../../core/payroll/calculate.ts'
import { casualDays, type CasualDays, casualFindings, casualParts, isCasual, joinJobs, type Span } from '../../../core/payroll/casual.ts'
import { commuterProblems } from '../../../core/payroll/commuter.ts'
import { inboundProblems } from '../../../core/payroll/inbound.ts'
import { minijobHints } from '../../../core/payroll/jobChecks.ts'
import { type InsurerAnswer, otherJobs } from '../../../core/payroll/jobs.ts'
import { banChanges, duringBan } from '../../../core/payroll/infection.ts'
import { laterSubsidy } from '../../../core/payroll/laterSubsidy.ts'
import { buildLines, type Entry, type LineInput, type Plan } from '../../../core/payroll/lines.ts'
import type { Subsidy } from '../../../core/payroll/maternity.ts'
import { type MonthAbsence, type MonthDays, monthDays } from '../../../core/payroll/month.ts'
import { hasRates, type InsurerRates, yearParams } from '../../../core/payroll/params.ts'
import { retirementPhase, sickPensionBase } from '../../../core/payroll/partialRetirement.ts'
import { pensionSupplement } from '../../../core/payroll/pension.ts'
import { hasRhythm, pensionRest } from '../../../core/payroll/pensionRhythm.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import type { LastYear } from '../../../core/payroll/security.ts'
import { chargedTo, emptyYear, isConversion, type PayLine, type Slip, slipTax, svParts, taxOf, type YearState, yearState } from '../../../core/payroll/slip.ts'
import type { Tariff } from '../../../core/payroll/tariff.ts'
import { transferLoss } from '../../../core/payroll/transfer.ts'
import { baseWageType, calculated, counted, forWork, type WageType } from '../../../core/payroll/wagetypes.ts'
import { type Cents, formatEuro, round } from '../../../core/money.ts'
import { averageHints } from '../../../core/payroll/averages.ts'
import { exemptPay, noExempt } from '../../../core/payroll/abroad.ts'
import { lastMonthOf, monthBasis } from '../../../core/payroll/abroadDays.ts'
import { tradeMinimum } from '../../../core/payroll/constructionRates.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { abroadFacts, abroadWarnings, exemptYear, foreignCover, insuredHere, specialTax, uninsured } from './abroad.ts'
import { placeOf } from '../practice/place.ts'
import { constructionOf } from './construction.ts'
import { compensationOf } from './infectionPay.ts'
import { maternitySubsidy } from './maternity.ts'
import { inOnePiece, keys, monthParts } from './monthParts.ts'
import { absences, type Change, changes, type Employee, type Movement, recordAt } from './service.ts'
import { levyRates, payrollSettings, type PayrollSettings, payTo, levyOffice, ratesFor, settingsAt, wageTypes } from './settings.ts'
import { replacementOf } from './replacementPay.ts'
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
  /** Without the compensation for a quarantine or a ban on work. */
  bare?: boolean
  /** Without the entries for short-time work and what an employer adds to replacement benefits. */
  full?: boolean
  /** Regular pay on top, as for the allowances that belong to a Soll-Entgelt. */
  extra?: Cents
}
const payFields = ['salary', 'payKind', 'week', 'tariff'] as const satisfies (keyof EmployeeRecord)[]
const replaced = new Set(['6000', '6001', '6002', '6006', '6071', '6010', '6030', '6031', '6032', '6033'])

/** Days and hours of a job of less than a week. */
export const casualRow = (m: Pick<Movement, 'day' | 'until' | 'quantity'>): CasualDays => ({ from: m.day!, to: m.until ?? m.day!, hours: m.quantity ?? 0 })

/** Everything that decides about the pay of one person, loaded once. */
export class Case {
  readonly history: Change[]
  readonly known = new Map<string, Known>()
  /** Earlier jobs of the same person here: all jobs with one employer share the limits of a year (§ 23a Abs. 3 SGB IV). */
  readonly #jobs: Case[] = []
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
    /** All jobs of one person, each loaded once. */
    pool = new Map<number, Case>(),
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
    this.#carry = new Map(readRows(`Lohnvortrag, Personalnummer ${employee.number}`, db.all<{ year: number; data: string }>('SELECT year, data FROM payCarry WHERE employeeId = ?', [id]), (r) => [r.year, JSON.parse(r.data) as Carry]))
    this.#answers = new Map(readRows(`Rückmeldung der Krankenkasse, Personalnummer ${employee.number}`, db.all<{ month: string; data: string }>('SELECT month, data FROM payInsurerAnswers WHERE employeeId = ?', [id]), (r) => [r.month, JSON.parse(r.data) as InsurerAnswer]))
    // The latest locked calculation of every month counts.
    for (const row of readRows('Lohnabrechnung', db.all<{ id: number; month: string; data: string }>("SELECT s.id, s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' ORDER BY s.id", [id]), (r) => ({ id: r.id, month: r.month, slip: JSON.parse(r.data) as Slip }))) this.known.set(row.month, { id: row.id, slip: row.slip })
    const now = this.recordOn('9999-12-31')
    for (const other of db.all<{ id: number; number: number }>('SELECT id, number FROM employees WHERE clientId = ? AND id <> ? AND lastName = ? AND firstName = ? AND "end" < ? ORDER BY start', [client.id, id, now.lastName, now.firstName, now.start])) {
      if (recordAt(changes(db, other.id), '9999-12-31').birthDate === now.birthDate) this.#jobs.push(pool.get(other.id) ?? new Case(shared, other, pool))
    }
    pool.set(id, this)
  }

  /** Settled months of the earlier jobs. */
  get earlier(): [string, Slip][] {
    return this.#jobs.flatMap((c) => [...c.known].map(([m, k]): [string, Slip] => [m, k.slip]))
  }
  /** Jobs of less than a week, those entered by the day; days in a row are one. */
  get casualJobs(): Span[] {
    return joinJobs(this.#movements.filter((m) => m.day).map(casualRow))
  }
  record(month: string): EmployeeRecord {
    return this.recordOn(endOfMonth(`${month}-01`))
  }
  recordOn(day: string): EmployeeRecord {
    return recordAt(this.history, day)
  }

  year(year: number, before = '9999-12'): YearState {
    const slips = [...this.earlier, ...[...this.known].map(([m, k]) => [m, k.slip] as const)].filter(([m]) => m.startsWith(`${year}-`) && m < before).map(([, s]) => s)
    // Two jobs in one month: the first one may not be settled yet.
    const same = this.#jobs.flatMap((c) => {
      const e = c.record(before)
      return before.startsWith(`${year}-`) && e.start.slice(0, 7) <= before && e.end! >= `${before}-01` ? [c.known.get(before)?.slip ?? c.slip(before)] : []
    })
    return yearState([...slips, ...same], this.#carry.get(year) ?? emptyYear())
  }

  /** The year before for the Märzklausel: also what was charged to it in January and February. */
  #lastYear(year: number, before: string, start: string): LastYear {
    const charged = [...this.known].filter(([m, { slip }]) => m >= `${year + 1}-01` && m < before && slip.sv.marchRule).map(([, { slip }]) => slip.sv.once)
    const first = [...this.known.keys()].filter((m) => m.startsWith(`${year}-`)).sort()[0]
    const then = this.record(`${year}-12`)
    const { personGroup, contributionGroup } = then
    const december = this.known.get(`${year}-12`)?.slip
    return { ...(december ? { december: { pay: december.sv.regular + december.sv.once.total, regular: december.sv.regular, days: december.days.sv } } : {}), state: chargedTo(this.year(year), charged, contributionGroup), personGroup, contributionGroup, insurer: payTo(then), missing: !this.#carry.has(year) && (!first || (first > `${year}-01` && first > start.slice(0, 7))) }
  }

  /** The last month of the year with insurance before this one. */
  #lastPeriod(month: string): { entgelt: Cents; tage: number } | null {
    const last = [...this.known].filter(([m, { slip }]) => m < month && m.startsWith(month.slice(0, 5)) && slip.days.sv > 0).sort(([a], [b]) => b.localeCompare(a))[0]
    return last ? { entgelt: last[1].slip.sv.regular, tage: last[1].slip.days.sv } : null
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

  /** Agreed for every month, or paid in each of the three before: what the Regelarbeitsentgelt of partial retirement takes in. */
  #isRegular(nr: string, month: string, recurring: Recurring[]): boolean {
    return nr.startsWith('10') || recurring.some((r) => r.nr === nr && !r.months) || [1, 2, 3].every((n) => this.known.get(addMonths(`${month}-01`, -n).slice(0, 7))?.slip.lines.some((l) => l.nr === nr && l.amount > 0))
  }

  /** The calculation of a month with the data as they are now, or as it would have been for a certificate. */
  slip(month: string, lateTaxable = 0, other: Fiction = {}): Slip {
    if (!hasRates(month)) throw new AppError(`Für ${month.slice(0, 4)} liegen noch keine Lohnsteuer- und Beitragswerte vor. Bitte das Programm aktualisieren.`)
    const { client } = this.shared
    const settings = settingsAt(this.shared.settings, month)
    const types = this.shared.types(month)
    const record = other.level ? this.#recordAs(month, other.level) : this.record(month)
    const e = other.full && (record.qualification || record.transfer) ? { ...record, qualification: null, transfer: null } : record
    const history = other.level ? [{ ...this.history[0]!, patch: e }] : this.history
    const last = endOfMonth(`${month}-01`)
    const year = Number(month.slice(0, 4))
    const absent = other.paid ? this.#absences.filter((a) => !other.paid!(a)) : this.#absences
    const jobs = isCasual(e) ? this.#movements.filter((m) => m.month === month && m.day).map(casualRow) : null
    const days = jobs ? casualDays(e, month, jobs) : monthDays(e, month, absent, insuredHere(e), other.full ? 0 : this.#movements.reduce((n, m) => (m.month === month && m.nr === '6002' ? n + (m.quantity ?? 0) : n), 0))
    const foreign = foreignCover(e, days)
    const stays = abroadFacts(e, { record: (m) => this.record(m), state: client.state, absences: absent })
    const segments = segmentsOf(history, month, days, e)
    const recurring = this.#recurringOf(month, other.level)
    const inMonth = (r: Recurring) => !r.months || r.months.split(',').includes(String(Number(month.slice(5))))
    const state = this.year(year, month)
    const plans = this.#plans.filter((p) => p.start <= last && (!p.end || p.end >= `${month}-01`))
    const tariff = tariffMonth({ client, settings, tariffs: this.shared.tariffs, history, absences: absent, known: this.known, month, segments, level: other.level })
    const common = { month, employee: e, pensionAt: (m: string) => (other.level ? e : this.record(m)).pension, partial: tariff?.calendar || retirementPhase(e, month) === 'leave' ? 'calendar' : settings.partial, plans, canteen: settings.canteen, year: state, wageType: (nr: string) => types.get(nr) } satisfies Partial<LineInput>
    const fixed = days.calendar ? recurring.filter(inMonth) : []
    const dropped = days.unpaidDays === days.calendar ? fixed.flatMap((r) => [types.get(r.nr)].filter((t) => t && forWork(t)).map((t) => ({ r, name: t!.name }))) : []
    const entries: Entry[] = [...fixed.filter((r) => !dropped.some((d) => d.r === r)), ...(other.agreed ? [] : this.#movements.filter((m) => m.month === month && !(other.full && replaced.has(m.nr)) && !(other.level && e.payKind === 'salary' && m.nr === '1010')).map((m) => (e.partialRetirement && !this.#isRegular(m.nr, month, recurring) ? { ...m, irregular: true } : m))), ...(other.extra ? [{ nr: '1420', quantity: null, rate: null, amount: other.extra, cost: null, text: null }] : [])]
    const own = recurring.filter((r) => r.nr === '6031' && inMonth(r) && days.calendar)
    const topUpEntries = other.full || other.agreed ? [] : own.length > 1 ? own : entries.filter((m) => m.nr === '6031').slice(0, 1)
    const top = topUpEntries.length > 0 && sickPayTopUp({ person: this, e, month, days, absences: absent, entries: topUpEntries, table: this.shared.tariffs.find((t) => t.id === e.tariff?.table) })
    const { lost, warnings: hints } = other.agreed ? { lost: null, warnings: [] } : transferLoss(e, month, days, absent, (e.workState as State | null) ?? placeOf(this.shared.db, client.id), entries)
    if (lost?.hours) entries.push({ nr: '6006', quantity: lost.hours, rate: null, amount: null, cost: null, text: null })
    const built = buildLines({ ...common, days, segments, entries, transfer: lost, sickTopUp: top ? top.topUp : null, maternity: this.#subsidy(month, days), construction: constructionOf(this, e, month), tariff })

    // A normal month: no absences, no movements, one-time pay spread over the year.
    const usualOf = (r: EmployeeRecord) => {
      const normal = buildLines({ ...common, employee: { ...r, qualification: null }, days: monthDays({ ...r, start: `${month}-01`, end: null }, month), segments: [{ from: `${month}-01`, salary: r.salary }], entries: recurring.filter((x) => !x.months), tariff: tariff && { ...tariff, yearly: null, ...(tariff.official ? { official: { ...tariff.official, yearly: null } } : {}), allowances: tariff.allowances.map((a) => ({ ...a, segments: a.segments.slice(-1) })) } }).lines
      const counts = normal.filter((l) => l.kind === 'earning' || l.kind === 'benefit')
      const hourly = r.payKind === 'hourly' && !normal.some((l) => l.full) ? round((weekHours(r) * 13 * r.salary) / 3) - counts.filter((l) => l.nr === '1010' || l.nr.startsWith('105') || l.nr.startsWith('106')).reduce((n, l) => n + l.amount, 0) : 0
      const yearly = recurring.filter((x) => x.months && types.get(x.nr)?.sv === 'einmal').reduce((n, x) => n + (x.amount ?? 0) * x.months!.split(',').length, tariff?.yearlyUsual ?? 0)
      const conversions = normal.filter(isConversion)
      const usualTaxable = counts.filter((l) => l.tax === 'laufend').reduce((n, l) => n + l.amount, 0) + hourly - conversions.reduce((n, l) => n + l.amount, 0)
      const regularSv = counts.filter((l) => l.sv === 'laufend' || l.sv === 'pauschal').reduce((n, l) => n + l.amount, 0) + hourly - conversions.filter((l) => l.sv === 'frei').reduce((n, l) => n + l.amount, 0)
      const pay = weekHours(r) || r.payKind === 'salary' ? regularSv + Math.round(yearly / 12) : built.lines.filter((l) => l.kind === 'earning' && l.sv !== 'frei' && l.sv !== 'einmal').reduce((n, l) => n + l.amount, 0)
      return { taxable: usualTaxable, pay: Math.max(0, pay), regular: Math.max(0, regularSv) }
    }
    const usual = usualOf(e)

    const replacement = Object.keys(other).length ? null : replacementOf({ person: this, e, month, days, lines: built.lines, entries, topUp: top ? (top.topUp?.amount ?? 0) : 0 })
    const compensation = compensationOf({ person: this, month, lateTaxable, other, days, entries })
    if (compensation?.line) built.lines.push(compensation.line)
    const { levyFund } = settings
    // The levies of this firm and this person: a fund of the trade takes the place of U1 and U2.
    const ratesOf = (r: EmployeeRecord): InsurerRates | null => {
      const rates = ratesFor(r, month)
      const office = levyOffice(settings, r, month)
      return rates && { ...rates, ...(rates.farm ? { supplement: 0, ...(office ? { levies: office.id } : {}) } : {}), u2: unlevied(r, 'u2') ? 0 : levyFund?.u2 || (office?.u2 ?? 0) }
    }
    const u1 = (r: EmployeeRecord) => (unlevied(r, 'u1') || (r.limitedUntil !== null && r.limitedUntil <= addDays(r.start, 27)) ? null : levyFund?.u1 || (levyRates(settings, levyOffice(settings, r, month))?.satz ?? null))
    const insurer = ratesOf(e)
    const warnings = [...built.warnings, ...hints, ...dropped.map((d) => `Die feste Zahlung „${d.name}“ entfällt: Kein Tag dieses Monats wird bezahlt.`), ...(replacement?.note ? [replacement.note] : []), ...(top ? top.warnings : []), ...averageHints(days, month, this.#movements), ...commuterProblems(e.commuter, e, month), ...inboundProblems(e.inbound, month), ...abroadWarnings(e, days, built.lines.some((l) => l.sv === 'einmal' && l.amount > 0))]
    if (e.personGroup && !insurer && (!foreign || foreign.insured)) warnings.push('Die Krankenkasse fehlt. Gerechnet ist mit dem durchschnittlichen Zusatzbeitrag.')
    // One-time pay is taxed with the pay of the whole year (§ 39b Abs. 3 EStG).
    const first = [...this.known.keys(), month].filter((m) => m.startsWith(`${year}-`)).sort()[0]!
    if (e.taxMode === 'elstam' && !this.#carry.has(year) && first > `${year}-01` && e.start < `${first}-01` && built.lines.some((l) => (l.tax === 'sonstig' || l.sv === 'einmal') && l.amount > 0)) {
      warnings.push(`Die Monate vor ${formatMonth(first)} sind hier nicht abgerechnet. Ohne den Vortrag aus dem anderen Lohnprogramm (beim Mitarbeiter unter „Mehr“) stimmen Steuer und Beiträge auf die Einmalzahlung nicht.`)
    } else if (e.taxMode === 'elstam' && e.taxClass !== 6 && !this.#carry.has(year) && e.start > `${year}-01-01` && built.lines.some((l) => l.tax === 'sonstig' && l.amount > 0)) {
      warnings.push(`Für die Steuer auf die Einmalzahlung zählt auch der Lohn aus früheren Arbeitsverhältnissen in diesem Jahr (§ 39b Abs. 3 EStG). Gab es welche, tragen Sie ihn beim Mitarbeiter unter „Mehr“ im Vortrag als „Steuerbrutto laufend“ ein: laut Lohnsteuerbescheinigung, ohne sie ${formatEuro(usual.taxable)} für jeden Monat dort.`)
    }
    const lastMonth = e.end && e.end < `${year}-12-31` ? Number(e.end.slice(5, 7)) : 12
    const periods = jobs && !foreign ? { parts: casualParts({ month, rows: jobs, lines: built.lines, record: (day) => recordAt(history, day), answer: this.#answers.get(month) ?? null, ratesOf, u1 }), warnings: [] } : foreign || stays ? { parts: null, warnings: [] } : monthParts({
      month, days, changes: [...history.slice(1).map((c) => c.validFrom), ...banChanges(absent)], record: (day) => duringBan(recordAt(history, day), absent, day), segments, partial: common.partial, answer: this.#answers.get(month) ?? null, ratesOf, u1, usualPay: (r) => usualOf(r).pay,
    })
    warnings.push(...periods.warnings)
    const casual = jobs && casualFindings(e, month, this.casualJobs.filter((j) => j.to >= `${month}-01` && j.from <= last), built.lines.flatMap((l) => (l.period ? [{ ...l.period, hours: l.quantity ?? 0, pay: l.amount }] : [])), this.#movements.some((m) => m.month === month && m.nr === '1010' && !m.day))
    if (casual) warnings.push(...casual.warnings)
    // The levy ends with the opening, whatever the settings say (§ 358 SGB III).
    const opened = this.shared.settings.events.find((x) => x.kind === 'insolvency')?.day ?? '9999-12-31'
    const monthsLeft = Math.max(0, (e.end && e.end.slice(0, 4) < String(year) ? 0 : lastMonth) - Number(month.slice(5)))
    const slip = calculate({
      offHours: built.offHours, tradeMinimum: tradeMinimum(settings.construction.trade, e.minWageGroup, month),
      abroad: stays && monthBasis(stays, month, this.through > month ? this.through : month), foreign, special: specialTax(e, month),
      month, employee: foreign && !foreign.insured ? uninsured(e) : e, days, lines: other.lines ? built.lines.filter(other.lines) : built.lines, fictive: built.fictive, ...(built.beside === undefined ? {} : { beside: built.beside }), compensation: compensation?.pay ?? null, ordinary: other.ordinary ?? false, state: e.workState ?? client.state, insurer,
      u1: u1(e), parts: periods.parts, insolvency: settings.insolvency && month <= opened.slice(0, 7) && !settings.releasedOnly && !e.noLevies?.includes('insolvency'), openedOn: opened.startsWith(month) ? opened : null, levyFund, jobs: otherJobs(e.jobs, month, days, this.#answers.get(month) ?? null), lastPeriod: e.end && e.end < `${month}-01` ? this.#lastPeriod(month) : null,
      year: state, lastYear: (month.slice(5) <= '03' || (!days.svDays && !state.svDays && entries.some((x) => x.nr === '1120'))) && e.start < `${year}-01-01` ? this.#lastYear(year - 1, month, e.start) : null,
      usualTaxable: Math.max(0, hasRhythm(e.pension) ? pensionRest(e, month, common.pensionAt) / Math.max(1, monthsLeft) : usual.taxable), usualPay: usual.pay, monthsLeft,
      problems: [...(insurer?.farm && !insurer.levies && !(levyFund?.u1 && levyFund.u2) && !(unlevied(e, 'u1') && unlevied(e, 'u2')) ? [`${insurer.name} nimmt keine Umlagen an. Bitte unter „Lohn-Einstellungen“ die Krankenkasse für U1 und U2 wählen.`] : []), ...built.problems, ...(casual ? casual.problems : []), ...(entries.some((m) => /^604[01]$/.test(m.nr)) && !days.compensated.length ? ['Eine Entschädigung nach dem Infektionsschutzgesetz ist erfasst, aber keine Quarantäne und kein Tätigkeitsverbot. Bitte die Tage unter „Personal“, „Abwesenheiten“ eintragen: Das Programm rechnet dann den Lohn, die Entschädigung und die Beiträge aus, die das Land trägt.'] : []), ...shortTimeCase(this.shared.db, client.id, month, built.lines)],
      retirementBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && s.partialRetirement ? [{ month: m, pay: s.partialRetirement }] : [])),
      ...(e.sea ? { seaBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && m >= e.start.slice(0, 7) && s.sea?.pay ? [{ month: m, pay: s.sea.pay, days: s.sea.days }] : [])).sort((a, b) => a.month.localeCompare(b.month)) } : {}),
      creditBefore: [...this.known].flatMap(([m, { slip: s }]) => (m < month && s.timeCredit ? [{ month: m, pay: s.timeCredit }] : [])),
      sickPension: Object.keys(other).length ? 0 : sickPensionBase(e, month, days, usual.regular),
      checkSubsidy: plans.some((p) => p.employee > 0 && (month.endsWith('-01') || p.start.startsWith(month))),
      replacement: replacement?.pay ?? null, claims: this.claims(month), loans: this.loans(month), lateTaxable, settle: month.endsWith('-12') && !Object.keys(other).length ? this.#settle(year, e) : null, warnings,
    })
    if (built.construction) slip.construction = built.construction
    if (e.personGroup === '109') {
      const pay = (s: Slip) => svParts(s).filter((p) => p.personGroup === '109').reduce((n, p) => n + p.regular + p.once.total, 0)
      const months = [...this.known].filter(([m, { slip: s }]) => m < month && s.person.personGroup === '109').map(([m, { slip: s }]) => ({ month: m, pay: pay(s) })).sort((a, b) => a.month.localeCompare(b.month))
      slip.warnings.push(...minijobHints([...months, { month, pay: pay(slip) }], (m) => yearParams(Number(m.slice(0, 4))).minijob.grenzeMonat))
    }
    const later = laterSubsidy(e, slip, [...this.known].flatMap(([m, { slip: s }]) => (m < month && m.startsWith(`${year}-`) ? [s] : [])).sort((a, b) => a.month.localeCompare(b.month)), insurer?.supplement ?? 0)
    if (later) slip.warnings.push(later)
    if (tariff?.grade) slip.grade = tariff.grade
    // Names and accounts the client has changed for calculated wage types.
    slip.lines = slip.lines.map((l) => {
      const own = types.get(l.nr)
      return own?.own && (calculated.has(l.nr) || counted.has(l.nr)) ? { ...l, name: own.name, accounts: own.accounts } : l
    })
    return slip
  }

  /** § 42b Abs. 1 EStG: only for people who were employed all year, had the same tax features and no replacement benefits. Jobs by the day are each an employment of their own. */
  #settle(year: number, e: EmployeeRecord): { wage: number; soli: number; church: number } | null {
    // Not after pay that was exempt under a treaty or the Auslandstätigkeitserlass (§ 42b Abs. 1 Satz 3 Nr. 6 EStG).
    if (isCasual(e) || exemptYear(e, String(year)) || e.commuter || e.inbound || !this.shared.settles(year) || e.taxMode !== 'elstam' || !e.taxIdNumber || e.start > `${year}-01-01` || (e.end && e.end < `${year}-12-31`)) return null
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

  /** Closed months whose pay or contributions come out differently with the next run. */
  waiting(): string[] {
    if (!this.shared.marks.has(this.employee.id)) return []
    const paid = new Map(this.known)
    const reported = (s: Slip) => bare([s.gross, s.sv.lines, s.days.sv])
    const list = this.recalcMonths(this.through).filter((m) => {
      const [before, slip] = [paid.get(m)?.slip, this.slip(m)]
      this.known.set(m, { id: 0, slip })
      return before ? reported(before) !== reported(slip) : !isEmpty(slip)
    })
    this.known.clear()
    for (const [m, k] of paid) this.known.set(m, k)
    return list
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

/** Another kind of basic pay. How a Minijob is taxed counts for the whole month, unless the insurance changes too. */
function otherPay(a: EmployeeRecord, b: EmployeeRecord): boolean {
  const kind = (e: EmployeeRecord) => baseWageType({ ...e, taxMode: 'elstam' })
  return a.payKind !== b.payKind || kind(a) !== kind(b) || (keys(a) !== keys(b) && baseWageType(a) !== baseWageType(b))
}
/** Pay that changes inside the month applies from the day of the change. */
function segmentsOf(history: Change[], month: string, days: MonthDays, e: EmployeeRecord): LineInput['segments'] {
  const first = `${month}-01`
  const inside = history.filter((c, i) => i > 0 && c.validFrom > first && c.validFrom <= endOfMonth(first))
  const kinds = inOnePiece(recordAt(history, days.from), e) ? [] : [...new Set(inside.map((c) => c.validFrom))].filter((d) => d > days.from && d <= days.to && otherPay(recordAt(history, addDays(d, -1)), recordAt(history, d)))
  const raises = inside.filter((c) => 'salary' in c.patch).map((c) => c.validFrom)
  if (!kinds.length && (!raises.length || e.payKind === 'hourly')) return [{ from: first, salary: e.salary }]
  return [first, ...[...new Set([...raises, ...kinds])].sort()].map((from) => {
    const n = from === first ? 0 : kinds.indexOf(from) + 1
    const own = kinds.length && (n || from === first) ? { employee: recordAt(history, kinds[n] ? addDays(kinds[n], -1) : days.to) } : {}
    return { from, salary: recordAt(history, from).salary, ...own }
  })
}

/** What all people of a client have in common. */
export interface Shared {
  db: Db
  client: Client
  settings: PayrollSettings
  /** Wage types as they were in a month. */
  types(month: string): Map<string, WageType>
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
  const types = new Map<string, Map<string, WageType>>()
  return {
    db, client, settings, types: (month) => types.get(month) ?? types.set(month, wageTypes(db, client.id, month)).get(month)!, tariffs: tariffs(db, client.id), marks,
    // § 42b Abs. 1 Satz 2 EStG: ten people or more at the end of the year oblige the employer.
    settles: (year) =>
      settings.yearSettlement === 'always' ||
      (settings.yearSettlement === 'auto' && (db.value<number>("SELECT COUNT(*) FROM employees WHERE clientId = $id AND state = 'active' AND start <= $day AND (\"end\" IS NULL OR \"end\" >= $day)", { id: client.id, day: `${year}-12-31` }) ?? 0) >= 10),
    lockedMonths: db.all<{ month: string }>("SELECT DISTINCT month FROM payRuns WHERE clientId = ? AND status = 'locked' ORDER BY month", [client.id]).map((r) => r.month),
  }
}

/** Krankengeld at the level of Kurzarbeitergeld exists only while short-time work is approved (§ 47b Abs. 4 SGB V). */
function shortTimeCase(db: Db, clientId: number, month: string, lines: PayLine[]): string[] {
  if (!lines.some((l) => l.nr === '6002') || db.value('SELECT 1 FROM payShortTime WHERE clientId = ? AND start <= ? AND ("end" IS NULL OR "end" >= ?) LIMIT 1', [clientId, endOfMonth(`${month}-01`), `${month}-01`])) return []
  return ['Krankengeld in Höhe des Kurzarbeitergelds (Lohnart 6002) gibt es nur in einem Zeitraum mit Kurzarbeit. Bitte zuerst unter „Kurzarbeit“ eintragen.']
}

const bare = (values: unknown[]) => JSON.stringify(values, (key, v) => (key === 'alone' ? undefined : v))
/** `alone` says in the slip what its figures showed before; 3070 was the only wage type for benefits taxed at 30 percent, whether they came once or every month; which fund of the client a payee is stands in no earlier slip. */
const figures = (s: Slip) => bare([s.gross, s.taxable, s.tax.regular, s.tax.once, s.tax.churches, s.tax.flat, s.tax.settled, s.sv.lines, s.net, s.payout, s.cost, s.lines.map((l) => [l.nr === '3070' ? '3071' : l.nr, l.amount, l.cost, l.payee && { ...l.payee, fund: undefined }, l.vatValue, l.vat7]), s.person.costs, s.days.sv, s.construction, s.abroad])
const isEmpty = (s: Slip) => s.lines.every((l) => !l.amount)
export const sameFigures = (a: Slip | undefined, b: Slip): boolean => (a ? figures(a) === figures(b) : isEmpty(b))

const taxedPay = (s: Slip): Cents => s.taxable.regular + s.taxable.once + exemptPay(s.abroad)
/** What of the pay for an earlier year was taxed in a month. Slips stored before the field was kept say it only in words: there it is what the month taxed beyond its own pay. */
export function lateOf(s: Slip): Cents {
  if (s.late !== undefined || !s.how.wage?.some((t) => /für das Vorjahr, versteuert im Monat der Zahlung|^Die Steuer des Vorjahres bleibt/.test(t))) return s.late ?? 0
  const regular = (l: PayLine) => l.tax === 'laufend'
  const own = s.lines.reduce((n, l) => ((l.kind === 'earning' || l.kind === 'benefit') && (regular(l) || l.tax === 'sonstig') ? n + l.amount : isConversion(l) && !regular(l) ? n - l.amount : l.kind === 'employer' && regular(l) ? n + l.amount : n), 0)
  return taxedPay(s) + s.taxable.free - own
}

/** Contributions stay with the month they belong to; tax for an earlier year is taken now (R 39b.2 Abs. 2 LStR). */
export function keepTaxOfYear(next: Slip, before: Slip | undefined): { slip: Slip; late: number } {
  const zero = { wage: 0, soli: 0, church: 0 }
  const tax = before?.tax ?? { regular: zero, once: zero, churches: [], flat: next.tax.flat, settled: zero }
  const taxable = before?.taxable ?? { regular: 0, once: 0, free: 0 }
  const change = slipTax(next) - slipTax({ tax })
  const late = taxedPay(next) - (before ? taxedPay(before) - lateOf(before) : 0)
  const foreign = next.abroad?.foreign ?? 0
  const abroad = before?.abroad || foreign ? { ...(before?.abroad ?? noExempt), foreign } : undefined
  return {
    slip: { ...next, abroad, days: { ...next.days, tax: before?.days.tax ?? next.days.tax }, tax: { ...tax, flat: next.tax.flat }, taxable, late: (before ? lateOf(before) : 0) - late, net: next.net + change, payout: next.payout + change, how: { ...next.how, wage: ['Die Steuer des Vorjahres bleibt. Der Unterschied wird im Monat der Zahlung versteuert.'] } },
    // A new split of the same pay after the end of the year is for the tax return of the employee (§ 41c Abs. 3 EStG).
    late,
  }
}
