import { addDays, addMonths, endOfMonth, formatDate, formatMonth, type IsoDate, makeDate, pad, weekday, year as yearOf } from '../dates.ts'
import { annualReturn, ecSalesList, holidays, type LocalHoliday, type Period, type Place, prepayments, publication, type Rhythm, vatReturn, vatSpecialPrepayment, wageTaxReturn } from '../tax/deadlines.ts'
import type { State } from '../tax/est.ts'
import { incomeReturn } from '../tax/incomeReturn.ts'
import { owesTradeTax } from '../tax/legalForms.ts'
import type { LegalForm } from '../../server/module.ts'

/** What the master data does not say; the firm sets it per client. */
export interface PlanOptions {
  wageTax: Rhythm | 'none'
  ecSales: 'month' | 'quarter' | 'none'
  incomeTax: boolean
  corporateTax: boolean
  tradeTax: boolean
  /** Annual return types: est, kst, gewst, ust, fest. */
  returns: ReturnType[]
  /** § 264 HGB: six months for small companies, three for the others; § 336 HGB: five for every cooperative; publicity: three after § 5 PublG for the very large ones; none without annual accounts. */
  accounts: 'small' | 'large' | 'publicity' | 'none'
  farming: boolean
  local: LocalHoliday[]
}
export type ReturnType = 'est' | 'kst' | 'gewst' | 'ust' | 'fest'
export const returnTypes: Record<ReturnType, string> = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer', ust: 'Umsatzsteuer', fest: 'Gesonderte Feststellung' }

export interface PlanClient {
  id: number
  legalForm: LegalForm
  state: string
  vatMethod: string
  vatPeriod: string
  vatExtension: number | boolean
  vatId: string | null
  tradeTaxRate: number | null
}

/** § 264a HGB puts a partnership without a personally liable natural person beside the corporations. */
const publishes = ['gmbh', 'ug', 'ag', 'eg', 'gmbh_co_kg']

export function planDefaults(c: PlanClient, payroll: boolean): PlanOptions {
  const own = incomeReturn(c.legalForm)
  // The rate of a municipality is the one it asks for, not one it pays.
  const trade = c.tradeTaxRate !== null && owesTradeTax(c.legalForm, c.tradeTaxRate)
  return {
    wageTax: payroll ? 'month' : 'none',
    ecSales: c.vatId && c.vatMethod !== 'none' && c.vatPeriod !== 'none' ? (c.vatPeriod === 'month' ? 'month' : 'quarter') : 'none',
    incomeTax: own === 'est',
    corporateTax: own === 'kst',
    tradeTax: trade,
    returns: [...(own ? [own] : []), ...(trade ? (['gewst'] as const) : []), ...(c.vatMethod !== 'none' && c.vatPeriod !== 'none' ? (['ust'] as const) : [])],
    accounts: publishes.includes(c.legalForm) ? 'small' : 'none',
    farming: false,
    local: [],
  }
}

export interface PlannedDeadline {
  kind: 'ustva' | 'zm' | 'lsta' | 'sv' | 'return' | 'accounts' | 'publication' | 'payment'
  title: string
  due: IsoDate
  law: string
  ref: string
}

/** Banks are closed on 24 and 31 December; only the nationwide holidays count for the health funds. */
const bankDay = (day: IsoDate) => weekday(day) < 6 && !/-12-(24|31)$/.test(day) && !holidays(yearOf(day), 'NI').some((h) => h.date === day && !/-10-31$/.test(day))
/** § 23 Abs. 1 SGB IV: third last bank day of the month. */
export function socialSecurityDue(month: string): IsoDate {
  let day = endOfMonth(`${month}-01`)
  for (let n = 0; ; day = addDays(day, -1)) if (bankDay(day) && ++n === 3) return day
}
/** § 28f Abs. 3 SGB IV: there two working days before, at the start of the day; so it goes out on the working day before that. */
export function contributionNoticeDue(month: string): { due: IsoDate; arrives: IsoDate } {
  const back = (from: IsoDate, days: number) => {
    let day = from
    for (let n = 0; n < days; ) if (bankDay((day = addDays(day, -1)))) n++
    return day
  }
  const arrives = back(socialSecurityDue(month), 2)
  return { arrives, due: back(arrives, 1) }
}

const periods = (year: number, rhythm: Rhythm): Period[] => {
  const count = { month: 12, quarter: 4, year: 1 }[rhythm]
  return [year - 1, year].flatMap((y) => Array.from({ length: count }, (_, i) => ({ year: y, rhythm, number: i + 1 })))
}
const code = (p: Period) => (p.rhythm === 'month' ? `${p.year}-${pad(p.number!)}` : p.rhythm === 'quarter' ? `${p.year}-Q${p.number}` : String(p.year))
const label = (p: Period) => (p.rhythm === 'month' ? formatMonth(code(p)) : p.rhythm === 'quarter' ? `${p.number}. Quartal ${p.year}` : String(p.year))

/** Everything the law asks of a client that falls due in one calendar year. */
export function planYear(c: PlanClient, year: number, o: PlanOptions, yearEnds: IsoDate[]): PlannedDeadline[] {
  const place: Place = { state: c.state as State, local: o.local }
  const list: PlannedDeadline[] = []
  const add = (kind: PlannedDeadline['kind'], title: string, d: { statutory: IsoDate; due: IsoDate; law: string }, ref: string) => {
    if (yearOf(d.statutory) === year) list.push({ kind, title, due: d.due, law: d.law, ref })
  }
  const extension = Boolean(c.vatExtension)
  if (c.vatMethod !== 'none' && (c.vatPeriod === 'month' || c.vatPeriod === 'quarter')) {
    for (const p of periods(year, c.vatPeriod)) add('ustva', `Umsatzsteuer-Voranmeldung ${label(p)}`, vatReturn(p, place, extension), `ustva:${c.id}:${code(p)}`)
    if (extension && c.vatPeriod === 'month') add('ustva', `Sondervorauszahlung ${year}`, vatSpecialPrepayment(year, 0, place), `ustsva:${c.id}:${year}`)
  }
  if (o.ecSales !== 'none') for (const p of periods(year, o.ecSales)) add('zm', `Zusammenfassende Meldung ${label(p)}`, ecSalesList(p, place), `zm:${c.id}:${code(p)}`)
  if (o.wageTax !== 'none') {
    for (const p of periods(year, o.wageTax)) add('lsta', `Lohnsteuer-Anmeldung ${label(p)}`, wageTaxReturn(p, place), `lsta:${c.id}:${code(p)}`)
    for (let m = 1; m <= 12; m++) {
      const month = `${year}-${pad(m)}`
      const { due, arrives } = contributionNoticeDue(month)
      list.push({ kind: 'sv', title: `Beitragsnachweis ${formatMonth(month)} (liegt am ${formatDate(arrives)} vor)`, due, law: '§ 28f Abs. 3 SGB IV', ref: `sv:${c.id}:${month}` })
    }
  }
  const names = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer' } as const
  for (const tax of ['est', 'kst', 'gewst'] as const) {
    if (!{ est: o.incomeTax, kst: o.corporateTax, gewst: o.tradeTax }[tax]) continue
    prepayments(tax, year, place).forEach((d, i) => add('payment', `${names[tax]}-Vorauszahlung ${i + 1}. Quartal ${year}`, d, `payment:${c.id}:${tax}:${year}-Q${i + 1}`))
  }
  for (const taxYear of [year - 1, year - 2, year - 3]) {
    const d = annualReturn(taxYear, { advised: true, farming: o.farming }, place)
    for (const type of o.returns) add('return', `${returnTypes[type]}erklärung ${taxYear}`.replace('Feststellungerklärung', 'Feststellungserklärung'), d, `return:${c.id}:${type}:${taxYear}`)
  }
  if (o.accounts !== 'none') {
    const cooperative = c.legalForm === 'eg'
    const byAct = o.accounts === 'publicity'
    for (const end of yearEnds) {
      const due = endOfMonth(addMonths(end, cooperative ? 5 : o.accounts === 'small' ? 6 : 3))
      add('accounts', `Jahresabschluss zum ${formatDate(end)} aufstellen`, { statutory: due, due, law: cooperative ? '§ 336 Abs. 1 HGB' : byAct ? '§ 5 Abs. 1 PublG' : '§ 264 Abs. 1 HGB' }, `accounts:${c.id}:${yearOf(end)}`)
      add('publication', `Offenlegung zum ${formatDate(end)}`, { ...publication(end), ...(cooperative ? { law: '§ 339 Abs. 1 HGB' } : byAct ? { law: '§ 9 Abs. 1 PublG, § 325 Abs. 1a HGB' } : {}) }, `publication:${c.id}:${yearOf(end)}`)
    }
  }
  return list.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title, 'de'))
}

/** Year ends that matter in a calendar year when the client has no earlier fiscal years on file. */
export const calendarYearEnds = (year: number): IsoDate[] => [makeDate(year - 1, 12, 31)]
