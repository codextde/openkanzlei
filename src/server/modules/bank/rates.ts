import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { ensureRates, loadRates, storedRate } from '../booking/fx.ts'
import { openItems, type OpenItem } from '../opos/service.ts'
import { bankAccounts, currencyBalance, ledgerBalance } from './accounts.ts'

export interface Rate {
  /** Units of the currency for one euro. */
  rate: number
  date: string
}

/** Reference rate of the ECB on a day or on the last banking day up to a week before; null when none is stored. */
export const rateOn = (db: Db, currency: string, date: string): Rate | null => (currency === 'EUR' ? { rate: 1, date } : storedRate(db, currency, date))
export const toEuro = (cents: number, rate: number) => Math.sign(cents) * Math.round(Math.abs(cents) / rate)

/** Loads the file of the ECB now. Returns the currencies it quotes, nothing when it cannot be reached. */
export const refreshRates = (db: Db, currencies: string[], fetcher?: (url: string, init?: RequestInit) => Promise<Response>): Promise<string[]> => loadRates(db, currencies, fetcher).catch(() => [])

/** Currencies of bank accounts, statement lines and bookings, of one client or of all. */
export const currenciesInUse = (db: Db, clientId: number | null = null): string[] =>
  db
    .all<{ currency: string }>(
      `SELECT currency FROM bankAccounts WHERE $id IS NULL OR clientId = $id UNION SELECT fxCurrency FROM bankTransactions WHERE fxCurrency IS NOT NULL AND ($id IS NULL OR clientId = $id)
       UNION SELECT currency FROM entries WHERE currency IS NOT NULL AND ($id IS NULL OR clientId = $id) ORDER BY 1`,
      { id: clientId },
    )
    .map((r) => r.currency)
    .filter((c) => /^[A-Z]{3}$/.test(c) && c !== 'EUR')

/** Job: only firms that use another currency ask the ECB. */
export async function dailyRates(db: Db): Promise<void> {
  await ensureRates(db, currenciesInUse(db), today())
}

/** What payments in the currency of the invoice have settled of it. A cent can be more than a yen, so this cannot be computed back from the euro. */
function paidIn(db: Db, entryIds: number[]): Map<number, { euro: number; fx: number }> {
  const side = (item: 'debitId' | 'creditId', other: 'debitId' | 'creditId') =>
    `SELECT i.entryId, m.amount, e.origin, CASE WHEN e.currency = o.currency THEN 1.0 * e.fxAmount * m.amount / ABS(x.amount) END AS fx
     FROM opItems i JOIN entries o ON o.id = i.entryId JOIN opMatches m ON m.${item} = i.id AND m.until IS NULL JOIN opItems x ON x.id = m.${other} JOIN entries e ON e.id = x.entryId WHERE i.state = 'live' AND i.entryId IN (SELECT value FROM json_each($ids))`
  const rows = db.all<{ entryId: number; amount: number; origin: string | null; fx: number | null }>(`${side('debitId', 'creditId')} UNION ALL ${side('creditId', 'debitId')}`, { ids: JSON.stringify(entryIds) })
  return new Map([...Map.groupBy(rows, (r) => r.entryId)].flatMap(([entryId, list]) => {
    // The exchange difference is booked with its payment and has no currency.
    const quoted = new Set(list.flatMap((r) => (r.fx === null ? [] : r.origin)))
    return list.every((r) => r.fx !== null || (r.origin !== null && quoted.has(r.origin))) ? [[entryId, { euro: list.reduce((n, r) => n + r.amount, 0), fx: Math.round(list.reduce((n, r) => n + (r.fx ?? 0), 0)) }] as const] : []
  }))
}

/** What is still open of invoices in another currency, in that currency; the same share as in euro where the payments do not name it. */
export function foreignOpen(db: Db, items: Pick<OpenItem, 'entryId' | 'amount' | 'open'>[]): Map<number, { currency: string; open: number }> {
  const rows = new Map(
    db.all<{ id: number; currency: string; fxAmount: number }>("SELECT id, currency, fxAmount FROM entries WHERE id IN (SELECT value FROM json_each(?)) AND currency <> 'EUR' AND fxAmount > 0", [JSON.stringify(items.map((i) => i.entryId))]).map((r) => [r.id, r]),
  )
  const paid = paidIn(db, items.filter((i) => rows.has(i.entryId) && i.open !== i.amount).map((i) => i.entryId))
  return new Map(
    items.flatMap((i) => {
      const row = rows.get(i.entryId)
      if (!row || !i.amount) return []
      const known = paid.get(i.entryId)
      const exact = known && known.euro === Math.abs(i.amount - i.open) && known.fx < row.fxAmount ? row.fxAmount - known.fx : null
      return [[i.entryId, { currency: row.currency, open: Math.sign(i.open) * (exact ?? Math.round((row.fxAmount * Math.abs(i.open)) / Math.abs(i.amount))) }]]
    }),
  )
}

/** Money, claims (positive) and debts (negative) in another currency on a day. */
export interface ForeignPosition {
  kind: 'bank' | 'customer' | 'supplier'
  account: string
  name: string
  /** Booking of the open item; null for a bank account. */
  entryId: number | null
  doc1: string | null
  dueDate: string | null
  currency: string
  fxAmount: number
  /** Value in the books. */
  euro: number
  /** Rate of that day, for § 256a HGB. */
  rate: Rate | null
  /** Value at that rate. */
  value: number | null
}
export function foreignPositions(db: Db, clientId: number, asOf: string): ForeignPosition[] {
  const banks = bankAccounts(db, clientId).filter((a) => a.currency !== 'EUR').map((a) => ({
    kind: 'bank' as const, account: a.account, name: a.name, entryId: null, doc1: null, dueDate: null, currency: a.currency, fxAmount: currencyBalance(db, a, asOf), euro: ledgerBalance(db, clientId, a.account, asOf),
  }))
  const items = openItems(db, clientId, { asOf })
  const foreign = foreignOpen(db, items)
  const open = items.flatMap((i) => {
    const fx = foreign.get(i.entryId)
    const sign = i.kind === 'customer' ? 1 : -1
    return fx ? [{ kind: i.kind, account: i.account, name: i.name, entryId: i.entryId, doc1: i.doc1, dueDate: i.dueDate, currency: fx.currency, fxAmount: sign * fx.open, euro: sign * i.open }] : []
  })
  return [...banks, ...open].filter((p) => p.fxAmount || p.euro).map((p) => {
    const rate = rateOn(db, p.currency, asOf)
    return { ...p, rate, value: rate && toEuro(p.fxAmount, rate.rate) }
  })
}
