import { daysInMonth, formatDate, type IsoDate, weekday } from '../dates.ts'
import { type Cents, formatCents, formatEuro, round } from '../money.ts'
import { bikeLines, carLines, mealLines, withMealVat } from './benefits.ts'
import { type ConstructionInput, fundLines, type FundMonth, holidayLines, winterLines } from './construction.ts'
import { kug } from './kug.ts'
import { BENEFIT, type Subsidy } from './maternity.ts'
import type { MonthDays } from './month.ts'
import { monthlyName } from './officialLines.ts'
import { pensionLines } from './pension.ts'
import { yearParams } from './params.ts'
import { retirementBase } from './partialRetirement.ts'
import { type Canteen, type PlanKind, weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { shortTimeProblems, sickAtKugProblems } from './shortTime.ts'
import type { SickTopUp } from './sickTopUp.ts'
import { isConversion, line, type Payee, type PayLine, sumLines, type YearState } from './slip.ts'
import { monthWeeks } from './tariffData.ts'
import { allowanceLines, tariffLines, type TariffMonth } from './tariffLines.ts'
import { creditLines } from './timeCredit.ts'
import { baseWageType, counted, isSfn, standardWageType, type WageType } from './wagetypes.ts'

export interface Entry {
  nr: string
  quantity: number | null
  rate: Cents | null
  amount: Cents | null
  cost: string | null
  text: string | null
}
export interface Plan {
  id: number
  kind: PlanKind
  provider: string
  contract: string | null
  /** Monthly part of the employee and of the employer. */
  employee: Cents
  employer: Cents
  iban: string | null
  bic: string | null
  /** Paid in one sum for all people. */
  pooled?: boolean
}
export interface LineInput {
  month: string
  employee: EmployeeRecord
  days: MonthDays
  /** Pay with the day it applies from; more than one when it changes inside the month. */
  segments: { from: IsoDate; salary: Cents }[]
  /** How a monthly pay is cut for days without pay. */
  partial: 'workdays' | 'calendar' | 'thirty'
  /** Recurring pay and movements. */
  entries: Entry[]
  plans: Plan[]
  canteen: Canteen
  year: YearState
  wageType: (nr: string) => WageType | undefined
  /** Average net pay before the protection period; null: nothing to take it from. */
  maternity?: Subsidy | null
  /** Fund of a building trade the client and its people belong to. */
  construction?: ConstructionInput
  /** Place in a collective pay table. */
  tariff?: TariffMonth | null
  sickTopUp?: SickTopUp | null
}

const numberText = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Monthly pay divided by the average hours of a month. */
export const hourlyRate = (e: Pick<EmployeeRecord, 'payKind' | 'salary' | 'week' | 'tariff'>): Cents => (e.payKind === 'hourly' ? e.salary : weekHours(e) ? round(e.salary / (weekHours(e) * monthWeeks(e))) : 0)

/** The monthly pay, cut to the paid days and split where it changes inside the month. */
function salaryLine(i: LineInput, w: WageType, lostHours: number, leaveHours = 0): PayLine | null {
  const { days, segments } = i
  const full = days.whole && days.unpaidDays === 0
  const parts = segments.map((s, n) => {
    const until = segments[n + 1]?.from
    const inside = (d: IsoDate) => d >= s.from && (!until || d < until)
    const calendar = [...days.paidDates].filter(inside).length
    return { salary: s.salary, work: days.workDates.filter((d) => inside(d) && days.paidDates.has(d)).length, calendar }
  })
  let amount = 0
  const how: string[] = []
  if (full && segments.length === 1) {
    amount = segments[0]!.salary
    how.push(`${i.employee.kind === 'official' ? monthlyName(i.employee.tariff?.group ?? '') : 'Monatsgehalt laut Vertrag'} ${formatEuro(amount)}`)
  } else {
    const divisor = i.partial === 'workdays' ? days.workdays : i.partial === 'thirty' ? 30 : daysInMonth(Number(i.month.slice(0, 4)), Number(i.month.slice(5)))
    for (const p of parts) {
      const counted = i.partial === 'workdays' ? p.work : i.partial === 'thirty' && days.whole && parts.length === 1 ? Math.max(0, 30 - days.unpaidDays) : Math.min(p.calendar, divisor)
      const part = divisor ? round((p.salary * counted) / divisor) : 0
      amount += part
      if (counted) how.push(`${formatEuro(p.salary)} × ${counted} von ${divisor} ${i.partial === 'workdays' ? 'Arbeitstagen' : 'Tagen'} = ${formatEuro(part)}`)
    }
    how.push(...days.notes)
  }
  const uncut = amount
  for (const [hours, why] of [[lostHours, 'Kurzarbeit: Es fallen aus'], [leaveHours, 'Urlaub, bezahlt mit der Urlaubsvergütung:']] as const) {
    if (!hours || !days.hours) continue
    const cut = Math.min(amount, round((uncut * Math.min(hours, days.hours)) / days.hours))
    amount -= cut
    how.push(`${why} ${numberText(hours)} von ${numberText(days.hours)} Stunden, ${formatEuro(-cut)}`)
  }
  return amount ? line(w, amount, how) : null
}

/** Wages by the hour: entered hours count, otherwise the hours of the weekly pattern. */
function hourlyLine(i: LineInput, w: WageType, lostHours: number): PayLine | null {
  if (i.entries.some((m) => m.nr === w.nr)) return null
  const quantity = Math.max(0, i.days.paidHours - lostHours)
  const rate = i.segments.at(-1)!.salary
  const amount = round(quantity * rate)
  return amount ? line(w, amount, [`${numberText(quantity)} Stunden nach dem Wochenplan × ${formatEuro(rate)}`, ...i.days.notes], { quantity, rate }) : null
}

function entryLines(i: LineInput, m: Entry): PayLine[] {
  const w = i.wageType(m.nr)
  if (!w) return []
  const extra = { cost: m.cost, text: m.text }
  const rate = m.rate ?? w.rate ?? (w.unit === 'hour' ? hourlyRate(i.employee) : null)
  const quantity = m.quantity
  if (/^(5110|606[01])$/.test(m.nr)) return [line({ ...w, kind: 'earning' }, -Math.abs(m.amount ?? 0), [], extra)]
  if (m.amount !== null || quantity === null || rate === null) return m.amount ? [line(w, m.amount, [`Eingegebener Betrag ${formatEuro(m.amount)}`], { ...extra, quantity, rate: m.rate })] : []
  if (isSfn(m.nr) && m.nr <= '1221') return surcharge(i, w, quantity, rate, extra)
  const amount = round((quantity * rate * w.percent) / 100)
  return [line(w, amount, [`${numberText(quantity)} × ${formatEuro(rate)}${w.percent === 100 ? '' : ` × ${w.percent} %`} = ${formatEuro(amount)}`], { ...extra, quantity, rate })]
}

/** § 3b EStG: free of tax up to 50 EUR an hour, free of contributions up to 25 EUR (§ 1 SvEV). */
function surcharge(i: LineInput, w: WageType, quantity: number, rate: Cents, extra: Partial<PayLine>): PayLine[] {
  const p = yearParams(Number(i.month.slice(0, 4))).sfn
  const steps: [WageType, Cents, string][] = [
    [w, Math.min(rate, p.grundlohnMaxSv), 'steuer- und beitragsfrei'],
    [{ ...standardWageType('1230'), percent: w.percent }, Math.max(0, Math.min(rate, p.grundlohnMaxSteuer) - p.grundlohnMaxSv), `Grundlohn über ${formatEuro(p.grundlohnMaxSv)}: beitragspflichtig`],
    [{ ...standardWageType('1240'), percent: w.percent }, Math.max(0, rate - p.grundlohnMaxSteuer), `Grundlohn über ${formatEuro(p.grundlohnMaxSteuer)}: steuer- und beitragspflichtig`],
  ]
  return steps.filter(([, part]) => part > 0).map(([type, part, note]) => {
    const amount = round((quantity * part * w.percent) / 100)
    return line({ ...type, name: type.nr === w.nr ? w.name : type.name, unit: 'hour' }, amount, [`${numberText(quantity)} Stunden × ${formatEuro(part)} × ${w.percent} % = ${formatEuro(amount)}, ${note}`], { ...extra, quantity, rate: part })
  })
}

/** Company pension and VWL. Free of tax up to 8 percent, free of contributions up to 4 percent of the pension ceiling; the employer's part comes first. */
function planLines(i: LineInput): PayLine[] {
  const p = yearParams(Number(i.month.slice(0, 4))).steuerfrei
  let taxFree = Math.max(0, p.bavSteuerfreiJahr - i.year.pensionTaxFree)
  let svFree = Math.max(0, p.bavSvFreiJahr - i.year.pensionSvFree)
  const result: PayLine[] = []
  const push = (nr: string, amount: Cents, payee: Payee, how: string[], change: Partial<PayLine> = {}) => void (amount > 0 && result.push(line(standardWageType(nr), amount, how, { payee, text: payee.name, ...(payee.pooled ? { name: nr === '5130' ? 'Zusatzversorgung, Beitrag Arbeitgeber' : 'Zusatzversorgung, Beitrag Mitarbeiter' } : {}), ...change })))
  for (const plan of [...i.plans].sort((a, b) => Number(b.employer > 0) - Number(a.employer > 0))) {
    const payee: Payee = { name: plan.provider, iban: plan.iban, bic: plan.bic, reference: plan.contract, ...(plan.pooled ? { pooled: true } : {}) }
    if (plan.kind === 'vwl') {
      if (plan.employer) result.push(line(standardWageType('5000'), plan.employer, ['Zuschuss des Arbeitgebers zu den vermögenswirksamen Leistungen']))
      push('5010', plan.employee + plan.employer, payee, [`Eigener Anteil ${formatEuro(plan.employee)}, Arbeitgeber ${formatEuro(plan.employer)}`])
      continue
    }
    if (plan.kind === 'support') {
      push('5103', plan.employee, payee, ['Entgeltumwandlung in eine Unterstützungskasse, steuerfrei'])
      push('5130', plan.employer, payee, ['Beitrag des Arbeitgebers an die Unterstützungskasse'], { outside63: true })
      continue
    }
    if (plan.kind === 'old') {
      push('5102', plan.employee, payee, ['Zusage vor 2005: 20 % Pauschalsteuer, aus laufendem Lohn beitragspflichtig (§ 40b EStG alte Fassung)'], { sv: 'laufend' })
      continue
    }
    const split = (amount: Cents, own: boolean) => {
      const free = Math.min(amount, svFree, taxFree)
      const taxOnly = Math.min(amount - free, taxFree - free)
      const rest = amount - free - taxOnly
      taxFree -= free + taxOnly
      svFree -= free
      const limit = `Grenzen im Jahr: ${formatEuro(p.bavSvFreiJahr)} beitragsfrei, ${formatEuro(p.bavSteuerfreiJahr)} steuerfrei (§ 3 Nr. 63 EStG)`
      push(own ? '5100' : '5130', free, payee, ['Steuer- und beitragsfrei', limit])
      push(own ? '5101' : '5130', taxOnly, payee, ['Steuerfrei, aber beitragspflichtig: über 4 % der Beitragsbemessungsgrenze', limit], { sv: 'laufend' })
      push(own ? '5101' : '5130', rest, payee, ['Steuer- und beitragspflichtig: über 8 % der Beitragsbemessungsgrenze', limit], { tax: 'laufend', sv: 'laufend' })
    }
    split(plan.employer, false)
    split(plan.employee, true)
  }
  return result
}

export interface BuiltLines {
  lines: PayLine[]
  /** Lost pay of short-time work the employer pays contributions for. */
  fictive: Cents
  warnings: string[]
  /** Hours the basic pay does not cover: short-time work, and leave the building fund pays. */
  offHours: number
  construction: FundMonth | null
}

/** Kurzarbeitergeld from the lines a month would have without lost hours, and the ones it has (§ 106 SGB III). */
function shortTimePay(i: LineInput, without: PayLine[], lines: PayLine[], entered: boolean) {
  const { employee: e, days } = i
  const regular = (list: PayLine[], overtime: boolean) =>
    sumLines(list, (l) => l.nr !== '1545' && (l.kind === 'earning' || l.kind === 'benefit') && l.sv === 'laufend' && (overtime || !/^11[012]0$/.test(l.nr))) - sumLines(list, (l) => isConversion(l) && l.sv === 'frei')
  // Pay lost for other reasons, such as unpaid leave or a late start, counts on both sides (Hinweise Kug 10.2.6 and 11.1).
  const rate = i.segments.at(-1)!.salary
  const hours = days.workDates.reduce((n, d) => n + e.week[weekday(d) - 1]!, 0)
  const [whole, paid] = e.payKind === 'hourly' ? [round(hours * rate), round(days.paidHours * rate)] : [rate, salaryLine(i, standardWageType('1000'), 0)?.amount ?? 0]
  const other = entered ? 0 : Math.max(0, whole - paid)
  // Overtime counts for the pay that was earned, not for the pay without short-time work.
  const [target, actual] = [regular(without, false) + other, regular(lines, true) + other]
  const taxClass = e.taxClass ?? 6
  const child = e.childAllowance >= 0.5
  const result = kug(target, actual, Number(i.month.slice(0, 4)), taxClass, child, e.factor)
  return { ...result, figures: { target, actual, high: result.high, low: result.low, rate: child ? 1 as const : 2 as const, taxClass, factor: e.factor } }
}

/** All pay lines of a month: basic pay, recurring pay, movements, car, pension, short-time work, maternity. */
export function buildLines(i: LineInput): BuiltLines {
  const { employee: e, days } = i
  const warnings: string[] = []
  const isShortTime = (m: Entry) => /^600[012]$/.test(m.nr)
  const shortTime = i.entries.find((m) => isShortTime(m) && m.nr !== '6002') ?? i.entries.find(isShortTime)
  const lost = i.entries.reduce((n, m) => n + (isShortTime(m) ? (m.quantity ?? 0) : 0), 0)
  const w = i.wageType(baseWageType(e)) ?? standardWageType(baseWageType(e))
  const leave = holidayLines(i, warnings)
  const basePay = (hours: number) => (e.payKind === 'hourly' ? hourlyLine(i, w, hours + leave.hours) : salaryLine(i, w, hours, leave.hours))
  const { base, lines: saved } = creditLines(e, i.month, retirementBase(i, basePay(lost)))
  let others = [...saved, ...leave.lines, ...winterLines(i, warnings), ...i.entries.filter((m) => !isShortTime(m) && !counted.has(m.nr)).flatMap((m) => entryLines(i, m)).map((l) => withMealVat(i, l)), ...mealLines(i, warnings)]
  if (i.sickTopUp) others.push(line(standardWageType('6030'), i.sickTopUp.amount, i.sickTopUp.how, { quantity: i.sickTopUp.days, unit: 'day', funded: i.sickTopUp.funded, cost: i.sickTopUp.cost, text: i.sickTopUp.text }))
  if (base && i.tariff) base.how.push(i.tariff.label)
  others.push(...allowanceLines(i, [...(base ? [base] : []), ...others], (segments, type) => salaryLine({ ...i, segments }, type, lost, leave.hours)))

  // § 8 Abs. 2 Satz 11 EStG is a limit: one cent more and everything is taxed.
  const small = others.filter((l) => l.nr === '3050').reduce((n, l) => n + l.amount, 0)
  const limit = yearParams(Number(i.month.slice(0, 4))).sachbezug.freigrenzeMonat
  if (small > limit) {
    const taxed = standardWageType('3051')
    others = others.map((l) => (l.nr === '3050' ? { ...l, nr: taxed.nr, name: taxed.name, tax: taxed.tax, sv: taxed.sv, lstb: taxed.lstb, accounts: taxed.accounts, how: [...l.how, `Sachbezüge zusammen ${formatCents(small)} €, über der Freigrenze von ${formatCents(limit)} €: voll steuerpflichtig`] } : l))
    warnings.push(`Sachbezüge von ${formatEuro(small)} liegen über der Freigrenze von ${formatEuro(limit)} und sind deshalb ganz steuerpflichtig.`)
  }
  const tariff = days.calendar ? tariffLines(i, [...(base ? [base] : []), ...others], warnings) : { lines: [], plans: [] }
  const lines = [...(base ? [base] : []), ...others, ...tariff.lines, ...(days.calendar ? [...carLines(i, warnings), ...bikeLines(i), ...planLines({ ...i, plans: tariff.plans }), ...pensionLines(i, warnings)] : [])]

  let fictive = 0
  if (shortTime && lost > 0) {
    const sick = i.entries.filter((m) => m.nr === '6002')
    const sickHours = sick.reduce((n, m) => n + (m.quantity ?? 0), 0)
    warnings.push(...shortTimeProblems(shortTime.nr, i.month, e), ...(sickHours ? sickAtKugProblems(e, days) : []))
    // The same month with no hours lost; where worked hours are entered, the lost ones come on top.
    const entered = e.payKind === 'hourly' && i.entries.some((m) => m.nr === w.nr)
    const entries = [...i.entries.filter((m) => !isShortTime(m)), ...(entered ? [{ nr: w.nr, quantity: lost, rate: null, amount: null, cost: null, text: null }] : [])]
    const result = shortTimePay(i, buildLines({ ...i, entries }).lines, lines, entered)
    // The insurer pays the hours of the illness and bears their contributions; the amount follows the hours.
    const forSick = round((result.amount * sickHours) / lost)
    fictive = round((result.fictive * (lost - sickHours)) / lost)
    const paid = (nr: string, amount: Cents, hours: number, text: string | null = null) =>
      lines.push(line(i.wageType(nr) ?? standardWageType(nr), amount, [...result.how, hours === lost ? `Ausfall ${numberText(lost)} Stunden` : `Ausfall ${numberText(lost)} Stunden, davon hier ${numberText(hours)}`], { quantity: hours, text, shortTime: { ...result.figures, ...(sickHours ? { sickHours } : {}) } }))
    if (lost > sickHours) paid(shortTime.nr, result.amount - forSick, lost - sickHours)
    if (sickHours) paid('6002', forSick, sickHours, sick.map((m) => m.text).filter(Boolean).join(', ') || null)
  }
  if (days.maternity.calendar) {
    const m = i.maternity
    if (!m) warnings.push('Für den Zuschuss zum Mutterschaftsgeld fehlen die drei Abrechnungen vor der Schutzfrist. Bitte als Bewegung erfassen.')
    else {
      const parts = m.parts.filter((p) => p.daily > BENEFIT)
      const amount = parts.reduce((n, p) => n + (p.daily - BENEFIT) * p.days, 0)
      const how = parts.flatMap((p, n) => [`${n ? `Geändertes Entgelt ab ${formatDate(p.from)}: ` : ''}Durchschnittliches Netto am Tag ${formatEuro(p.daily)} − ${formatEuro(BENEFIT)} Mutterschaftsgeld der Krankenkasse`, `× ${p.days} Kalendertage (§ 20 MuSchG)`])
      if (amount) lines.push(line(standardWageType('6020'), amount, [...how, m.how], { quantity: days.maternity.calendar, unit: 'day' }))
      warnings.push(...m.warnings)
      const inKind = lines.find((l) => l.kind === 'benefit' && m.benefits.includes(l.nr))
      if (inKind && amount) warnings.push(`Zuschuss zum Mutterschaftsgeld: „${inKind.name}“ läuft in der Schutzfrist weiter und steckt auch im Durchschnitt. Der Zuschuss kann als Sachbezug geleistet werden (BAG 11.10.2000, 5 AZR 240/99). Bitte prüfen, ob der Wert abzuziehen ist.`)
    }
  }
  const fund = fundLines(i, lines, shortTime ? { nr: shortTime.nr, hours: lost } : null, leave, warnings)
  return { lines: [...lines, ...fund.lines], fictive, warnings, offHours: lost + leave.hours, construction: fund.month }
}
