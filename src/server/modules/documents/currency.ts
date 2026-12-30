import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { rateOn, toEuro } from '../bank/rates.ts'
import { ensureRates } from '../booking/fx.ts'
import type { Doc } from './store.ts'

/**
 * Books are kept in euro (§ 244 HGB): "amount" is always euro. What is printed in another currency stands beside it, with the rate in
 * units for one euro and its day. A rate without a day was typed by a person.
 */
export type Money = Pick<Doc, 'amount' | 'currency' | 'fxAmount' | 'fxRate' | 'fxDate'>

export const foreign = (currency: string | null | undefined): currency is string => Boolean(currency && currency !== 'EUR')
/** The amount as it is printed, whatever the currency. */
export const printedOf = (d: Pick<Doc, 'amount' | 'fxAmount' | 'currency'>): Cents | null => (foreign(d.currency) ? d.fxAmount : d.amount)

/** Euro value at the rate of the invoice date, or at a rate of one's own. Without a rate the amount stays open. */
export function valued(db: Db, d: { currency: string | null; printed: Cents | null; date: string | null }, own: number | null = null): Money {
  if (!foreign(d.currency)) return { amount: d.printed, currency: d.currency, fxAmount: null, fxRate: null, fxDate: null }
  const rate = own ? { rate: own, date: null } : d.date ? rateOn(db, d.currency, d.date) : null
  return { amount: rate && d.printed !== null ? toEuro(d.printed, rate.rate) : null, currency: d.currency, fxAmount: d.printed, fxRate: rate?.rate ?? null, fxDate: rate?.date ?? null }
}

/** Fetches the reference rates of the ECB when the one for this day is missing. */
export const loadRate = async (db: Db, currency: string | null | undefined, date: string | null | undefined): Promise<void> => {
  if (foreign(currency) && date) await ensureRates(db, [currency], date)
}

/** Invoices that came in while no rate could be fetched. */
export async function fillRates(db: Db): Promise<void> {
  const waiting = "currency <> 'EUR' AND fxAmount IS NOT NULL AND fxRate IS NULL AND date IS NOT NULL AND finalAt IS NULL AND deletedAt IS NULL AND status IN ('new','checked','rejected')"
  for (const { currency, date } of db.all<{ currency: string; date: string }>(`SELECT currency, MAX(date) AS date FROM documents WHERE ${waiting} GROUP BY currency`)) await loadRate(db, currency, date)
  for (const doc of db.all<Doc>(`SELECT * FROM documents WHERE ${waiting}`)) {
    const { amount, fxRate, fxDate } = valued(db, { currency: doc.currency, printed: doc.fxAmount, date: doc.date })
    if (amount !== null) db.update('documents', doc.id, { amount, fxRate, fxDate })
  }
}
