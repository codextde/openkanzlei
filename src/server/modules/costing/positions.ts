import { leafOf } from '../../../core/costing/consolidation.ts'
import { addDays } from '../../../core/dates.ts'
import type { Account } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations, partnerships } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'

const legalGroup = (client: Client) => (corporations.includes(client.legalForm) ? 'kapges' : partnerships.includes(client.legalForm) ? 'persges' : 'einzel')
const inBalanceSheet = (a: Account | undefined) => Boolean(a && a.kind !== 'revenue' && a.kind !== 'expense' && a.kind !== 'carry' && a.kind !== 'stat')

export interface YearBalances {
  /** Debit minus credit per account. */
  accounts: Map<string, number>
  /** Equity that is not on an equity account yet, debit minus credit: earlier results and the rest of the carry-forward accounts. */
  carried: number
}

/** Balances of a year, or only what it started with. Without booked opening balances the year before is carried forward here, not in the books. */
export function yearBalances(db: Db, client: Client, fy: FiscalYear, only?: 'opening'): YearBalances {
  const chart = getChart(db, client)
  const rows = balances(db, client.id, fy)
  const accounts = new Map([...rows].flatMap(([nr, b]) => (only ? (b.opening ? [[nr, b.opening] as const] : []) : [[nr, b.balance] as const])))
  // What is left on the carry-forward accounts is equity nobody has split up, usual with cash-basis books.
  let carried = 0
  for (const [nr, balance] of accounts) if (chart.get(nr)?.kind === 'carry') carried += balance
  if ([...rows.values()].some((b) => b.opening !== 0)) return { accounts, carried }
  const before = fiscalYearAt(db, client.id, addDays(fy.start, -1))
  if (!before) return { accounts, carried }
  const last = yearBalances(db, client, before)
  carried += last.carried
  for (const [nr, balance] of last.accounts) {
    if (inBalanceSheet(chart.get(nr))) accounts.set(nr, (accounts.get(nr) ?? 0) + balance)
    else if (['revenue', 'expense'].includes(chart.get(nr)?.kind ?? '')) carried += balance
  }
  return { accounts, carried }
}

/** Position of § 266 or § 275 HGB for a balance, on the side where it stands. */
export function positionOf(account: Account, balance: number, client: Client): string | null {
  const own = account.hgbLegal?.[legalGroup(client)] ?? account.hgb
  if (!own) return null
  const other = (own.startsWith('aktiva') && balance < 0) || (own.startsWith('passiva') && balance > 0)
  return leafOf(other ? (account.hgbAlt ?? own) : own)
}
