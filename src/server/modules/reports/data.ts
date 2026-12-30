import { addDays, addMonths, endOfMonth, isDate } from '../../../core/dates.ts'
import type { Book } from '../../../core/ledger/types.ts'
import type { AccountBalance, LegalGroup, ReportAccount } from '../../../core/reports/statements.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, corporations, partnerships } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'

export type ReportBook = Exclude<Book, 'all'>

export const legalGroup = (client: Pick<Client, 'legalForm'>): LegalGroup => (corporations.includes(client.legalForm) ? 'kapges' : partnerships.includes(client.legalForm) ? 'persges' : 'einzel')

export const previousYear = (db: Db, fy: FiscalYear): FiscalYear | null => fiscalYearAt(db, fy.clientId, addDays(fy.start, -1))

export function monthsOf(fy: FiscalYear): string[] {
  const months: string[] = []
  for (let day = `${fy.start.slice(0, 7)}-01`; day <= fy.end; day = addMonths(day, 1)) months.push(day.slice(0, 7))
  return months
}

/** The same day a year earlier; the end of a month stays the end of a month. */
export const yearBefore = (day: string): string => (day === endOfMonth(day) ? endOfMonth(addMonths(`${day.slice(0, 7)}-01`, -12)) : addMonths(day, -12))

export function checkDay(fy: FiscalYear, day: string): string {
  if (!isDate(day) || day < fy.start || day > fy.end) throw new AppError(`Der Stichtag liegt nicht im Wirtschaftsjahr ${fy.name}.`, 'to')
  return day
}

export const accountOf = (chart: Chart, nr: string): ReportAccount => chart.get(nr) ?? { nr, name: 'Konto fehlt im Kontenplan', kind: 'stat' }

export type Opening = 'booked' | 'carried' | 'none'

const hasOpening = (db: Db, fy: FiscalYear) => db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [fy.clientId, fy.id]) !== null

/**
 * Opening balances that still have to be booked: the closing balances of the year before, with the result and
 * the private accounts added to the capital. Lets a new year show a balance sheet from the first day.
 */
function carriedOver(db: Db, client: Client, fy: FiscalYear, book: ReportBook): Map<string, number> | null {
  const before = previousYear(db, fy)
  if (!before || hasOpening(db, fy)) return null
  const chart = getChart(db, client)
  const last = yearEnd(db, client, before, book)
  if (last.size === 0) return null
  const profits = chart.std(client.chart === 'skr03' ? '0860' : '2970')
  const capital = legalGroup(client) === 'kapges' ? profits : chart.std(client.chart === 'skr03' ? '0880' : '2010')
  const rest = chart.std('9000')
  const result = new Map<string, number>()
  for (const [nr, amount] of last) {
    const { hgb = '', eur = '' } = accountOf(chart, nr)
    const target = hgb.startsWith('guv.verwendung') ? profits : hgb.startsWith('guv.') || eur.startsWith('priv.') ? capital : hgb ? nr : rest
    result.set(target, (result.get(target) ?? 0) + amount)
  }
  return result
}

function yearEnd(db: Db, client: Client, fy: FiscalYear, book: ReportBook): Map<string, number> {
  const result = carriedOver(db, client, fy, book) ?? new Map<string, number>()
  for (const [nr, b] of balances(db, client.id, fy, { book })) result.set(nr, (result.get(nr) ?? 0) + b.balance)
  return result
}

/** Balances of all accounts on a day, with the opening balances of the year (booked or taken from last year). */
export function balancesAt(db: Db, client: Client, fy: FiscalYear, to: string, book: ReportBook = 'hgb'): { list: AccountBalance[]; opening: Map<string, number>; state: Opening } {
  const chart = getChart(db, client)
  const carried = carriedOver(db, client, fy, book)
  const own = balances(db, client.id, fy, { to, book })
  const opening = carried ?? new Map([...own.values()].filter((b) => b.opening !== 0).map((b) => [b.account, b.opening]))
  const total = new Map(carried ?? [])
  for (const [nr, b] of own) total.set(nr, (total.get(nr) ?? 0) + b.balance)
  return {
    list: [...total].filter(([, amount]) => amount !== 0).map(([nr, amount]) => ({ account: accountOf(chart, nr), amount })),
    opening,
    state: carried ? 'carried' : opening.size ? 'booked' : 'none',
  }
}

export const clientOf = (db: Db, clientId: number): Client => getClient(db, clientId)
