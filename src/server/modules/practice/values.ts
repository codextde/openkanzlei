import { year as yearOf, today } from '../../../core/dates.ts'
import { type ClosingFigures, farmArea } from '../../../core/fees/stbvv.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Figures } from '../../../core/practice/fee.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { areaDay, landSums, parcelsOf } from '../industry/farming/land.ts'
import { profitView } from '../industry/farming/profit.ts'
import { getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'
import { accountOf, legalGroup } from '../reports/data.ts'
import { hgbStatement, position } from '../reports/service.ts'
import { businessProfit, isCorporation, isPartnership } from '../taxes/books.ts'
import { estFigures, estReader, isEstYear } from '../taxes/est.ts'
import { farmBooks } from '../taxes/farmBooks.ts'
import { festFigures } from '../taxes/fest.ts'
import { averageRates, ownIncome } from '../taxes/incomeKind.ts'
import { rentalResult } from '../taxes/rental.ts'
import { gewstForYear, kstForYear } from '../taxes/service.ts'
import { findReturn } from '../taxes/store.ts'

/** The fee run asks for many clients and few of their figures: everything is worked out once, and only when a fee needs it. */
function once<T>(make: () => T): () => T {
  let kept: { value: T } | null = null
  return () => (kept ??= { value: make() }).value
}

/**
 * Where the Gegenstandswerte of a client come from: the books, the balance sheet and the tax returns of a year, or of the last year
 * there is. The flows of an unfinished year are projected to twelve months.
 */
export function figures(db: Db, clientId: number, forYear: number): Figures {
  const c = getClient(db, clientId)
  const years = fiscalYears(db, clientId)
  const booked = (y: FiscalYear) => db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' LIMIT 1", [clientId, y.id]) !== null
  const fy = years.find((y) => yearOf(y.end) === forYear && booked(y)) ?? years.find((y) => yearOf(y.end) < forYear && booked(y)) ?? years.find(booked) ?? null
  const year = fy ? yearOf(fy.end) : (db.value<number>("SELECT MAX(year) FROM taxReturns WHERE clientId = ? AND kind = 'est' AND year <= ?", [clientId, forYear]) ?? forYear)
  const scale = once(() => (fy ? projection(db, fy) : 1))
  const scaled = (n: number) => Math.round(n * scale())
  const projected = (n: number | undefined) => (n === undefined ? null : scaled(n))
  const own = once(() => ownIncome(db, c))
  return {
    year,
    books: once(() => {
      if (!fy) return null
      const { turnover, income, expenses, wages } = flows(db, c, fy)
      return { turnover: scaled(turnover), income: scaled(income), expenses: scaled(expenses), wages: scaled(wages) }
    }),
    closing: once(() => {
      if (!fy || c.profitMethod !== 'bilanz') return null
      const f = closingFigures(db, c, fy)
      return { ...f, output: scaled(f.output), expenses: scaled(f.expenses) }
    }),
    income: once(() => {
      if (isCorporation(c)) return projected(kstForYear(db, clientId, year)?.totalIncome)
      if (isPartnership(c)) return fy ? scaled(festFigures(db, c, year).result.total) : null
      if (isEstYear(year) && findReturn(db, clientId, year, 'est')) return positiveIncome(estFigures(db, c, year).outcome.steps)
      const farm = own()?.kind === 'farm' ? farmBooks(db, c, year) : null
      return farm ? farm.current + farm.gains : projected((fy && businessProfit(db, c, [fy]))?.profit)
    }),
    tradeIncome: once(() => projected(gewstForYear(db, clientId, year)?.tradeIncome)),
    rent: once(() => {
      if (fy && ['rent', 'capital'].includes(own()?.kind ?? '')) {
        const { income, expenses } = flows(db, c, fy)
        return scaled(Math.max(income, expenses))
      }
      const row = findReturn(db, clientId, year, 'est')
      const [property, ...more] = row ? estReader(db, c, year, row).list('rental') : []
      // § 27 Abs. 2 StBVV: several properties are several fees, so nobody but the adviser can say which one is meant.
      if (!property || more.length) return null
      const { income, expenses } = rentalResult(property)
      return Math.max(income, expenses)
    }),
    farm: once(() => {
      if (!fy || !(own()?.kind === 'farm' || own()?.farmBeside)) return null
      const { turnover, expenses } = flows(db, c, fy)
      const { deposits, withdrawals } = privateFlows(db, c, fy)
      const land = landSums(parcelsOf(db, clientId).filter((p) => p.use !== 'waste'), areaDay(fy))
      const ponds = (land.special.ponds ?? 0) + (land.special.fishFarm ?? 0)
      return {
        hectares: farmArea({ fields: land.farmed - land.forest - ponds, forest: land.forest, ponds, leasedOut: land.out }, scaled(turnover)),
        turnover: scaled(turnover), expenses: scaled(expenses), deposits: scaled(deposits), withdrawals: scaled(withdrawals), flat: averageRates(db, c) ? profitView(db, c, fy).average.profit : null,
      }
    }),
  }
}

/** How much longer the whole year is than what has been booked so far. */
function projection(db: Db, fy: FiscalYear): number {
  if (fy.end < today()) return 1
  const last = db.value<string>("SELECT MAX(date) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run'", [fy.clientId, fy.id]) ?? fy.end
  const months = (yearOf(last) - yearOf(fy.start)) * 12 + Number(last.slice(5, 7)) - Number(fy.start.slice(5, 7)) + 1
  return 12 / Math.min(12, Math.max(1, months))
}

/** § 33 Abs. 6, § 25 Abs. 1 StBVV: turnover, income and costs as booked. */
function flows(db: Db, c: Client, fy: FiscalYear): { turnover: Cents; income: Cents; expenses: Cents; wages: Cents } {
  const chart = getChart(db, c)
  const sums = { turnover: 0, income: 0, expenses: 0, wages: 0 }
  for (const b of balances(db, c.id, fy).values()) {
    const account = chart.get(b.account)
    if (account?.kind === 'revenue') {
      sums.income -= b.balance
      if (account.bwa === 'umsatz') sums.turnover -= b.balance
    } else if (account?.kind === 'expense') {
      sums.expenses += b.balance
      if (account.bwa === 'personal') sums.wages += b.balance
    }
  }
  return sums
}

/** What the owners took out and put in, entry by entry, so that moves within the capital do not count. */
function privateFlows(db: Db, c: Client, fy: FiscalYear): { deposits: Cents; withdrawals: Cents } {
  const chart = getChart(db, c)
  const group = legalGroup(c)
  const capital = [...balances(db, c.id, fy, { book: 'hgb' }).keys()].filter((nr) => {
    const account = accountOf(chart, nr)
    return (account.hgbLegal?.[group] ?? account.hgb ?? '').startsWith('passiva.A.')
  })
  const moves = db.all<{ n: Cents }>("SELECT SUM(credit - debit) AS n FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' AND book IN ('all','hgb') AND account IN (SELECT value FROM json_each(?)) GROUP BY entryId", [c.id, fy.id, JSON.stringify(capital)]).map((r) => r.n)
  return { deposits: sum(moves.filter((n) => n > 0)), withdrawals: -sum(moves.filter((n) => n < 0)) }
}

// Revenue, change in stock, own work, other income, income from shares, loans and interest; all costs but the taxes on income (guv.14).
const outputRows = ['guv.1', 'guv.2', 'guv.3', 'guv.4', 'guv.9', 'guv.10', 'guv.11']
const expenseRows = ['guv.5', 'guv.6', 'guv.7', 'guv.8', 'guv.12', 'guv.13', 'guv.16']

/** § 35 Abs. 2 StBVV from the balance sheet and the profit and loss account. */
function closingFigures(db: Db, c: Client, fy: FiscalYear): ClosingFigures {
  const statement = hgbStatement(db, c.id, fy)
  const rows = (ids: string[]) => sum(ids.map((id) => position(statement, id)?.amount ?? 0))
  const chart = getChart(db, c)
  const group = legalGroup(c)
  // What left the capital during the year, less what came in: private accounts, distributions, capital increases. Moves within the capital cancel out.
  const taken = sum([...balances(db, c.id, fy, { book: 'hgb' }).values()].map((b) => {
    const account = accountOf(chart, b.account)
    const row = account.hgbLegal?.[group] ?? account.hgb ?? ''
    return row.startsWith('passiva.A.') || row.startsWith('guv.verwendung') ? b.debit - b.credit : 0
  }))
  return { assets: statement.total.aktiva, withdrawals: taken, output: rows(outputRows), expenses: rows(expenseRows) }
}

/** § 24 Abs. 1 Nr. 1 StBVV: each kind of income of each person that is positive, capital income after the allowance. */
function positiveIncome(steps: TaxStep[]): Cents {
  const label = (s: TaxStep) => s.label.replace(/^.*?: /, '')
  return sum(steps.map((s) => (/^(Einkünfte aus |Sonstige Einkünfte$)/.test(label(s)) ? Math.max(0, s.amount) : /^(Kapitalerträge nach Verlustverrechnung|Sparer-Pauschbetrag)$/.test(label(s)) ? s.amount : 0)))
}
