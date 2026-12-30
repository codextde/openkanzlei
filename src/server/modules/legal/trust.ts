import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { AppError, type Client, type Ctx } from '../../module.ts'
import { type BankAccount, getBankAccount, ledgerBalance, saveBankAccount } from '../bank/accounts.ts'
import { registerAccounts } from '../ledger/accounts.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { feeSettings } from '../practice/feeData.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { legalSettings } from './base.ts'
import type { MoneyRow } from './moneyData.ts'

const accounts = { skr03: { money: '1592', outlays: '1590', bank: '1295', like: '1200' }, skr04: { money: '1374', outlays: '1370', bank: '1895', like: '1800' } } as const

export interface TrustBooks {
  own: Client
  bank: BankAccount
  /** Liability to those the money belongs to. */
  contra: string
}
/** The firm's own books; null when the firm does not keep them here. */
export function ownBooks(db: Db): Client | null {
  const { ownClientId } = feeSettings(db)
  return ownClientId ? getClient(db, ownClientId) : null
}
export const outlayAccount = (db: Db, own: Client): string => getChart(db, own).std(accounts[own.chart].outlays)
export function trustBooks(db: Db): TrustBooks | null {
  const own = ownBooks(db)
  const { trustAccountId } = legalSettings(db)
  if (!own || !trustAccountId || !db.value('SELECT id FROM bankAccounts WHERE id = ? AND clientId = ?', [trustAccountId, own.id])) return null
  return { own, bank: getBankAccount(db, own.id, trustAccountId), contra: getChart(db, own).std(accounts[own.chart].money) }
}
/** Bank lines of the trust account name people of every matter, so they need the right for the firm's own books. */
export function mustSeeTrust(c: Ctx, level: 'read' | 'write' = 'read'): TrustBooks {
  const books = trustBooks(c.db)
  if (!books) throw new AppError('Das Anderkonto ist noch nicht mit den eigenen Büchern verbunden. Das geht unter Verwaltung, Rechtsberatung.')
  if (!c.can(`bank:${level}`, books.own.id)) throw new AppError('Für die Bücher der Kanzlei fehlt das Recht.', undefined, 403)
  return books
}

/** Creates the ledger and bank account for client money in the firm's own books. */
export function connectTrust(db: Db): number {
  const own = ownBooks(db)
  if (!own) throw new AppError('Die Kanzlei führt hier noch keine eigenen Bücher. Bitte zuerst unter Honorare, Einstellungen die Kanzlei als eigenen Mandanten eintragen.')
  const { iban, bank } = legalSettings(db)
  if (!iban) throw new AppError('Bitte zuerst die IBAN des Anderkontos speichern.', 'iban')
  return db.tx(() => {
    const { bank: nr, like } = accounts[own.chart]
    const known = db.value<number>('SELECT id FROM bankAccounts WHERE clientId = ? AND iban = ?', [own.id, iban.replace(/\s/g, '')])
    if (!known) {
      const { kept } = registerAccounts(db, own, [{ nr, name: 'Anderkonto, Geld der Mandanten', like }], { source: 'legal:trust' })
      if (kept[0] && getChart(db, own).own) throw new AppError(`Konto ${nr}: ${kept[0].reason} Bitte das Anderkonto zuerst selbst unter Bank anlegen.`)
    }
    const id = known ?? saveBankAccount(db, own, { kind: 'giro', name: `Anderkonto ${bank}`.trim(), account: getChart(db, own).pad(nr), iban, trust: true })
    if (known) db.update('bankAccounts', known, { trust: 1 })
    setSetting(db, 'legal', { ...getSetting(db, 'legal', {}), trustAccountId: id })
    return id
  })
}

/** Posts one movement: trust account against the liability, with the number of the matter as reference. */
export function postMoney(db: Db, books: TrustBooks, row: MoneyRow, number: string, userId: number | null): number {
  const known = db.value<number>('SELECT entryId FROM legalMoneyBooks WHERE moneyId = ?', [row.id])
  if (known) return known
  const [entryId] = post(db, books.own.id, [{ date: row.date, amount: row.amount, side: row.direction === 'in' ? 'S' : 'H', account: books.bank.account, contra: books.contra, doc1: number, text: `${row.party}, ${row.purpose}`.slice(0, 60), origin: `legal:money:${row.id}` }], { userId, origin: 'bank' })
  db.insert('legalMoneyBooks', { moneyId: row.id, entryId: entryId! })
  return entryId!
}
/** The entry in the matter counts even when the books are closed for its day; then it waits in the reconciliation. */
export function tryPostMoney(db: Db, moneyId: number, number: string, userId: number | null): string | null {
  const books = trustBooks(db)
  if (!books) return null
  try {
    db.tx(() => postMoney(db, books, db.one<MoneyRow>('SELECT * FROM legalMoney WHERE id = ?', [moneyId])!, number, userId))
    return null
  } catch (e) {
    if (e instanceof AppError) return e.message
    throw e
  }
}

export interface Unposted extends MoneyRow {
  number: string
}
export interface TrustCheck {
  date: string
  /** Balance by the bank statement; null without a start balance and lines. */
  bank: number | null
  ledger: number
  liability: number
  files: number
  matters: { matterId: number; number: string; title: string; file: number; ledger: number }[]
  unposted: Unposted[]
  /** Bookings on the liability account that no matter knows. */
  strange: { id: number; date: string; amount: number; doc1: string | null; text: string | null }[]
  openLines: number
}
/** Bank, books and files side by side on one day. */
export function trustCheck(db: Db, books: TrustBooks, date: string): TrustCheck {
  const { own, bank, contra } = books
  const moves = db.value<number>('SELECT COUNT(*) FROM bankTransactions WHERE bankAccountId = ? AND date <= ?', [bank.id, date])!
  const matters = db.all<TrustCheck['matters'][number]>(
    `SELECT m.id AS matterId, m.number, m.title, SUM(CASE x.direction WHEN 'in' THEN x.amount ELSE -x.amount END) AS file,
       COALESCE(SUM((SELECT SUM(p.credit - p.debit) FROM postings p WHERE p.entryId = b.entryId AND p.account = $contra AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = b.entryId))), 0) AS ledger
     FROM legalMoney x JOIN legalMatters m ON m.id = x.matterId LEFT JOIN legalMoneyBooks b ON b.moneyId = x.id WHERE x.date <= $date GROUP BY m.id ORDER BY m.id`, { contra, date })
  return {
    date, matters,
    bank: moves || bank.startBalance !== null ? (bank.startBalance ?? 0) + db.value<number>('SELECT COALESCE(SUM(amount), 0) FROM bankTransactions WHERE bankAccountId = ? AND date <= ?', [bank.id, date])! : null,
    ledger: ledgerBalance(db, own.id, bank.account, date), liability: 0 - ledgerBalance(db, own.id, contra, date), files: matters.reduce((n, m) => n + m.file, 0),
    unposted: db.all<Unposted>('SELECT x.*, m.number FROM legalMoney x JOIN legalMatters m ON m.id = x.matterId WHERE x.date <= ? AND NOT EXISTS (SELECT 1 FROM legalMoneyBooks b WHERE b.moneyId = x.id) ORDER BY x.date, x.id', [date]),
    strange: db.all<TrustCheck['strange'][number]>(
      `SELECT e.id, e.date, SUM(p.credit - p.debit) AS amount, e.doc1, e.text FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = $own AND p.account = $contra AND p.date <= $date AND e.phase <> 'open'
       AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) AND NOT EXISTS (SELECT 1 FROM legalMoneyBooks b WHERE b.entryId = e.id) GROUP BY e.id ORDER BY e.date, e.id LIMIT 200`, { own: own.id, contra, date }),
    openLines: db.value<number>('SELECT COUNT(*) FROM bankTransactions t WHERE t.bankAccountId = ? AND t.date <= ? AND t.ignored = 0 AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id)', [bank.id, date])!,
  }
}
