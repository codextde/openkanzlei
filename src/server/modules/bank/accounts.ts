import { addDays } from '../../../core/dates.ts'
import { isIban } from '../../../core/checks.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { cleanIban } from '../../../core/einvoice/ids.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'

export const accountKinds = { giro: 'Girokonto', savings: 'Tagesgeld, Festgeld', loan: 'Darlehen', card: 'Kreditkarte', wallet: 'PayPal, Stripe und andere' } as const

export interface BankAccount {
  id: number
  clientId: number
  kind: keyof typeof accountKinds
  name: string
  /** Ledger account. */
  account: string
  iban: string | null
  bic: string | null
  bankName: string | null
  holder: string | null
  /** From here on statements are kept; the balance of the bank on the evening before. */
  startDate: string | null
  startBalance: number | null
  active: number
  currency: string
  /** Anderkonto: money of others. It is not booked with the normal proposals and pays nothing. */
  trust: number
  createdAt: string
}

/** Accounts the bank module books to by itself. */
export const special = {
  // gain, loss: exchange differences of payments; those of the year-end valuation (§ 256a HGB) have accounts of their own.
  skr03: { transit: '1360', fees: '4970', salary: '1740', tax: '1741', vat: '1780', social: '1742', gain: '2661', loss: '2151', trust: '1592' },
  skr04: { transit: '1460', fees: '6855', salary: '3720', tax: '3730', vat: '3820', social: '3740', gain: '4847', loss: '6881', trust: '1374' },
} as const
export function specialAccounts(db: Db, client: Client) {
  const { std } = getChart(db, client)
  return Object.fromEntries(Object.entries(special[client.chart]).map(([k, nr]) => [k, std(nr)])) as Record<keyof (typeof special)['skr03'], string>
}

export const bankAccounts = (db: Db, clientId: number): BankAccount[] => db.all<BankAccount>('SELECT * FROM bankAccounts WHERE clientId = ? ORDER BY active DESC, account', [clientId])

export function getBankAccount(db: Db, clientId: number, id: number): BankAccount {
  const row = db.one<BankAccount>('SELECT * FROM bankAccounts WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Bankkonto gibt es nicht.')
  return row
}

/** Movement of a ledger account up to a day over all years; opening balances count only in the first one. */
export function ledgerBalance(db: Db, clientId: number, nr: string, date: string): number {
  return db.value<number>(
    `SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = $clientId AND account = $nr AND date <= $date AND book IN ('all','hgb')
       AND (phase <> 'open' OR fiscalYearId = (SELECT f.id FROM postings p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = $clientId AND p.account = $nr ORDER BY f.start LIMIT 1))`,
    { clientId, nr, date },
  )!
}

/** Bank accounts of the chart without a bank account here, those with bookings first. */
export function freeLedgerAccounts(db: Db, client: Client): { nr: string; name: string; used: boolean }[] {
  const taken = new Set(db.all<{ account: string }>('SELECT account FROM bankAccounts WHERE clientId = ?', [client.id]).map((r) => r.account))
  const used = new Set(db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ?', [client.id]).map((r) => r.account))
  return getChart(db, client)
    .all()
    .filter((a) => a.bank && !taken.has(a.nr))
    .map((a) => ({ nr: a.nr, name: a.name, used: used.has(a.nr) }))
    .sort((a, b) => Number(b.used) - Number(a.used))
}

export interface AccountInput {
  kind: BankAccount['kind']
  name: string
  account: string
  iban?: string | null
  bic?: string | null
  holder?: string | null
  startDate?: string | null
  startBalance?: number | null
  active?: boolean
  currency?: string
  trust?: boolean
}
export function saveBankAccount(db: Db, client: Client, input: AccountInput, id?: number): number {
  const ledger = getChart(db, client).get(input.account)
  if (!ledger) throw new AppError(`Konto ${input.account} gibt es im Kontenplan nicht.`, 'account')
  if (ledger.kind !== 'asset' && ledger.kind !== 'liability') throw new AppError('Bitte ein Bestandskonto wählen, zum Beispiel ein Bankkonto.', 'account')
  const iban = cleanIban(input.iban ?? '') || null
  if (iban && !isIban(iban)) throw new AppError('Die IBAN stimmt nicht. Bitte die Ziffern vergleichen.', 'iban')
  if (db.value('SELECT id FROM bankAccounts WHERE clientId = ? AND account = ? AND id IS NOT ?', [client.id, ledger.nr, id ?? null])) throw new AppError(`Zu Konto ${ledger.nr} gibt es schon ein Bankkonto.`, 'account')
  const before = id ? getBankAccount(db, client.id, id) : null
  const currency = input.currency ?? before?.currency ?? 'EUR'
  if (iban && db.value('SELECT id FROM bankAccounts WHERE clientId = ? AND iban = ? AND currency = ? AND id IS NOT ?', [client.id, iban, currency, id ?? null])) throw new AppError('Diese IBAN ist schon angelegt.', 'iban')
  const bank = bankOf(iban)
  const row = {
    kind: input.kind, name: input.name.trim(), account: ledger.nr, iban, bic: input.bic?.trim() || bank?.bic || null, bankName: bank?.name ?? null, holder: input.holder?.trim() || null,
    startDate: input.startDate ?? null, startBalance: input.startBalance ?? null, active: input.active ?? true, currency, trust: input.trust ?? Boolean(before?.trust),
  }
  if (!before) return db.insert('bankAccounts', { ...row, clientId: client.id, createdAt: new Date().toISOString() })
  if (before.currency !== currency && db.value('SELECT 1 FROM bankTransactions WHERE bankAccountId = ? LIMIT 1', [before.id])) throw new AppError('Zu diesem Konto gibt es schon Umsätze. Die Währung bleibt deshalb.', 'currency')
  if (before.account !== ledger.nr && db.value('SELECT 1 FROM bankLinks l JOIN bankTransactions t ON t.id = l.transactionId WHERE t.bankAccountId = ? LIMIT 1', [before.id])) throw new AppError('Von diesem Bankkonto sind schon Umsätze gebucht. Das Sachkonto bleibt deshalb.', 'account')
  db.update('bankAccounts', before.id, row)
  return before.id
}

/** The comparison with the books begins with the first statement that is to be booked: an earlier one moves the start back. */
export const startAt = (db: Db, id: number, date: string, balance: number) => db.run('UPDATE bankAccounts SET startDate = $date, startBalance = $balance WHERE id = $id AND (startBalance IS NULL OR startDate > $date)', { id, date, balance })

/** What a booking moves on the bank account, in the currency of the account. */
const moved = (currency: string) => `SUM(CASE WHEN ${currency} = 'EUR' THEN p.debit - p.credit WHEN e.currency = ${currency} THEN CASE WHEN p.debit > p.credit THEN e.fxAmount ELSE -e.fxAmount END ELSE 0 END)`
/** State of each statement line: what its bookings add up to on the bank account. */
export const bookedSql = `(SELECT COALESCE(${moved('a.currency')}, 0) FROM bankLinks l JOIN postings p ON p.entryId = l.entryId JOIN entries e ON e.id = l.entryId WHERE l.transactionId = t.id AND p.account = a.account)`
/** Bookings on the bank account no statement line stands behind; a cancelled pair does not count. Knows $clientId, $nr, $currency, $from, $to. */
export const loneEntriesSql = `SELECT * FROM (SELECT e.id, e.date, e.text, e.doc1, CASE WHEN e.account = $nr THEN e.contra ELSE e.account END AS contra, ${moved('$currency')} AS amount FROM entries e JOIN postings p ON p.entryId = e.id
  WHERE e.clientId = $clientId AND p.account = $nr AND e.phase <> 'open' AND e.book IN ('all','hgb') AND e.date >= $from AND e.date <= $to
    AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.entryId = e.id) AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) GROUP BY e.id) WHERE amount <> 0`

/** Balance of an account in another currency by the books: from the first statement on, because balances carried forward are in euro only. */
export function currencyBalance(db: Db, a: BankAccount, date: string): number {
  const booked = db.value<number>(
    `SELECT COALESCE(${moved('$currency')}, 0) FROM entries e JOIN postings p ON p.entryId = e.id WHERE e.clientId = $clientId AND p.account = $nr AND e.phase <> 'open' AND e.book IN ('all','hgb') AND e.date >= $from AND e.date <= $date`,
    { clientId: a.clientId, nr: a.account, currency: a.currency, from: a.startDate ?? '0000-01-01', date },
  )!
  return (a.startBalance ?? 0) + booked
}

export interface Reconciliation {
  /** Day of the last statement; null without any. */
  date: string | null
  bank: number | null
  ledger: number
  difference: number | null
  /** Why they differ; the parts add up to the difference. */
  start: number
  open: { count: number; amount: number }
  lone: { count: number; amount: number }
  /** Lines in the archive that count for the balance but were never booked. */
  archived: { count: number; amount: number }
  shifted: number
}

/** Balance of the bank against the ledger on the day of the last statement up to `until`. */
export function reconcile(db: Db, a: BankAccount, until: string): Reconciliation {
  const foreign = a.currency !== 'EUR'
  const inBooks = (date: string) => (foreign ? currencyBalance(db, a, date) : ledgerBalance(db, a.clientId, a.account, date))
  const statement = db.one<{ toDate: string; closing: number }>('SELECT toDate, closing FROM bankStatements WHERE bankAccountId = ? AND closing IS NOT NULL AND toDate <= ? ORDER BY toDate DESC, id DESC LIMIT 1', [a.id, until])
  const lines = db.one<{ last: string | null; sum: number }>('SELECT MAX(date) AS last, COALESCE(SUM(amount), 0) AS sum FROM bankTransactions WHERE bankAccountId = ? AND date <= ?', [a.id, until])!
  const date = [statement?.toDate, lines.last].filter((d): d is string => Boolean(d)).sort().at(-1) ?? null
  if (!date) return { date: null, bank: null, ledger: inBooks(until), difference: null, start: 0, open: { count: 0, amount: 0 }, lone: { count: 0, amount: 0 }, archived: { count: 0, amount: 0 }, shifted: 0 }
  const later = statement ? db.value<number>('SELECT COALESCE(SUM(amount), 0) FROM bankTransactions WHERE bankAccountId = ? AND date > ? AND date <= ?', [a.id, statement.toDate, date])! : 0
  const bank = statement ? statement.closing + later : a.startBalance === null ? null : a.startBalance + lines.sum
  const ledger = inBooks(date)
  const from = a.startDate ?? '0000-01-01'
  const unbooked = (where: string) =>
    db.one<{ count: number; amount: number }>(
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount - booked), 0) AS amount FROM (SELECT t.amount, ${bookedSql} AS booked FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId WHERE a.id = $id AND t.date <= $date AND ${where}) WHERE amount <> booked`,
      { id: a.id, date, from },
    )!
  const open = unbooked('t.archived = 0')
  const archived = unbooked('t.archived = 1 AND t.date >= $from')
  const lone = db.one<{ count: number; amount: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount FROM (${loneEntriesSql})`, { clientId: a.clientId, nr: a.account, currency: a.currency, from, to: date })!
  const start = !foreign && a.startDate && a.startBalance !== null ? a.startBalance - ledgerBalance(db, a.clientId, a.account, addDays(a.startDate, -1)) : 0
  const difference = bank === null ? null : bank - ledger
  return { date, bank, ledger, difference, start, open, lone, archived, shifted: difference === null ? 0 : difference - start - open.amount - archived.amount + lone.amount }
}
