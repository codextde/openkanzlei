import { isDate, makeDate } from '../dates.ts'
import { parseTaxKey } from '../ledger/taxkeys.ts'
import type { InRow } from './datevBookings.ts'
import { type BalanceField, type BookingField, knownWords, type Mapping, norm } from './tableWords.ts'
import { keyIn } from './taxKeyBridge.ts'
import { guessSeparator, readCsv } from './text.ts'
import { readWorkbook } from '../xlsxRead.ts'

/** Tables from other programs: finds the heading, guesses the columns by their names, and the user corrects the rest. */

export interface CsvSheet {
  header: string[]
  rows: string[][]
  /** Line of each row in the file, for messages. */
  lines: number[]
}

export function readSheet(text: string): CsvSheet | null {
  const lines: number[] = []
  const rows = readCsv(text, guessSeparator(text), lines)
  return tableOf(rows, lines)
}
/** The sheets of a workbook that hold a table, each like a CSV file of its own. Null when it is no workbook. */
export function readBook(bytes: Uint8Array): (CsvSheet & { name: string })[] | null {
  const book = readWorkbook(bytes, undefined, { decimal: ',', date: 'dmy' })
  return book && book.flatMap(({ name, rows, lines }) => { const sheet = tableOf(rows, lines); return sheet ? [{ ...sheet, name }] : [] })
}
/** Heading row = the first line in which at least two cells are known names. */
function tableOf(rows: string[][], lines: number[]): CsvSheet | null {
  let head = rows.slice(0, 40).findIndex((r) => r.filter((c) => knownWords.has(norm(c))).length >= 2)
  if (head < 0) head = rows.findIndex((r) => r.length >= 3)
  if (head < 0 || rows.length < head + 2) return null
  const header = rows[head]!.map((c) => c.trim())
  const kept = rows.map((_, i) => i).filter((i) => i > head && rows[i]!.filter((c) => c.trim()).length >= 2)
  return { header, rows: kept.map((i) => rows[i]!), lines: kept.map((i) => lines[i]!) }
}

/** "1.234,56 S", "-1.234,56", "1,234.56", "(12,00)" -> cents, debit positive. */
export function readMoney(raw: string, side = ''): number | null {
  let text = raw.trim().replace(/[€\s\u00a0']|EUR/g, '')
  if (!text) return null
  let sign = 1
  const suffix = text.match(/([SHDC])$/i)
  if (suffix) (text = text.slice(0, -1)), (sign = /[HC]/i.test(suffix[1]!) ? -1 : 1)
  if (/^\(.*\)$/.test(text)) (text = text.slice(1, -1)), (sign = -sign)
  if (/-$/.test(text)) text = `-${text.slice(0, -1)}`
  if (/^[Hh]/.test(side.trim())) sign = -sign
  const comma = text.lastIndexOf(',')
  const dot = text.lastIndexOf('.')
  if (comma > dot) text = text.replaceAll('.', '').replace(',', '.')
  else if (comma >= 0) text = text.replaceAll(',', '')
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) text = text.replaceAll('.', '')
  return /^[+-]?\d*\.?\d+$/.test(text) ? sign * Math.round(Number(text) * 100 + (Number(text) < 0 ? -1e-6 : 1e-6)) + 0 : null
}

export function readAnyDate(raw: string): string | null {
  const text = raw.trim().slice(0, 10)
  if (isDate(text)) return text
  const compact = text.match(/^(20\d\d)([01]\d)([0-3]\d)$/)
  if (compact) return isDate(compact.slice(1).join('-')) ? compact.slice(1).join('-') : null
  const match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/) ?? text.match(/^(\d{2})(\d{2})(\d{4})$/)
  if (!match) return null
  const y = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3])
  const iso = makeDate(y, Number(match[2]), Number(match[1]))
  return isDate(iso) ? iso : null
}

/** How the numbers and keys of a table are to be read. */
export interface BookingRules {
  keys: Record<string, string>
  /** Tax keys that exist only here are taken as they are: the table is one of ours or was made for us. */
  own: boolean
}
const yes = (text: string) => /^(j|ja|1|x|g|true|gu)$/i.test(text)
const phaseOf = (text: string) => (/^(eb|er(ö|oe)ff)/i.test(text) ? 'open' : /abschlu(ss|ß)/i.test(text) ? 'close' : undefined)
const bookOf = (text: string) => (/handels/i.test(text) ? 'hgb' : /steuer/i.test(text) ? 'tax' : /kalk/i.test(text) ? 'calc' : undefined)
const digits = (text: string) => text.match(/^\d+/)?.[0]?.replace(/^0+(?=\d{4,})/, '') ?? ''

/** One row of a table of bookings: one booking with both accounts, or, when `single`, one side of it. */
export function csvBookings(sheet: CsvSheet, m: Mapping<BookingField>, rules: BookingRules, single = false): InRow[] {
  return sheet.rows.map((cells, index) => {
    const c = (f: BookingField) => (m[f] === undefined ? '' : (cells[m[f]] ?? '').trim())
    const errors: string[] = []
    const date = readAnyDate(c('date'))
    if (!date) errors.push(c('date') ? `Das Datum „${c('date')}“ ist nicht lesbar.` : 'Das Datum fehlt.')
    const plain = readMoney(c('amount'))
    let amount = readMoney(c('amount'), c('side'))
    let account = c('account')
    let contra = c('contra')
    if (m.debitAccount !== undefined || m.creditAccount !== undefined) (account = c('debitAccount')), (contra = c('creditAccount'))
    if (m.debit !== undefined || m.credit !== undefined) {
      amount = (readMoney(c('debit')) ?? 0) - (readMoney(c('credit')) ?? 0)
      if (!single) amount ||= null
    }
    if (amount === null) errors.push(c('amount') ? `Der Betrag „${c('amount')}“ ist nicht lesbar.` : 'Der Betrag fehlt.')
    if (!digits(account)) errors.push('Das Konto fehlt.')
    if (!single && !digits(contra)) errors.push('Das Gegenkonto fehlt.')
    const currency = c('currency').toUpperCase()
    if (currency && !['EUR', '€', 'EURO'].includes(currency)) errors.push(`Der Betrag ist in ${currency}. Bitte in Euro umrechnen.`)
    const discount = readMoney(c('discount'))
    const raw = c('taxKey').replace(/^0+/, '')
    const key = rules.own && parseTaxKey(raw) ? { key: raw || null, reversal: false } : keyIn(raw, rules.keys)
    const marked = yes(c('reversal'))
    const reversal = key.reversal || marked
    let side: 'S' | 'H' = (amount ?? 0) < 0 ? 'H' : 'S'
    // A reversal is written with a minus on its own side, or without one on the other side.
    if (reversal && (plain ?? 0) >= 0 && m.debit === undefined) side = side === 'S' ? 'H' : 'S'
    else if (reversal && (plain ?? 0) < 0) side = /^h/i.test(c('side')) ? 'H' : 'S'
    return {
      line: sheet.lines[index]!, errors, notes: [], unknownKey: 'unknown' in key ? (key.unknown ?? null) : null, guid: null, locked: false, raw: { account: digits(account), contra: digits(contra), key: raw },
      entry: {
        date: date ?? '2000-01-01', amount: Math.abs(amount ?? 0), side, account: digits(account), contra: digits(contra), taxKey: key.key, doc1: c('doc1').slice(0, 36) || null, doc2: c('doc2').slice(0, 12) || null,
        text: c('text').slice(0, 60) || null, dueDate: readAnyDate(c('dueDate')), serviceDate: readAnyDate(c('serviceDate')), cost1: c('cost1').slice(0, 36) || null, cost2: c('cost2').slice(0, 36) || null, discount: discount ? Math.abs(discount) : null, vatId: c('vatId') || null,
        phase: phaseOf(c('phase')), book: bookOf(c('book')), ...(reversal ? { reversal } : {}),
      },
    }
  })
}

/** Digits of a ledger account in a list: personal accounts have one more, and small numbers may have lost their zeros. */
export function ledgerLength(numbers: Iterable<string>, own: number): number {
  const sizes = new Set<number>()
  for (const nr of numbers) if (nr) sizes.add(Math.max(4, nr.length))
  if (sizes.size === 0) return own
  const longest = Math.max(...sizes)
  return sizes.size > 1 ? longest - 1 : longest === own + 1 ? own : longest
}

export interface BalanceLine {
  line: number
  account: string
  name: string
  /** Debit minus credit; null when the file does not say. */
  opening: number | null
  debit: number | null
  credit: number | null
  balance: number
}
/** Rows whose first cell is an account number; sums and headings fall out. */
export function csvBalances(sheet: CsvSheet, m: Mapping<BalanceField>): { lines: BalanceLine[]; errors: string[] } {
  const errors: string[] = []
  const lines = sheet.rows.flatMap((cells, index): BalanceLine[] => {
    const c = (f: BalanceField) => (m[f] === undefined ? '' : (cells[m[f]] ?? '').trim())
    const account = c('account').replace(/\s/g, '')
    if (!/^\d{3,9}$/.test(account)) return []
    const opening = m.opening === undefined ? null : (readMoney(c('opening'), c('openingSide')) ?? 0)
    const debit = m.debit === undefined ? null : (readMoney(c('debit')) ?? 0)
    const credit = m.credit === undefined ? null : (readMoney(c('credit')) ?? 0)
    let balance: number | null = null
    if (m.balanceDebit !== undefined || m.balanceCredit !== undefined) balance = (readMoney(c('balanceDebit')) ?? 0) - Math.abs(readMoney(c('balanceCredit')) ?? 0)
    else if (m.balance !== undefined) balance = readMoney(c('balance'), c('balanceSide')) ?? (c('balance') ? null : 0)
    else if (debit !== null && credit !== null) balance = (opening ?? 0) + debit - credit
    else if (opening !== null) balance = opening
    if (balance === null) {
      errors.push(`Zeile ${sheet.lines[index]!}: Der Saldo „${c('balance')}“ ist nicht lesbar.`)
      return []
    }
    return [{ line: sheet.lines[index]!, account: account.replace(/^0+(?=\d{4,})/, (z) => (account.length - z.length < 4 ? z : '')), name: c('name'), opening, debit, credit, balance }]
  })
  return { lines, errors }
}
