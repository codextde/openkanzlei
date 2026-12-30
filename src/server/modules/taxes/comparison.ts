import { year as yearOf } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { type LedgerTax, taxAccount, taxPlaces } from './taxAccounts.ts'

export interface LedgerRow {
  /** kst with surcharge; kapest: withheld from distributions, with surcharge and church tax. */
  tax: LedgerTax | 'kapest'
  /** Tax year. All earlier years stand in one row under the year before, because the books do not tell them apart. */
  year: number
  /** Paid in this fiscal year, less refunds. */
  inTaxAccount: Cents
  inLedger: Cents
  /** Positive: paid in the tax account, but not booked. */
  difference: Cents
}

/**
 * Payments of a fiscal year in the tax account beside what the books show as paid. Provisions, claims and their release
 * do not count, as no money moves there. Income tax is a private matter and interest has accounts of its own; both are left out.
 */
export function ledgerComparison(db: Db, clientId: number, fy: FiscalYear): LedgerRow[] {
  const client = getClient(db, clientId)
  const chart = getChart(db, client)
  const now = yearOf(fy.end)
  const paid = db.all<{ tax: string; year: number; amount: Cents }>(
    "SELECT d.tax, d.year, SUM(p.amount) AS amount FROM taxPayments p JOIN taxDues d ON d.id = p.dueId WHERE p.clientId = ? AND p.date BETWEEN ? AND ? AND d.kind IN ('prepayment','assessment') GROUP BY d.tax, d.year", [clientId, fy.start, fy.end])
  const inAccount = (tax: string, current: boolean) => sum(paid.filter((p) => p.tax === tax && p.year >= now === current).map((p) => p.amount))

  const entries = Map.groupBy(
    db.all<{ entryId: number; account: string; debit: Cents; amount: Cents }>("SELECT entryId, account, debit, debit - credit AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND book IN ('all','hgb')", [clientId, fy.id]),
    (p) => p.entryId)
  /** Movement on these accounts in entries where the other side is money, or a liability that money will settle. */
  const inLedger = (own: string[], others: string[]) =>
    sum([...entries.values()].flatMap((lines) => {
      const mine = lines.filter((l) => own.includes(l.account))
      const accrual = lines.some((l) => !own.includes(l.account) && (others.includes(l.account) || chart.get(l.account)?.hgb?.startsWith('guv.')))
      return mine.length && !accrual ? mine.map((l) => l.amount) : []
    }))

  const row = (tax: LedgerRow['tax'], year: number, inTaxAccount: Cents, booked: Cents): LedgerRow => ({ tax, year, inTaxAccount, inLedger: booked, difference: inTaxAccount - booked })
  const rows = (['kst', 'gewst'] as const).flatMap((tax) => {
    const p = taxPlaces(client, chart, tax)
    const current = [p.current, ...(p.soli ? [p.soli] : [])]
    const earlier = [...p.earlier, ...p.provision, ...p.claim]
    return [row(tax, now, inAccount(tax, true), inLedger(current, earlier)), row(tax, now - 1, inAccount(tax, false), inLedger(earlier, current))]
  })
  // Withheld tax arises with the distribution and leaves with the payment, so only the debit side counts.
  const withheld = taxAccount(client, chart, 'withheld')
  const settled = sum([...entries.values()].flat().filter((l) => l.account === withheld).map((l) => l.debit))
  rows.push(row('kapest', now, inAccount('kapest', true) + inAccount('kapest', false), settled))
  return rows.filter((r) => r.inTaxAccount !== 0 || r.inLedger !== 0)
}
