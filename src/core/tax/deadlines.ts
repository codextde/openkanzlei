import { addDays, addMonths, endOfMonth, makeDate, month as monthOf, weekday, year as yearOf, type IsoDate } from '../dates.ts'
import { mulDiv, type State } from './est.ts'
import type { Cents } from '../money.ts'

/**
 * Due dates of tax procedure law. Every rule is promulgated law as of 2026-12-28 (status final): AO, EGAO, UStG, UStDV,
 * EStG, KStG, GewStG, HGB on gesetze-im-internet.de and the Jahressteuergesetz 2026 (BGBl. 2026 I Nr. 408).
 */

// ---------------------------------------------------------------------------------------------------------------------
// Public holidays

/** Holidays that only apply in some municipalities. */
export type LocalHoliday = 'assumption' | 'corpusChristi' | 'augsburg'
/** A state, or a state with the local holidays of the place. */
export type Place = State | { state: State; local?: LocalHoliday[] }

export interface Holiday {
  date: IsoDate
  name: string
}

/** Easter Sunday in the Gregorian calendar (Gauss, Meeus). */
export function easter(year: number): IsoDate {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const n = h + l - 7 * m + 114
  return makeDate(year, Math.floor(n / 31), (n % 31) + 1)
}

const cache = new Map<string, Holiday[]>()

/** Statutory holidays by the holiday acts of the states. */
export function holidays(year: number, place: Place): Holiday[] {
  const { state, local = [] } = typeof place === 'string' ? { state: place } : place
  const key = [year, state, ...local].join()
  const known = cache.get(key)
  if (known) return known

  const sunday = easter(year)
  const on = (...states: State[]) => states.includes(state)
  const list: Holiday[] = []
  const add = (date: IsoDate, name: string, applies = true) => applies && list.push({ date, name })
  add(makeDate(year, 1, 1), 'Neujahr')
  add(makeDate(year, 1, 6), 'Heilige Drei Könige', on('BW', 'BY', 'ST'))
  add(makeDate(year, 3, 8), 'Internationaler Frauentag', (on('BE') && year >= 2019) || (on('MV') && year >= 2023))
  add(addDays(sunday, -2), 'Karfreitag')
  add(sunday, 'Ostersonntag', on('BB'))
  add(addDays(sunday, 1), 'Ostermontag')
  add(makeDate(year, 5, 1), 'Tag der Arbeit')
  add(makeDate(year, 5, 8), 'Tag der Befreiung', on('BE') && (year === 2020 || year === 2025))
  add(addDays(sunday, 39), 'Christi Himmelfahrt')
  add(addDays(sunday, 49), 'Pfingstsonntag', on('BB'))
  add(addDays(sunday, 50), 'Pfingstmontag')
  add(addDays(sunday, 60), 'Fronleichnam', on('BW', 'BY', 'HE', 'NW', 'RP', 'SL') || (on('SN', 'TH') && local.includes('corpusChristi')))
  add(makeDate(year, 6, 17), '75. Jahrestag des Volksaufstandes', on('BE') && year === 2028)
  add(makeDate(year, 8, 8), 'Augsburger Friedensfest', on('BY') && local.includes('augsburg'))
  add(makeDate(year, 8, 15), 'Mariä Himmelfahrt', on('SL') || (on('BY') && local.includes('assumption')))
  add(makeDate(year, 9, 20), 'Weltkindertag', on('TH') && year >= 2019)
  add(makeDate(year, 10, 3), 'Tag der Deutschen Einheit')
  add(makeDate(year, 10, 31), 'Reformationstag', on('BB', 'MV', 'SN', 'ST', 'TH') || (on('HB', 'HH', 'NI', 'SH') && year >= 2018) || year === 2017)
  add(makeDate(year, 11, 1), 'Allerheiligen', on('BW', 'BY', 'NW', 'RP', 'SL'))
  const before = makeDate(year, 11, 22)
  add(addDays(before, -((weekday(before) + 4) % 7)), 'Buß- und Bettag', on('SN'))
  add(makeDate(year, 12, 25), 'Erster Weihnachtstag')
  add(makeDate(year, 12, 26), 'Zweiter Weihnachtstag')
  cache.set(key, list)
  return list
}

export const isWorkday = (date: IsoDate, place: Place): boolean => weekday(date) < 6 && !holidays(yearOf(date), place).some((h) => h.date === date)

/** § 108 Abs. 3 AO, § 193 BGB: Saturday, Sunday and holidays move the end to the next working day. */
export function nextWorkday(date: IsoDate, place: Place): IsoDate {
  let day = date
  while (!isWorkday(day, place)) day = addDays(day, 1)
  return day
}

// ---------------------------------------------------------------------------------------------------------------------
// Recurring returns and payments

export interface Deadline {
  label: string
  /** Date in the law. */
  statutory: IsoDate
  /** After § 108 Abs. 3 AO. */
  due: IsoDate
  /** Last day for a transfer without late payment charge (§ 240 Abs. 3 AO); only for payments. */
  grace?: IsoDate
  law: string
}

/** § 240 Abs. 3 AO: three days, moved again when the third day is no working day. Not for cash or cheque. */
export const graceEnd = (due: IsoDate, place: Place): IsoDate => nextWorkday(addDays(due, 3), place)

function payment(label: string, statutory: IsoDate, law: string, place: Place): Deadline {
  const due = nextWorkday(statutory, place)
  return { label, statutory, due, grace: graceEnd(due, place), law }
}
function filing(label: string, statutory: IsoDate, law: string, place: Place): Deadline {
  return { label, statutory, due: nextWorkday(statutory, place), law }
}

export type Rhythm = 'month' | 'quarter' | 'year'
/** Month 1 to 12, quarter 1 to 4, or the year. */
export interface Period {
  year: number
  rhythm: Rhythm
  number?: number
}

/** Last day of the period. */
export function periodEnd({ year, rhythm, number = 1 }: Period): IsoDate {
  return endOfMonth(makeDate(year, rhythm === 'month' ? number : rhythm === 'quarter' ? number * 3 : 12, 1))
}
/** Day n of the month after the period, `extra` months later. */
const after = (period: Period, day: number, extra = 0): IsoDate => addDays(addMonths(addDays(periodEnd(period), 1), extra), day - 1)

/**
 * § 18 Abs. 2 UStG: frequency of VAT returns. `priorTax` is the tax of the previous year.
 * Founders file monthly in the first two years, except 2021 to 2026, when the expected yearly tax decides.
 */
export function vatRhythm(priorTax: Cents, year: number, founder = false): Rhythm | 'exempt' {
  if (founder && (year < 2021 || year > 2026)) return 'month'
  const [monthly, exempt] = year >= 2025 ? [900_000, 200_000] : [750_000, 100_000]
  return priorTax > monthly ? 'month' : priorTax <= exempt ? 'exempt' : 'quarter'
}

/** § 18 Abs. 1 UStG, § 46 UStDV: advance VAT return and payment. */
export function vatReturn(period: Period, place: Place, extension = false): Deadline {
  return payment(extension ? 'Umsatzsteuer-Voranmeldung mit Dauerfristverlängerung' : 'Umsatzsteuer-Voranmeldung', after(period, 10, extension ? 1 : 0), extension ? '§ 18 Abs. 1 UStG, § 46 UStDV' : '§ 18 Abs. 1 UStG', place)
}

/** §§ 47, 48 UStDV: one eleventh of last year's prepayments, only for monthly filers, due with the first return of the year. */
export function vatSpecialPrepayment(year: number, prepaymentsLastYear: Cents, place: Place): Deadline & { amount: Cents } {
  const amount = Math.max(0, mulDiv(prepaymentsLastYear, 1, 11, 'down'))
  return { ...payment('Sondervorauszahlung', makeDate(year, 2, 10), '§§ 47, 48 Abs. 2 UStDV', place), amount }
}

/** § 18a Abs. 1, 2 UStG: EC sales list, not moved by the VAT extension. */
export const ecSalesList = (period: Period, place: Place): Deadline => filing('Zusammenfassende Meldung', after(period, 25), '§ 18a Abs. 1, 2 UStG', place)

/** § 41a Abs. 2 EStG */
export const wageTaxRhythm = (priorTax: Cents): Rhythm => (priorTax > 500_000 ? 'month' : priorTax > 108_000 ? 'quarter' : 'year')
/** § 41a Abs. 1 EStG */
export const wageTaxReturn = (period: Period, place: Place): Deadline => payment('Lohnsteuer-Anmeldung', after(period, 10), '§ 41a Abs. 1 EStG', place)

/** § 37 EStG, § 31 KStG, § 19 GewStG for a calendar business year. */
export function prepayments(tax: 'est' | 'kst' | 'gewst', year: number, place: Place): Deadline[] {
  const [months, day, label, law] = {
    est: [[3, 6, 9, 12], 10, 'Einkommensteuer-Vorauszahlung', '§ 37 Abs. 1 EStG'] as const,
    kst: [[3, 6, 9, 12], 10, 'Körperschaftsteuer-Vorauszahlung', '§ 31 Abs. 1 KStG, § 37 Abs. 1 EStG'] as const,
    gewst: [[2, 5, 8, 11], 15, 'Gewerbesteuer-Vorauszahlung', '§ 19 Abs. 1 GewStG'] as const,
  }[tax]
  return months.map((m, i) => payment(`${label} ${i + 1}. Quartal ${year}`, makeDate(year, m, day), law, place))
}

// ---------------------------------------------------------------------------------------------------------------------
// Annual returns

/** Art. 97 § 36 EGAO, months or dates that replace the regular ones for 2020 to 2024 (advised also 2019). */
const PANDEMIC: Record<number, { own?: number; advised: IsoDate; advisedFarming: IsoDate; feeMonths?: [number, number]; interest: [IsoDate, IsoDate] }> = {
  2019: { advised: '2021-08-31', advisedFarming: '2021-12-31', interest: ['2021-10-01', '2022-05-01'] },
  2020: { own: 10, advised: '2022-08-31', advisedFarming: '2023-01-31', feeMonths: [20, 25], interest: ['2022-10-01', '2023-06-01'] },
  2021: { own: 10, advised: '2023-08-31', advisedFarming: '2024-01-31', feeMonths: [20, 25], interest: ['2023-10-01', '2024-06-01'] },
  2022: { own: 9, advised: '2024-07-31', advisedFarming: '2024-12-31', feeMonths: [19, 24], interest: ['2024-09-01', '2025-05-01'] },
  2023: { own: 8, advised: '2025-05-31', advisedFarming: '2025-10-31', feeMonths: [17, 22], interest: ['2025-07-01', '2026-03-01'] },
  2024: { advised: '2026-04-30', advisedFarming: '2026-09-30', feeMonths: [16, 21], interest: ['2026-06-01', '2027-02-01'] },
}

export interface ReturnOptions {
  /** Prepared by a tax adviser (§ 149 Abs. 3 AO). */
  advised: boolean
  /** Farming profit for a business year that differs from the calendar year. */
  farming?: boolean
}

const monthsAfterYear = (year: number, months: number): IsoDate => endOfMonth(makeDate(year + 1 + Math.floor((months - 1) / 12), ((months - 1) % 12) + 1, 1))

/** § 149 Abs. 2, 3 AO: filing date of the annual return (ESt, KSt, GewSt, USt, Feststellung) of a tax year. */
export function annualReturn(taxYear: number, { advised, farming }: ReturnOptions, place: Place): Deadline {
  const special = PANDEMIC[taxYear]
  if (advised) {
    const statutory = special ? (farming ? special.advisedFarming : special.advised) : farming ? makeDate(taxYear + 2, 7, 31) : endOfMonth(makeDate(taxYear + 2, 2, 1))
    return filing(`Steuererklärungen ${taxYear}, steuerlich beraten`, statutory, special ? '§ 149 Abs. 3 AO, Art. 97 § 36 EGAO' : '§ 149 Abs. 3 AO', place)
  }
  const months = special?.own ?? 7
  // the business year ends on 30 June of the following year, the months run from there
  const statutory = monthsAfterYear(taxYear, farming ? 6 + months : months)
  return filing(`Steuererklärungen ${taxYear}`, statutory, special?.own ? '§ 149 Abs. 2 AO, Art. 97 § 36 EGAO' : '§ 149 Abs. 2 AO', place)
}

/** § 152 Abs. 2 AO: after this day the late filing fee is mandatory. */
export function lateFeeMandatoryAfter(taxYear: number, farming: boolean, place: Place): IsoDate {
  const [normal, forFarming] = PANDEMIC[taxYear]?.feeMonths ?? [14, 19]
  return nextWorkday(monthsAfterYear(taxYear, farming ? forFarming : normal), place)
}

/** § 325 Abs. 1a HGB: publication within one year after the balance sheet date, four months for listed companies (Abs. 4). */
export function publication(balanceDate: IsoDate, listed = false): Deadline {
  const statutory = listed ? endOfMonth(addMonths(balanceDate, 4)) : addMonths(balanceDate, 12)
  const due = balanceDate === endOfMonth(balanceDate) ? endOfMonth(statutory) : statutory
  // No shift for weekends: § 335 HGB proceedings start from the statutory day, so the earlier date is the safe one.
  return { label: 'Offenlegung Jahresabschluss', statutory: due, due, law: listed ? '§ 325 Abs. 4 HGB' : '§ 325 Abs. 1a HGB' }
}

// ---------------------------------------------------------------------------------------------------------------------
// Objection

export type Delivery = 'post' | 'electronic' | 'abroad' | 'served'

/** §§ 122, 122a AO: day on which a notice counts as delivered. Three-day rule until 2024, four days since 2025 (PostModG). */
export function deemedDelivery(sent: IsoDate, delivery: Delivery, place: Place): IsoDate {
  if (delivery === 'served') return sent
  if (delivery === 'abroad') return nextWorkday(addMonths(sent, 1), place)
  return nextWorkday(addDays(sent, sent >= '2025-01-01' ? 4 : 3), place)
}

export interface Objection {
  delivered: IsoDate
  end: IsoDate
  law: string
}

/** § 355 Abs. 1 AO: one month after delivery. A proven later receipt replaces the fiction. */
export function objectionDeadline(sent: IsoDate, place: Place, options: { delivery?: Delivery; received?: IsoDate; missingInstruction?: boolean } = {}): Objection {
  const fiction = deemedDelivery(sent, options.delivery ?? 'post', place)
  const delivered = options.received && options.received > fiction ? options.received : fiction
  return options.missingInstruction
    ? { delivered, end: nextWorkday(addMonths(delivered, 12), place), law: '§ 356 Abs. 2 AO' }
    : { delivered, end: nextWorkday(addMonths(delivered, 1), place), law: '§ 355 Abs. 1, § 122 Abs. 2, § 108 Abs. 3 AO' }
}

// ---------------------------------------------------------------------------------------------------------------------
// Charges and interest

/** Started months between the day after `from` and `to` (§ 188 BGB). */
export function startedMonths(from: IsoDate, to: IsoDate): number {
  let months = 0
  while (addMonths(from, months) < to) months++
  return months
}

export interface LateFiling {
  due: IsoDate
  filed: IsoDate
  kind: 'annual' | 'tradeTaxBase' | 'assessment' | 'other'
  /** Assessed tax. */
  tax?: Cents
  /** Prepayments set and tax withheld. */
  credited?: Cents
  /** Positive sum of the income for a Feststellung. */
  income?: Cents
}

/** § 152 Abs. 5 to 10 AO: fee for a late return. Monthly and quarterly returns are at the discretion of the office (Abs. 8). */
export function lateFilingFee(input: LateFiling): { months: number; fee: Cents } {
  const months = startedMonths(input.due, input.filed)
  const { tax = 0, credited = 0, income = 0 } = input
  // Only the total is rounded (Abs. 10), never the single month.
  const share = (base: Cents, basisPoints: number) => mulDiv(Math.max(0, base) * months, basisPoints * 100, 1_000_000, 'down')
  const fee = {
    annual: () => Math.max(2_500 * months, share(tax - credited, 25)),
    other: () => Math.max(1_000 * months, share(tax, 25)),
    tradeTaxBase: () => 2_500 * months,
    assessment: () => Math.max(2_500 * months, share(income, 6.25)),
  }[input.kind]()
  return { months, fee: Math.min(2_500_000, Math.floor(fee / 100) * 100) }
}

/** § 240 AO: 1 % per started month on the amount cut to 50 euro. */
export function latePaymentCharge(amount: Cents, due: IsoDate, paid: IsoDate, place: Place, cash = false): { months: number; charge: Cents } {
  const first = nextWorkday(due, place)
  if (paid <= first || (!cash && paid <= graceEnd(first, place))) return { months: 0, charge: 0 }
  const months = startedMonths(first, paid)
  return { months, charge: mulDiv(Math.floor(amount / 5_000) * 5_000, months, 100, 'down') }
}

/** § 240 AO with the payments made: every started month counts what was still open when it began, until `now` or the last payment. */
export function lateCharges(amount: Cents, payments: { date: IsoDate; amount: Cents }[], due: IsoDate, now: IsoDate, place: Place): Cents {
  const first = nextWorkday(due, place)
  const grace = graceEnd(first, place)
  if (now <= grace) return 0
  let charge = 0
  for (let month = first, n = 0; month < now; month = addMonths(first, ++n)) {
    const until = month > grace ? month : grace
    const open = amount - payments.reduce((t, p) => t + (p.date <= until ? p.amount : 0), 0)
    if (open <= 0) break
    charge += mulDiv(Math.floor(open / 5_000) * 5_000, 1, 100, 'down')
  }
  return charge
}

/** § 238 Abs. 1a AO as amended by the Jahressteuergesetz 2026, hundredths of a percent per month. */
export const INTEREST_RATES: readonly { from: IsoDate; rate: number; source: string; status: 'final' }[] = [
  { from: '1900-01-01', rate: 50, source: '§ 238 Abs. 1a Nr. 1 AO', status: 'final' },
  { from: '2019-01-01', rate: 15, source: '§ 238 Abs. 1a Nr. 2 AO', status: 'final' },
  { from: '2027-01-01', rate: 30, source: '§ 238 Abs. 1a Nr. 3 AO, BGBl. 2026 I Nr. 408, Art. 97 § 15 Abs. 20 EGAO', status: 'final' },
]

/** § 233a Abs. 2 AO, Art. 97 § 36 EGAO: first day of the interest period. */
export function interestStart(taxYear: number, farming = false): IsoDate {
  const special = PANDEMIC[taxYear]
  if (special) return special.interest[farming ? 1 : 0]
  return addDays(monthsAfterYear(taxYear, farming ? 23 : 15), 1)
}

export interface InterestInput {
  taxYear: number
  /** Positive: additional payment. Negative: refund. */
  difference: Cents
  /** Day the assessment takes effect. */
  effective: IsoDate
  farming?: boolean
  /** Refund: day of the overpayment when later than the start (§ 233a Abs. 3 Satz 3 AO). */
  paidOn?: IsoDate
}

export interface InterestResult {
  start: IsoDate
  months: number
  parts: { from: IsoDate; to: IsoDate; days: number; rate: number; interest: number }[]
  /** Positive: owed by the taxpayer. Negative: paid to the taxpayer. */
  interest: Cents
}

const days360 = (from: IsoDate, to: IsoDate): number =>
  (yearOf(to) - yearOf(from)) * 360 + (monthOf(to) - monthOf(from)) * 30 + (Math.min(30, Number(to.slice(8))) - Math.min(30, Number(from.slice(8))))

/** Day after a period of months that begins with a day; a day the last month does not have moves it to the next first (§ 188 Abs. 2, 3 BGB). */
const monthsLater = (from: IsoDate, months: number): IsoDate => {
  const day = addMonths(from, months)
  return day.slice(8) === from.slice(8) ? day : addDays(day, 1)
}
/** § 233a, § 238 AO: only full months, split by rate in days of a 360-day year, base cut to 50 euro, less than 10 euro is dropped. */
export function assessmentInterest(input: InterestInput): InterestResult {
  const regular = interestStart(input.taxYear, input.farming)
  const start = input.difference < 0 && input.paidOn && input.paidOn > regular ? input.paidOn : regular
  let months = 0
  while (monthsLater(start, months + 1) <= addDays(input.effective, 1)) months++
  /** Exclusive end after the last full month. */
  const end = monthsLater(start, months)
  let left = months * 30
  const base = Math.floor(Math.abs(input.difference) / 5_000) * 5_000
  const parts = INTEREST_RATES.map((entry, i) => {
    const next = INTEREST_RATES[i + 1]?.from ?? '9999-01-01'
    const from = start > entry.from ? start : entry.from
    const stop = end < next ? end : next
    // Whole months have 30 days (§ 238 Abs. 1b AO); the last part takes what is left.
    const days = from < stop ? (stop === end ? left : days360(from, stop)) : 0
    left -= days
    return { from, to: days ? addDays(stop, -1) : from, days, rate: entry.rate, interest: (base * entry.rate * days) / 300_000 }
  }).filter((part) => part.days > 0)
  const units = parts.reduce((total, part) => total + base * part.rate * part.days, 0)
  const euros = (input.difference < 0 ? Math.ceil : Math.floor)(units / 30_000_000)
  const amount = euros < 10 ? 0 : euros * 100
  return { start, months, parts, interest: input.difference < 0 ? -amount || 0 : amount }
}

/** All recurring due dates of a client in one year, sorted. */
export function calendar(
  year: number,
  place: Place,
  client: { vat?: Rhythm; vatExtension?: boolean; ecSales?: 'month' | 'quarter'; wageTax?: Rhythm; incomeTax?: boolean; corporateTax?: boolean; tradeTax?: boolean; advised?: boolean },
): Deadline[] {
  const list: Deadline[] = []
  /** Periods of the previous and this year whose due date falls into the year. */
  const each = (rhythm: Rhythm | undefined, make: (period: Period) => Deadline) => {
    if (!rhythm) return
    const count = { month: 12, quarter: 4, year: 1 }[rhythm]
    for (const y of [year - 1, year])
      for (let number = 1; number <= count; number++) {
        const deadline = make({ year: y, rhythm, number })
        const name = rhythm === 'month' ? `${String(number).padStart(2, '0')}/${y}` : rhythm === 'quarter' ? `${number}. Quartal ${y}` : String(y)
        if (yearOf(deadline.statutory) === year) list.push({ ...deadline, label: `${deadline.label} ${name}` })
      }
  }
  if (client.vat !== 'year') each(client.vat, (period) => vatReturn(period, place, client.vatExtension))
  each(client.ecSales, (period) => ecSalesList(period, place))
  each(client.wageTax, (period) => wageTaxReturn(period, place))
  if (client.incomeTax) list.push(...prepayments('est', year, place))
  if (client.corporateTax) list.push(...prepayments('kst', year, place))
  if (client.tradeTax) list.push(...prepayments('gewst', year, place))
  for (const taxYear of [year - 1, year - 2, year - 3]) {
    const deadline = annualReturn(taxYear, { advised: client.advised ?? true }, place)
    if (yearOf(deadline.statutory) === year) list.push(deadline)
  }
  if (client.corporateTax) list.push(publication(makeDate(year - 1, 12, 31)))
  return list.sort((a, b) => a.due.localeCompare(b.due))
}
