import { addDays, daysInMonth, endOfMonth, formatDate, type IsoDate, weekday } from '../dates.ts'
import { type Cents, formatCents, formatEuro, round } from '../money.ts'
import { bikeLines, carLines, mealLines, withMealVat } from './benefits.ts'
import { spanText } from './casual.ts'
import { type ConstructionInput, fundLines, type FundMonth, holidayLines, settledLines, winterLines } from './construction.ts'
import { kug } from './kug.ts'
import { BENEFIT, dailySubsidy, type Subsidy } from './maternity.ts'
import type { MonthDays } from './month.ts'
import { monthlyName } from './officialLines.ts'
import { pensionLines } from './pension.ts'
import type { PensionAt } from './pensionRhythm.ts'
import { yearParams } from './params.ts'
import { retirementBase } from './partialRetirement.ts'
import { type Canteen, firstJob, type PlanKind, planKinds, weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { shortTimeProblems, sickAtKugProblems } from './shortTime.ts'
import type { SickTopUp } from './sickTopUp.ts'
import { qualificationMonth } from './qualification.ts'
import { isConversion, line, type Payee, type PayLine, type PayPeriod, sumLines, type YearState } from './slip.ts'
import { monthWeeks } from './tariffData.ts'
import { allowanceLines, tariffLines, type TariffMonth } from './tariffLines.ts'
import { creditLines } from './timeCredit.ts'
import type { TransferMonth } from './transfer.ts'
import { baseWageType, counted, isSfn, isShortTime, standardWageType, type WageType } from './wagetypes.ts'

export interface Entry {
  nr: string
  quantity: number | null
  rate: Cents | null
  amount: Cents | null
  cost: string | null
  text: string | null
  irregular?: boolean
  /** First and last day of a job of less than a week. */
  day?: IsoDate | null
  until?: IsoDate | null
}
export interface Plan {
  id: number
  kind: PlanKind
  provider: string
  contract: string | null
  /** Monthly part of the employee and of the employer. */
  employee: Cents
  employer: Cents
  /** The part of the employee comes out of one-time pay, in months with some. */
  fromOnce?: boolean | number
  /** The employee has given up the tax-free amount, for the Riester allowance (§ 3 Nr. 63 Satz 2 EStG). */
  taxed?: boolean | number
  /** Paid outside of the payroll. */
  unpaid?: boolean
  iban: string | null
  bic: string | null
  /** Paid in one sum for all people. */
  pooled?: boolean
  fund?: Payee['fund']
}
export interface LineInput {
  month: string
  employee: EmployeeRecord
  days: MonthDays
  /** Pay with the day it applies from; more than one when it changes inside the month. `employee`: another kind of basic pay begins here, with the record of its days. */
  segments: { from: IsoDate; salary: Cents; employee?: EmployeeRecord }[]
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
  /** The pensions of other months, for payments that are for several months. */
  pensionAt?: PensionAt
  /** Hours in a transfer company; the lost ones are an entry. */
  transfer?: Pick<TransferMonth, 'held' | 'sick'> | null
  /** The Grundlohn of an hour from 2027: regular pay with the taxed extras of the month, and what is free of tax in it. */
  basicPay?: { hourly: number; off: number; without: string[] }
}

const numberText = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Monthly pay divided by the average hours of a month. */
export const hourlyRate = (e: Pick<EmployeeRecord, 'payKind' | 'salary' | 'week' | 'tariff'>): Cents => (e.payKind === 'hourly' ? e.salary : weekHours(e) ? round(e.salary / (weekHours(e) * monthWeeks(e))) : 0)

/** The kinds of basic pay in a month: one, unless the job turns into another one inside it. */
function basePeriods(i: LineInput): { employee: EmployeeRecord; period?: PayPeriod }[] {
  const kinds = i.segments.filter((s) => s.employee)
  if (kinds.length < 2) return [{ employee: i.employee }]
  return kinds.map((s, n) => ({ employee: s.employee!, period: { from: n ? s.from : i.days.from, to: kinds[n + 1] ? addDays(kinds[n + 1]!.from, -1) : i.days.to } }))
}
const within = (d: IsoDate, p?: PayPeriod) => !p || (d >= p.from && d <= p.to)

/** The monthly pay, cut to the paid days and split where it changes inside the month. */
function salaryLine(i: LineInput, w: WageType, lostHours: number, leaveHours = 0, period?: PayPeriod): PayLine | null {
  const { days, segments } = i
  const full = days.whole && days.unpaidDays === 0
  const parts = segments.map((s, n) => {
    const until = segments[n + 1]?.from
    const inside = (d: IsoDate) => d >= s.from && (!until || d < until)
    const calendar = [...days.paidDates].filter(inside).length
    return { from: s.from, salary: s.salary, work: days.workDates.filter((d) => inside(d) && days.paidDates.has(d)).length, calendar }
  })
  let amount = 0
  const how: string[] = []
  if (full && segments.length === 1) {
    amount = segments[0]!.salary
    how.push(`${i.employee.kind === 'official' ? monthlyName(i.employee.tariff?.group ?? '') : 'Monatsgehalt laut Vertrag'} ${formatEuro(amount)}`)
  } else {
    const divisor = i.partial === 'workdays' ? days.workdays : i.partial === 'thirty' ? 30 : daysInMonth(Number(i.month.slice(0, 4)), Number(i.month.slice(5)))
    // A whole month has thirty thirtieths, whatever its days; the last pay takes what is left.
    let left = Math.max(0, 30 - days.unpaidDays)
    const last = parts.findLastIndex((p) => p.calendar > 0)
    parts.forEach((p, n) => {
      const counted = i.partial === 'workdays' ? p.work : i.partial === 'thirty' && days.whole ? (n === last ? left : Math.min(p.calendar, left)) : Math.min(p.calendar, divisor)
      left -= counted
      if (!within(p.from < days.from ? days.from : p.from, period)) return
      const part = divisor ? round((p.salary * counted) / divisor) : 0
      amount += part
      if (counted) how.push(`${formatEuro(p.salary)} × ${counted} von ${divisor} ${i.partial === 'workdays' ? 'Arbeitstagen' : 'Tagen'} = ${formatEuro(part)}`)
    })
    how.push(...days.notes)
  }
  const uncut = amount
  for (const [hours, why] of [[lostHours, 'Kurzarbeit: Es fallen aus'], [leaveHours, 'Urlaub, bezahlt mit der Urlaubsvergütung:']] as const) {
    // What is left of the pay is for the paid hours: days with Krankengeld are out of it already.
    if (!hours || !days.paidHours) continue
    const cut = Math.min(amount, round((uncut * Math.min(hours, days.paidHours)) / days.paidHours))
    amount -= cut
    how.push(`${why} ${numberText(hours)} von ${numberText(days.paidHours)} Stunden, ${formatEuro(-cut)}`)
  }
  return amount ? line(w, amount, how) : null
}

/** Wages by the hour: entered hours count, otherwise the hours of the weekly pattern. */
function hourlyLine(i: LineInput, e: EmployeeRecord, w: WageType, lostHours: number, period?: PayPeriod): PayLine | null {
  if (i.entries.some((m) => m.nr === w.nr)) return null
  const paid = [...i.days.paidDates].filter((d) => within(d, period))
  const quantity = Math.max(0, period ? paid.reduce((n, d) => n + e.week[weekday(d) - 1]!, 0) - (lostHours * paid.length) / Math.max(1, i.days.paidDates.size) : i.days.paidHours - lostHours)
  const rate = i.segments.findLast((s) => !period || s.from <= period.to)!.salary
  const amount = round(quantity * rate)
  return amount ? line(w, amount, [`${numberText(quantity)} Stunden nach dem Wochenplan × ${formatEuro(rate)}`, ...i.days.notes], { quantity, rate }) : null
}

function entryLines(i: LineInput, m: Entry): PayLine[] {
  const w = i.wageType(m.nr)
  if (!w) return []
  const period = m.day ? { from: m.day, to: m.until ?? m.day } : null
  const extra: Partial<PayLine> = { cost: m.cost, text: period ? [spanText(period), m.text].filter(Boolean).join(', ') : m.text, ...(m.irregular ? { irregular: true } : {}), ...(period ? { period } : {}) }
  const rate = m.rate ?? w.rate ?? (w.unit === 'hour' ? hourlyRate(i.employee) : null)
  const quantity = m.quantity
  if (/^(5110|606[01])$/.test(m.nr)) return [line({ ...w, kind: 'earning' }, -Math.abs(m.amount ?? 0), [], extra)]
  if (m.amount !== null || quantity === null || rate === null) return m.amount ? [line(w, m.amount, [`Eingegebener Betrag ${formatEuro(m.amount)}`], { ...extra, quantity, rate: m.rate })] : []
  if (isSfn(m.nr) && m.nr <= '1221') return surcharge(i, w, quantity, rate, extra)
  const amount = round((quantity * rate * w.percent) / 100)
  return [line(w, amount, [`${numberText(quantity)} × ${formatEuro(rate)}${w.percent === 100 ? '' : ` × ${w.percent} %`} = ${formatEuro(amount)}`], { ...extra, quantity, rate })]
}

/**
 * § 3b Abs. 2 Satz 1 EStG in the wording of the JStG 2026: from January 2027 only taxed regular pay is Grundlohn, with the
 * contributions of the employer free under § 3 Nr. 63. What is converted into a support fund, a direct promise, a bicycle or a
 * car, saved in a Wertguthaben or free as Aktivrente no longer counts.
 */
function basicPayOf(i: LineInput, lines: PayLine[]): LineInput['basicPay'] {
  const e = i.employee
  if (i.month < '2027-01' || !i.entries.some((m) => isSfn(m.nr) && m.nr <= '1221')) return undefined
  const free = (yearParams(Number(i.month.slice(0, 4))).aktivrente as { steuerfreiMonat?: number }).steuerfreiMonat ?? 0
  const off = ([
    ['Beträge an Unterstützungskasse oder Direktzusage', sumLines(lines, (l) => l.nr === '5103' && !l.fromOnce)],
    ['Umwandlung für Fahrrad oder Fahrzeug', -sumLines(lines, (l) => l.nr === '5110')],
    ['Einzahlung in das Wertguthaben', -sumLines(lines, (l) => l.nr === '6060')],
    ['Aktivrente', e.activePension && e.taxMode === 'elstam' ? free : 0],
  ] as [string, Cents][]).filter(([, amount]) => amount > 0)
  // Without a weekly pattern the paid hours of the month count.
  const hours = weekHours(e) * monthWeeks(e) || lines.reduce((n, l) => (l.unit === 'hour' && /^10/.test(l.nr) ? n + (l.quantity ?? 0) : n), 0)
  if (!off.length || !hours) return undefined
  const extras = sumLines(lines, (l) => (l.tax === 'laufend' && /^(1260|13[0-35-9]\d|14[23]0|1650|3\d{3}|5000)$/.test(l.nr)) || (l.nr === '5130' && l.tax === 'frei' && !l.outside63))
  return { hourly: (e.payKind === 'hourly' ? e.salary : e.salary / hours) + extras / hours, off: off.reduce((n, [, amount]) => n + amount, 0) / hours, without: off.map(([name]) => name) }
}

/** § 3b EStG: free of tax up to 50 EUR an hour, free of contributions up to 25 EUR (§ 1 SvEV). */
function surcharge(i: LineInput, w: WageType, quantity: number, rate: Cents, extra: Partial<PayLine>): PayLine[] {
  const p = yearParams(Number(i.month.slice(0, 4))).sfn
  // Hours of a pay period that ended in 2026 keep the old Grundlohn (§ 52 Abs. 1 Satz 2 EStG).
  const b = extra.period && extra.period.to < '2027-01-01' ? undefined : i.basicPay
  const basic = b ? Math.max(0, Math.min(rate, round(Math.max(rate > hourlyRate(i.employee) ? rate : 0, b.hourly) - b.off))) : rate
  const free = Math.min(basic, p.grundlohnMaxSteuer)
  const most = formatEuro(p.grundlohnMaxSteuer)
  const why = free < Math.min(rate, p.grundlohnMaxSteuer) ? `Grundlohn nur ${formatEuro(basic)}, denn es zählt nur steuerpflichtiger Lohn, hier ohne ${b!.without.join(' und ')} (§ 3b Abs. 2 Satz 1 EStG)${rate > p.grundlohnMaxSteuer ? `, und höchstens ${most}` : ''}` : `Grundlohn über ${most}`
  const steps: [WageType, Cents, string][] = [
    [w, Math.min(free, p.grundlohnMaxSv), 'steuer- und beitragsfrei'],
    [{ ...standardWageType('1230'), percent: w.percent }, Math.max(0, free - p.grundlohnMaxSv), `Grundlohn über ${formatEuro(p.grundlohnMaxSv)}: beitragspflichtig`],
    [{ ...standardWageType('1240'), percent: w.percent }, rate - free, `${why}: steuer- und beitragspflichtig`],
  ]
  return steps.filter(([, part]) => part > 0).map(([type, part, note]) => {
    const amount = round((quantity * part * w.percent) / 100)
    return line({ ...type, name: type.nr === w.nr ? w.name : type.name, unit: 'hour' }, amount, [`${numberText(quantity)} Stunden × ${formatEuro(part)} × ${w.percent} % = ${formatEuro(amount)}, ${note}`], { ...extra, quantity, rate: part })
  })
}

/** Company pension and VWL. Free of tax up to 8 percent, free of contributions up to 4 percent of the pension ceiling; the employer's part comes first. `bonus`: one-time pay of the month. */
function planLines(i: LineInput, bonus: Cents, warnings: string[]): PayLine[] {
  const p = yearParams(Number(i.month.slice(0, 4))).steuerfrei
  const first = firstJob(i.employee)
  // Contributions taxed at 20 percent use up the tax-free amount (§ 52 Abs. 4 Satz 14 EStG).
  let taxFree = first ? Math.max(0, p.bavSteuerfreiJahr - i.year.pensionTaxFree - (i.year.oldInsurance ?? 0)) : 0
  let svFree = Math.max(0, p.bavSvFreiJahr - i.year.pensionSvFree)
  let flat = first ? Math.max(0, p.direktversicherungAltJahr - (i.year.oldInsurance ?? 0)) : 0
  let support = Math.max(0, p.bavSvFreiJahr - (i.year.support ?? 0))
  let once = bonus
  const result: PayLine[] = []
  const push = (nr: string, amount: Cents, payee: Payee, how: string[], change: Partial<PayLine> = {}) => void (amount > 0 && result.push(line(standardWageType(nr), amount, how, { payee, text: payee.name || null, ...(payee.pooled ? { name: nr === '5130' ? 'Zusatzversorgung, Beitrag Arbeitgeber' : 'Zusatzversorgung, Beitrag Mitarbeiter' } : {}), ...change })))
  const order = (plan: Plan) => (plan.kind === 'old' ? 0 : plan.employer > 0 ? 1 : 2)
  for (const plan of [...i.plans].sort((a, b) => order(a) - order(b))) {
    const payee: Payee = { name: plan.provider, iban: plan.iban, bic: plan.bic, reference: plan.contract, ...(plan.pooled ? { pooled: true } : {}), ...(plan.fund ? { fund: plan.fund } : {}) }
    // A Direktzusage stays in the firm: nobody is paid.
    const to: Partial<PayLine> = plan.kind === 'promise' || plan.unpaid ? { payee: undefined } : {}
    if (plan.kind === 'vwl') {
      if (plan.employer) result.push(line(standardWageType('5000'), plan.employer, ['Zuschuss des Arbeitgebers zu den vermögenswirksamen Leistungen']))
      push('5010', plan.employee + plan.employer, payee, [`Eigener Anteil ${formatEuro(plan.employee)}, Arbeitgeber ${formatEuro(plan.employer)}`])
      continue
    }
    const employee = plan.fromOnce ? Math.min(plan.employee, once) : plan.employee
    const from: Partial<PayLine> = plan.fromOnce ? { fromOnce: true } : {}
    if (plan.fromOnce) {
      if (once > 0 && employee < plan.employee) warnings.push(`${plan.provider}: Die Einmalzahlung reicht nur für ${formatEuro(employee)} statt ${formatEuro(plan.employee)} Entgeltumwandlung.`)
      once -= employee
    }
    if (plan.kind === 'support' || plan.kind === 'promise') {
      const free = Math.min(employee, support)
      support -= free
      push('5103', free, payee, [`Entgeltumwandlung in eine ${planKinds[plan.kind]}, steuer- und beitragsfrei`], { ...from, ...to })
      push('5103', employee - free, payee, [`Steuerfrei, aber beitragspflichtig: über ${formatEuro(p.bavSvFreiJahr)} im Jahr (§ 14 Abs. 1 Satz 2 SGB IV)`], { sv: 'laufend', ...from, ...to })
      push('5130', plan.employer, payee, ['Beitrag des Arbeitgebers an die Unterstützungskasse'], { outside63: true })
      continue
    }
    if (plan.kind === 'old') {
      const limit = `Zusage vor 2005: bis ${formatEuro(p.direktversicherungAltJahr)} im Jahr mit 20 % pauschal versteuert (§ 40b EStG alte Fassung)`
      for (const [nr, amount, change] of [['5130', plan.employer, { tax: 'pauschal20', outside63: true }], ['5102', employee, plan.fromOnce ? from : { sv: 'laufend' }]] as [string, Cents, Partial<PayLine>][]) {
        const part = Math.min(amount, flat)
        flat -= part
        taxFree = Math.max(0, taxFree - part)
        push(nr, part, payee, [limit, nr === '5102' && !plan.fromOnce ? 'Aus laufendem Lohn beitragspflichtig' : 'Beitragsfrei (§ 1 Abs. 1 Satz 1 Nr. 4 SvEV)'], change)
        push(nr === '5102' ? '5101' : nr, amount - part, payee, [limit, 'Der Teil darüber ist steuer- und beitragspflichtig'], { tax: 'laufend', sv: 'laufend', outside63: true })
      }
      continue
    }
    const split = (amount: Cents, own: boolean) => {
      const room = own && plan.taxed ? 0 : taxFree
      const free = Math.min(amount, svFree, room)
      const taxOnly = Math.min(amount - free, room - free)
      const rest = amount - free - taxOnly
      taxFree -= free + taxOnly
      svFree -= free
      const change = own ? from : to
      const limit = `Grenzen im Jahr: ${formatEuro(p.bavSvFreiJahr)} beitragsfrei, ${formatEuro(p.bavSteuerfreiJahr)} steuerfrei (§ 3 Nr. 63 EStG)`
      push(own ? '5100' : '5130', free, payee, ['Steuer- und beitragsfrei', limit], change)
      push(own ? '5101' : '5130', taxOnly, payee, ['Steuerfrei, aber beitragspflichtig: über 4 % der Beitragsbemessungsgrenze', limit], { sv: 'laufend', ...change })
      push(own ? '5101' : '5130', rest, payee, !first ? ['Steuer- und beitragspflichtig: frei nur im ersten Dienstverhältnis (§ 3 Nr. 63 Satz 1 EStG)'] : own && plan.taxed ? ['Auf die Steuerfreiheit verzichtet, für die Riester-Förderung (§ 3 Nr. 63 Satz 2 EStG)'] : ['Steuer- und beitragspflichtig: über 8 % der Beitragsbemessungsgrenze', limit], { tax: 'laufend', sv: 'laufend', ...to })
    }
    split(plan.employer, false)
    split(employee, true)
  }
  return result
}

/** § 100 EStG: what earns the support stays on 5131; the rest is an ordinary contribution of the employer. */
function supportedLines(i: LineInput, paid: PayLine[], lines: PayLine[], once: Cents, warnings: string[]): { lines: PayLine[]; rest: Plan[] } {
  const p = yearParams(Number(i.month.slice(0, 4))).steuerfrei
  const rule = p.bavFoerderbetrag
  const [year, amount] = [Number(i.month.slice(0, 4)), paid.reduce((n, l) => n + l.amount, 0)]
  const regular = sumLines([...lines, ...planLines(i, once, [])], (l) => (l.kind === 'earning' || l.kind === 'benefit') && l.tax === 'laufend') - sumLines(planLines(i, once, []), (l) => isConversion(l) && l.tax !== 'laufend' && !l.fromOnce)
  const why = !firstJob(i.employee) ? 'nur im ersten Dienstverhältnis' : regular > rule.arbeitslohnMaxMonat ? `nur bis ${formatEuro(rule.arbeitslohnMaxMonat)} laufenden Lohn im Monat, hier sind es ${formatEuro(regular)}` : null
  if (why) warnings.push(`Kein BAV-Förderbetrag in diesem Monat: Es gibt ihn ${why} (§ 100 Abs. 3 EStG).`)
  let room = why ? 0 : Math.max(0, rule.steuerfreiMax - (i.year.supported ?? 0))
  const kept = paid.flatMap((l) => {
    const part = Math.min(l.amount, room)
    room -= part
    return part ? [{ ...l, amount: part, how: [...l.how, `Bis ${formatEuro(rule.steuerfreiMax)} im Jahr steuerfrei, davon ${rule.satz} % Förderbetrag aus der Lohnsteuer (§ 100 EStG)`] }] : []
  })
  const used = sumLines(kept, () => true)
  const total = (i.year.supported ?? 0) + used
  const ends = i.month.endsWith('-12') || (i.employee.end ?? '').startsWith(i.month)
  if (ends && total > 0 && total < rule.arbeitgeberbeitragMin) warnings.push(`Für ${year} sind nur ${formatEuro(total)} mit Förderbetrag gezahlt. Unter ${formatEuro(rule.arbeitgeberbeitragMin)} im Jahr gibt es ihn nicht: Bitte aufstocken oder die Lohnart 5131 durch einen Vertrag zur Altersvorsorge ersetzen (§ 100 Abs. 3 Nr. 2 EStG).`)
  const rest = amount - used
  return { lines: kept, rest: rest > 0 ? [{ id: 0, kind: 'insurance', provider: paid[0]!.text ?? '', contract: null, employee: 0, employer: rest, iban: null, bic: null, unpaid: true }] : [] }
}

export interface BuiltLines {
  lines: PayLine[]
  /** Lost pay of short-time work the employer pays contributions for. */
  fictive: Cents
  /** Qualifizierungsgeld: the lost pay is added to the Ist-Entgelt of the month of reference, not to the pay of the month. */
  beside?: Cents
  warnings: string[]
  /** What has to be settled before the month can be approved. */
  problems: string[]
  /** Hours the basic pay does not cover: short-time work, and leave the building fund pays. */
  offHours: number
  construction: FundMonth | null
}

/** Kurzarbeitergeld from the lines a month would have without lost hours, and the ones it has (§ 106 SGB III). */
function shortTimePay(i: LineInput, without: PayLine[], lines: PayLine[], entered: boolean, held: number) {
  const { employee: e, days } = i
  const regular = (list: PayLine[], overtime: boolean) =>
    sumLines(list, (l) => l.nr !== '1545' && (l.kind === 'earning' || l.kind === 'benefit') && l.sv === 'laufend' && (overtime || !/^11[012]0$/.test(l.nr))) - sumLines(list, (l) => isConversion(l) && l.sv === 'frei' && !l.fromOnce)
  // Pay lost for other reasons, such as unpaid leave or a late start, counts on both sides (Hinweise Kug 10.2.6 and 11.1).
  const rate = i.segments.at(-1)!.salary
  const hours = days.workDates.reduce((n, d) => n + e.week[weekday(d) - 1]!, 0)
  const [whole, paid] = e.payKind === 'hourly' ? [round(hours * rate), round(days.paidHours * rate)] : [rate, salaryLine(i, standardWageType('1000'), 0)?.amount ?? 0]
  const other = entered ? 0 : Math.max(0, whole - paid)
  // Overtime counts for the pay that was earned, not for the pay without short-time work.
  const entry = (nr: string) => i.entries.reduce((n, m) => (m.nr === nr ? n + (m.amount ?? 0) : n), 0)
  const [side, more] = [entry('6003'), entry('6005')]
  const target = regular(without, false) + other + more
  const earned = regular(lines, true) + other + side
  // A public holiday paid at the level of the benefit counts with its whole pay on both sides (Hinweise Kug 11.4).
  const actual = earned + held * (target - earned)
  const taxClass = e.taxClass ?? 6
  const asked = i.entries.find((m) => m.nr === '6004')?.quantity
  const child = asked ? asked === 67 : e.childAllowance >= 0.5
  const result = kug(target, round(actual), Number(i.month.slice(0, 4)), taxClass, child, e.factor)
  if (side) result.how.push(`Im Ist-Entgelt ${formatEuro(side)} aus einer Beschäftigung, die während der Kurzarbeit begonnen hat (§ 106 Abs. 3 SGB III)`)
  if (more) result.how.push(`Im Soll-Entgelt ${formatEuro(more)} Zulagen für die ausgefallenen Stunden (§ 106 Abs. 1 SGB III)`)
  const holiday = held ? kug(target, earned, Number(i.month.slice(0, 4)), taxClass, child, e.factor).amount - result.amount : 0
  return { ...result, holiday, figures: { target, actual: round(actual), high: result.high, low: result.low, rate: child ? 1 as const : 2 as const, taxClass, factor: e.factor } }
}

/** Takes what is above the limit out of the top-up to the Kurzarbeitergeld, as pay with contributions. */
function chargeTopUp(lines: PayLine[], free: Cents, why: string): void {
  let left = free
  for (const l of lines.filter((x) => x.nr === '6010')) {
    const over = Math.max(0, l.amount - left)
    left = Math.max(0, left - l.amount)
    if (!over) continue
    l.amount -= over
    l.how.push(why)
    lines.push(line(standardWageType('6011'), over, [why], { cost: l.cost, text: l.text }))
  }
  lines.splice(0, lines.length, ...lines.filter((l) => l.nr !== '6010' || l.amount !== 0))
}

/** All pay lines of a month: basic pay, recurring pay, movements, car, pension, short-time work, maternity. */
export function buildLines(i: LineInput): BuiltLines {
  const { employee: e, days } = i
  const warnings: string[] = []
  const problems: string[] = []
  const short = i.entries.filter((m) => isShortTime(m.nr))
  const shortTime = short.find((m) => m.nr !== '6002') ?? short[0]
  const training = shortTime ? null : qualificationMonth(e, i.month, days, i.entries)
  if (shortTime && e.qualification && e.qualification.start <= endOfMonth(`${i.month}-01`) && e.qualification.end >= `${i.month}-01`) problems.push('Kurzarbeitergeld und Qualifizierungsgeld gibt es nicht im selben Monat. Bitte eines von beiden herausnehmen.')
  if (short.some((m) => m.nr === '6006') && short.some((m) => m.nr === '6000' || m.nr === '6001')) problems.push('Kurzarbeitergeld und Transfer-Kurzarbeitergeld lassen sich nicht im selben Monat abrechnen. Bitte eines von beiden herausnehmen.')
  const lost = short.reduce((n, m) => n + (m.quantity ?? 0), training?.hours ?? 0)
  const held = lost > 0 ? (i.transfer?.held ?? 0) : 0
  /** Hours the basic pay leaves out. */
  const off = lost + held
  const typeOf = (x: EmployeeRecord) => i.wageType(baseWageType(x)) ?? standardWageType(baseWageType(x))
  const w = typeOf(e)
  const leave = holidayLines(i, warnings)
  const paidOut = settledLines(i, leave.pay, warnings)
  const periods = basePeriods(i)
  const own = periods.flatMap(({ employee: x, period }): PayLine[] => {
    const l = x.payKind === 'hourly' ? hourlyLine(i, x, typeOf(x), off + leave.hours, period) : salaryLine(i, typeOf(x), off, leave.hours, period)
    return l ? [period ? { ...l, period, text: `${formatDate(period.from)} bis ${formatDate(period.to)}` } : l] : []
  })
  const { base, lines: saved } = creditLines(e, i.month, retirementBase(i, own.at(-1) ?? null))
  const bases = [...own.slice(0, -1), ...(base ? [base] : [])]
  /** Hours entered for the basic pay of one period belong to it, with its rate. */
  const entered = (m: Entry): PayLine[] => {
    const [p, ...more] = periods.filter((x) => x.period && typeOf(x.employee).nr === m.nr)
    return p && !more.length ? entryLines({ ...i, employee: p.employee }, m).map((l) => ({ ...l, period: p.period! })) : entryLines(i, m)
  }
  let others = [...saved, ...leave.lines, ...paidOut.lines, ...winterLines(i, warnings), ...i.entries.filter((m) => !isShortTime(m.nr) && !counted.has(m.nr)).flatMap(entered).map((l) => withMealVat(i, l)), ...mealLines(i, warnings)]
  if (i.sickTopUp) others.push(line(standardWageType('6030'), i.sickTopUp.amount, i.sickTopUp.how, { quantity: i.sickTopUp.days, unit: 'day', funded: i.sickTopUp.funded, cost: i.sickTopUp.cost, text: i.sickTopUp.text }))
  if (base && i.tariff) base.how.push(i.tariff.label)
  others.push(...allowanceLines(i, [...bases, ...others], (segments, type) => salaryLine({ ...i, segments }, type, off, leave.hours)))

  // § 8 Abs. 2 Satz 11 EStG is a limit: one cent more and everything is taxed.
  const small = others.filter((l) => l.nr === '3050').reduce((n, l) => n + l.amount, 0)
  const limit = yearParams(Number(i.month.slice(0, 4))).sachbezug.freigrenzeMonat
  if (small > limit) {
    const taxed = standardWageType('3051')
    others = others.map((l) => (l.nr === '3050' ? { ...l, nr: taxed.nr, name: taxed.name, tax: taxed.tax, sv: taxed.sv, lstb: taxed.lstb, accounts: taxed.accounts, how: [...l.how, `Sachbezüge zusammen ${formatCents(small)} €, über der Freigrenze von ${formatCents(limit)} €: voll steuerpflichtig`] } : l))
    warnings.push(`Sachbezüge von ${formatEuro(small)} liegen über der Freigrenze von ${formatEuro(limit)} und sind deshalb ganz steuerpflichtig.`)
  }
  const tariff = days.calendar ? tariffLines(i, [...bases, ...others], warnings) : { lines: [], plans: [] }
  const once = sumLines([...others, ...tariff.lines], (l) => l.kind === 'earning' && l.tax === 'sonstig' && l.sv === 'einmal')
  const supported = others.filter((l) => l.nr === '5131')
  const promoted = supported.length ? supportedLines({ ...i, plans: tariff.plans }, supported, [...bases, ...others, ...tariff.lines], once, warnings) : { lines: [], rest: [] }
  if (supported.length) others = [...others.filter((l) => l.nr !== '5131'), ...promoted.lines]
  const lines = [...bases, ...others, ...tariff.lines, ...(days.calendar ? [...carLines(i, warnings), ...bikeLines(i), ...planLines({ ...i, plans: [...tariff.plans, ...promoted.rest] }, once, warnings), ...pensionLines(i, warnings)] : [])]
  const basicPay = i.basicPay ? undefined : basicPayOf(i, lines)
  if (basicPay) return buildLines({ ...i, basicPay })
  if (i.basicPay && i.month === '2027-01' && i.entries.some((m) => isSfn(m.nr) && m.nr <= '1221' && !m.day)) warnings.push('Zuschläge nach § 3b EStG: Ab Januar 2027 zählt ein niedrigerer Grundlohn. Stunden vom Dezember 2026 tragen Sie bitte im Dezember ein, für sie gilt noch der alte.')

  let fictive = 0
  if (shortTime && lost > 0) {
    const sick = i.entries.filter((m) => m.nr === '6002')
    const sickHours = sick.reduce((n, m) => n + (m.quantity ?? 0), 0)
    // § 98 Abs. 1 Nr. 2 SGB III: the job has to be insured against unemployment.
    if (e.contributionGroup[2] !== '1') problems.push('Kurzarbeitergeld gibt es nur für Beschäftigte mit Arbeitslosenversicherung. Bitte die Ausfallstunden herausnehmen.')
    warnings.push(...shortTimeProblems(shortTime.nr, i.month, e), ...(sickHours ? sickAtKugProblems(e, days) : []))
    // The same month with no hours lost; where worked hours are entered, the lost ones come on top.
    const typed = e.payKind === 'hourly' && i.entries.some((m) => m.nr === w.nr)
    const entries = [...i.entries.filter((m) => !isShortTime(m.nr) && m.nr !== '6010'), ...(typed ? [{ nr: w.nr, quantity: lost, rate: null, amount: null, cost: null, text: null }] : [])]
    const result = shortTimePay(i, buildLines({ ...i, entries }).lines, lines, typed, held / off)
    // The insurer pays the hours of the illness and bears their contributions; the amount follows the hours.
    const forSick = round((result.amount * sickHours) / lost)
    fictive = round((result.fictive * (lost - sickHours)) / lost)
    const paid = (nr: string, amount: Cents, hours: number, text: string | null = null) =>
      lines.push(line(i.wageType(nr) ?? standardWageType(nr), amount, [...result.how, hours === lost ? `Ausfall ${numberText(lost)} Stunden` : `Ausfall ${numberText(lost)} Stunden, davon hier ${numberText(hours)}`], { quantity: hours, text, shortTime: { ...result.figures, ...(sickHours ? { sickHours } : {}), ...(i.transfer ? { sickLost: i.transfer.sick } : {}) } }))
    // Free only up to 80 percent of the lost pay together with the benefit (§ 1 Abs. 1 Nr. 8 SvEV).
    chargeTopUp(lines, Math.max(0, result.fictive - result.amount), `Frei sind 80 % des ausgefallenen Entgelts von ${formatEuro(result.fictive)}, davon ${formatEuro(result.amount)} Kurzarbeitergeld (§ 1 Abs. 1 Nr. 8 SvEV)`)
    if (lost > sickHours) paid(shortTime.nr, result.amount - forSick, lost - sickHours)
    if (sickHours) paid('6002', forSick, sickHours, sick.map((m) => m.text).filter(Boolean).join(', ') || null)
    if (result.holiday) lines.push(line(i.wageType('1084') ?? standardWageType('1084'), result.holiday, [`${numberText(held)} Stunden an Feiertagen: So viel mehr Kurzarbeitergeld gäbe es, wenn sie ausgefallen wären (§ 2 Abs. 2 EFZG)`], { quantity: held }))
  } else if (lines.some((l) => l.nr === '6010')) chargeTopUp(lines, 0, 'In diesem Monat gibt es kein Kurzarbeitergeld, der Zuschuss ist beitragspflichtig.')
  if (training) {
    fictive = training.fictive
    warnings.push(...training.warnings)
    if (training.amount) lines.push(line(i.wageType('6070') ?? standardWageType('6070'), training.amount, training.how, { quantity: training.days, unit: 'day', text: e.qualification!.name }))
  }
  if (days.maternity.calendar) {
    const m = i.maternity
    if (!m) warnings.push('Für den Zuschuss zum Mutterschaftsgeld fehlen die drei Abrechnungen vor der Schutzfrist. Bitte als Bewegung erfassen.')
    else {
      const parts = m.parts.filter((p) => dailySubsidy(p.daily, m.others) > 0)
      const amount = parts.reduce((n, p) => n + dailySubsidy(p.daily, m.others) * p.days, 0)
      const how = parts.flatMap((p, n) => [`${n ? `Geändertes Entgelt ab ${formatDate(p.from)}: ` : ''}Durchschnittliches Netto am Tag ${formatEuro(p.daily)} − ${formatEuro(BENEFIT)} Mutterschaftsgeld der Krankenkasse`, ...(m.others ? [`Mit ${formatEuro(m.others)} am Tag von anderen Arbeitgebern zusammen, davon der Anteil nach dem Nettoentgelt: ${formatEuro(dailySubsidy(p.daily, m.others))} (§ 20 Abs. 2 MuSchG)`] : []), `× ${p.days} Kalendertage (§ 20 MuSchG)`])
      if (amount) lines.push(line(standardWageType('6020'), amount, [...how, m.how], { quantity: days.maternity.calendar, unit: 'day' }))
      warnings.push(...m.warnings)
      const inKind = lines.find((l) => l.kind === 'benefit' && m.benefits.includes(l.nr))
      if (inKind && amount) warnings.push(`Zuschuss zum Mutterschaftsgeld: „${inKind.name}“ läuft in der Schutzfrist weiter und steckt auch im Durchschnitt. Der Zuschuss kann als Sachbezug geleistet werden (BAG 11.10.2000, 5 AZR 240/99). Bitte prüfen, ob der Wert abzuziehen ist.`)
    }
  }
  const fund = fundLines(i, lines, shortTime ? { nr: shortTime.nr, hours: lost } : null, leave, paidOut.settled, warnings)
  return { lines: [...lines, ...fund.lines], fictive, ...(training ? { beside: training.beside } : {}), warnings, problems, offHours: off + leave.hours, construction: fund.month }
}
