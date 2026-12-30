import { addDays, diffDays, formatDate } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { bookTransaction } from '../bank/booking.ts'
import { takeBack } from '../bank/runs.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'

/** What an entry belongs to. */
export type Source = { paymentId: number } | { distributionId: number }
export interface ProposedEntry {
  date: string
  debit: string
  debitName: string
  credit: string
  creditName: string
  amount: Cents
  text: string
  /** Line of a bank statement that waits for this booking; the entry is made from it. */
  statement: { id: number; date: string; name: string | null } | null
}
export interface BookingProposal {
  entries: ProposedEntry[]
  /** In the books already, for instance from the bank import; it is only linked. */
  known: { date: string; text: string | null; entryIds: number[] } | null
  /** Why nothing can be booked. */
  problem: string | null
  /** false: possible, but rarely wanted, such as private income tax. */
  usual: boolean
}
/** Debit, credit, amount; a negative amount turns it round. */
export type Move = [debit: string, credit: string, amount: Cents, text: string]

/** Days between the entry in the tax account and the one in the books. */
const nearby = 10
const live = 'e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)'

/** Entries that move money on one of these accounts and belong to nothing else here. */
export function moved(db: Db, client: Client, q: { accounts: string[]; from: string; to: string }): { id: number; date: string; text: string | null; amount: Cents }[] {
  const chart = getChart(db, client)
  const rows = db.all<{ id: number; date: string; text: string | null; account: string; amount: Cents }>(
    `SELECT e.id, e.date, e.text, p.account, p.debit - p.credit AS amount FROM entries e JOIN postings p ON p.entryId = e.id
     WHERE e.clientId = $clientId AND e.date BETWEEN $from AND $to AND e.phase <> 'open' AND e.book IN ('all','hgb') AND ${live} AND NOT EXISTS (SELECT 1 FROM taxEntries t WHERE t.entryId = e.id) ORDER BY e.id`,
    { clientId: client.id, from: q.from, to: q.to })
  const own = new Set(q.accounts)
  return [...Map.groupBy(rows, (r) => r.id).values()].flatMap((lines) => {
    // A provision or its release moves no money.
    if (lines.some((l) => !own.has(l.account) && chart.get(l.account)?.hgb?.startsWith('guv.'))) return []
    const amount = sum(lines.filter((l) => own.has(l.account)).map((l) => l.amount))
    return amount ? [{ id: lines[0]!.id, date: lines[0]!.date, text: lines[0]!.text, amount }] : []
  })
}

/** What already moves this amount: one entry, two of the same day (tax and surcharge), or all of a day. */
export function findBooked(db: Db, client: Client, q: { accounts: string[]; amount: Cents; from: string; to: string }): BookingProposal['known'] {
  const found = moved(db, client, { accounts: q.accounts, from: addDays(q.from, -nearby), to: addDays(q.to, nearby) })
    .sort((a, b) => Math.abs(diffDays(a.date, q.from)) - Math.abs(diffDays(b.date, q.from)))
  const hit = (list: typeof found) => ({ date: list[0]!.date, text: list[0]!.text, entryIds: list.map((e) => e.id) })
  const single = found.find((e) => e.amount === q.amount)
  if (single) return hit([single])
  for (const day of Map.groupBy(found, (e) => e.date).values()) {
    for (const a of day) for (const b of day) if (a.id < b.id && a.amount + b.amount === q.amount) return hit([a, b])
    if (day.length > 2 && sum(day.map((e) => e.amount)) === q.amount) return hit(day)
  }
  return null
}

/** The account the client pays from. */
export const payingAccount = (db: Db, client: Client): string =>
  db.value<string>("SELECT account FROM bankAccounts WHERE clientId = ? AND active = 1 AND kind = 'giro' ORDER BY id LIMIT 1", [client.id]) ?? getChart(db, client).std(client.chart === 'skr03' ? '1200' : '1800')

/** A line of a statement with this amount that nobody has booked yet. */
function waiting(db: Db, client: Client, date: string, amount: Cents, taken: number[]): (NonNullable<ProposedEntry['statement']> & { account: string }) | null {
  return db.one(
    `SELECT t.id, t.date, t.name, a.account FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId
     WHERE t.clientId = $clientId AND t.amount = $amount AND t.ignored = 0 AND t.date BETWEEN $from AND $to AND t.id NOT IN (SELECT value FROM json_each($taken)) AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id)
     ORDER BY ABS(julianday(t.date) - julianday($date)) LIMIT 1`,
    { clientId: client.id, amount, date, from: addDays(date, -nearby), to: addDays(date, nearby), taken: JSON.stringify(taken) })
}

/** Turns moves into entries people can read; one that touches the paying account takes its line of the bank statement along. */
export function toEntries(db: Db, client: Client, date: string, bank: string, moves: Move[]): ProposedEntry[] {
  const chart = getChart(db, client)
  const name = (nr: string) => chart.get(nr)?.name ?? ''
  const taken: number[] = []
  return moves.filter(([, , amount]) => amount !== 0).map(([a, b, signed, text]) => {
    let [debit, credit] = signed < 0 ? [b, a] : [a, b]
    const amount = Math.abs(signed)
    const line = credit === bank ? waiting(db, client, date, -amount, taken) : debit === bank ? waiting(db, client, date, amount, taken) : null
    if (line) {
      taken.push(line.id)
      if (credit === bank) credit = line.account
      else debit = line.account
    }
    return { date: line?.date ?? date, debit, debitName: name(debit), credit, creditName: name(credit), amount, text: text.slice(0, 60), statement: line && { id: line.id, date: line.date, name: line.name } }
  })
}

/** null when the day can be booked. */
export function dayProblem(db: Db, clientId: number, date: string): string | null {
  const fy: FiscalYear | null = fiscalYearAt(db, clientId, date)
  if (!fy) return `Für den ${formatDate(date)} ist kein Wirtschaftsjahr angelegt.`
  return fy.status === 'closed' ? `Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.` : null
}

/** Books or links a proposal. */
export function book(db: Db, client: Client, source: Source, p: BookingProposal, userId: number | null): 'posted' | 'linked' {
  const link = (entryId: number, own: boolean) => db.insert('taxEntries', { entryId, ...source, own })
  if (p.known) {
    for (const id of p.known.entryIds) link(id, false)
    return 'linked'
  }
  if (p.problem) throw new AppError(p.problem, 'date')
  const origin = 'paymentId' in source ? `tax:payment:${source.paymentId}` : `tax:distribution:${source.distributionId}`
  db.tx(() => {
    for (const e of p.entries) {
      if (e.statement) {
        const bank = db.one<{ account: string; amount: Cents }>('SELECT a.account, t.amount FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId WHERE t.id = ?', [e.statement.id])!
        bookTransaction(db, client, { id: e.statement.id, lines: [{ amount: bank.amount, contra: e.debit === bank.account ? e.credit : e.debit, text: e.text, taxKey: '40' }] }, userId)
        for (const { entryId } of db.all<{ entryId: number }>('SELECT entryId FROM bankLinks WHERE transactionId = ?', [e.statement.id])) link(entryId, true)
      } else for (const id of post(db, client.id, [{ date: e.date, amount: e.amount, side: 'S', account: e.debit, contra: e.credit, taxKey: '40', text: e.text, origin }], { userId })) link(id, true)
    }
  })
  return 'posted'
}

/** Takes the entries made from here out of the books again; what a bank statement proves, or somebody else booked, stays. */
export function unbook(db: Db, clientId: number, source: Source, userId: number | null): void {
  const [column, id] = 'paymentId' in source ? ['paymentId', source.paymentId] : ['distributionId', source.distributionId]
  const own = db.all<{ entryId: number }>(`SELECT t.entryId FROM taxEntries t JOIN entries e ON e.id = t.entryId WHERE t.${column} = ? AND t.own = 1 AND ${live} AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.entryId = t.entryId)`, [id])
  db.run(`DELETE FROM taxEntries WHERE ${column} = ?`, [id])
  for (const { entryId } of own) takeBack(db, clientId, entryId, userId)
}

/** Payments or distributions with entries that still count. */
export const bookedSources = (db: Db, clientId: number, column: 'paymentId' | 'distributionId'): Set<number> =>
  new Set(db.all<{ id: number }>(`SELECT DISTINCT t.${column} AS id FROM taxEntries t JOIN entries e ON e.id = t.entryId WHERE e.clientId = ? AND t.${column} IS NOT NULL AND ${live}`, [clientId]).map((r) => r.id))
