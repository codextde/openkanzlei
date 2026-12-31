import { today } from '../../../core/dates.ts'
import { standardNr } from '../../../core/ledger/types.ts'
import type { State } from '../../../core/tax/est.ts'
import { vatReturn } from '../../../core/tax/deadlines.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { sum } from '../../../core/money.ts'
import { computeVat, contributions, type VatFigures, vatForm, type VatSum } from '../../../core/vat/form.ts'
import { ossSplit } from '../../../core/vat/oss.ts'
import { parsePeriod, periodLabel, periodRange, periodsOf, type Rhythm } from '../../../core/vat/periods.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, type Ctx } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'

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
}
interface RawRow {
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
  const group = 'GROUP BY month, p.account, p.vatCode, p.vatRole'
  const select = 'SELECT substr(p.date, 1, 7) AS month, p.account, p.vatCode AS code, p.vatRole AS role, SUM(p.vatBase) AS base, SUM(p.credit - p.debit) AS tax FROM postings p JOIN entries e ON e.id = p.entryId'
  const settled = quote(settlementAccounts(chart).all)
  const rows = [
    ...db.all<RawRow>(`${select} WHERE ${scope} AND p.vatCode IS NOT NULL AND p.vatRole <> 'pending' AND ${newOnly} ${group}`, params),
    ...db.all<RawRow>(
      `${select} WHERE ${scope} AND ${inYears} AND p.vatCode IS NULL AND p.account IN (${quote([...direct.keys()])})
       AND e.account NOT IN (${settled}) AND e.contra NOT IN (${settled}) AND ($annual = 1 OR e.origin IS NULL OR e.origin NOT LIKE '${annualOnly}%') AND ${newOnly} ${group}`,
      { ...params, annual },
    ),
  ]
  const small = client.vatMethod === 'none' && repeats === null ? db.all<RawRow>(`${select} WHERE ${scope} AND ${inYears} AND p.vatCode IS NULL AND p.account IN (${quote(turnoverAccounts(chart))}) AND ${newOnly} ${group}`, params) : []
  // Sales under the One-Stop-Shop are booked with the foreign tax in the price; the return wants the net amount.
  const foreign = new Map<string, number>()
  if (rows.some((r) => r.code === 'OSS')) for (const s of ossPostings(db, client, from, to)) foreign.set(`${s.date.slice(0, 7)}|${s.account}`, (foreign.get(`${s.date.slice(0, 7)}|${s.account}`) ?? 0) + ossSplit(s.gross, s.rate ?? 0).tax)
  return [
    ...rows.map((r) => {
      const account = chart.get(r.account)
      const base = r.code === 'OSS' ? r.base - (foreign.get(`${r.month}|${r.account}`) ?? 0) : r.base
      return { ...r, base, name: account?.name ?? r.account, badDebt: (account as { ustvaInfo?: string } | undefined)?.ustvaInfo === '50', ...(r.code ? {} : direct.get(r.account)) }
    }),
    ...small.map((r) => ({ ...r, code: 'KU' as const, role: 'base' as const, base: r.tax, tax: 0, name: chart.get(r.account)?.name ?? r.account, badDebt: false })),
  ]
}

export interface OssPosting {
  entryId: number
  date: string
  account: string
  country: string | null
  rate: number | null
  gross: number
  doc1: string | null
  text: string | null
}
export const ossPostings = (db: Db, client: Client, from: string, to: string): OssPosting[] =>
  db.all<OssPosting>(
    `SELECT p.entryId, p.date, p.account, e.country, e.vatRate AS rate, p.vatBase AS gross, e.doc1, e.text FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE ${scope} AND p.vatCode = 'OSS' ORDER BY p.date, p.id`,
    { clientId: client.id, from, to },
  )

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
      return [period, computeVat(year, own, { badDebts: badDebtsOf(own), prepayment: last ? specialPrepaid(db, client, year) : 0, inputReduction: inputReduction[period] })]
    }),
  )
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
  const joined = join.books(db, client)
  const [open, closed] = [joined.filter((b) => sees(b.client.id)), joined.filter((b) => !sees(b.client.id))]
  const rest = sum(closed.flatMap((b) => linesOf(db, b.client, period, kz, b.repeats).map((l) => l.amount)))
  return [
    ...linesOf(db, client, period, kz, null),
    ...open.flatMap((b) => linesOf(db, b.client, period, kz, b.repeats).map((l) => ({ ...l, books: { id: b.client.id, name: b.client.name } }))),
    ...(rest ? [{ entryId: 0, date: '', doc1: null, text: `Summe, ${unseen(closed.length)}`, account: '', accountName: '', contra: '', amount: rest, journalNo: null, books: { id: 0, name: 'Einzelne Buchungen sehen Sie nur mit Rechten beim Betrieb' } }] : []),
  ]
}
function linesOf(db: Db, client: Client, period: string, kz: string, repeats: string | null): LineEntry[] {
  const { from, to } = periodRange(period)
  const chart = getChart(db, client)
  const direct = directAccounts(chart)
  const settled = quote(settlementAccounts(chart).all)
  const small = client.vatMethod === 'none' && repeats === null ? turnoverAccounts(chart) : []
  const form = vatForm(parsePeriod(period).year)
  const rows = db.all<RawRow & { entryId: number; date: string; doc1: string | null; text: string | null; entryAccount: string; contra: string; country: string | null; vatRate: number | null; journalNo: number | null }>(
    `SELECT p.entryId, p.date, p.account, p.vatCode AS code, p.vatRole AS role, p.vatBase AS base, p.credit - p.debit AS tax, e.doc1, e.text, e.account AS entryAccount, e.contra, e.country, e.vatRate, e.journalNo
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE ${scope} AND ${inYears}
       AND ((p.vatCode IS NOT NULL AND p.vatRole <> 'pending') OR (p.vatCode IS NULL AND p.account IN (${quote([...direct.keys()])}) AND e.account NOT IN (${settled}) AND e.contra NOT IN (${settled}) AND (e.origin IS NULL OR e.origin NOT LIKE '${annualOnly}%'))
         OR (p.vatCode IS NULL AND p.account IN (${quote(small)}))) AND ${newOnly}
     ORDER BY p.date, p.id`,
    { clientId: client.id, from, to, repeats },
  )
  const byEntry = new Map<string, LineEntry>()
  for (const r of rows) {
    const account = chart.get(r.account)
    const isSmall = !r.code && small.includes(r.account)
    const sum: VatSum = isSmall ? { code: 'KU', role: 'base', base: r.tax, tax: 0 } : { ...r, base: r.code === 'OSS' ? ossSplit(r.base, r.vatRate ?? 0).net : r.base, ...(r.code ? {} : direct.get(r.account)) }
    const bad = kz === '50' && (account as { ustvaInfo?: string } | undefined)?.ustvaInfo === '50' ? -r.base : 0
    const amount = kz === '50' ? bad : contributions(form, sum).filter((c) => c.kz === kz).reduce((t, c) => t + c.amount, 0)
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

export const returnTitle = (kind: ReturnKind, period: string): string =>
  ({ ustva: 'Umsatzsteuer-Voranmeldung', sva: 'Sondervorauszahlung', dfv: 'Dauerfristverlängerung', zm: 'Zusammenfassende Meldung', oss: 'One-Stop-Shop', ust: 'Umsatzsteuererklärung' })[kind] + ` ${periodLabel(period)}`

/** Entries of a period that are not locked yet. */
export const openEntries = (db: Db, clientId: number, from: string, to: string): number =>
  db.value<number>("SELECT COUNT(*) FROM entries WHERE clientId = ? AND date BETWEEN ? AND ? AND journalNo IS NULL AND origin IS NOT 'vat'", [clientId, from, to]) ?? 0

/** First month with bookings, so that lists do not start before the client did. */
export const firstMonth = (db: Db, clientId: number): string | null => db.value<string>("SELECT substr(MIN(date), 1, 7) FROM entries WHERE clientId = ? AND phase <> 'open'", [clientId])
