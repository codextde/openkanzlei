import { addDays, addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type OssCorrection, ossCorrections, ossCountry, ossCsv, type OssLine, ossLines, type OssScheme, ossSchemes, type OssSpan, ossSplit, ossThreshold, thresholdLaw } from '../../../core/vat/oss.ts'
import { parsePeriod, periodAt, periodLabel, periodRange, periodsOf, previousPeriod } from '../../../core/vat/periods.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { closeReturn } from './filed.ts'
import { type PeriodState, saveReturn } from './returns.ts'
import { foreignTax, ossDownPayments, type OssPosting, ossPostings, ossReceived, taxInside } from './ossSales.ts'
import { euRegistration, type ReturnRow, returnsOf, thresholdWaiver, vatSettings } from './service.ts'

export interface OssFigures {
  lines: OssLine[]
  corrections: OssCorrection[]
}
/** Last day of the month after the period; weekends do not move it. */
export const ossDue = (period: string): string => endOfMonth(addDays(periodRange(period).to, 1))

/** The schemes with quarters share them, so the return says which one it is. */
export const ossRef = (scheme: OssScheme, period: string): string => (scheme === 'nonEu' ? `n-${period}` : period)
const schemeOf = (row: Pick<ReturnRow, 'period' | 'options'>): OssScheme => (parsePeriod(row.period).rhythm === 'month' ? 'import' : row.options.scheme === 'nonEu' ? 'nonEu' : 'eu')

const isService = (chart: Chart, scheme: OssScheme, account: string) => scheme === 'nonEu' || (scheme === 'eu' && /Dienstleistung|Leistungen/.test(chart.get(account)?.name ?? ''))

/** Everything a client sold under a scheme and reported, from the oldest period that can still be corrected. */
interface OssBook {
  /** Ist-Versteuerung: the tax of an invoice is booked with the invoice, long before it is reported. */
  onReceipt: boolean
  scheme: OssScheme
  chart: Chart
  sales: OssPosting[]
  returns: ReturnRow<OssFigures>[]
  registration: OssSpan | null
}
function openBook(db: Db, client: Client, scheme: OssScheme, year: number): OssBook {
  const { code } = ossSchemes[scheme]
  return {
    scheme, chart: getChart(db, client), onReceipt: client.vatMethod === 'ist', sales: ossReceived(db, client, ossDownPayments(db, ossPostings(db, client, `${year - 4}-01-01`, '9999-12-31').filter((p) => p.code === code))),
    returns: returnsOf<OssFigures>(db, client.id, 'oss', '%').filter((r) => schemeOf(r) === scheme), registration: scheme === 'eu' ? euRegistration(db, client) : (vatSettings(client).oss?.[scheme] ?? null),
  }
}
const salesIn = (b: OssBook, period: string): OssPosting[] => {
  const { from, to } = periodRange(period)
  return b.sales.filter((p) => p.day >= from && p.day <= to)
}
const linesIn = (b: OssBook, period: string) => ossLines(salesIn(b, period).map((p) => ({ country: p.country, rate: p.rate, gross: p.gross, service: isService(b.chart, b.scheme, p.revenue) })), b.scheme)

/** What was declared for a period: the first report, overwritten by later corrections. */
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

export interface OssPeriod {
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
  /** Goods or money back without the day of the sale: they lower this period, though they may belong to one before. */
  undated: OssPeriod['problems']
  filed: { at: string | null; reference: string | null } | null
}

const named = <T extends { country: string }>(row: T) => ({ ...row, name: ossCountry(row.country)?.name ?? row.country })

function periodOf(b: OssBook, period: string): OssPeriod {
  const sales = salesIn(b, period)
  const lines = linesIn(b, period)
  const filed = b.returns.findLast((r) => r.status === 'filed' && r.period === period)
  const { from, to } = periodRange(period)
  // Corrections are possible within three years after the first return was due and go into the return of a later period.
  const earlier = [...new Set(b.returns.filter((r) => r.status === 'filed' && r.period < period && addMonths(ossDue(r.period), 36) > to).map((r) => r.period))].sort()
  const corrections = filed ? filed.figures.corrections : earlier.flatMap((p) => ossCorrections(p, declared(b.returns, p)!, linesIn(b, p)))
  const brief = ({ entryId, date, doc1, text, gross, country, rate }: OssPosting) => ({ entryId, date, doc1, text, gross, country, rate })
  const problems = sales.filter((p) => !p.country || !ossCountry(p.country) || !p.rate).map(brief)
  const changed = filed && ossCorrections(period, declared(b.returns, period)!, lines).length > 0
  const registered = b.registration !== null && to >= b.registration.from && (!b.registration.until || from <= b.registration.until)
  return {
    period, label: periodLabel(period), due: ossDue(period), lines: lines.map(named), corrections: corrections.map(named), problems, undated: filed ? [] : sales.filter((p) => p.undated && !p.undone).map(brief),
    // Whoever is registered also reports a period without sales (§ 18i Abs. 3, § 18j Abs. 4, § 18k Abs. 4 UStG).
    state: filed ? (changed ? 'changed' : 'filed') : !registered && sales.length === 0 && corrections.length === 0 ? 'none' : to < today() ? 'ready' : 'open',
    net: sum(lines.map((l) => l.net)), tax: sum(lines.map((l) => l.tax)) + sum(corrections.map((c) => c.after - c.before)),
    filed: filed ? { at: filed.filedAt, reference: filed.reference } : null,
  }
}

export const ossPeriod = (db: Db, client: Client, scheme: OssScheme, period: string): OssPeriod => {
  const { year, rhythm } = parsePeriod(period)
  if (rhythm !== ossSchemes[scheme].rhythm) throw new AppError(scheme === 'import' ? 'Der One-Stop-Shop für Einfuhren kennt nur Monate.' : 'Hier gibt es nur Quartale.')
  return periodOf(openBook(db, client, scheme, year), period)
}
export function ossYear(db: Db, client: Client, scheme: OssScheme, year: number): OssPeriod[] {
  const book = openBook(db, client, scheme, year)
  return periodsOf(year, ossSchemes[scheme].rhythm).filter((p) => periodRange(p).from <= today()).map((p) => periodOf(book, p))
}
/** Net sales under the EU scheme against the threshold of 10,000 euros. `waiver`: days of the year on which it does not count, because the client is registered. */
export function ossSmall(db: Db, client: Client, year: number): { net: number; before: number; threshold: number; law: string; waiver: OssSpan | null } {
  const net = (y: number) => sum(ossPostings(db, client, `${y}-01-01`, `${y}-12-31`).filter((p) => p.code === 'OSS').map((p) => ossSplit(p.gross, p.rate ?? 0).net))
  const waiver = thresholdWaiver(db, client)
  const counts = waiver && waiver.from <= `${year}-12-31` && (!waiver.until || waiver.until >= `${year}-01-01`)
  return { net: net(year), before: net(year - 1), threshold: ossThreshold, law: thresholdLaw(`${year}-01-01`), waiver: counts ? waiver : null }
}

const span = { eu: 'Quartal', import: 'Monat', nonEu: 'Quartal' } as const
const gaps = (q: OssPeriod) => {
  if (q.problems.length) throw new AppError(`Bei ${q.problems.length === 1 ? 'einer Buchung' : `${q.problems.length} Buchungen`} fehlen Land oder Steuersatz. Bitte zuerst ergänzen.`)
}

export function ossFile(db: Db, client: Client, scheme: OssScheme, period: string): string {
  const q = ossPeriod(db, client, scheme, period)
  gaps(q)
  if (q.lines.some((l) => l.net < 0)) throw new AppError('Für ein Land ist die Summe negativ. Rückgaben aus früheren Quartalen gehören dort als Korrektur gebucht.')
  if (q.lines.length === 0 && q.corrections.length === 0) throw new AppError(`In diesem ${span[scheme]} gibt es nichts zu melden. Im Portal ist trotzdem eine Nullmeldung nötig.`)
  return ossCsv(q.lines, q.corrections, scheme)
}

/** Moves foreign tax from the revenue account to the tax account of the scheme. `early`: with the invoice, before the money has made it due. */
export const ossTaxEntry = (chart: Chart, scheme: OssScheme, o: { period: string; date: string; account: string; revenue?: string; tax: number; early?: boolean; doc1?: string; documentId?: number | null }): EntryInput => ({
  date: o.date, amount: Math.abs(o.tax), side: o.tax > 0 ? 'S' : 'H', account: o.account, contra: chart.std(foreignTax[chart.name][isService(chart, scheme, o.revenue ?? o.account) ? 'services' : 'goods']),
  taxKey: '40', text: `OSS-Steuer ${periodLabel(o.period)}`, doc1: o.doc1 ?? `OSS ${o.period}`, documentId: o.documentId, origin: `oss:${ossRef(scheme, o.period)}:${o.account}${o.early ? ':early' : ''}`,
})

const movedTax = (db: Db, clientId: number, account: string, origin: string, days = { from: '0000-01-01', to: '9999-12-31' }): number =>
  db.value<number>(
    `SELECT SUM(p.debit - p.credit) FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN entries o ON o.id = e.reversalOf
     WHERE p.clientId = ? AND p.account = ? AND p.date BETWEEN ? AND ? AND COALESCE(o.origin, e.origin) GLOB ?`,
    [clientId, account, days.from, days.to, origin],
  ) ?? 0
/** What a scheme has already taken out of a revenue account. */
export const bookedForeignTax = (db: Db, client: Client, scheme: 'import' | 'nonEu', account: string, days: { from: string; to: string }): number =>
  movedTax(db, client.id, account, `oss:${scheme === 'nonEu' ? 'n-*' : '[0-9][0-9][0-9][0-9]-[01][0-9]'}:${account}*`, days)

/** Takes the foreign tax of a period and of the ones it corrects out of the revenue accounts; a second run only books the difference. */
export function bookOssTax(db: Db, client: Client, scheme: OssScheme, period: string, userId: number | null): number[] {
  const book = openBook(db, client, scheme, parsePeriod(period).year)
  const { to } = periodRange(period)
  const date = to < today() ? to : today()
  const inputs = [period, ...new Set(periodOf(book, period).corrections.map((c) => c.period))].flatMap((p) => {
    return [...Map.groupBy(salesIn(book, p).filter((s) => !(book.onReceipt && s.invoiced)), (s) => s.account)].flatMap(([account, own]) => {
      const tax = taxInside(own) - movedTax(db, client.id, account, `oss:${ossRef(scheme, p)}:${account}`)
      return tax === 0 ? [] : [ossTaxEntry(book.chart, scheme, { period: p, date, account, revenue: own[0]!.revenue, tax })]
    })
  })
  return inputs.length ? post(db, client.id, inputs, { userId, origin: 'vat' }) : []
}

/** The report was uploaded in the portal of the BZSt. */
export function ossFiled(db: Db, client: Client, scheme: OssScheme, period: string, input: { date: string; reference: string | null }, userId: number | null): void {
  const q = ossPeriod(db, client, scheme, period)
  if (q.filed) throw new AppError(`Dieser Zeitraum ist schon abgegeben. Änderungen kommen in die Meldung des laufenden ${scheme === 'import' ? 'Monats' : 'Quartals'}.`)
  gaps(q)
  if (periodRange(period).to >= today()) throw new AppError(`Dieser Zeitraum ist noch nicht vorbei.`)
  const strip = <T extends { name: string }>({ name: _, ...rest }: T) => rest
  bookOssTax(db, client, scheme, period, userId)
  const id = saveReturn(db, client, 'oss', period, { figures: { lines: q.lines.map(strip), corrections: q.corrections.map(strip) }, options: { ...(scheme === 'nonEu' ? { scheme } : {}), right: true }, payable: q.tax, corrected: false }, userId)
  closeReturn(db, client, returnsOf<OssFigures>(db, client.id, 'oss', period).find((r) => r.id === id)!, { filedAt: input.date, reference: input.reference, note: null }, userId)
}

/** One sale that a return got wrong up to version 0.4.0. */
export interface OldSale {
  entryId: number
  period: string
  doc1: string | null
  text: string | null
  date: string
  country: string
  name: string
  reported: number
  right: number
  /** net: the net amount was taken for the price with tax. period: it belongs to `belongs`, by the delivery or the money; null: not paid yet. */
  why: 'net' | 'period'
  belongs: string | null
}
/**
 * Up to version 0.4.0 the program took the net amount of an invoice for the price with tax and reported too little, and it went by the date of
 * the invoice. Which sales of filed returns that concerns, as long as no later return has corrected them; `next` is the one that does.
 */
export function ossOld(db: Db, client: Client): { rows: OldSale[]; short: number; next: string; due: string } {
  const filed = returnsOf(db, client.id, 'oss', '%').filter((r) => r.status === 'filed' && schemeOf(r) === 'eu')
  const current = periodAt(today(), 'quarter')
  const last = filed.map((r) => r.period).sort().at(-1)
  const next = !last || last < previousPeriod(current) ? previousPeriod(current) : periodAt(addDays(periodRange(last).to, 1), 'quarter')
  if (filed.every((r) => r.options.right)) return { rows: [], short: 0, next, due: ossDue(next) }
  const book = openBook(db, client, 'eu', parsePeriod(current).year)
  const now = Map.groupBy(book.sales, (s) => s.postingId)
  const before = Map.groupBy(ossPostings(db, client, `${parsePeriod(current).year - 4}-01-01`, today()).filter((s) => s.code === 'OSS' && s.country && !s.undone), (s) => s.postingId)
  const rows = filed.filter((r) => !r.options.right).flatMap((r): OldSale[] => {
    const open = new Set(ossCorrections(r.period, declared(book.returns, r.period)!, linesIn(book, r.period)).map((c) => c.country))
    return [...before.values()].flatMap((list): OldSale[] => {
      const [s] = list as [OssPosting]
      if (!open.has(s.country!) || s.createdAt > r.createdAt) return []
      const parts = (now.get(s.postingId) ?? []).map((p) => ({ period: periodAt(p.day, 'quarter'), tax: ossSplit(p.gross, p.rate ?? 0).tax }))
      const reported = periodAt(s.base < 0 ? s.day : s.date, 'quarter') === r.period ? sum(list.map((x) => ossSplit(x.base, x.rate ?? 0).tax)) : 0
      const right = sum(parts.filter((p) => p.period === r.period).map((p) => p.tax))
      const elsewhere = parts.find((p) => p.period !== r.period)
      return reported === right ? [] : [named({ entryId: s.entryId, period: r.period, doc1: s.doc1, text: s.text, date: s.date, country: s.country!, reported, right, why: parts.length && !elsewhere && reported ? 'net' : 'period', belongs: elsewhere?.period ?? null })]
    })
  })
  return { rows, short: sum(rows.map((r) => r.right - r.reported)), next, due: ossDue(next) }
}

/** Returns of the running and the last period that are not filed yet. */
export const ossDeadlines = (db: Db, client: Client): { scheme: OssScheme; period: string }[] =>
  (Object.keys(ossSchemes) as OssScheme[]).flatMap((scheme) => {
    const current = periodAt(today(), ossSchemes[scheme].rhythm)
    const book = openBook(db, client, scheme, parsePeriod(current).year)
    return [previousPeriod(current), current].filter((p) => ['ready', 'open'].includes(periodOf(book, p).state)).map((period) => ({ scheme, period }))
  })
