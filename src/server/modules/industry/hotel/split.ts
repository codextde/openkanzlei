import { type SplitInput, SplitError, type SplitLine, split } from '../../../../core/industry/hotel/split.ts'
import type { Role } from '../../../../core/industry/hotel/roles.ts'
import { formatDate } from '../../../../core/dates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import { listBooks } from '../../cash/books.ts'
import { removeEntry, saveEntry } from '../../cash/entries.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { hotelOf } from './settings.ts'

export interface Proposed extends SplitLine {
  account: string
  name: string
  taxKey: string | null
}

/** The same amounts with their accounts. An account without automatic tax gets the key of its rate. */
export function propose(db: Db, client: Client, input: SplitInput): Proposed[] {
  const chart = getChart(db, client)
  const { accounts } = hotelOf(db, client)
  const at = (role: Role) => {
    const account = chart.get(accounts[role])
    if (!account) throw new AppError(`Das Konto ${accounts[role]} fehlt. Unter „Konten und Sätze“ lässt es sich anlegen.`)
    return account
  }
  try {
    return split(input).map((l) => {
      const account = at(l.role)
      return { ...l, account: account.nr, name: account.name, taxKey: account.auto || client.vatMethod === 'none' ? null : l.rate === 7 ? '2' : '3' }
    })
  } catch (error) {
    if (error instanceof SplitError) throw new AppError(error.message)
    throw error
  }
}

export interface Booked {
  id: number
  date: string
  kind: SplitInput['kind']
  text: string
  doc1: string | null
  money: string
  gross: number
  entryIds: number[]
  cashEntryId: number | null
}
type Stored = Omit<Booked, 'entryIds'> & { entryIds: string }
export const splitsOf = (db: Db, clientId: number, from: string, to: string): Booked[] =>
  readRows('Aufteilung', db.all<Stored>('SELECT id, date, kind, text, doc1, money, gross, entryIds, cashEntryId FROM hotelSplits WHERE clientId = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC', [clientId, from, to]), (r) => ({ ...r, entryIds: json<number[]>(r.entryIds, []) }))

const tillOf = (db: Db, clientId: number, account: string) => listBooks(db, clientId).find((b) => b.active && b.account === account)

/** Books each part on its account. When the money goes into a cash book kept here, it becomes one line of that book. */
export function bookSplit(db: Db, client: Client, i: { input: SplitInput; money: string; text: string; doc1?: string | null }, userId: number | null): { id: number; cash: boolean } {
  return db.tx(() => {
    const chart = getChart(db, client)
    const money = chart.get(i.money)
    if (!money || !(money.cash || money.bank || money.kind === 'customer' || money.kind === 'asset')) throw new AppError('Bitte Kasse, Bank oder ein Geldtransitkonto wählen.', 'money')
    const lines = propose(db, client, i.input)
    const gross = sum(lines.map((l) => l.gross))
    if (gross <= 0) throw new AppError('Der Betrag fehlt.', 'amount')
    const text = i.text.trim() || 'Einnahmen'
    const book = tillOf(db, client.id, money.nr)
    let entryIds: number[] = []
    let cashEntryId: number | null = null
    if (book) {
      cashEntryId = saveEntry(db, client, book, { date: i.input.date, amount: gross, text, receipt: i.doc1 ?? null, costCenter: null, documentId: null, splits: lines.map((l) => ({ account: l.account, taxKey: l.taxKey, amount: l.gross })) }, userId)
    } else {
      const entries = lines.map((l): EntryInput => ({ date: i.input.date, amount: l.gross, side: 'S', account: money.nr, contra: l.account, taxKey: l.taxKey, doc1: i.doc1 ?? null, text: text.slice(0, 60) }))
      entryIds = post(db, client.id, entries, { userId, origin: money.cash ? 'cash' : 'manual' })
    }
    const id = db.insert('hotelSplits', { clientId: client.id, date: i.input.date, kind: i.input.kind, input: JSON.stringify(i.input), money: money.nr, text, doc1: i.doc1 ?? null, gross, entryIds: JSON.stringify(entryIds), cashEntryId, createdAt: new Date().toISOString(), createdBy: userId })
    return { id, cash: Boolean(book) }
  })
}

export function undoSplit(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    const row = db.one<Stored>('SELECT * FROM hotelSplits WHERE id = ? AND clientId = ?', [id, client.id])
    if (!row) throw new AppError('Diese Aufteilung gibt es nicht.', undefined, 404)
    if (row.cashEntryId && db.value('SELECT 1 FROM cashEntries WHERE id = ? AND clientId = ?', [row.cashEntryId, client.id])) removeEntry(db, client.id, row.cashEntryId)
    for (const entryId of json<number[]>(row.entryIds, [])) {
      if (!db.value('SELECT 1 FROM entries WHERE id = ? AND clientId = ?', [entryId, client.id])) continue
      if (getEntry(db, client.id, entryId).journalNo === null) deleteEntry(db, client.id, entryId, userId)
      else if (!db.value('SELECT 1 FROM entries WHERE reversalOf = ?', [entryId])) reverseEntry(db, client.id, entryId, { userId, text: `Storno Aufteilung ${formatDate(row.date)}` })
    }
    db.remove('hotelSplits', id)
  })
}
