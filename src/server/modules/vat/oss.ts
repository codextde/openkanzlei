import { addDays, addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type OssCorrection, ossCorrections, ossCountry, ossCsv, type OssLine, ossLines, type OssSale, ossSplit, ossThreshold } from '../../../core/vat/oss.ts'
import { parsePeriod, periodAt, periodLabel, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { closeReturn } from './filed.ts'
import { type PeriodState, saveReturn } from './returns.ts'
import { type OssPosting, ossPostings, type ReturnRow, returnsOf } from './service.ts'

export interface OssFigures {
  lines: OssLine[]
  corrections: OssCorrection[]
}
/** Last day of the month after the quarter; weekends do not move it. */
export const ossDue = (period: string): string => endOfMonth(addDays(periodRange(period).to, 1))

const isService = (db: Db, client: Client, account: string) => /Dienstleistung|Leistungen/.test(getChart(db, client).get(account)?.name ?? '')
const toSale = (db: Db, client: Client) => (p: OssPosting): OssSale => ({ country: p.country, rate: p.rate, gross: p.gross, service: isService(db, client, p.account) })

const linesOf = (db: Db, client: Client, period: string) => {
  const { from, to } = periodRange(period)
  const postings = ossPostings(db, client, from, to)
  return { postings, lines: ossLines(postings.map(toSale(db, client))) }
}

/** What was declared for a quarter: the first report, overwritten by later corrections. */
function declared(rows: ReturnRow<OssFigures>[], period: string): OssLine[] | null {
  const first = rows.find((r) => r.status === 'filed' && r.period === period)
  if (!first) return null
  const lines = first.figures.lines.map((l) => ({ ...l }))
  for (const row of rows.filter((r) => r.status === 'filed')) {
    for (const c of row.figures.corrections.filter((x) => x.period === period)) {
      const others = lines.filter((l) => l.country !== c.country)
      lines.splice(0, lines.length, ...others, { country: c.country, rate: 0, service: false, net: 0, tax: c.after })
    }
  }
  return lines
}

export interface OssQuarter {
  period: string
  label: string
  due: string
  state: PeriodState
  lines: (OssLine & { name: string })[]
  net: number
  tax: number
  corrections: (OssCorrection & { name: string })[]
  /** Bookings without country or rate. */
  problems: { entryId: number; date: string; doc1: string | null; text: string | null; gross: number; country: string | null; rate: number | null }[]
  filed: { at: string | null; reference: string | null } | null
  year: { net: number; before: number; threshold: number }
}

const named = <T extends { country: string }>(row: T) => ({ ...row, name: ossCountry(row.country)?.name ?? row.country })
const yearNet = (db: Db, client: Client, year: number) => sum(ossPostings(db, client, `${year}-01-01`, `${year}-12-31`).map((p) => ossSplit(p.gross, p.rate ?? 0).net))

export function ossQuarter(db: Db, client: Client, period: string): OssQuarter {
  const { year } = parsePeriod(period)
  const { postings, lines } = linesOf(db, client, period)
  const rows = returnsOf<OssFigures>(db, client.id, 'oss', '%')
  const filed = rows.findLast((r) => r.status === 'filed' && r.period === period)
  // Corrections are possible for three years and go into the return of the current quarter.
  const earlier = [...new Set(rows.filter((r) => r.status === 'filed' && r.period < period && r.period >= `${year - 3}-Q1`).map((r) => r.period))]
  const corrections = filed ? filed.figures.corrections : earlier.flatMap((p) => ossCorrections(p, declared(rows, p)!, linesOf(db, client, p).lines))
  const ended = periodRange(period).to < today()
  const problems = postings.filter((p) => !p.country || !ossCountry(p.country) || !p.rate).map(({ entryId, date, doc1, text, gross, country, rate }) => ({ entryId, date, doc1, text, gross, country, rate }))
  const changed = filed && ossCorrections(period, declared(rows, period)!, lines).length > 0
  return {
    period, label: periodLabel(period), due: ossDue(period), lines: lines.map(named), corrections: corrections.map(named), problems,
    state: filed ? (changed ? 'changed' : 'filed') : postings.length === 0 && corrections.length === 0 ? 'none' : ended ? 'ready' : 'open',
    net: sum(lines.map((l) => l.net)), tax: sum(lines.map((l) => l.tax)) + sum(corrections.map((c) => c.after - c.before)),
    filed: filed ? { at: filed.filedAt, reference: filed.reference } : null, year: { net: yearNet(db, client, year), before: yearNet(db, client, year - 1), threshold: ossThreshold },
  }
}
export const ossYear = (db: Db, client: Client, year: number): OssQuarter[] => periodsOf(year, 'quarter').filter((p) => periodRange(p).from <= today()).map((p) => ossQuarter(db, client, p))

export function ossFile(db: Db, client: Client, period: string): string {
  const q = ossQuarter(db, client, period)
  if (q.problems.length) throw new AppError(`Bei ${q.problems.length} Buchungen fehlen Land oder Steuersatz. Bitte zuerst ergänzen.`)
  if (q.lines.some((l) => l.net < 0)) throw new AppError('Für ein Land ist die Summe negativ. Rückgaben aus früheren Quartalen gehören dort als Korrektur gebucht.')
  if (q.lines.length === 0 && q.corrections.length === 0) throw new AppError('In diesem Quartal gibt es nichts zu melden. Im Portal ist trotzdem eine Nullmeldung nötig.')
  return ossCsv(q.lines, q.corrections)
}

const foreignTax = { skr03: { goods: '1767', services: '1728' }, skr04: { goods: '3817', services: '3798' } } as const

/** Takes the foreign tax out of the revenue accounts; a second run only books the difference. */
export function bookOssTax(db: Db, client: Client, period: string, userId: number | null): number[] {
  const chart = getChart(db, client)
  const { from, to } = periodRange(period)
  const byAccount = new Map<string, number>()
  for (const p of ossPostings(db, client, from, to)) byAccount.set(p.account, (byAccount.get(p.account) ?? 0) + ossSplit(p.gross, p.rate ?? 0).tax)
  const inputs = [...byAccount].flatMap(([account, tax]) => {
    const origin = `oss:${period}:${account}`
    const done = db.value<number>("SELECT SUM(CASE side WHEN 'S' THEN amount ELSE -amount END) FROM entries WHERE clientId = ? AND origin = ?", [client.id, origin]) ?? 0
    const rest = tax - done
    if (rest === 0) return []
    const contra = chart.std(foreignTax[chart.name][isService(db, client, account) ? 'services' : 'goods'])
    return [{ date: to < today() ? to : today(), amount: Math.abs(rest), side: rest > 0 ? ('S' as const) : ('H' as const), account, contra, taxKey: '40', text: `OSS-Steuer ${periodLabel(period)}`, doc1: `OSS ${period}`, origin }]
  })
  return inputs.length ? post(db, client.id, inputs, { userId, origin: 'vat' }) : []
}

/** The report was uploaded in the portal of the BZSt. */
export function ossFiled(db: Db, client: Client, period: string, input: { date: string; reference: string | null }, userId: number | null): void {
  const q = ossQuarter(db, client, period)
  if (q.filed) throw new AppError('Dieses Quartal ist schon abgegeben. Änderungen kommen in die Meldung des laufenden Quartals.')
  if (q.problems.length) throw new AppError(`Bei ${q.problems.length} Buchungen fehlen Land oder Steuersatz. Bitte zuerst ergänzen.`)
  if (periodRange(period).to >= today()) throw new AppError('Dieses Quartal ist noch nicht vorbei.')
  const strip = <T extends { name: string }>({ name: _, ...rest }: T) => rest
  const id = saveReturn(db, client, 'oss', period, { figures: { lines: q.lines.map(strip), corrections: q.corrections.map(strip) }, payable: q.tax, corrected: false }, userId)
  bookOssTax(db, client, period, userId)
  closeReturn(db, client, returnsOf<OssFigures>(db, client.id, 'oss', period).find((r) => r.id === id)!, { filedAt: input.date, reference: input.reference, note: null }, userId)
}

export const ossDeadlinePeriods = (db: Db, client: Client): string[] => {
  const current = periodAt(today(), 'quarter')
  const last = periodAt(addMonths(periodRange(current).from, -1), 'quarter')
  return [last, current].filter((p) => ossPostings(db, client, periodRange(p).from, periodRange(p).to).length > 0)
}
