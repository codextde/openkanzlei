import { addDays, addMonths, daysInMonth, endOfMonth, formatDate, formatMonth, startOfMonth } from '../../../core/dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../../../core/money.ts'
import type { LineInput } from '../../../core/payroll/lines.ts'
import { type MonthAbsence, monthDays } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import { type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { type AgreementKey, allowancesOn, fullHours, stepName, type Tariff } from '../../../core/payroll/tariff.ts'
import { agreement, type FundRates, fundRates, funds, yearlyPercent } from '../../../core/payroll/tariffData.ts'
import type { TariffMonth } from '../../../core/payroll/tariffLines.ts'
import { countsForYearly, missingMonths, yearlyBase, yearlyMonths } from '../../../core/payroll/tariffYearly.ts'
import type { Client } from '../../module.ts'
import { officialMonth } from './officialMonth.ts'
import { type Change, recordAt } from './service.ts'
import type { PayrollSettings } from './settings.ts'

export interface TariffInput {
  client: Client
  settings: PayrollSettings
  tariffs: Tariff[]
  history: Change[]
  absences: MonthAbsence[]
  /** Locked slips by month. */
  known: Map<string, { slip: Slip }>
  month: string
  segments: LineInput['segments']
  /** Day whose table amounts count instead of those of the month. */
  level?: string | undefined
}
type Placed = EmployeeRecord & { tariff: NonNullable<EmployeeRecord['tariff']> }
const placed = (e: EmployeeRecord): e is Placed => Boolean(e.tariff)
const east = new Set(['BB', 'MV', 'SN', 'ST', 'TH'])
const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

export type PublicPay = PayrollSettings['publicPay']
/** Fund of the client with the rates of a month. */
export function fundOf(s: PublicPay, month: string): { name: string; rates: FundRates; restructuring: number } | null {
  if (s.fund === 'none') return null
  if (s.fund !== 'own') {
    const rates = fundRates(s.fund, month)
    return rates && { name: funds[s.fund].name, rates, restructuring: 0 }
  }
  const rate = [...s.rates].sort((a, b) => a.from.localeCompare(b.from)).findLast((r) => r.from <= month)
  return rate ? { name: s.fundName || 'Zusatzversorgungskasse', rates: { ...rate, flatMonth: s.flatMonth }, restructuring: rate.restructuring } : null
}

/** What the table and its agreement add to the pay of a month. */
export function tariffMonth(i: TariffInput): TariffMonth | null {
  const last = endOfMonth(`${i.month}-01`)
  const e = recordAt(i.history, last)
  const t = e.tariff && i.tariffs.find((x) => x.id === e.tariff!.table)
  if (e.kind === 'official') return officialMonth(i, e, t || null)
  if (!placed(e) || !t) return null
  const state = e.workState ?? i.client.state
  const a = t.agreement && agreement(t.agreement)
  const full = fullHours(t, e.tariff, last, state)
  const warnings: string[] = []
  const end = t.versions.at(-1)!.to
  if (end && end < last) warnings.push(`Die Tabelle „${t.name}“ ist nur bis ${formatDate(end)} vereinbart. Gerechnet ist mit den letzten Beträgen, bitte einen neuen Abschluss prüfen.`)

  const allowances: TariffMonth['allowances'] = []
  for (const { from } of i.segments) {
    const then = recordAt(i.history, from)
    const table = placed(then) && i.tariffs.find((x) => x.id === then.tariff.table)
    for (const x of table ? allowancesOn(table, then, i.level ?? from, i.client.state) : []) {
      const known = allowances.find((y) => y.name === x.name)
      if (known) known.segments.find((s) => s.from === from)!.salary += x.amount
      else allowances.push({ nr: x.nr, name: x.name, segments: i.segments.map((s) => ({ from: s.from, salary: s.from === from ? x.amount : 0 })) })
    }
  }
  const monthly = t.unit === 'month' ? e.salary + allowances.reduce((n, x) => n + x.segments.at(-1)!.salary, 0) : 0
  const s = i.settings.publicPay
  const usual = t.agreement && s.yearly ? yearlyPercent(t.agreement, e.tariff.group, Number(i.month.slice(0, 4)), s.care) : null
  // Insured from the 17th birthday (§ 2 Abs. 1 ATV).
  const insured = e.tariff.fund && (!e.birthDate || addMonths(e.birthDate, 17 * 12) <= last)
  const fund = insured ? fundOf(s, i.month) : null
  if (insured && s.fund !== 'none' && !fund) warnings.push(`Für ${formatMonth(i.month)} fehlen die Sätze der Zusatzversorgungskasse. Bitte in den Lohn-Einstellungen unter Tarif eintragen.`)
  return {
    label: `${t.name}, Gruppe ${e.tariff.group}, ${stepName(t, e.tariff.step)}${t.unit === 'month' && full && full !== weekHours(e) ? `, ${hours(weekHours(e))} von ${hours(full)} Stunden` : ''}`,
    grade: `${e.tariff.group}, ${stepName(t, e.tariff.step)}`,
    calendar: a !== null, allowances, yearly: a && s.yearly ? yearly(i, e, t, warnings) : null, yearlyUsual: percentOf(monthly, usual ?? 0),
    fund: fund && { rates: fund.rates, restructuring: fund.restructuring, first: e.mainJob && e.taxClass !== 6,
      above: e.tariff.extraLevy ? 'levy' : s.fund !== 'own' && (t.agreement === 'bund' || t.agreement === 'tvl') ? 'voluntary' : null, payee: { name: fund.name, iban: s.fundIban || null, bic: null, reference: s.fundMember || null, pooled: true } },
    vwl: a && full ? round(((a.vwlEast && east.has(state) && i.month <= a.vwlEast.until ? a.vwlEast.amount : a.vwl) * weekHours(e)) / full) : 0,
    warnings,
  }
}

/** Jahressonderzahlung: with the pay of November, or of the first full month when the job began later. */
function yearly(i: TariffInput, e: Placed, t: Tariff, warnings: string[]): TariffMonth['yearly'] {
  const year = Number(i.month.slice(0, 4))
  const rule = agreement(t.agreement!)
  if (!rule.yearly.length || i.month < `${year}-11` || e.start > `${year}-12-01` || (e.end && e.end < `${year}-12-01`)) return null
  const training = t.training ? null : trainedBefore(i, e, year)
  const job = training ? { ...e, start: training.taken } : e
  const months = rule.base === 'november' ? [`${year}-11`] : rule.base === 'autumn' ? yearlyMonths(job, year, i.absences, `${year}-10-31`, ['08', '09', '10']).filter((m) => m >= job.start.slice(0, 7)) : yearlyMonths(job, year, i.absences, t.agreement === 'tvl' ? `${year}-08-31` : `${year}-09-30`)
  if (!months.length || i.month !== (months[0]! > `${year}-11` ? `${year}-12` : `${year}-11`)) return null
  const day = e.start > `${year}-09-01` ? e.start : `${year}-09-01`
  const group = recordAt(i.history, day).tariff?.group ?? e.tariff.group
  const percent = yearlyPercent(t.agreement!, group, year, i.settings.publicPay.care)
  if (percent === null) {
    warnings.push(`Für ${year} ist kein Satz der Jahressonderzahlung hinterlegt. Bitte als Bewegung mit Lohnart 1450 erfassen.`)
    return null
  }
  const keep = (m: string) => Boolean(i.known.get(m)?.slip.lines.some((l) => l.nr === '6030'))
  const missing = missingMonths(job, year, i.absences, keep)
  let share: NonNullable<TariffMonth['yearly']>['training']
  if (training) {
    const last = addDays(startOfMonth(training.taken), -1)
    share = { percent: yearlyPercent(training.agreement, '*', year, false) ?? 0, base: training.pay, months: 12 - missingMonths({ ...e, end: last }, year, i.absences, keep).missing }
    warnings.push(`Seit ${formatDate(training.taken)} aus der Ausbildung übernommen: Die Jahressonderzahlung besteht aus einem Teil für die Ausbildung (${share.months} Monate, nach dem letzten Ausbildungsentgelt) und einem für das Arbeitsverhältnis. Bitte prüfen.`)
  }
  const extra = { percent, ...missing, ...(share?.months ? { training: share } : {}) }
  if (rule.base === 'november') {
    const paid = monthDays(e, i.month, i.absences).paidDates.size
    const amount = round((contractPay(i, e, i.month) * paid) / daysInMonth(year, 11))
    return { ...extra, base: { amount, how: `Ausbildungsentgelt für November ${formatEuro(amount)}` } }
  }
  if (months[0] === i.month) return { ...extra, base: null }
  const estimated: string[] = []
  const base = yearlyBase(months.map((m) => {
    const then = recordAt(i.history, endOfMonth(`${m}-01`))
    const days = daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5)))
    const paid = monthDays(then, m, i.absences).paidDates.size
    const slip = i.known.get(m)?.slip
    if (!slip && paid) estimated.push(formatMonth(m))
    return { month: m, days, paid, pay: slip ? sumLines(slip.lines, countsForYearly) : round((contractPay(i, then, m) * paid) / days) }
  }))
  if (estimated.length) warnings.push(`Jahressonderzahlung: ${estimated.join(', ')} sind hier nicht abgerechnet. Gerechnet ist mit dem Tabellenentgelt; Zuschläge aus dieser Zeit bitte mit Lohnart 1450 berücksichtigen.`)
  return { ...extra, base }
}

/** Trainee taken over within the year: the first day of the job, and the last pay of the training (§ 14 Abs. 4 TVAöD, § 16 Abs. 4 TVA-L). */
function trainedBefore(i: TariffInput, e: Placed, year: number): { taken: string; pay: Cents; agreement: AgreementKey } | null {
  const tableOf = (r: EmployeeRecord) => i.tariffs.find((x) => x.id === r.tariff?.table)
  const taken = i.history.find((c) => c.validFrom > `${year}-01-01` && c.validFrom > e.start && c.validFrom <= `${year}-12-01` && !tableOf(recordAt(i.history, c.validFrom))?.training && tableOf(recordAt(i.history, addDays(c.validFrom, -1)))?.training)?.validFrom
  if (!taken) return null
  const before = recordAt(i.history, addDays(taken, -1))
  return { taken, pay: before.salary, agreement: tableOf(before)!.agreement! }
}
function contractPay(i: TariffInput, e: EmployeeRecord, month: string): Cents {
  const t = placed(e) && i.tariffs.find((x) => x.id === e.tariff.table)
  return e.salary + (t ? allowancesOn(t, e, endOfMonth(`${month}-01`), i.client.state).reduce((n, a) => n + a.amount, 0) : 0)
}
