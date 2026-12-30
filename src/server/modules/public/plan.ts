import { cutLimit } from '../../../core/public/budget.ts'
import { isA } from '../../../core/public/accounts.ts'
import { financeAccount, isCurrent } from '../../../core/public/flows.ts'
import { type Amounts, fillRows } from '../../../core/public/statements.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type Books, hasAccount, products } from './base.ts'
import { type BudgetRow, budgetsOf, type ChangeRow } from './funds.ts'

export interface Line {
  id: number
  budgetId: number
  product: string
  account: string
  measure: string
  amount: number
  plan1: number
  plan2: number
  plan3: number
  commit1: number
  commit2: number
  commit3: number
  note: string | null
}
export const linesOf = (b: Books, budgetId: number): Line[] => b.db.all<Line>('SELECT * FROM publicBudgetLines WHERE budgetId = ? AND clientId = ? ORDER BY product, account, measure', [budgetId, b.clientId])

/** One planned or booked amount, positive as its account expects it: income, receipts, expenses and payments alike. */
export interface Cell {
  product: string
  account: string
  measure: string
  amount: number
}

/**
 * Payments of the current administration follow the income and expenses unless the budget has a line of its own on the
 * finance account; investments and loans are always planned there.
 */
export function withPayments(b: Books, cells: Cell[]): Cell[] {
  const has = hasAccount(b)
  const own = new Set(cells.filter((c) => isA(b.profile, 'receipt', c.account) || isA(b.profile, 'payment', c.account)).map((c) => `${c.product}|${c.account}`))
  const derived = cells.flatMap((c) => {
    const income = isA(b.profile, 'income', c.account)
    const nr = income || isA(b.profile, 'expense', c.account) ? financeAccount(b.profile, has, c.account, income) : null
    return nr && isCurrent(b.profile, nr) && !own.has(`${c.product}|${nr}`) ? [{ ...c, account: nr }] : []
  })
  return [...cells, ...derived]
}
/** Debit minus credit, as the statements read it. */
export function amounts(b: Books, cells: Cell[]): Amounts {
  const map: Amounts = new Map()
  for (const c of cells) map.set(c.account, (map.get(c.account) ?? 0) + (isA(b.profile, 'expense', c.account) || isA(b.profile, 'receipt', c.account) ? c.amount : -c.amount))
  return map
}
/** Values of every row by number. Direct gains, losses and internal charges have rows of their own, so they stay out of the result. */
export const resultValues = (b: Books, cells: Cell[]): Record<string, number> => fillRows([...b.profile.result, ...b.profile.resultNotes, ...b.profile.internal], amounts(b, cells))
export const financeValues = (b: Books, cells: Cell[]): Record<string, number> => fillRows(b.profile.finance, amounts(b, cells), true)
/** Adds rows up; a minus in front takes one off. */
export const rowSum = (values: Record<string, number>, rows: string[]): number => rows.reduce((n, nr) => n + (nr.startsWith('-') ? -(values[nr.slice(1)] ?? 0) : (values[nr] ?? 0)), 0)

export interface Scope {
  /** A product, or the first two digits as area; empty: the whole municipality. */
  product?: string
}
export function inScope(b: Books, scope: Scope): (product: string) => boolean {
  if (!scope.product) return () => true
  if (scope.product.length === 2) {
    const own = new Set(products(b).filter((p) => p.area === scope.product).map((p) => p.nr))
    return (nr) => own.has(nr)
  }
  return (nr) => nr === scope.product
}

export type PlanColumn = 'amount' | 'plan1' | 'plan2' | 'plan3'
export function planCells(b: Books, budgets: BudgetRow[], column: PlanColumn = 'amount'): Cell[] {
  return budgets.flatMap((x) => linesOf(b, x.id).filter((l) => l[column]).map((l) => ({ product: l.product, account: l.account, measure: l.measure, amount: l[column] })))
}

interface UpdatedPlan {
  /** Fortgeschriebener Ansatz: budget, supplements, carried over, moved and approved above plan. */
  cells: Cell[]
  /** Carried over from the year before, and on to the next one. */
  carriedIn: Cell[]
  carriedOut: Cell[]
}
export function updatedPlan(b: Books, fy: FiscalYear, next: FiscalYear | null): UpdatedPlan {
  const cells = planCells(b, budgetsOf(b, fy.id).filter((x) => x.nr === 0 || x.status !== 'draft'))
  const carriedIn: Cell[] = []
  const carriedOut: Cell[] = []
  for (const c of b.db.all<ChangeRow>("SELECT * FROM publicBudgetChanges WHERE clientId = ? AND status = 'approved' AND kind <> 'lock' AND fiscalYearId IN (?, ?)", [b.clientId, fy.id, next?.id ?? 0])) {
    const cell = { product: c.product, account: c.account, measure: c.measure, amount: c.amount }
    if (c.fiscalYearId !== fy.id) {
      if (c.kind === 'carry') carriedOut.push(cell)
      continue
    }
    cells.push(cell)
    if (c.kind === 'carry') carriedIn.push(cell)
    else if (c.coverAccount) cells.push({ product: c.coverProduct!, account: c.coverAccount, measure: c.coverMeasure ?? '', amount: c.coverIncome ? c.amount : -c.amount })
  }
  return { cells, carriedIn, carriedOut }
}

/** Totals the budget statute names. */
export function statuteTotals(b: Books, budgets: BudgetRow[]) {
  const cells = withPayments(b, planCells(b, budgets))
  const result = resultValues(b, cells)
  const finance = financeValues(b, cells)
  const lines = budgets.flatMap((x) => linesOf(b, x.id))
  const cut = budgets.reduce((n, x) => n + x.cut, 0)
  const { rows, statuteForm } = b.profile
  return {
    income: rowSum(result, rows.income), expenses: rowSum(result, rows.expenses), cut, cutLimit: cutLimit(result[rows.ordinaryExpenses]!, b.profile.budget.cutPercent), result: result[rows.result]! + cut,
    resultRows: statuteForm.result.map(([label, list]): [string, number] => [label, rowSum(result, list)]), financeRows: statuteForm.finance.map(([label, list]): [string, number] => [label, rowSum(finance, list)]),
    currentIn: finance[rows.currentIn]!, currentOut: finance[rows.currentOut]!, investIn: finance[rows.investIn]!, investOut: finance[rows.investOut]!, loansIn: rowSum(finance, rows.loansIn), loansOut: rowSum(finance, rows.loansOut), change: rowSum(finance, rows.change),
    loans: rowSum(finance, rows.loans), commitments: lines.reduce((n, l) => n + l.commit1 + l.commit2 + l.commit3, 0),
  }
}
export type StatuteTotals = ReturnType<typeof statuteTotals>
