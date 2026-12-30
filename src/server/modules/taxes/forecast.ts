import { addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { monthly } from '../ledger/service.ts'
import { bookFigures, fiscalYearsOf, isCorporation } from './books.ts'
import { ownProfit } from './farmBooks.ts'

export interface Forecast {
  /** Last month that is booked. */
  until: string
  months: string[]
  /** Result per month: booked, then expected. */
  booked: (Cents | null)[]
  expected: (Cents | null)[]
  lastYear: (Cents | null)[]
  soFar: Cents
  /** The rest of the year. */
  rest: Cents
  /** Result of the whole year before taxes. */
  total: Cents
  method: 'year' | 'lastYear' | 'average'
}

/** Results per month without the taxes that depend on them. */
function results(db: Db, client: Client, years: FiscalYear[]): Map<string, Cents> {
  const chart = getChart(db, client)
  const months = new Map<string, Cents>()
  for (const { account, month, amount } of years.flatMap((fy) => monthly(db, client.id, fy, { book: 'hgb' }))) {
    const hgb = chart.get(account)?.hgb
    if (!hgb?.startsWith('guv.') || hgb.startsWith('guv.verwendung') || hgb === 'guv.14') continue
    months.set(month, (months.get(month) ?? 0) - amount)
  }
  return months
}

/** The year so far, and the rest like last year or like the average month. */
export function forecast(db: Db, client: Client, year: number, wanted?: Forecast['method']): Forecast | null {
  const years = fiscalYearsOf(db, client.id, year)
  if (!years.length) return null
  const now = results(db, client, years)
  // With two fiscal years in one tax year, the month a year ago can lie in the first of them.
  const last = new Map([...results(db, client, fiscalYearsOf(db, client.id, year - 1)), ...now])
  const months: string[] = []
  for (let day = `${years[0]!.start.slice(0, 7)}-01`; day <= years.at(-1)!.end; day = addMonths(day, 1)) months.push(day.slice(0, 7))
  // A month counts as booked when it is over; the running one is only half the truth.
  const booked = months.filter((m) => now.has(m) && endOfMonth(`${m}-01`) < today())
  if (!booked.length) return null
  const until = booked.at(-1)!
  const open = months.filter((m) => m > until)
  const yearAgo = (m: string) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`
  const soFar = sum(months.filter((m) => m <= until).map((m) => now.get(m) ?? 0))
  const canCompare = open.length > 0 && open.every((m) => last.has(yearAgo(m)))
  const method = !open.length ? 'year' : wanted === 'average' || !canCompare ? 'average' : 'lastYear'
  const average = Math.round(soFar / booked.length)
  const expected = months.map((m) => (m <= until ? null : method === 'lastYear' ? last.get(yearAgo(m))! : average))
  const rest = sum(expected.map((e) => e ?? 0))
  return { until, months, booked: months.map((m) => (m <= until ? (now.get(m) ?? 0) : null)), expected, lastYear: months.map((m) => last.get(yearAgo(m)) ?? null), soFar, rest, total: soFar + rest, method }
}

/** Profit for tax at the end of the year: the forecast, with the same corrections as the books have today. */
export function forecastProfit(db: Db, client: Client, year: number, f: Forecast): Cents {
  const years = fiscalYearsOf(db, client.id, year)
  if (isCorporation(client)) return f.total
  const { result, addBacks } = bookFigures(db, client, years)
  const today = ownProfit(db, client, year, years)?.profit ?? result
  // Cash basis and refused expenses move the profit; that gap is assumed to stay.
  return f.total + (today - result - addBacks.tradeTax.amount)
}
