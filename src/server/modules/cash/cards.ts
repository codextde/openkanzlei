import { cashAccounts } from '../../../core/cash/report.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import type { Book } from './books.ts'

export interface CardRow {
  id: number
  date: string
  text: string | null
  doc1: string | null
  contra: string
  amount: number
  balance: number
}

/** Card sales on their way to the bank: the clearing account with its running balance. */
export function cardMoves(db: Db, client: Client, book: Book): { account: string; name: string; rows: CardRow[]; balance: number } | null {
  if (!book.cardAccount) return null
  let balance = 0
  const rows = db.all<Omit<CardRow, 'balance'>>(
    `SELECT e.id, e.date, e.text, e.doc1, CASE WHEN e.account = $account THEN e.contra ELSE e.account END AS contra, SUM(p.debit - p.credit) AS amount
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = $clientId AND p.account = $account AND p.phase <> 'open' GROUP BY e.id ORDER BY e.date, e.id`,
    { clientId: client.id, account: book.cardAccount },
  ).map((r) => ({ ...r, balance: (balance += r.amount) }))
  return { account: book.cardAccount, name: getChart(db, client).get(book.cardAccount)?.name ?? '', rows, balance }
}

/** The provider keeps a fee and pays out the rest. Books the fee; the payout comes with the bank statement. */
export function settleCards(db: Db, client: Client, book: Book, input: { date: string; gross: number; payout: number; taxed: boolean; text: string }, userId: number | null): number {
  const moves = cardMoves(db, client, book)
  if (!moves) throw new AppError('Diese Kasse hat noch keine Kartenzahlungen.')
  const fee = input.gross - input.payout
  if (fee <= 0) throw new AppError('Die Auszahlung muss kleiner sein als die Kartenumsätze. Ohne Gebühr ist nichts zu buchen.', 'payout')
  if (input.gross > moves.balance) throw new AppError(`Offen sind nur ${formatEuro(moves.balance)}.`, 'gross')
  if (fee > input.gross / 5) throw new AppError(`Eine Gebühr von ${formatEuro(fee)} ist ungewöhnlich hoch. Bitte die Beträge prüfen.`, 'payout')
  const chart = getChart(db, client)
  const [id] = post(db, client.id, [{ date: input.date, amount: fee, side: 'S', account: chart.std(cashAccounts[client.chart].fees), contra: moves.account, taxKey: input.taxed && client.vatMethod !== 'none' ? '9' : null, text: input.text.slice(0, 60), cost1: book.costCenter }], { userId, origin: 'cash' })
  return id!
}
