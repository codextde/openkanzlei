import { z } from 'zod'
import { firstShortage, type Split } from '../../../core/cash/lines.ts'
import { expand } from '../../../core/ledger/expand.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { getDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { ledgerContext } from '../ledger/service.ts'
import { type Book, getBook, getSplits, lastClosing } from './books.ts'

export interface CashEntry {
  id: number
  clientId: number
  bookId: number
  date: string
  kind: 'entry' | 'report' | 'count' | 'reversal'
  amount: number
  text: string
  receipt: string | null
  splits: Split[]
  costCenter: string | null
  documentId: number | null
  /** Running number, given when the day is closed. */
  number: number | null
  closingId: number | null
  reversalOf: number | null
  reason: string | null
  entryIds: number[]
  transferredAt: string | null
  createdAt: string
  createdBy: number | null
}
type Stored = Omit<CashEntry, 'splits' | 'entryIds'> & { splits: string; entryIds: string }
const readEntry = (row: Stored): CashEntry => ({ ...row, splits: getSplits(row.splits), entryIds: json<number[]>(row.entryIds, []) })
export const entriesWhere = (db: Db, where: string, params: (string | number)[] | Record<string, string | number>): CashEntry[] => readRows('Kassenbucheintrag', db.all<Stored>(`SELECT * FROM cashEntries WHERE ${where} ORDER BY date, number, id`, params), readEntry)
export function getEntry(db: Db, clientId: number, id: number): CashEntry {
  const [row] = entriesWhere(db, 'id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Zeile gibt es nicht.', undefined, 404)
  return row
}

export const zSplit = z.object({ account: z.string().max(9).nullable(), taxKey: z.string().max(4).nullable(), amount: zCents, text: z.string().max(60).optional() })
export const zEntry = z.object({
  date: zDate, amount: zCents, text: z.string().trim().min(2, 'Bitte kurz sagen, wofür das Geld war.').max(120), receipt: z.string().trim().max(36).nullable().default(null),
  splits: z.array(zSplit).min(1).max(20), costCenter: z.string().max(36).nullable().default(null), documentId: zId.nullable().default(null),
})
export type NewEntry = z.output<typeof zEntry>

/** One ledger line per part of a cash line. */
export const ledgerLine = (book: Pick<Book, 'account'>, e: Pick<CashEntry, 'date' | 'text' | 'receipt' | 'costCenter' | 'documentId'> & { splits: Split[] }, split: Split): EntryInput => ({
  date: e.date, amount: Math.abs(split.amount), side: split.amount > 0 ? 'S' : 'H', account: book.account, contra: split.account!, taxKey: split.taxKey, doc1: e.receipt,
  text: (split.text && split.text !== e.text ? `${e.text}: ${split.text}` : e.text).slice(0, 60), cost1: e.costCenter, documentId: e.documentId,
})

export function checkSplits(db: Db, client: Client, book: Book, e: Pick<NewEntry, 'date' | 'amount' | 'text' | 'receipt' | 'splits' | 'costCenter' | 'documentId'>): Split[] {
  if (e.splits.reduce((n, s) => n + s.amount, 0) !== e.amount) throw new AppError(`Die Teilbeträge ergeben nicht ${formatEuro(Math.abs(e.amount))}.`, 'amount')
  const chart = getChart(db, client)
  const splits = e.splits.filter((s) => s.amount !== 0).map((s) => ({ ...s, account: s.account ? (chart.get(s.account)?.nr ?? s.account) : null, taxKey: s.taxKey || null }))
  for (const split of splits) {
    if (!split.account) continue
    if (split.account === book.account) throw new AppError('Das ist das Konto dieser Kasse. Gebraucht wird, wofür das Geld war.', 'account')
    expand(ledgerLine(book, { ...e, splits }, split), ledgerContext(chart, client))
  }
  return splits
}

export function requireOpenDay(db: Db, book: Book, date: string): void {
  if (!book.active) throw new AppError(`${book.name} ist stillgelegt.`)
  if (date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
  if (date < book.start) throw new AppError(`Die Kasse beginnt am ${formatDate(book.start)}.`, 'date')
  const last = lastClosing(db, book)
  if (last && date <= last.date) throw new AppError(`Der ${formatDate(date)} ist abgeschlossen. Der erste offene Tag ist der Tag nach dem ${formatDate(last.date)}.`, 'date')
}

/** Throws when more cash would have left the drawer than was in it. */
export function requireCash(db: Db, book: Book): void {
  const last = lastClosing(db, book)
  const lines = db.all<{ id: number; date: string; amount: number; number: null }>('SELECT id, date, amount, number FROM cashEntries WHERE bookId = ? AND closingId IS NULL', [book.id])
  const shortage = firstShortage(lines, last?.balance ?? book.opening)
  if (shortage) throw new AppError(`Am ${formatDate(shortage.date)} wären ${formatEuro(-shortage.balance)} mehr ausgegeben, als in der Kasse waren. Bitte zuerst die fehlende Einnahme oder Einlage eintragen.`, 'amount')
}

export function insertEntry(db: Db, book: Book, e: Pick<CashEntry, 'date' | 'amount' | 'text' | 'splits'> & Partial<Pick<CashEntry, 'kind' | 'receipt' | 'costCenter' | 'documentId' | 'reversalOf' | 'reason'>>, userId: number | null): number {
  return db.insert('cashEntries', {
    clientId: book.clientId, bookId: book.id, date: e.date, kind: e.kind ?? 'entry', amount: e.amount, text: e.text, receipt: e.receipt || null, splits: JSON.stringify(e.splits), costCenter: e.costCenter || book.costCenter,
    documentId: e.documentId, reversalOf: e.reversalOf, reason: e.reason, createdAt: new Date().toISOString(), createdBy: userId,
  })
}

export function saveEntry(db: Db, client: Client, book: Book, input: NewEntry, userId: number | null, id?: number): number {
  if (input.amount === 0) throw new AppError('Der Betrag fehlt.', 'amount')
  requireOpenDay(db, book, input.date)
  if (input.documentId) getDocument(db, client.id, input.documentId)
  const splits = checkSplits(db, client, book, input)
  return db.tx(() => {
    if (id) {
      const before = getEntry(db, client.id, id)
      if (before.bookId !== book.id) throw new AppError('Diese Zeile gehört zu einer anderen Kasse.')
      if (before.closingId) throw new AppError('Dieser Tag ist abgeschlossen. Korrigieren geht nur mit einem Storno.')
      if (before.kind !== 'entry') throw new AppError('Diese Zeile stammt aus einer Zählung oder einem Z-Bericht. Bitte löschen und dort neu erfassen.')
      db.update('cashEntries', id, { date: input.date, amount: input.amount, text: input.text, receipt: input.receipt || null, splits: JSON.stringify(splits), costCenter: input.costCenter || book.costCenter, documentId: input.documentId })
    } else id = insertEntry(db, book, { ...input, splits }, userId)
    requireCash(db, book)
    return id
  })
}

export function removeEntry(db: Db, clientId: number, id: number): CashEntry {
  const entry = getEntry(db, clientId, id)
  if (entry.closingId) throw new AppError('Dieser Tag ist abgeschlossen. Korrigieren geht nur mit einem Storno.')
  return db.tx(() => {
    db.run('DELETE FROM cashReports WHERE entryId = ?', [id])
    db.run('UPDATE cashCounts SET entryId = NULL WHERE entryId = ?', [id])
    if (entry.reversalOf) db.run('UPDATE cashReports SET cancelled = 0 WHERE entryId = ?', [entry.reversalOf])
    db.remove('cashEntries', id)
    requireCash(db, getBook(db, clientId, entry.bookId))
    return entry
  })
}

/** Takes a line of a closed day back on an open day. The old line stays as it is. */
export function reverseEntry(db: Db, book: Book, id: number, date: string, reason: string, userId: number | null): number {
  const e = getEntry(db, book.clientId, id)
  if (e.bookId !== book.id) throw new AppError('Diese Zeile gehört zu einer anderen Kasse.')
  if (!e.closingId) throw new AppError('Dieser Tag ist noch offen: Die Zeile lässt sich einfach ändern oder löschen.')
  if (e.reversalOf) throw new AppError('Ein Storno lässt sich nicht noch einmal stornieren. Bitte neu erfassen.')
  if (db.value('SELECT id FROM cashEntries WHERE reversalOf = ?', [id])) throw new AppError('Diese Zeile ist schon storniert.')
  requireOpenDay(db, book, date)
  return db.tx(() => {
    const created = insertEntry(db, book, { ...e, kind: 'reversal', date, amount: -e.amount, text: `Storno Nr. ${e.number}: ${e.text}`.slice(0, 120), splits: e.splits.map((s) => ({ ...s, amount: -s.amount })), reversalOf: id, reason }, userId)
    db.run('UPDATE cashReports SET cancelled = 1 WHERE entryId = ?', [id])
    requireCash(db, book)
    return created
  })
}

/** The firm assigns accounts after the day was closed; the cash facts stay untouched. */
export function assign(db: Db, client: Client, book: Book, id: number, input: { splits: Split[]; costCenter: string | null }): void {
  const e = getEntry(db, client.id, id)
  if (e.transferredAt) throw new AppError('Diese Zeile steht schon in der Buchführung. Bitte dort ändern.')
  if (e.kind === 'reversal') throw new AppError('Ein Storno folgt immer der stornierten Zeile.')
  db.update('cashEntries', id, { splits: JSON.stringify(checkSplits(db, client, book, { ...e, ...input })), costCenter: input.costCenter || book.costCenter })
}
