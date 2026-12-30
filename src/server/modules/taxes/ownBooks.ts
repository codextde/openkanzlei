import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { balances } from '../ledger/service.ts'
import { getChart } from '../ledger/chart.ts'
import { bookFigures, businessProfit, fiscalYearsOf } from './books.ts'
import { farmBooks } from './farmBooks.ts'

type Values = Record<string, number | string>

/** Interest, dividends and the tax withheld from them, from the books of somebody who only manages money. Costs do not count (§ 20 Abs. 9 EStG). */
function capitalOf(db: Db, c: Client, year: number): Values {
  const years = fiscalYearsOf(db, c.id, year)
  const chart = getChart(db, c)
  let income: Cents = 0
  for (const fy of years) for (const [nr, b] of balances(db, c.id, fy, { book: 'hgb' })) if (chart.get(nr)?.kind === 'revenue' && /^guv\.(9|10|11)/.test(chart.get(nr)?.hgb ?? '')) income -= b.balance
  const { addBacks } = bookFigures(db, c, years)
  return { bank: c.name, income, tax: addBacks.capitalTax.amount, soli: addBacks.capitalSoli.amount }
}

/** Receipts and costs of a property. */
function rentOf(db: Db, c: Client, year: number): Values {
  const years = fiscalYearsOf(db, c.id, year)
  const chart = getChart(db, c)
  const result = businessProfit(db, c, years)?.profit ?? 0
  const income = -sum(years.flatMap((fy) => [...balances(db, c.id, fy, { book: 'hgb' })].filter(([nr]) => chart.get(nr)?.kind === 'revenue').map(([, b]) => b.balance)))
  return { name: c.name, kind: 'other', income, costs: income - result }
}

/** What the books of a client say about an annex of the owner's income tax return. */
export function ownBooks(db: Db, c: Client, annex: 'farm' | 'otherRental' | 'bank', year: number): { values: Values; source: string } {
  if (annex === 'otherRental') return { values: rentOf(db, c, year), source: `Buchführung ${c.name}` }
  if (annex === 'bank') return { values: capitalOf(db, c, year), source: `Buchführung ${c.name}` }
  const farm = farmBooks(db, c, year)
  if (!farm) return { values: { name: c.name }, source: 'Mandant' }
  const { method, cycle, ending, endingShare, beginning, beginningShare, gains, flat } = farm
  return { values: { name: c.name, method, year: cycle, ending, endingShare, beginning, beginningShare, saleGain: gains, ...(flat ?? {}) }, source: farm.source }
}
