import { isA } from '../../../core/public/accounts.ts'
import { available, noFigures, type Pool, type UnitFigures, unitOf, updatedPlan } from '../../../core/public/budget.ts'
import { financeAccount } from '../../../core/public/flows.ts'
import { json } from '../../db.ts'
import { readRows } from '../../rows.ts'
import { accountName, begins, type Books, fiscalYearOf, hasAccount } from './base.ts'

export { available, updatedPlan }

export interface BudgetRow {
  id: number
  fiscalYearId: number
  nr: number
  status: 'draft' | 'adopted' | 'published'
  adoptedOn: string | null
  notifiedOn: string | null
  publishedOn: string | null
  cut: number
  liquidityLimit: number
  rates: string
  concept: string | null
  report: string | null
}
export const budgetsOf = (b: Books, fiscalYearId: number): BudgetRow[] => b.db.all<BudgetRow>('SELECT * FROM publicBudgets WHERE clientId = ? AND fiscalYearId = ? ORDER BY nr', [b.clientId, fiscalYearId])

export const pools = (b: Books): Pool[] =>
  readRows('Deckungskreis', b.db.all<{ id: number; name: string; products: string; accounts: string; income: number }>('SELECT * FROM publicPools WHERE clientId = ? ORDER BY id', [b.clientId]), (p) => ({ id: p.id, name: p.name, products: json(p.products, []), accounts: json(p.accounts, []), income: Boolean(p.income) }))

/** Account whose authorisation an expense uses: itself, or for assets the payment for investments. null: nothing to check. */
export function fundsAccount(b: Books, account: string): string | null {
  const { checked, exempt } = b.profile.budget
  const nr = isA(b.profile, 'asset', account) ? financeAccount(b.profile, hasAccount(b), account, false) : account
  return nr && checked.some((p) => nr.startsWith(p)) && !exempt.includes(nr) ? nr : null
}

export interface Unit {
  key: string
  pool: Pool | null
  product: string
  account: string
  measure: string
  figures: UnitFigures
  /** Pairs inside a pool or a measure, for the drill-down. */
  parts: Set<string>
}
export interface Figures {
  budget: BudgetRow | null
  units: Map<string, Unit>
  /** Takes accounts of the ledger; null when nothing is checked. */
  unit(product: string, account: string, measure: string): Unit | null
}

const spentSql = `SELECT e.cost1 AS product, e.cost2 AS measure, p.account, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
  WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.phase = 'run'`

export function figuresOf(b: Books, year: number): Figures {
  const list = pools(b)
  const units = new Map<string, Unit>()
  const unit = (product: string, account: string, measure: string): Unit | null => {
    const nr = fundsAccount(b, account)
    if (!nr) return null
    const { key, pool } = measure ? { key: `measure:${measure}`, pool: null } : unitOf(list, product, nr)
    let found = units.get(key)
    if (!found) units.set(key, (found = { key, pool, product, account: nr, measure, figures: noFigures(), parts: new Set() }))
    found.parts.add(`${product}|${nr}`)
    return found
  }
  const add = (field: keyof UnitFigures, product: string | null, account: string, measure: string | null, amount: number) => {
    const u = amount ? unit(product ?? '', account, measure ?? '') : null
    if (u) u.figures[field] += amount
  }
  const fy = fiscalYearOf(b, year)
  if (!fy) return { budget: null, units, unit }
  const budgets = budgetsOf(b, fy.id)

  for (const budget of budgets.filter((x) => x.nr === 0 || x.status !== 'draft')) {
    for (const l of b.db.all<{ product: string; account: string; measure: string; amount: number }>('SELECT * FROM publicBudgetLines WHERE budgetId = ?', [budget.id])) add(budget.nr === 0 ? 'plan' : 'supplement', l.product, l.account, l.measure, l.amount)
  }
  const next = fiscalYearOf(b, year + 1)
  for (const c of b.db.all<ChangeRow>("SELECT * FROM publicBudgetChanges WHERE clientId = ? AND fiscalYearId IN (?, ?) AND status = 'approved'", [b.clientId, fy.id, next?.id ?? 0])) {
    // What moves on to the next year is gone here.
    if (c.fiscalYearId !== fy.id) c.kind === 'carry' && add('locked', c.product, c.account, c.measure, c.amount)
    else if (c.kind === 'carry') add('carried', c.product, c.account, c.measure, c.amount)
    else if (c.kind === 'lock') add('locked', c.product, c.account, c.measure, c.amount)
    else {
      add('moved', c.product, c.account, c.measure, c.amount)
      if (c.coverAccount && !c.coverIncome) add('moved', c.coverProduct, c.coverAccount, c.coverMeasure, -c.amount)
    }
  }
  for (const r of b.db.all<{ product: string; account: string; measure: string; amount: number }>(`${spentSql} AND ${begins('p.account', b.profile.classes.expense)} GROUP BY 1, 2, 3`, { clientId: b.clientId, fy: fy.id })) add('booked', r.product, r.account, r.measure, r.amount)
  // Investments count when the asset comes in, not when it is moved, worn or sold.
  for (const r of b.db.all<{ product: string; account: string; measure: string; amount: number }>(`${spentSql} AND (e.reversal = 0) = (p.debit > p.credit) AND ${begins('p.account', b.profile.invested)} AND NOT EXISTS (SELECT 1 FROM postings q WHERE q.entryId = p.entryId AND q.id <> p.id AND ${begins('q.account', b.profile.register)}) GROUP BY 1, 2, 3`, { clientId: b.clientId, fy: fy.id })) add('booked', r.product, r.account, r.measure, r.amount)
  for (const o of b.db.all<{ product: string; account: string; measure: string; amount: number }>("SELECT product, account, measure, COALESCE(cost, amount) AS amount FROM publicOrders WHERE clientId = ? AND direction = 'out' AND status = 'determined' AND date BETWEEN ? AND ?", [b.clientId, fy.start, fy.end])) add('pending', o.product, o.account, o.measure, o.amount)
  for (const r of b.db.all<{ product: string; account: string; measure: string; amount: number }>("SELECT product, account, measure, amount - used AS amount FROM publicReservations WHERE clientId = ? AND payYear = ? AND status = 'open'", [b.clientId, year])) add('reserved', r.product, r.account, r.measure, Math.max(0, r.amount))
  if (list.some((p) => p.income)) income(b, fy.id, budgets, list, units)
  return { budget: budgets.find((x) => x.nr === 0) ?? null, units, unit }
}

/** Income above the plan widens a budget that allows it. A shortfall shows only at the end of the year, so it does not block. */
function income(b: Books, fy: number, budgets: BudgetRow[], list: Pool[], units: Map<string, Unit>): void {
  const more = new Map<string, number>()
  const add = (product: string, account: string, amount: number) => {
    const { key, pool } = unitOf(list, product, account)
    if (pool?.income) more.set(key, (more.get(key) ?? 0) + amount)
  }
  for (const r of b.db.all<{ product: string; account: string; amount: number }>(`SELECT cost1 AS product, account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' AND ${begins('account', b.profile.classes.income)} GROUP BY 1, 2`, [b.clientId, fy])) add(r.product ?? '', r.account, r.amount)
  for (const budget of budgets.filter((x) => x.nr === 0 || x.status !== 'draft')) for (const l of b.db.all<{ product: string; account: string; amount: number }>(`SELECT product, account, amount FROM publicBudgetLines WHERE budgetId = ? AND ${begins('account', b.profile.classes.income)}`, [budget.id])) add(l.product, l.account, -l.amount)
  for (const [key, amount] of more) if (units.has(key)) units.get(key)!.figures.income = Math.max(0, amount)
}

export interface ChangeRow {
  id: number
  fiscalYearId: number
  kind: 'over' | 'extra' | 'transfer' | 'carry' | 'lock'
  product: string
  account: string
  measure: string
  amount: number
  coverProduct: string | null
  coverAccount: string | null
  coverMeasure: string | null
  coverIncome: number
  reason: string
  status: 'requested' | 'approved' | 'refused' | 'lifted'
  council: number
  requestedBy: number
  requestedAt: string
  decidedBy: number | null
  decidedAt: string | null
}

export const unitName = (b: Books, u: Unit): string => {
  if (u.pool) return `Budget ${u.pool.name}`
  if (u.measure) return `Maßnahme ${u.measure} ${b.db.value<string>('SELECT name FROM publicMeasures WHERE clientId = ? AND nr = ?', [b.clientId, u.measure]) ?? ''}`.trim()
  return `Produkt ${u.product}, ${u.account} ${accountName(b, u.account)}`
}

/** Funds behind one pair, as orders and reservations show them before anything is booked. */
export function fundsFor(b: Books, year: number, product: string, account: string, measure: string) {
  const figures = figuresOf(b, year)
  const u = figures.unit(product, account, measure)
  return { status: figures.budget?.status ?? null, checked: u !== null, name: u ? unitName(b, u) : '', plan: u ? updatedPlan(u.figures) : 0, available: u ? available(u.figures) : 0 }
}
