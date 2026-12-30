import { createHash } from 'node:crypto'
import { countPieces, inOrder, type Pieces, type Split } from '../../../core/cash/lines.ts'
import { cashAccounts } from '../../../core/cash/report.ts'
import { addDays, endOfMonth, formatDate, startOfMonth, today } from '../../../core/dates.ts'
import { LedgerError } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { post, reverseEntry as reverseLedgerEntry } from '../ledger/service.ts'
import { oldNumber, originsOf } from '../system/importOrigin.ts'
import { type Book, balanceAt, lastClosing } from './books.ts'
import { type CashEntry, checkSplits, entriesWhere, insertEntry, ledgerLine, requireCash, requireOpenDay } from './entries.ts'

export interface CountRow {
  id: number
  date: string
  pieces: Pieces
  total: number
  expected: number
  note: string | null
  countedBy: string
  entryId: number | null
  createdAt: string
}
export const countsOf = (db: Db, book: Book, from: string, to: string): CountRow[] =>
  db.all<Omit<CountRow, 'pieces'> & { pieces: string }>('SELECT * FROM cashCounts WHERE bookId = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC', [book.id, from, to]).map((c) => ({ ...c, pieces: json<Pieces>(c.pieces, {}) }))

export interface NewCount {
  date: string
  pieces: Pieces
  note: string | null
  countedBy: string
  /** What the difference was: nothing booked, an error when giving change, or the takings of an open drawer. */
  difference: 'keep' | 'book' | 'takings'
  takings: Split[]
}

/** Count protocol. The difference can be booked on the spot as long as the day is open. */
export function saveCount(db: Db, client: Client, book: Book, c: NewCount, userId: number | null): { id: number; difference: number } {
  if (c.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
  if (c.date < book.start) throw new AppError(`Die Kasse beginnt am ${formatDate(book.start)}.`, 'date')
  const total = countPieces(c.pieces)
  const expected = balanceAt(db, book, c.date)
  const difference = total - expected
  return db.tx(() => {
    let entryId: number | null = null
    if (difference !== 0 && c.difference !== 'keep') {
      requireOpenDay(db, book, c.date)
      const accounts = cashAccounts[client.chart]
      if (c.difference === 'takings' && difference < 0) throw new AppError('Es ist weniger Geld da als erwartet. Eine Einnahme kann das nicht sein.')
      const splits = c.difference === 'takings' ? c.takings : [{ account: getChart(db, client).std(difference > 0 ? accounts.surplus : accounts.shortage), taxKey: null, amount: difference }]
      const text = c.difference === 'takings' ? 'Tageseinnahme laut Kassenzählung' : difference > 0 ? 'Kassenüberschuss laut Zählung' : 'Kassenfehlbetrag laut Zählung'
      entryId = insertEntry(db, book, { kind: 'count', date: c.date, amount: difference, text, splits: checkSplits(db, client, book, { date: c.date, amount: difference, text, receipt: null, splits, costCenter: null, documentId: null }) }, userId)
      requireCash(db, book)
    }
    const id = db.insert('cashCounts', { clientId: client.id, bookId: book.id, date: c.date, pieces: JSON.stringify(c.pieces), total, expected, note: c.note, countedBy: c.countedBy, entryId, createdAt: new Date().toISOString(), createdBy: userId })
    return { id, difference }
  })
}

const linkHash = (previous: string, day: { date: string; opening: number; income: number; expense: number; balance: number }, lines: Pick<CashEntry, 'number' | 'date' | 'amount' | 'text' | 'receipt' | 'reversalOf'>[]) =>
  createHash('sha256').update(JSON.stringify([previous, day.date, day.opening, day.income, day.expense, day.balance, lines.map((l) => [l.number, l.date, l.amount, l.text, l.receipt, l.reversalOf])])).digest('hex')

/** Closes every day up to `date`: numbers the lines, chains the days, locks them. */
export function closeDays(db: Db, book: Book, date: string, userId: number | null, closedAt = new Date().toISOString()): number {
  requireOpenDay(db, book, date)
  return db.tx(() => {
    requireCash(db, book)
    const open = entriesWhere(db, 'bookId = ? AND closingId IS NULL AND date <= ?', [book.id, date])
    const days = [...new Set([...open.map((e) => e.date), date])].sort()
    let { balance, hash } = lastClosing(db, book) ?? { balance: book.opening, hash: '' }
    let number = db.value<number>('SELECT MAX(number) FROM cashEntries WHERE bookId = ?', [book.id]) ?? 0
    for (const day of days) {
      const lines = inOrder(open.filter((e) => e.date === day)).map((e) => ({ ...e, number: ++number }))
      const income = lines.reduce((n, l) => n + Math.max(0, l.amount), 0)
      const expense = lines.reduce((n, l) => n - Math.min(0, l.amount), 0)
      const row = { date: day, opening: balance, income, expense, balance: balance + income - expense }
      hash = linkHash(hash, row, lines)
      balance = row.balance
      const count = db.value<number>('SELECT id FROM cashCounts WHERE bookId = ? AND date = ? ORDER BY id DESC LIMIT 1', [book.id, day])
      // The trigger refuses lines for closed days, so the numbers come first.
      const closingId = db.insert('cashClosings', { clientId: book.clientId, bookId: book.id, ...row, countId: count, hash, closedAt, closedBy: userId })
      for (const line of lines) db.update('cashEntries', line.id, { number: line.number, closingId })
    }
    return days.length
  })
}

/** Recomputes the chain of closings; returns the first day that does not match. */
export function brokenDay(db: Db, book: Book): string | null {
  let hash = ''
  const origins = originsOf(db, book.clientId)
  const lines = Map.groupBy(entriesWhere(db, 'bookId = ? AND closingId IS NOT NULL', [book.id]).map((e) => ({ ...e, reversalOf: oldNumber(origins, 'cashClosings', e.closingId!, 'cashEntries', e.reversalOf) })), (e) => e.closingId!)
  for (const day of db.all<{ id: number; date: string; opening: number; income: number; expense: number; balance: number; hash: string }>('SELECT * FROM cashClosings WHERE bookId = ? ORDER BY date', [book.id])) {
    hash = linkHash(hash, day, lines.get(day.id) ?? [])
    if (hash !== day.hash) return day.date
  }
  return null
}

export interface Transfer {
  lines: number
  /** Closed lines without an account. */
  unassigned: number
  error: string | null
}

const pending = 'bookId = ? AND closingId IS NOT NULL AND transferredAt IS NULL'

/** Books closed lines up to a day. Stops at the first line the ledger refuses and says why. */
export function transfer(db: Db, client: Client, book: Book, to: string, userId: number | null): Transfer {
  const lines = entriesWhere(db, `${pending} AND date <= ?`, [book.id, to])
  const result: Transfer = { lines: 0, unassigned: 0, error: null }
  const done = (id: number, entryIds: number[]) => (db.update('cashEntries', id, { entryIds: JSON.stringify(entryIds), transferredAt: new Date().toISOString() }), result.lines++)
  for (const line of lines) {
    try {
      db.tx(() => {
        if (line.reversalOf) {
          const [original] = entriesWhere(db, 'id = ?', [line.reversalOf])
          // Never booked: the two lines cancel each other out.
          if (!original!.transferredAt) return void (done(original!.id, []), done(line.id, []))
          return void done(line.id, original!.entryIds.map((id) => reverseLedgerEntry(db, client.id, id, { date: line.date, text: line.text.slice(0, 60), userId })))
        }
        if (line.splits.some((s) => !s.account)) return
        const inputs = line.splits.map((split) => ({ ...ledgerLine(book, { ...line, receipt: line.receipt ?? `K${line.number}` }, split), doc2: line.receipt ? `K${line.number}` : null, origin: `cash:${line.id}` }))
        done(line.id, post(db, client.id, inputs, { userId, origin: 'cash' }))
      })
    } catch (error) {
      if (!(error instanceof AppError || error instanceof LedgerError)) throw error
      result.error = `Nr. ${line.number} vom ${formatDate(line.date)}: ${error.message}`
      break
    }
  }
  result.unassigned = entriesWhere(db, `${pending} AND date <= ?`, [book.id, to]).filter((l) => l.splits.some((s) => !s.account)).length
  return result
}

/** Last day that goes to the ledger by itself: everything closed, or only full months. */
export const transferDue = (book: Book, closedTo: string): string => (book.transfer === 'day' || closedTo === endOfMonth(closedTo) ? closedTo : addDays(startOfMonth(closedTo), -1))

/** Compares the cash book with the ledger account on the last closed day. Openings of later years only repeat the balance. */
export function compareLedger(db: Db, book: Book): { ledger: number; expected: number; difference: number } | null {
  const last = lastClosing(db, book)
  if (!last) return null
  const waiting = db.value<number>(`SELECT SUM(amount) FROM cashEntries WHERE ${pending}`, [book.id]) ?? 0
  const ledger = db.value<number>(
    "SELECT SUM(debit - credit) FROM postings WHERE clientId = $clientId AND account = $account AND date <= $date AND book IN ('all','hgb') AND (phase <> 'open' OR fiscalYearId = (SELECT id FROM fiscalYears WHERE clientId = $clientId ORDER BY start LIMIT 1))",
    { clientId: book.clientId, account: book.account, date: last.date },
  ) ?? 0
  return { ledger, expected: last.balance - waiting, difference: ledger - (last.balance - waiting) }
}
