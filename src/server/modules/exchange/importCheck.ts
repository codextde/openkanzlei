import { addDays, addMonths, formatDate } from '../../../core/dates.ts'
import { isPerAccount, type LineRules, pairLines, sameTax } from '../../../core/exchange/csvLines.ts'
import { csvAccounts, csvPartners } from '../../../core/exchange/csvMaster.ts'
import { csvBookings, ledgerLength } from '../../../core/exchange/csvTable.ts'
import { fitAccount, type InRow, readBooking } from '../../../core/exchange/datevBookings.ts'
import { readAccountName, readAddress } from '../../../core/exchange/datevMaster.ts'
import { expand, type LedgerContext } from '../../../core/ledger/expand.ts'
import { keyForCode, parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import { type Account, type EntryInput, LedgerError } from '../../../core/ledger/types.ts'
import { docKey } from '../../../core/opos/match.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { type EntryRow, ledgerContext } from '../ledger/service.ts'
import type { NewSource, SourceAccount } from '../audit/sources.ts'
import { datevOf, type ImportRow, importsOf, sheetOf } from './importFile.ts'
import { count } from './settings.ts'

export interface Problem {
  /** account and key can be solved by a rule; row by leaving lines out; file not at all. */
  kind: 'account' | 'key' | 'row' | 'file'
  value: string
  message: string
  count: number
  amount: number
  /** The first lines it concerns. */
  lines: number[]
  /** For accounts: what an own account would be based on. */
  like?: string
}
export interface BookingCheck {
  rows: number
  /** Tables: a row is a booking, or one account of it. */
  layout: 'pairs' | 'lines' | null
  /** Lines that will be booked. */
  ready: number
  total: number
  from: string | null
  to: string | null
  problems: Problem[]
  duplicates: number[]
  newPartners: number
  newYears: string[]
  notes: string[]
  sample: (Pick<EntryInput, 'date' | 'amount' | 'side' | 'account' | 'contra' | 'taxKey' | 'doc1' | 'text' | 'reversal' | 'discount'> & { line: number; duplicate: boolean; error: string | null })[]
}
export interface Ready {
  line: number
  entry: EntryInput
  guid: string | null
}
interface Work {
  check: BookingCheck
  list: Ready[]
  /** Own accounts to make first: number and the account they are based on. */
  accounts: Map<string, { like: string; name: string }>
  partners: Set<string>
  costs: Map<string, 1 | 2>
}

/** The account whose number shares the longest start: 8401 → 8400. */
export function nearest(chart: Chart, nr: string): Account | undefined {
  for (let n = nr.length - 1; n > 0; n--) {
    const hit = chart.get(nr.slice(0, n).padEnd(nr.length, '0'))
    if (hit) return hit
  }
  return undefined
}

const twin = (e: Pick<EntryInput, 'date' | 'amount' | 'side' | 'account' | 'contra' | 'doc1'>) => {
  const flipped = e.account > e.contra
  const side = flipped ? (e.side === 'S' ? 'H' : 'S') : e.side
  return `${e.date}|${e.amount}|${side}|${flipped ? e.contra : e.account}|${flipped ? e.account : e.contra}|${docKey(e.doc1) ?? ''}`
}

interface Source {
  rows: InRow[]
  /** Rows of the file; several of them can make one booking. */
  read: number
  layout: BookingCheck['layout']
  accountLength: number
  notes: string[]
}
function source(db: Db, client: Client, chart: Chart, i: ImportRow): Source {
  const rows: InRow[] = []
  if (i.kind === 'bookings') {
    const file = datevOf(db, i)
    file.rows((cells, line) => rows.push(readBooking(cells, line, file.header, i.options.keys)))
    return { rows, read: rows.length, layout: null, accountLength: file.header.accountLength, notes: [] }
  }
  const sheet = sheetOf(db, i)
  const mapping = i.options.mapping ?? {}
  const rules = { keys: i.options.keys, own: i.info.gobd?.own ?? true }
  const single = csvBookings(sheet, mapping, rules, true)
  const accountLength = ledgerLength((function* () {
    for (const r of single) yield* [r.raw.account, r.raw.contra]
  })(), client.accountLength)
  const layout = i.options.layout ?? (isPerAccount(single, mapping) ? 'lines' : 'pairs')
  if (layout === 'pairs') return { rows: csvBookings(sheet, mapping, rules), read: single.length, layout, accountLength, notes: [] }
  const { rows: made, alone } = pairLines(sheet, mapping, single, lineRules(chart, client, i, accountLength))
  return { rows: made, read: single.length, layout, accountLength, notes: alone ? [`${count(alone, 'Zeile findet', 'Zeilen finden')} keine Gegenzeile und ${alone === 1 ? 'wird' : 'werden'} gegen 9090 gebucht.`] : [] }
}

/** Which key gives the tax that stands on a row of its own. */
function lineRules(chart: Chart, client: Client, i: ImportRow, length: number): LineRules {
  const known = new Map<string, Account | undefined>()
  const account = (raw: string) => {
    if (!known.has(raw)) {
      const rule = i.options.accounts[raw]
      const nr = rule?.map ?? rule?.like ?? fitAccount(raw.padStart(4, '0'), length, client.accountLength)
      known.set(raw, nr ? chart.get(nr) : undefined)
    }
    return known.get(raw)
  }
  const byTax = new Map<string, (typeof vatRules)[keyof typeof vatRules][]>()
  for (const rule of Object.values(vatRules)) {
    const nr = rule.direction === 'in' ? rule.taxIn : rule.direction === 'out' ? rule.taxOut : undefined
    if (nr) byTax.set(chart.std(nr[client.chart]), [...(byTax.get(chart.std(nr[client.chart])) ?? []), rule])
  }
  const isTax = (raw: string) => byTax.has(account(raw)?.nr ?? '')
  return {
    isTax, clearing: '9090'.padEnd(length, '0'), automatic: (raw) => Boolean(account(raw)?.auto),
    taxKey(base, tax, net, amount) {
      const a = account(base)
      if (!a || !['revenue', 'expense', 'asset'].includes(a.kind) || a.bank || a.cash) return null
      const rule = byTax.get(account(tax)!.nr)!.find((r) => (a.auto ? a.auto === r.code : keyForCode(r.code) !== null) && sameTax(net, amount, r.rate))
      return rule ? (a.auto ? '' : keyForCode(rule.code)) : null
    },
  }
}

export function checkBookings(db: Db, client: Client, i: ImportRow): Work {
  const chart = getChart(db, client)
  const problems = new Map<string, Problem>()
  const problem = (kind: Problem['kind'], value: string, message: string, line: number, amount: number, like?: string) => {
    const key = `${kind}:${value || message}`
    let p = problems.get(key)
    if (!p) problems.set(key, (p = { kind, value, message, count: 0, amount: 0, lines: [], like }))
    p.count++
    p.amount += amount
    if (p.lines.length < 12) p.lines.push(line)
  }
  const notes = new Map<string, number>()
  const work: Work = { check: { rows: 0, layout: null, ready: 0, total: 0, from: null, to: null, problems: [], duplicates: [], newPartners: 0, newYears: [], notes: [], sample: [] }, list: [], accounts: new Map(), partners: new Set(), costs: new Map() }

  const header = i.kind === 'bookings' ? datevOf(db, i).header : null
  if (header?.chart && ['03', '04'].includes(header.chart) && header.chart !== client.chart.slice(3)) problem('file', 'chart', `Die Datei ist nach SKR${header.chart} gebucht, der Mandant nach ${client.chart.toUpperCase()}.`, 1, 0)
  if (header && client.settings && header.client && header.client !== client.number) notes.set(`Die Datei gehört laut Kopf zum Mandanten ${header.client} (Berater ${header.consultant}).`, 0)
  if (!header && (!i.options.mapping || i.options.mapping.date === undefined)) {
    problem('file', 'columns', 'Bitte zuerst die Spalten zuordnen: Datum, Betrag, Konto und Gegenkonto werden gebraucht.', 1, 0)
    return { ...work, check: { ...work.check, rows: sheetOf(db, i).rows.length, problems: [...problems.values()] } }
  }

  const file = source(db, client, chart, i)
  work.check.rows = file.read
  work.check.layout = file.layout
  for (const text of file.notes) notes.set(text, 0)
  const years = fiscalYears(db, client.id)
  const virtual = new Map<string, Account | null>()
  /** Known account, one of the rules, a new customer or supplier, or null with a problem. */
  const resolve = (raw: string, line: number, amount: number): string | null => {
    const rule = i.options.accounts[raw]
    const fitted = rule?.map ?? fitAccount(header ? raw : raw.padStart(4, '0'), file.accountLength, client.accountLength)
    if (fitted === null) return problem('account', raw, `Konto ${raw} hat ${raw.length} Stellen, der Mandant führt Sachkonten mit ${client.accountLength}.`, line, amount), null
    const found = chart.get(fitted)
    if (found) return found.nr
    if (chart.isPersonal(fitted) && /^[1-9]/.test(fitted)) {
      work.partners.add(fitted)
      if (!virtual.has(fitted)) virtual.set(fitted, { nr: fitted, name: '', kind: chart.personalKind(fitted), openItem: true })
      return fitted
    }
    if (rule?.like && chart.get(rule.like)) {
      const like = chart.get(rule.like)!
      work.accounts.set(fitted, { like: like.nr, name: rule.name || `Konto ${fitted}` })
      if (!virtual.has(fitted)) virtual.set(fitted, { ...like, nr: fitted, own: true })
      return fitted
    }
    problem('account', raw, `Konto ${raw} gibt es im Kontenplan nicht.`, line, amount, nearest(chart, fitted)?.nr)
    return null
  }
  const sums = chart.std('9090')
  const base = ledgerContext(chart, client)
  const context: LedgerContext = { ...base, account: (nr) => chart.get(nr) ?? virtual.get(nr) ?? undefined }
  const leaveOut = new Set(i.options.leaveOut)
  const rows: (Ready & { row: InRow })[] = []
  const invoices = new Map<string, string | null>()
  const missing = new Set<string>()
  const costs = new Set(db.all<{ k: string }>("SELECT dimension || ':' || nr AS k FROM costCenters WHERE clientId = ?", [client.id]).map((r) => r.k))

  for (const row of file.rows) {
    if (leaveOut.has(row.line)) continue
    const { entry } = row
    for (const error of row.errors) problem('row', '', error, row.line, entry.amount)
    if (row.unknownKey) problem('key', row.unknownKey, `Steuerschlüssel ${row.unknownKey} gibt es hier nicht.`, row.line, entry.amount)
    for (const note of row.notes) notes.set(note, (notes.get(note) ?? 0) + 1)
    if (row.errors.length) {
      if (work.check.sample.length < 60) work.check.sample.push({ ...entry, line: row.line, duplicate: false, error: row.errors[0]! })
      continue
    }
    const account = resolve(row.raw.account, row.line, entry.amount)
    const contra = resolve(row.raw.contra, row.line, entry.amount)
    if (!account || !contra) {
      if (work.check.sample.length < 60) work.check.sample.push({ ...entry, ...row.raw, taxKey: entry.taxKey, line: row.line, duplicate: false, error: 'Konto fehlt' })
      continue
    }
    entry.account = account
    entry.contra = contra
    if ([account, contra].some((nr) => context.account(nr)?.kind === 'carry' && nr !== sums)) entry.phase = 'open'
    const person = [account, contra].find((nr) => ['customer', 'supplier'].includes(context.account(nr)!.kind))
    if (person && entry.doc1) {
      const other = context.account(person === account ? contra : account)!
      const code = parseTaxKey(entry.taxKey)?.code ?? (entry.taxKey === '40' ? null : other.auto) ?? null
      if (code) invoices.set(`${person}|${docKey(entry.doc1)}`, keyForCode(code))
    }
    if (!years.some((y) => y.start <= entry.date && y.end >= entry.date)) missing.add(entry.date.slice(0, 7))
    for (const [d, nr] of [[1, entry.cost1], [2, entry.cost2]] as const) if (nr && !costs.has(`${d}:${nr}`)) work.costs.set(`${d}:${nr}`, d)
    rows.push({ row, line: row.line, entry, guid: row.guid })
  }

  const closed = new Set(years.filter((y) => y.status === 'closed').map((y) => y.id))
  work.check.newYears = yearsToAdd(client, years, missing, header?.yearStart ?? null)
  const range = rows.reduce<[string, string]>(([a, b], r) => [r.entry.date < a ? r.entry.date : a, r.entry.date > b ? r.entry.date : b], ['9999', ''])
  const known = i.options.skipDuplicates || i.kind === 'csvBookings' ? existing(db, client.id, range) : new Map<string, number>()
  let repeated = 0
  const discountKeys = (person: string, doc: string | null | undefined) => (doc ? (invoices.get(`${person}|${docKey(doc)}`) ?? invoiceKey(db, client.id, chart, person, doc)) : null)

  for (const { row, line, entry, guid } of rows) {
    if (entry.discount && !entry.taxKey) {
      const person = [entry.account, entry.contra].find((nr) => ['customer', 'supplier'].includes(context.account(nr)!.kind))
      const key = person ? discountKeys(person, entry.doc1) : null
      if (key) entry.taxKey = key
      else notes.set('Skonto ohne Steuerschlüssel, und die Rechnung dazu fehlt: gebucht ohne Umsatzsteuer.', (notes.get('Skonto ohne Steuerschlüssel, und die Rechnung dazu fehlt: gebucht ohne Umsatzsteuer.') ?? 0) + 1)
    }
    let error: string | null = null
    const year = years.find((y) => y.start <= entry.date && y.end >= entry.date)
    if (year && closed.has(year.id)) problem('row', `year:${year.id}`, (error = `Das Wirtschaftsjahr ${year.name} ist abgeschlossen.`), line, entry.amount)
    else {
      try {
        expand(entry, context)
      } catch (e) {
        if (!(e instanceof LedgerError)) throw e
        error = e.message
        problem('row', '', `${e.message}`, line, entry.amount)
      }
    }
    const key = twin(entry)
    const before = known.get(key) ?? 0
    const duplicate = before > 0
    if (duplicate) {
      known.set(key, before - 1)
      repeated++
      if (work.check.duplicates.length < 2000) work.check.duplicates.push(line)
    }
    if (work.check.sample.length < 60 || ((error || duplicate) && work.check.sample.length < 120)) work.check.sample.push({ ...entry, line: row.line, duplicate, error })
    if (error || (duplicate && i.options.skipDuplicates)) continue
    work.list.push({ line, entry, guid })
    work.check.total += entry.amount
  }
  work.check.ready = work.list.length
  if (rows.length) [work.check.from, work.check.to] = range
  work.check.newPartners = work.partners.size
  work.check.sample.sort((a, b) => a.line - b.line)
  work.check.problems = [...problems.values()].sort((a, b) => ['file', 'account', 'key', 'row'].indexOf(a.kind) - ['file', 'account', 'key', 'row'].indexOf(b.kind) || b.count - a.count)
  if (repeated > work.check.duplicates.length) notes.set(`Insgesamt sind ${repeated.toLocaleString('de-DE')} Zeilen schon gebucht.`, 0)
  if (work.costs.size) notes.set(`${count(work.costs.size, 'Kostenstelle wird', 'Kostenstellen werden')} angelegt.`, 0)
  if (leaveOut.size) notes.set(`${count(leaveOut.size, 'Zeile bleibt', 'Zeilen bleiben')} auf Ihren Wunsch draußen.`, 0)
  work.check.notes = [...notes].map(([text, n]) => (n > 1 ? `${text} (${n.toLocaleString('de-DE')} Zeilen)` : text))
  return work
}

/** Entries that are already in the books, with how often. */
function existing(db: Db, clientId: number, [from, to]: [string, string]): Map<string, number> {
  const found = new Map<string, number>()
  for (const e of db.all<Pick<EntryRow, 'date' | 'amount' | 'side' | 'account' | 'contra' | 'doc1'>>('SELECT date, amount, side, account, contra, doc1 FROM entries WHERE clientId = ? AND date >= ? AND date <= ?', [clientId, from, to])) {
    const key = twin(e)
    found.set(key, (found.get(key) ?? 0) + 1)
  }
  return found
}

/** Tax key of the invoice a payment with discount belongs to. */
function invoiceKey(db: Db, clientId: number, chart: Chart, person: string, doc: string): string | null {
  const row = db.one<{ taxKey: string | null; other: string }>("SELECT taxKey, CASE WHEN account = $p THEN contra ELSE account END AS other FROM entries WHERE clientId = $c AND doc1 = $doc AND (account = $p OR contra = $p) AND discount IS NULL ORDER BY id LIMIT 1", { c: clientId, doc, p: person })
  const code = row && (parseTaxKey(row.taxKey)?.code ?? (row.taxKey === '40' ? null : chart.get(row.other)?.auto))
  return code ? keyForCode(code) : null
}

/** First days of the fiscal years that would have to exist for these months. */
function yearsToAdd(client: Client, years: FiscalYear[], months: Set<string>, yearStart: string | null): string[] {
  const starts = new Set<string>()
  const anchor = (yearStart ?? years.at(-1)?.start ?? client.fiscalYearStart).slice(5)
  for (const month of months) {
    const day = `${month}-28`
    const same = `${month.slice(0, 4)}-${anchor}`
    const start = same <= day ? same : addMonths(same, -12)
    if (!years.some((y) => y.start <= addDays(addMonths(start, 12), -1) && y.end >= start)) starts.add(start)
  }
  return [...starts].sort()
}

export function assertReady(w: Work): void {
  if (w.check.problems.length) {
    const first = w.check.problems[0]!
    throw new AppError(`Noch nicht alles geklärt: ${first.message}${first.lines[0] && first.kind !== 'file' ? ` (Zeile ${first.lines[0]})` : ''}`)
  }
  if (w.list.length === 0) throw new AppError(w.check.duplicates.length ? 'Alle Buchungen dieser Datei sind schon da.' : 'Die Datei enthält keine Buchungen.')
}
export const yearLabel = (start: string): string => (start.endsWith('-01-01') ? start.slice(0, 4) : `ab ${formatDate(start)}`)

/** The bookings of a file as they stand, with the account numbers of the file, for the data analysis. */
export function forAnalysis(db: Db, client: Client, i: ImportRow): NewSource {
  const chart = getChart(db, client)
  const file = source(db, client, chart, i)
  const names = new Map<string, string>()
  for (const other of importsOf(db, client.id, i.package)) {
    if (other.kind === 'csvAccounts') for (const a of csvAccounts(sheetOf(db, other), other.options.mapping ?? {})) names.set(a.nr, a.name)
    if (other.kind === 'csvPartners') for (const p of csvPartners(sheetOf(db, other), other.options.mapping ?? {})) names.set(p.account, p.name)
    if (other.kind === 'accounts') datevOf(db, other).rows((cells, line) => void names.set(readAccountName(cells, line).nr, readAccountName(cells, line).name))
    if (other.kind === 'partners') datevOf(db, other).rows((cells, line) => void names.set(readAddress(cells, line).account, readAddress(cells, line).name))
  }
  const accounts: Record<string, SourceAccount> = {}
  const add = (raw: string) => {
    if (accounts[raw]) return
    const nr = i.options.accounts[raw]?.map ?? fitAccount(raw.padStart(4, '0'), file.accountLength, client.accountLength)
    const known = nr ? chart.get(nr) : undefined
    const kind = known?.kind ?? (nr && chart.isPersonal(nr) ? chart.personalKind(nr) : undefined)
    accounts[raw] = { name: names.get(raw) || known?.name || (kind === 'customer' ? `Debitor ${raw}` : kind === 'supplier' ? `Kreditor ${raw}` : ''), kind, cash: known?.cash, bank: known?.bank }
  }
  const good = file.rows.filter((r) => !r.errors.length && r.entry.amount)
  const rows = good.map(({ raw, entry: e }) => {
    add(raw.account)
    add(raw.contra)
    const carry = [raw.account, raw.contra].some((nr) => accounts[nr]!.kind === 'carry')
    return { date: e.date, amount: e.amount, side: e.side, account: raw.account, contra: raw.contra, taxKey: e.taxKey ?? null, doc1: e.doc1 ?? null, text: e.text ?? null, phase: carry ? ('open' as const) : (e.phase ?? 'run'), reversal: Boolean(e.reversal) }
  })
  return { name: i.info.gobd?.name ?? i.info.header?.title ?? i.name, supplier: i.info.gobd?.supplier ?? '', rows, accounts, skipped: file.rows.filter((r) => r.errors.length).length }
}
