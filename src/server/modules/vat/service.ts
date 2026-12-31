import { today } from '../../../core/dates.ts'
import { standardNr } from '../../../core/ledger/types.ts'
import type { State } from '../../../core/tax/est.ts'
import { vatReturn } from '../../../core/tax/deadlines.ts'
import { isOssCode, type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { sum } from '../../../core/money.ts'
import { taxedTrips } from '../../../core/vat/margin.ts'
import { computeVat, contributions, type VatFigures, vatForm, type VatSum } from '../../../core/vat/form.ts'
import { type OssScheme, ossSchemes, type OssSpan, ossWaiver } from '../../../core/vat/oss.ts'
import { parsePeriod, periodLabel, periodRange, periodsOf, type Rhythm } from '../../../core/vat/periods.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, type Ctx } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { inGermanReturn, ossPostings, takenTwice } from './ossSales.ts'

/** VAT options of a client. */
export interface VatSettings {
  /** The tax office collects with a mandate, or we pay. */
  pay: 'mandate' | 'transfer'
  /** Rhythm that applied up to a year: { "2026": "month" }; later years follow the master data. */
  until: Record<string, Rhythm>
  zm: 'month' | 'quarter'
  /** Services only in the report of the last month of a quarter (§ 18a Abs. 3 UStG). */
  zmServicesLast: boolean
  /** Deductible share of the input tax waiting to be split, per year in percent. */
  share: Record<string, number>
  /** How often the customers' VAT numbers are confirmed; firm: as set for the whole firm. */
  idCheck: 'firm' | CheckRhythm
  /** Registrations for the schemes of the One-Stop-Shop that want a return in every period. */
  oss?: Partial<Record<OssScheme, OssRegistration>>
  /** Somebody has said that the client is not registered for the EU scheme; without it the program asks. */
  noOss?: boolean
}
export interface OssRegistration {
  /** IOSS number or the number of the non-EU scheme; empty for the EU scheme, which goes by the VAT number. */
  number: string
  from: string
  until: string | null
  /** Representative in the EU with its number (§ 18k Abs. 1 UStG). */
  intermediary: string | null
}
export type CheckRhythm = 'off' | 'month' | 'quarter' | 'year'
export const vatSettings = (client: Client): VatSettings =>
  clientSetting<VatSettings>(client, 'vat', { pay: 'transfer', until: {}, zm: client.vatPeriod === 'month' ? 'month' : 'quarter', zmServicesLast: false, share: {}, idCheck: 'firm' })

/** How often the client files in a year; null when no advance returns are due. */
export function vatRhythmOf(client: Client, year: number): 'month' | 'quarter' | null {
  const past = Object.entries(vatSettings(client).until).filter(([y]) => Number(y) >= year).sort(([a], [b]) => Number(a) - Number(b))[0]
  const rhythm = past?.[1] ?? client.vatPeriod
  return rhythm === 'month' || rhythm === 'quarter' ? rhythm : null
}

export const vatDue = (client: Client, period: string): string => vatReturn(parsePeriod(period), client.state as State, Boolean(client.vatExtension)).due

/** Accounts where the balance with the tax office is kept; moving tax there is no turnover. */
const settlement = {
  skr03: { prepaid: '1780', special: '1781', owed: '1797', others: ['1789', '1790', '1791', '1545', '1546'] },
  skr04: { prepaid: '3820', special: '3830', owed: '3860', others: ['3840', '3841', '3845', '1420', '1421', '1422', '1425'] },
} as const
export function settlementAccounts(chart: Chart) {
  const s = settlement[chart.name]
  return { prepaid: chart.std(s.prepaid), special: chart.std(s.special), owed: chart.std(s.owed), all: [s.prepaid, s.special, s.owed, ...s.others].map(chart.std) }
}

/** Rate that belongs to an output tax account. */
const accountRates = new Map(Object.values(vatRules).flatMap((r) => (r.taxOut ? [[r.taxOut.skr03, r.rate] as const, [r.taxOut.skr04, r.rate] as const] : [])))
const quote = (list: string[]) => list.map((n) => `'${n.replace(/\D/g, '')}'`).join(',')

/** Tax accounts with a field of the return, for postings without a tax code. */
function directAccounts(chart: Chart): Map<string, { kz: string; rate?: number }> {
  return new Map(chart.all().flatMap((a) => (a.ustva && a.ustva !== '39' && (a.kind === 'tax_in' || a.kind === 'tax_out') ? [[a.nr, { kz: a.ustva, rate: accountRates.get(standardNr(a)) }] as const] : [])))
}

/** Turnover accounts of a small business, where no tax code is booked (§ 19 UStG). */
const turnoverAccounts = (chart: Chart): string[] => chart.all().filter((a) => a.kind === 'revenue' && standardNr(a).startsWith(chart.name === 'skr03' ? '8' : '4')).map((a) => a.nr)

export interface VatRow extends VatSum {
  month: string
  account: string
  name: string
  /** Bad debts: also reported in Kz 50. */
  badDebt: boolean
  /** Tax out of a margin: § 25a UStG or, for trips, § 25 UStG. */
  scheme: 'goods' | 'travel' | null
  /** One-Stop-Shop: foreign tax that version 0.4.0 took off once more. */
  twice?: number
}
interface RawRow {
  scheme: 'travel' | null
  month: string
  account: string
  code: VatCode | null
  role: VatSum['role']
  base: number
  tax: number
}

/** Books that go into the return of somebody else, because one entrepreneur has one return (§ 2 Abs. 1 Satz 2 UStG). */
export interface JoinedBooks {
  client: Client
  /** Origin of entries that only repeat what the other books hold already. */
  repeats: string
}
interface VatJoin {
  books(db: Db, client: Client): JoinedBooks[]
  /** Who files for these books; null: they file themselves. */
  filer(db: Db, client: Client): Client | null
}
let join: VatJoin = { books: () => [], filer: () => null }
export const onJoinedVat = (rule: VatJoin): void => void (join = rule)
export const vatFiler = (db: Db, client: Client): Client | null => join.filer(db, client)
export const joinedVat = (db: Db, client: Client): JoinedBooks[] => join.books(db, client)
export function requireOwnReturn(db: Db, client: Client): void {
  const filer = join.filer(db, client)
  if (filer) throw new AppError(`Die Umsatzsteuer von ${client.name} steht in der Erklärung der Gemeinde.`)
}
/** Joined books belong to a client of its own, so whoever files for them sees their sums, and more only with the rights there. */
export type Sees = (clientId: number) => boolean
export const seesBooks = (c: Pick<Ctx, 'can'>): Sees => (id) => c.can('rewe:read', id) && c.can('steuern:read', id)
export const unseen = (count: number): string => (count === 1 ? 'ein Betrieb ohne Zugriff' : `${count} Betriebe ohne Zugriff`)
export function joinedNames(db: Db, client: Client, sees: Sees): string[] {
  const all = join.books(db, client).map((b) => b.client)
  const names = all.filter((b) => sees(b.id)).map((b) => b.name)
  return names.length < all.length ? [...names, unseen(all.length - names.length)] : names
}
/** The books of a client and those that join its return. */
const allBooks = (db: Db, client: Client): { client: Client; repeats: string | null }[] => [{ client, repeats: null }, ...join.books(db, client)]
const newOnly = '($repeats IS NULL OR e.origin IS NULL OR e.origin NOT LIKE $repeats)'
/** Foreign tax that leaves the revenue, or comes back with a cancellation, is no turnover. */
const noForeignTax = "COALESCE((SELECT o.origin FROM entries o WHERE o.id = e.reversalOf), e.origin, '') NOT LIKE 'oss:%'"

const scope = `p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb')`
const inYears = `p.fiscalYearId IN (SELECT id FROM fiscalYears WHERE clientId = $clientId AND start <= $to AND "end" >= $from)`

/** Corrections after § 15a UStG up to 6,000 euros only belong into the annual return (§ 44 Abs. 3 UStDV). */
export const annualOnly = 'vat:15a:annual:'

/** VAT of a span from the ledger, per month, account and code. */
export const vatRows = (db: Db, client: Client, from: string, to: string, annual = false): VatRow[] => allBooks(db, client).flatMap((b) => rowsOf(db, b.client, from, to, annual, b.repeats))
function rowsOf(db: Db, client: Client, from: string, to: string, annual: boolean, repeats: string | null): VatRow[] {
  const chart = getChart(db, client)
  const direct = directAccounts(chart)
  const params = { clientId: client.id, from, to, repeats }
  const group = 'GROUP BY month, p.account, p.vatCode, p.vatRole, scheme'
  const select = `SELECT substr(p.date, 1, 7) AS month, CASE WHEN e.origin GLOB '${taxedTrips}' THEN 'travel' END AS scheme, p.account, p.vatCode AS code, p.vatRole AS role, SUM(p.vatBase) AS base, SUM(p.credit - p.debit) AS tax FROM postings p JOIN entries e ON e.id = p.entryId`
  const settled = quote(settlementAccounts(chart).all)
  const rows = [
    ...db.all<RawRow>(`${select} WHERE ${scope} AND p.vatCode IS NOT NULL AND p.vatRole <> 'pending' AND ${newOnly} ${group}`, params),
    ...db.all<RawRow>(
      `${select} WHERE ${scope} AND ${inYears} AND p.vatCode IS NULL AND p.account IN (${quote([...direct.keys()])})
       AND e.account NOT IN (${settled}) AND e.contra NOT IN (${settled}) AND ($annual = 1 OR e.origin IS NULL OR e.origin NOT LIKE '${annualOnly}%') AND ${newOnly} ${group}`,
      { ...params, annual },
    ),
  ]
  const small = client.vatMethod === 'none' && repeats === null ? db.all<RawRow>(`${select} WHERE ${scope} AND ${inYears} AND p.vatCode IS NULL AND p.account IN (${quote(turnoverAccounts(chart))}) AND ${noForeignTax} AND ${newOnly} ${group}`, params) : []
  const margin = chart.std(client.chart === 'skr03' ? '8191' : '4136')
  // Sales under the One-Stop-Shop are booked with the foreign tax in the price; the return wants the net amount.
  const foreign = new Map<string, { tax: number; twice: number }>()
  if (rows.some((r) => isOssCode(r.code))) {
    for (const s of ossPostings(db, client, from, to)) {
      const key = `${s.date.slice(0, 7)}|${s.account}|${s.code}`
      const before = foreign.get(key) ?? { tax: 0, twice: 0 }
      foreign.set(key, { tax: before.tax + s.base - inGermanReturn(s), twice: before.twice + takenTwice(s) })
    }
  }
  return [
    ...rows.map((r) => {
      const account = chart.get(r.account)
      const abroad = foreign.get(`${r.month}|${r.account}|${r.code}`)
      return { ...r, base: r.base - (abroad?.tax ?? 0), twice: abroad?.twice, name: account?.name ?? r.account, badDebt: (account as { ustvaInfo?: string } | undefined)?.ustvaInfo === '50', scheme: r.scheme ?? (r.account === margin ? ('goods' as const) : null), ...(r.code ? {} : direct.get(r.account)) }
    }),
    ...small.map((r) => ({ ...r, code: 'KU' as const, role: 'base' as const, base: r.tax, tax: 0, name: chart.get(r.account)?.name ?? r.account, badDebt: false, scheme: null })),
  ]
}

export const badDebtsOf = (rows: VatRow[]): number => rows.reduce((t, r) => t - (r.badDebt ? r.base : 0), 0)

export type ReturnKind = 'ustva' | 'sva' | 'dfv' | 'zm' | 'oss' | 'ust'
export interface ReturnRow<F = Record<string, number>> {
  id: number
  clientId: number
  kind: ReturnKind
  period: string
  figures: F
  options: Record<string, unknown>
  payable: number
  corrected: boolean
  status: 'prepared' | 'filed'
  filingId: number | null
  filedAt: string | null
  reference: string | null
  entryId: number | null
  note: string | null
  createdAt: string
}
const parse = <F>(row: Record<string, unknown>): ReturnRow<F> => readRow('Umsatzsteuer-Meldung', row, () => ({ ...(row as unknown as ReturnRow<F>), figures: json<F>(row.figures, {} as F), options: json(row.options, {}), corrected: Boolean(row.corrected) }))

/** Every version of the returns of a client, oldest first. */
export const returnsOf = <F = Record<string, number>>(db: Db, clientId: number, kind: ReturnKind, periods: string): ReturnRow<F>[] =>
  db
    // A draft whose filing was thrown away in the outbox is gone as well.
    .all("SELECT * FROM vatReturns WHERE clientId = ? AND kind = ? AND period LIKE ? AND (status = 'filed' OR filingId IS NULL OR filingId IN (SELECT id FROM filings)) ORDER BY id", [clientId, kind, periods])
    .map(parse<F>)
/** The version the tax office has. */
export const filedReturn = <F = Record<string, number>>(db: Db, clientId: number, kind: ReturnKind, period: string): ReturnRow<F> | null =>
  returnsOf<F>(db, clientId, kind, period).findLast((r) => r.status === 'filed') ?? null
export const returnForFiling = (db: Db, filingId: number): ReturnRow | null => {
  const row = db.one('SELECT * FROM vatReturns WHERE filingId = ? ORDER BY id DESC LIMIT 1', [filingId])
  return row && parse(row)
}

/** Special prepayment of the year, deducted in the return of December (§ 48 Abs. 4 UStDV). */
export function specialPrepaid(db: Db, client: Client, year: number): number {
  const filed = filedReturn(db, client.id, 'sva', String(year))
  if (filed) return filed.payable
  const { special } = settlementAccounts(getChart(db, client))
  const booked = db.value<number>(`SELECT SUM(p.debit - p.credit) FROM postings p WHERE ${scope} AND p.account = $account`, { clientId: client.id, from: `${year}-01-01`, to: `${year}-12-31`, account: special }) ?? 0
  return Math.max(0, booked)
}

const sumsFor = (rows: VatRow[], period: string) => {
  const { from, to } = periodRange(period)
  return rows.filter((r) => r.month >= from.slice(0, 7) && r.month <= to.slice(0, 7))
}

/** Figures of several periods of one year with a single look into the ledger. */
export function vatFigures(db: Db, client: Client, periods: string[], inputReduction: Record<string, number> = {}): Map<string, VatFigures> {
  if (periods.length === 0) return new Map()
  const spans = periods.map(periodRange)
  const rows = vatRows(db, client, spans.map((s) => s.from).sort()[0]!, spans.map((s) => s.to).sort().at(-1)!)
  return new Map(
    periods.map((period) => {
      const own = sumsFor(rows, period)
      const year = parsePeriod(period).year
      const last = period === `${year}-12` && client.vatExtension
      const compute = (list: VatRow[]) => computeVat(year, list, { badDebts: badDebtsOf(own), prepayment: last ? specialPrepaid(db, client, year) : 0, inputReduction: inputReduction[period] })
      return [period, compute(isTwice(db, client, period, own) ? own.map(asBefore) : own)]
    }),
  )
}
const asBefore = (r: VatRow): VatRow => ({ ...r, base: r.base - (r.twice ?? 0) })
/** Whether the filed return holds Kz 45 the way version 0.4.0 worked it out, a sixth too low at 20 %. It stays like that; no tax depends on it. */
export function isTwice(db: Db, client: Client, period: string, rows = vatRows(db, client, periodRange(period).from, periodRange(period).to)): boolean {
  if (!rows.some((r) => r.twice)) return false
  const filed = filedReturn(db, client.id, 'ustva', period)?.figures['45']
  const kz45 = (list: VatRow[]) => computeVat(parsePeriod(period).year, list, { badDebts: 0 }).values['45']
  return filed !== undefined && filed !== kz45(rows) && filed === kz45(rows.map(asBefore))
}

/** The advance return of one period as the ledger stands now. */
export const vatOf = (db: Db, client: Client, period: string): VatFigures => vatFigures(db, client, [period]).get(period)!

export interface LineEntry {
  entryId: number
  date: string
  doc1: string | null
  text: string | null
  account: string
  accountName: string
  contra: string
  amount: number
  journalNo: number | null
  /** Other books than those of the return. */
  books?: { id: number; name: string }
}

/** Bookings behind a line of the return. */
export function lineEntries(db: Db, client: Client, period: string, kz: string, sees: Sees): LineEntry[] {
  const twice = kz === '45' && isTwice(db, client, period)
  const joined = join.books(db, client)
  const [open, closed] = [joined.filter((b) => sees(b.client.id)), joined.filter((b) => !sees(b.client.id))]
  const rest = sum(closed.flatMap((b) => linesOf(db, b.client, period, kz, b.repeats, twice).map((l) => l.amount)))
  return [
    ...linesOf(db, client, period, kz, null, twice),
    ...open.flatMap((b) => linesOf(db, b.client, period, kz, b.repeats, twice).map((l) => ({ ...l, books: { id: b.client.id, name: b.client.name } }))),
    ...(rest ? [{ entryId: 0, date: '', doc1: null, text: `Summe, ${unseen(closed.length)}`, account: '', accountName: '', contra: '', amount: rest, journalNo: null, books: { id: 0, name: 'Einzelne Buchungen sehen Sie nur mit Rechten beim Betrieb' } }] : []),
  ]
}
function linesOf(db: Db, client: Client, period: string, kz: string, repeats: string | null, twice: boolean): LineEntry[] {
  const { from, to } = periodRange(period)
  const chart = getChart(db, client)
  const direct = directAccounts(chart)
  const settled = quote(settlementAccounts(chart).all)
  const small = client.vatMethod === 'none' && repeats === null ? turnoverAccounts(chart) : []
  const form = vatForm(parsePeriod(period).year)
  const abroad = Map.groupBy(ossPostings(db, client, from, to), (o) => o.postingId)
  const rows = db.all<RawRow & { postingId: number; entryId: number; date: string; doc1: string | null; text: string | null; entryAccount: string; contra: string; journalNo: number | null }>(
    `SELECT p.id AS postingId, p.entryId, p.date, p.account, p.vatCode AS code, p.vatRole AS role, p.vatBase AS base, p.credit - p.debit AS tax, e.doc1, e.text, e.account AS entryAccount, e.contra, e.journalNo
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE ${scope} AND ${inYears}
       AND ((p.vatCode IS NOT NULL AND p.vatRole <> 'pending') OR (p.vatCode IS NULL AND p.account IN (${quote([...direct.keys()])}) AND e.account NOT IN (${settled}) AND e.contra NOT IN (${settled}) AND (e.origin IS NULL OR e.origin NOT LIKE '${annualOnly}%'))
         OR (p.vatCode IS NULL AND p.account IN (${quote(small)}) AND ${noForeignTax})) AND ${newOnly}
     ORDER BY p.date, p.id`,
    { clientId: client.id, from, to, repeats },
  )
  const byEntry = new Map<string, LineEntry>()
  for (const r of rows) {
    const account = chart.get(r.account)
    const isSmall = !r.code && small.includes(r.account)
    const share: VatSum = isSmall ? { code: 'KU', role: 'base', base: r.tax, tax: 0 } : { ...r, base: r.code && isOssCode(r.code) ? sum((abroad.get(r.postingId) ?? []).map((o) => inGermanReturn(o) - (twice ? takenTwice(o) : 0))) : r.base, ...(r.code ? {} : direct.get(r.account)) }
    const bad = kz === '50' && (account as { ustvaInfo?: string } | undefined)?.ustvaInfo === '50' ? -r.base : 0
    const amount = kz === '50' ? bad : contributions(form, share).filter((c) => c.kz === kz).reduce((t, c) => t + c.amount, 0)
    if (amount === 0) continue
    const key = `${r.entryId}|${r.account}`
    const line = byEntry.get(key) ?? { entryId: r.entryId, date: r.date, doc1: r.doc1, text: r.text, account: r.account, accountName: account?.name ?? '', contra: r.entryAccount === r.account ? r.contra : r.entryAccount, amount: 0, journalNo: r.journalNo }
    line.amount += amount
    byEntry.set(key, line)
  }
  return [...byEntry.values()]
}

/** Periods of a year that have started. */
export function startedPeriods(client: Client, year: number): string[] {
  const rhythm = vatRhythmOf(client, year)
  return rhythm ? periodsOf(year, rhythm).filter((p) => periodRange(p).from <= today()) : []
}

export const ossTitle = (scheme: OssScheme, period: string): string => `${ossSchemes[scheme].title} ${periodLabel(period)}`
export const returnTitle = (kind: ReturnKind, period: string): string =>
  ({ ustva: 'Umsatzsteuer-Voranmeldung', sva: 'Sondervorauszahlung', dfv: 'Dauerfristverlängerung', zm: 'Zusammenfassende Meldung', oss: 'One-Stop-Shop', ust: 'Umsatzsteuererklärung' })[kind] + ` ${periodLabel(period)}`

/** Entries of a period that are not locked yet. */
export const openEntries = (db: Db, clientId: number, from: string, to: string): number =>
  db.value<number>("SELECT COUNT(*) FROM entries WHERE clientId = ? AND date BETWEEN ? AND ? AND journalNo IS NULL AND origin IS NOT 'vat'", [clientId, from, to]) ?? 0

/** First month with bookings, so that lists do not start before the client did. */
export const firstMonth = (db: Db, clientId: number): string | null => db.value<string>("SELECT substr(MIN(date), 1, 7) FROM entries WHERE clientId = ? AND phase <> 'open'", [clientId])

/** Periods with a filed return under a scheme of the One-Stop-Shop, oldest first. */
export const ossFiledPeriods = (db: Db, clientId: number, scheme: OssScheme): string[] =>
  db.all<{ period: string }>("SELECT DISTINCT period FROM vatReturns WHERE clientId = ? AND kind = 'oss' AND status = 'filed' AND CASE WHEN period NOT LIKE '%-Q%' THEN 'import' ELSE COALESCE(options ->> '$.scheme', 'eu') END = ? ORDER BY period", [clientId, scheme]).map((r) => r.period)
/** Days of the registration for the EU scheme: as entered, otherwise since the first return that was filed. */
export function euRegistration(db: Db, client: Client): OssSpan | null {
  const entered = vatSettings(client).oss?.eu
  if (entered) return { from: entered.from, until: entered.until }
  const [first] = ossFiledPeriods(db, client.id, 'eu')
  return first ? { from: periodRange(first).from, until: null } : null
}
/** Kleinunternehmer in Germany: no VAT set up, or the invoices say so. */
export const isSmall = (client: Client): boolean => (client.vatMethod === 'none' && client.country === 'DE') || clientSetting<{ smallBusiness: boolean }>(client, 'invoicing', { smallBusiness: false }).smallBusiness
/** When consumers in other EU countries pay the tax of their country, whatever was sold (§ 3f Satz 4 UStG). */
export const thresholdWaiver = (db: Db, client: Client): OssSpan | null => ossWaiver(euRegistration(db, client))
