import { splitGross } from '../money.ts'
import type { CsvSheet } from './csvTable.ts'
import type { InRow } from './datevBookings.ts'
import type { Mapping } from './tableWords.ts'

/** Journals with one row per account, as most programs write them for a tax audit: finds the bookings again. */

/** What the chart of the client knows about the accounts of the file. */
export interface LineRules {
  /** Tax key that makes `tax` out of `net` on this account; '' when the account calculates it itself, null when none does. */
  taxKey: (account: string, taxAccount: string, net: number, tax: number) => string | null
  automatic: (account: string) => boolean
  isTax: (account: string) => boolean
  /** Takes what has no other side. */
  clearing: string
}

interface Part {
  row: InRow
  /** Debit positive; what is not yet booked. */
  left: number
  /** Set when the tax of another row is part of the amount now. */
  key: string | null
  tax: Part | null
}

/** One row per account: nothing says the other side, or all rows together come to zero. */
export function isPerAccount(rows: InRow[], m: Mapping<string>): boolean {
  if (m.debitAccount !== undefined || m.creditAccount !== undefined) return false
  if (m.contra === undefined) return m.account !== undefined
  const good = rows.filter((r) => r.entry.amount)
  return good.length > 1 && (m.debit !== undefined || m.side !== undefined) && good.reduce((n, r) => n + signed(r), 0) === 0
}
const signed = (r: InRow) => (r.entry.side === 'S' ? r.entry.amount : -r.entry.amount)

export function pairLines(sheet: CsvSheet, m: Mapping<string>, rows: InRow[], rules: LineRules): { rows: InRow[]; alone: number } {
  const result = rows.filter((r) => r.errors.length)
  let parts = rows.filter((r) => !r.errors.length && r.entry.amount).map((row): Part => ({ row, left: signed(row), key: null, tax: null }))
  const number = new Map(rows.map((r, i) => [r, m.entryNo === undefined ? '' : (sheet.rows[i]![m.entryNo] ?? '').trim()]))
  const keys: ((p: Part) => string | null)[] = [
    ({ row }) => (number.get(row) ? `${number.get(row)}|${row.entry.date}` : null), ({ row }) => number.get(row) || null,
    ({ row }) => (row.entry.doc1 ? `${row.entry.date}|${row.entry.doc1}` : null), ({ row }) => row.entry.date,
  ]
  // The narrowest grouping that comes to zero is the booking.
  for (const key of keys) {
    const rest: Part[] = []
    for (const [k, group] of Map.groupBy(parts, key)) {
      if (k === null || group.reduce((n, p) => n + p.left, 0) !== 0) rest.push(...group)
      else result.push(...bookings(group, rules))
    }
    parts = rest
  }
  result.push(...parts.map((p) => booking(p, null, p.left, rules)))
  return { rows: result.sort((a, b) => a.line - b.line), alone: parts.length }
}

function bookings(group: Part[], rules: LineRules): InRow[] {
  joinTax(group, rules)
  const made: InRow[] = []
  const auto = (p: Part) => rules.automatic(p.row.raw.account)
  const fits = (a: Part, b: Part) => b.left !== 0 && b.left > 0 !== a.left > 0 && a.row.raw.account !== b.row.raw.account
  const named = (a: Part, b: Part) => a.row.raw.contra === b.row.raw.account || b.row.raw.contra === a.row.raw.account
  // An amount with tax in it must stay whole, or the cents of the tax change.
  for (const p of group.filter((x) => x.tax)) {
    const others = group.filter((o) => !o.tax && fits(p, o) && Math.abs(o.left) >= Math.abs(p.left) && !auto(o))
    const other = others.find((o) => named(p, o)) ?? others.find((o) => o.left === -p.left) ?? others[0]
    if (!other) {
      p.left -= p.tax!.left = signed(p.tax!.row)
      p.key = p.tax = null
      continue
    }
    made.push(booking(p, other, p.left, rules))
    other.left += p.left
    p.left = 0
  }
  for (const p of group) {
    while (p.left !== 0) {
      const others = group.filter((o) => fits(p, o))
      const other = others.find((o) => named(p, o)) ?? others.find((o) => o.left === -p.left) ?? others[0]
      if (!other) {
        made.push(booking(p, null, p.left, rules))
        p.left = 0
        break
      }
      const amount = Math.sign(p.left) * Math.min(Math.abs(p.left), Math.abs(other.left))
      made.push(booking(p, other, amount, rules))
      p.left -= amount
      other.left += amount
    }
  }
  return made
}

/** Net and tax on two rows become one amount again, so that the tax return knows them. */
function joinTax(group: Part[], rules: LineRules): void {
  for (const tax of group) {
    if (tax.tax || tax.left === 0 || !rules.isTax(tax.row.raw.account)) continue
    for (const base of group) {
      if (base === tax || base.tax || base.left === 0 || base.left > 0 !== tax.left > 0) continue
      const key = rules.taxKey(base.row.raw.account, tax.row.raw.account, Math.abs(base.left), Math.abs(tax.left))
      if (key === null) continue
      Object.assign(base, { key, tax, left: base.left + tax.left })
      tax.left = 0
      break
    }
  }
}

function booking(p: Part, other: Part | null, amount: number, rules: LineRules): InRow {
  const [a, b] = [p.row, other?.row]
  const account = a.raw.account
  const contra = b?.raw.account ?? rules.clearing
  const taxKey = p.tax ? p.key || null : rules.automatic(account) || (b && rules.automatic(contra)) ? '40' : null
  const first = <K extends 'doc1' | 'doc2' | 'text' | 'dueDate' | 'serviceDate' | 'cost1' | 'cost2' | 'vatId' | 'phase' | 'book'>(k: K) => a.entry[k] ?? b?.entry[k]
  return {
    ...a, notes: [], unknownKey: null, raw: { account, contra, key: '' },
    entry: {
      date: a.entry.date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra, taxKey, discount: null,
      doc1: first('doc1'), doc2: first('doc2'), text: first('text'), dueDate: first('dueDate'), serviceDate: first('serviceDate'), cost1: first('cost1'), cost2: first('cost2'), vatId: first('vatId'), phase: first('phase'), book: first('book'),
    },
  }
}

/** Net plus tax gives a gross amount from which the ledger calculates the same tax. */
export const sameTax = (net: number, tax: number, rate: number): boolean => rate > 0 && splitGross(net + tax, rate).tax === tax
