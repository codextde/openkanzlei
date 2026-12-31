import { nameKey } from '../../../core/bank/names.ts'
import type { ProposalLine } from '../../../core/bank/match.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { onPosted, post } from '../ledger/service.ts'
import { type BankAccount, bookedSql, getBankAccount, specialAccounts } from './accounts.ts'
import { rateOn, toEuro } from './rates.ts'
import { followReversal } from './recalls.ts'
import { toTransaction, type TransactionRow } from './proposals.ts'
import { takeBack } from './runs.ts'

export interface BookItem {
  id: number
  lines: ProposalLine[]
  /** Use these existing bookings instead of new ones. */
  entryIds?: number[]
  paymentIds?: number[]
}

export function getTransaction(db: Db, clientId: number, id: number): TransactionRow {
  const row = db.one<Parameters<typeof toTransaction>[0]>('SELECT * FROM bankTransactions WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Umsatz gibt es nicht.')
  return toTransaction(row)
}
const hasLinks = (db: Db, id: number) => db.value('SELECT 1 FROM bankLinks WHERE transactionId = ? LIMIT 1', [id]) !== null

/** Books one statement line, or links it to bookings that are already there. */
export function bookTransaction(db: Db, client: Client, item: BookItem, userId: number | null): void {
  const tx = getTransaction(db, client.id, item.id)
  if (hasLinks(db, tx.id)) throw new AppError(`Der Umsatz vom ${formatDate(tx.date)} über ${formatCents(tx.amount)} ist schon gebucht.`)
  const account = getBankAccount(db, client.id, tx.bankAccountId)
  if (item.entryIds?.length) {
    for (const entryId of item.entryIds) {
      if (!db.value('SELECT 1 FROM postings WHERE entryId = ? AND clientId = ? AND account = ? LIMIT 1', [entryId, client.id, account.account])) throw new AppError(`Diese Buchung berührt das Konto ${account.account} nicht.`)
      if (db.value('SELECT 1 FROM bankLinks WHERE entryId = ?', [entryId])) throw new AppError('Diese Buchung gehört schon zu einem anderen Umsatz.')
      db.insert('bankLinks', { transactionId: tx.id, entryId })
    }
    const booked = db.value<number>(`SELECT ${bookedSql} FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId WHERE t.id = ?`, [tx.id])!
    if (booked !== tx.amount) throw new AppError(`Die Buchungen ergeben ${formatCents(booked)}, der Umsatz ${formatCents(tx.amount)}.`)
  } else {
    const lines = item.lines.filter((l) => l.amount !== 0)
    const total = sum(lines.map((l) => l.amount))
    if (lines.length === 0) throw new AppError('Bitte ein Gegenkonto angeben.', 'contra')
    if (account.currency !== 'EUR') checkRate(db, account, tx, total)
    else if (total !== tx.amount) throw new AppError(`Die Aufteilung ergibt ${formatCents(total)}, der Umsatz ist ${formatCents(tx.amount)}.`, 'amount')
    const ids = post(db, client.id, entriesOf(db, client, account, tx, lines), { userId, origin: 'bank' })
    for (const entryId of ids) db.insert('bankLinks', { transactionId: tx.id, entryId })
    if (!account.trust) learn(db, client, tx, lines)
  }
  for (const id of item.paymentIds ?? []) if (db.value("SELECT 1 FROM bankPayments p WHERE p.id = ? AND p.clientId = ? AND p.transactionId <> ? AND EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = p.transactionId)", [id, client.id, tx.id])) throw new AppError('Diese Zahlung ist schon mit einem anderen Umsatz gebucht. Bitte die Seite neu laden.')
  for (const id of item.paymentIds ?? []) db.run("UPDATE bankPayments SET transactionId = ? WHERE id = ? AND clientId = ? AND status = 'exported'", [tx.id, id, client.id])
  followReversal(db, client.id, tx)
  if (tx.ignored) db.update('bankTransactions', tx.id, { ignored: 0 })
}

const quote = (rate: number) => rate.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
/** On an account in another currency the euro are typed or come from the rate; a slip of the keyboard shows in the rate. */
function checkRate(db: Db, account: BankAccount, tx: TransactionRow, total: number): void {
  if (Math.sign(total) !== Math.sign(tx.amount)) throw new AppError('Der Betrag in Euro fehlt oder hat das falsche Vorzeichen.', 'amount')
  const known = rateOn(db, account.currency, tx.date)
  const used = tx.amount / total
  if (known && Math.abs(used / known.rate - 1) > 0.1) throw new AppError(`Das ergibt einen Kurs von ${quote(used)}. Die EZB nennt für den ${formatDate(known.date)} ${quote(known.rate)}. Bitte den Betrag in Euro prüfen.`, 'amount')
}

/** Entries of a statement line. An invoice in another currency closes with its value in the books, the rest is gain or loss. */
function entriesOf(db: Db, client: Client, account: BankAccount, tx: TransactionRow, lines: ProposalLine[]): EntryInput[] {
  const nr = specialAccounts(db, client)
  const incoming = tx.amount > 0
  const side = (amount: number) => (amount > 0 ? ('S' as const) : ('H' as const))
  const moves: ProposalLine[] = []
  const closing: EntryInput[] = []
  const common = { date: tx.date, origin: `bank:${tx.id}` }
  for (const l of lines) {
    const missing = (l.settles ?? l.amount) - l.amount
    if (missing === 0) {
      moves.push(l)
      continue
    }
    if (!getChart(db, client).get(l.contra)?.partnerId || Math.sign(l.settles!) !== Math.sign(l.amount)) throw new AppError('Eine Kursdifferenz gibt es nur beim Ausgleich eines Debitors oder Kreditors.', 'settles')
    const text = `Kursdifferenz ${l.doc1 ?? tx.name ?? ''}`.trim().slice(0, 60)
    if (Math.sign(missing) === Math.sign(l.amount)) {
      moves.push(l)
      closing.push({ ...common, amount: Math.abs(missing), side: side(missing), account: incoming ? nr.loss : nr.gain, contra: l.contra, doc1: l.doc1, text })
    } else moves.push({ ...l, amount: l.settles! }, { amount: -missing, contra: incoming ? nr.gain : nr.loss, doc1: l.doc1, text })
  }
  const total = sum(moves.map((l) => l.amount))
  const fx = account.currency !== 'EUR' ? { currency: account.currency, amount: tx.amount } : tx.fxCurrency && lines.length === 1 ? { currency: tx.fxCurrency, amount: Math.sign(tx.amount) * tx.fxAmount! } : null
  const quoted = fx && rateOn(db, fx.currency, tx.date)?.rate
  const fxRate = fx && (quoted && toEuro(fx.amount, quoted) === total ? quoted : Math.round((fx.amount / total) * 1e6) / 1e6)
  let left = fx?.amount ?? 0
  return [
    ...moves.map((l, i) => {
      const share = i === moves.length - 1 ? left : Math.round(((fx?.amount ?? 0) * l.amount) / total)
      left -= share
      return {
        ...common, amount: Math.abs(l.amount), side: side(l.amount), account: account.account, contra: l.contra, taxKey: l.taxKey, doc1: l.doc1, text: l.text || tx.name || tx.text.slice(0, 60),
        discount: l.discount, cost1: l.cost1, cost2: l.cost2, documentId: l.documentId ?? tx.documentId, ...(fx && { currency: fx.currency, fxAmount: Math.abs(share), fxRate }),
      }
    }),
    ...closing,
  ]
}

/** Remembers where the payments of this partner go. A correction replaces what was learned before. */
function learn(db: Db, client: Client, tx: TransactionRow, lines: ProposalLine[]): void {
  const { transit, fees } = specialAccounts(db, client)
  const main = lines.filter((l) => !(l.contra === fees && tx.fee > 0))
  const [line] = main
  if (main.length !== 1 || !line || line.contra === transit || tx.returned) return
  const iban = tx.iban
  const name = iban ? null : nameKey(tx.name) || null
  if (!iban && !name) return
  // An open item says the account by itself; only a new IBAN is worth keeping.
  if (getChart(db, client).get(line.contra)?.partnerId && (!iban || db.value('SELECT 1 FROM partners WHERE clientId = ? AND account = ? AND iban = ?', [client.id, line.contra, iban]))) return
  const direction = tx.amount > 0 ? 'in' : 'out'
  const known = db.one<{ id: number; account: string; taxKey: string | null }>("SELECT id, account, taxKey FROM bankRules WHERE clientId = ? AND source = 'learned' AND iban IS ? AND name IS ? AND direction = ?", [client.id, iban, name, direction])
  const same = known && known.account === line.contra && (known.taxKey ?? '') === (line.taxKey ?? '')
  if (!known) db.insert('bankRules', { clientId: client.id, iban, name, direction, account: line.contra, taxKey: line.taxKey || null, cost1: line.cost1, cost2: line.cost2, source: 'learned', hits: 1, createdAt: new Date().toISOString() })
  else if (same) db.run('UPDATE bankRules SET hits = hits + 1 WHERE id = ?', [known.id])
  else db.run('UPDATE bankRules SET account = ?, taxKey = ?, cost1 = ?, cost2 = ?, hits = 1, active = 1 WHERE id = ?', [line.contra, line.taxKey || null, line.cost1 ?? null, line.cost2 ?? null, known.id])
}

/** The statement line is open again. Bookings made from it are deleted or cancelled, linked ones stay. */
export function undoTransaction(db: Db, clientId: number, id: number, userId: number | null): void {
  const tx = getTransaction(db, clientId, id)
  const links = db.all<{ entryId: number; origin: string | null }>('SELECT l.entryId, e.origin FROM bankLinks l JOIN entries e ON e.id = l.entryId WHERE l.transactionId = ?', [id])
  if (links.length === 0) throw new AppError('Dieser Umsatz ist nicht gebucht.')
  db.run('DELETE FROM bankLinks WHERE transactionId = ?', [id])
  for (const l of links) if (l.origin === `bank:${id}`) takeBack(db, clientId, l.entryId, userId)
  db.run('UPDATE bankPayments SET transactionId = NULL WHERE transactionId = ?', [id])
  db.run('UPDATE bankRecalls SET transactionId = NULL WHERE transactionId = ?', [id])
  writeAudit(db, userId, clientId, 'undo', 'bankTransaction', id, { date: tx.date, amount: tx.amount })
}

/** A line booked from the bank and cancelled in the journal waits here again. */
onPosted((db, { entry }) => {
  const original = entry.origin?.match(/^reversal:(\d+)$/)?.[1]
  if (original) db.run('DELETE FROM bankLinks WHERE entryId = ?', [Number(original)])
})

/** Books many at once; what does not work stays open and says why. */
export function bookMany(db: Db, clientId: number, list: BookItem[], userId: number | null): { booked: number; failed: { id: number; error: string }[] } {
  const client = getClient(db, clientId)
  const failed: { id: number; error: string }[] = []
  for (const item of list) {
    try {
      db.tx(() => bookTransaction(db, client, item, userId))
    } catch (error) {
      if (list.length === 1) throw error
      failed.push({ id: item.id, error: (error as Error).message })
    }
  }
  return { booked: list.length - failed.length, failed }
}
