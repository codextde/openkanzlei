import nations from '../../data/formats/staaten.json' with { type: 'json' }
import { type CsvSheet, readAnyDate, readMoney } from './csvTable.ts'
import type { InAddress } from './datevMaster.ts'
import { type AccountField, type DocumentField, guessAccounts, guessBookings, kindOfTable, type Mapping, type PartnerField, type TableKind } from './tableWords.ts'

/** Accounts, customers, suppliers and lists of documents from tables of other programs. */

const reader = <F extends string>(m: Mapping<F>, cells: string[]) => (f: F) => (m[f] === undefined ? '' : (cells[m[f]!] ?? '').trim())
const account = (text: string) => text.replace(/\s/g, '').match(/^\d{1,9}$/)?.[0] ?? ''

export const csvAccounts = (sheet: CsvSheet, m: Mapping<AccountField>): { line: number; nr: string; name: string; language: string }[] =>
  sheet.rows.flatMap((cells, i) => {
    const c = reader(m, cells)
    const nr = account(c('account'))
    return nr ? [{ line: sheet.lines[i]!, nr, name: c('name').slice(0, 80), language: 'de-DE' }] : []
  })

let countries: Map<string, string> | undefined
/** "Deutschland", "D", "AT" */
export function countryOf(text: string): string | null {
  const value = text.trim()
  if (!value) return null
  if (/^[A-Z]{2}$/.test(value)) return value
  if (/^d(eu)?$/i.test(value)) return 'DE'
  if (!countries) {
    const names = new Intl.DisplayNames(['de'], { type: 'region' })
    countries = new Map(['DE', ...Object.keys(nations.codes)].map((code) => [(names.of(code) ?? code).toLowerCase(), code]))
  }
  return countries.get(value.toLowerCase()) ?? null
}

export const csvPartners = (sheet: CsvSheet, m: Mapping<PartnerField>): InAddress[] =>
  sheet.rows.map((cells, i) => {
    const c = reader(m, cells)
    const nr = account(c('account'))
    const days = (f: PartnerField) => (/^\d{1,3}$/.test(c(f)) ? Number(c(f)) : null)
    const percent = readMoney(c('discountPercent').replace('%', ''))
    const customer = Number(nr[0]) < 7
    return {
      line: sheet.lines[i]!, account: nr, kind: customer ? 'customer' : 'supplier', name: [c('firstName'), c('name')].filter(Boolean).join(' ') || `${customer ? 'Debitor' : 'Kreditor'} ${nr}`, contact: c('contact') || null, street: c('street') || null, zip: c('zip') || null, city: c('city') || null,
      country: countryOf(c('country')) ?? 'DE', phone: c('phone') || null, email: /@/.test(c('email')) ? c('email') : null, vatId: c('vatId').replace(/\s/g, '').toUpperCase() || null, taxNumber: c('taxNumber') || null, iban: c('iban').replace(/\s/g, '').toUpperCase() || null, bic: c('bic').replace(/\s/g, '').toUpperCase() || null,
      customerNumber: c('customerNumber') || null, term: null, termDays: days('termDays'), discountDays: days('discountDays'), discountPercent: percent ? percent / 100 : null, dunningBlocked: 0, paymentBlocked: 0, mandateRef: null,
      errors: nr.length >= 5 ? [] : [`„${c('account')}“ ist keine Nummer eines Debitors oder Kreditors.`],
    }
  })

export interface ListedDocument {
  line: number
  file: string
  title: string | null
  number: string | null
  date: string | null
  partner: string | null
  amount: number | null
  kind: string | null
  folder: string | null
}
export const csvDocuments = (sheet: CsvSheet, m: Mapping<DocumentField>): ListedDocument[] =>
  sheet.rows.flatMap((cells, i) => {
    const c = reader(m, cells)
    const amount = readMoney(c('amount'))
    return c('file') ? [{ line: sheet.lines[i]!, file: c('file'), title: c('title').slice(0, 200) || null, number: c('number').slice(0, 60) || null, date: readAnyDate(c('date')), partner: c('partner').slice(0, 200) || null, amount: amount === null ? null : Math.abs(amount), kind: c('kind') || null, folder: c('folder').slice(0, 80) || null }] : []
  })

/** Finds the file a list means: by its path, the end of its path, or its name when only one file has it. */
export function fileFinder(names: string[]): (value: string) => string | null {
  const clean = (text: string) => text.replaceAll('\\', '/').replace(/^(\.\/|\/|[a-z]:\/)+/i, '').normalize('NFC').toLowerCase()
  const full = new Map(names.map((n) => [clean(n), n]))
  const base = new Map<string, string | null>()
  for (const [key, name] of full) base.set(key.split('/').at(-1)!, base.has(key.split('/').at(-1)!) ? null : name)
  const tails = new Map<string, string | null>()
  for (const [key, name] of full) {
    const parts = key.split('/')
    // Nobody sorts deeper than this; a name made of nothing else would take minutes.
    for (let i = Math.max(1, parts.length - 20); i < parts.length - 1; i++) tails.set(parts.slice(i).join('/'), tails.has(parts.slice(i).join('/')) ? null : name)
  }
  return (value) => {
    const key = clean(value.trim())
    return key ? (full.get(key) ?? tails.get(key) ?? base.get(key.split('/').at(-1)!) ?? null) : null
  }
}

/** The column that names files of the archive; at least half of its cells have to. */
export function fileColumn(sheet: CsvSheet, find: (value: string) => string | null): number | null {
  const rows = sheet.rows.slice(0, 300)
  const hits = sheet.header.map((_, i) => {
    const cells = rows.map((r) => r[i]?.trim() ?? '').filter(Boolean)
    const found = cells.filter(find).length
    return found && found * 2 >= cells.length ? found : 0
  })
  const best = Math.max(0, ...hits)
  return best ? hits.indexOf(best) : null
}

export interface SortedTable {
  kind: Exclude<TableKind, 'documents'> | 'unknown'
  why?: string
}
/** What to take from each table of a data set. The same bookings are often in it twice, as a journal and per account. */
export function sortTables(tables: { name: string; sheet: CsvSheet }[]): SortedTable[][] {
  const seen = tables.map(({ sheet, name }) => {
    const kind = kindOfTable(sheet.header)
    const b = guessBookings(sheet.header)
    const pair = b.contra !== undefined || (b.debitAccount !== undefined && b.creditAccount !== undefined)
    const perAccount = (b.debit !== undefined && b.credit !== undefined) || (b.amount !== undefined && b.side !== undefined)
    const accounts = guessAccounts(sheet.header)
    const numbers = accounts.account === undefined ? [] : sheet.rows.map((r) => r[accounts.account!])
    return { name, kind, rows: sheet.rows.length, head: sheet.header.join('|'), named: accounts.name !== undefined, single: new Set(numbers).size === numbers.length, journal: kind !== 'csvBookings' ? 0 : pair ? (b.taxKey === undefined ? 2 : 3) : perAccount ? 1 : 0 }
  })
  type Seen = (typeof seen)[number]
  const most = (list: Seen[]) => list.reduce<Seen | null>((a, t) => (t.rows > (a?.rows ?? 0) ? t : a), null)
  const best = Math.max(0, ...seen.filter((t) => t.rows).map((t) => t.journal))
  const journal = best ? most(seen.filter((t) => t.journal === best)) : null
  const lists = seen.filter((t) => (t.kind === 'balances' || t.kind === 'csvAccounts') && t.single)
  const balances = most(lists.filter((t) => t.kind === 'balances'))
  const names = most(lists.filter((t) => t.named && (t.kind === 'balances' || !balances?.named)))
  return seen.map((t): SortedTable[] => {
    if (t.kind === 'csvPartners' && t.rows) return [{ kind: 'csvPartners' }]
    if (journal && t.journal === best && t.head === journal.head) return [{ kind: 'csvBookings' }]
    if (t === names || t === balances) return [...(t === names ? [{ kind: 'csvAccounts' as const }] : []), ...(t === balances ? [{ kind: 'balances' as const }] : [])]
    return [{ kind: 'unknown', why: t.rows === 0 ? 'Die Tabelle ist leer.' : t.journal && journal ? `Dieselben Buchungen stehen schon in „${journal.name}“.` : 'Wird für die Übernahme nicht gebraucht.' }]
  })
}
