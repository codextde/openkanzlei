import { z } from 'zod'
import { investmentDeduction, useInvestmentDeduction } from '../../../core/assets/depreciation.ts'
import type { FiscalPeriod } from '../../../core/assets/years.ts'
import { addMonths, formatDate, monthsBetween, today, year } from '../../../core/dates.ts'
import { type Cents, percentOf, round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, zCents, zDate, zId } from '../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'
import { checkPlans } from './register.ts'
import { reserveCorrections } from './reserves.ts'
import { calendarOf, getAsset, loadAssets } from './store.ts'
import { mainBook } from './types.ts'
import { fullCost, inServiceSince } from './valuation.ts'

interface Row {
  id: number
  fiscalYearId: number
  name: string
  planned: Cents
  amount: Cents
  profit: Cents | null
  note: string | null
}
interface UseRow {
  id: number
  deductionId: number
  kind: 'use' | 'dissolve'
  fiscalYearId: number
  amount: Cents
  reduction: Cents
  assetId: number | null
  note: string | null
}
export interface Deduction extends Row {
  yearName: string
  uses: (UseRow & { yearName: string; asset: string | null })[]
  open: Cents
  /** The asset must arrive between these days: in one of the three following fiscal years (§ 7g Abs. 3 EStG). */
  from: string
  to: string
}
const useYears = investmentDeduction(0, 0, 0).useUntil

export function loadDeductions(db: Db, clientId: number): Deduction[] {
  const years = new Map(fiscalYears(db, clientId).map((y) => [y.id, y]))
  const calendar = calendarOf(db, clientId)
  const uses = db.all<UseRow & { asset: string | null }>("SELECT u.id, deductionId, kind, fiscalYearId, amount, reduction, assetId, note, (SELECT number || ' ' || name FROM assets a WHERE a.id = u.assetId) AS asset FROM assetDeductionUses u WHERE clientId = ? ORDER BY id", [clientId])
  return db.all<Row>('SELECT id, fiscalYearId, name, planned, amount, profit, note FROM assetDeductions WHERE clientId = ? ORDER BY id', [clientId]).map((d) => {
    const own = uses.filter((u) => u.deductionId === d.id).map((u) => ({ ...u, yearName: years.get(u.fiscalYearId)!.name }))
    const { name, start } = years.get(d.fiscalYearId)!
    const period = calendar.at(start)
    return { ...d, yearName: name, uses: own, open: d.amount - sum(own.map((u) => u.amount)), from: calendar.shift(period, 1).from, to: calendar.shift(period, useYears).to }
  })
}
/** Deductions of the year and the three before that are still open; they share the limit of 200,000 euro (§ 7g Abs. 1 Satz 4 EStG). */
const openAt = (list: Deduction[], period: FiscalPeriod): Cents => sum(list.filter((d) => d.from <= addMonths(period.from, period.months) && d.to >= period.from).map((d) => d.open))

/** Profit of the year by the tax books so far, before deductions: the starting point for the limit of 200,000 euro. */
function taxProfit(db: Db, c: Client, fy: FiscalYear): Cents {
  const chart = getChart(db, c)
  return -sum([...balances(db, c.id, fy, { book: 'tax' }).values()].filter((b) => chart.get(b.account)?.hgb?.startsWith('guv.')).map((b) => b.balance))
}

/** Interest on the tax that comes due when a deduction is reversed for the old year: 0.15 % per full month from the 15th month after that year (§ 233a Abs. 2, § 238 Abs. 1a AO, § 7g Abs. 3 Satz 4 EStG). */
export function reversalInterest(amount: Cents, year: number, taxRate: number, assessed: string): { tax: Cents; months: number; interest: Cents; from: string } {
  const from = addMonths(`${year + 1}-01-01`, 15)
  const months = Math.max(0, monthsBetween(from, assessed) - (assessed.slice(8) < from.slice(8) ? 1 : 0))
  const tax = percentOf(amount, taxRate)
  // Tax is rounded down to 50 euro (§ 238 Abs. 2 AO)
  const base = Math.floor(tax / 5000) * 5000
  return { tax, months, interest: round((base * months * 15) / 10_000), from }
}

export interface OffBalanceRow {
  law: string
  label: string
  /** Effect on the profit of the year. */
  amount: Cents
}
/** Additions and deductions outside the balance sheet for the tax return of a year. */
export function offBalance(db: Db, clientId: number, fiscalYearId: number): OffBalanceRow[] {
  const all = loadDeductions(db, clientId)
  const { start, end } = fiscalYear(db, clientId, fiscalYearId)
  return [
    ...all.filter((d) => d.fiscalYearId === fiscalYearId).map((d) => ({ law: '§ 7g Abs. 1 EStG', label: `Investitionsabzugsbetrag ${d.name}`, amount: -d.amount })),
    ...all.flatMap((d) => d.uses.filter((u) => u.kind === 'use' && u.fiscalYearId === fiscalYearId).map((u) => ({ law: '§ 7g Abs. 2 Satz 1 EStG', label: `Hinzurechnung aus ${d.yearName} für ${u.asset ?? d.name}`, amount: u.amount }))),
    ...all.filter((d) => d.fiscalYearId === fiscalYearId).flatMap((d) => d.uses.filter((u) => u.kind === 'dissolve').map((u) => ({ law: '§ 7g Abs. 3 EStG', label: `Rückgängig gemacht: ${d.name}`, amount: u.amount }))),
    ...reserveCorrections(db, getClient(db, clientId), start, end),
  ]
}

function getDeduction(db: Db, clientId: number, id: number): Deduction {
  const found = loadDeductions(db, clientId).find((d) => d.id === id)
  if (!found) throw new AppError('Diesen Investitionsabzugsbetrag gibt es nicht.')
  return found
}

export function saveDeduction(db: Db, c: Client, i: { fiscalYearId: number; name: string; planned: Cents; amount: Cents; profit: Cents; note?: string | null }, userId: number | null): number {
  const fy = fiscalYear(db, c.id, i.fiscalYearId)
  const period = calendarOf(db, c.id).at(fy.start)
  const { allowed, reasons } = investmentDeduction(i.planned, period.year, i.profit, openAt(loadDeductions(db, c.id), period))
  if (i.amount > allowed) throw new AppError(reasons[0] ? `Nicht möglich: ${reasons[0]}.` : 'Höchstens 50 % der geplanten Anschaffungskosten (§ 7g Abs. 1 Satz 1 EStG).', 'amount')
  return db.insert('assetDeductions', { clientId: c.id, fiscalYearId: fy.id, name: i.name, planned: i.planned, amount: i.amount, profit: i.profit, note: i.note ?? null, createdAt: new Date().toISOString(), createdBy: userId })
}

/** The asset has arrived: adds the deduction back and, if wanted, lowers the cost in the tax book by the same amount. */
export function useDeduction(db: Db, c: Client, i: { id: number; assetId: number; amount: Cents; reduction: Cents }, userId: number | null): number {
  const d = getDeduction(db, c.id, i.id)
  const asset = getAsset(db, c.id, i.assetId)
  const bought = inServiceSince(asset)
  const fy = fiscalYearAt(db, c.id, bought)
  if (asset.type !== 'movable') throw new AppError('Begünstigt sind nur bewegliche Wirtschaftsgüter (§ 7g Abs. 1 EStG).', 'assetId')
  if (asset.parts.length || asset.parentId || asset.takeoverDate) throw new AppError('Bei einer geteilten oder übernommenen Anlage geht das nicht mehr.', 'assetId')
  if (bought < d.from || bought > d.to) throw new AppError(`Die Anlage muss vom ${formatDate(d.from)} bis ${formatDate(d.to)} angeschafft sein (§ 7g Abs. 3 EStG).`, 'assetId')
  if (!fy) throw new AppError('Das Jahr der Anschaffung ist hier nicht angelegt.')
  const used = sum(loadDeductions(db, c.id).flatMap((x) => x.uses.filter((u) => u.assetId === asset.id).map((u) => u.amount)))
  const most = useInvestmentDeduction(fullCost(asset), d.open + used).addBack - used
  if (i.amount <= 0 || i.amount > most) throw new AppError(most > 0 ? 'Höchstens 50 % der Anschaffungskosten und höchstens der offene Betrag.' : 'Für diese Anlage sind 50 % schon ausgeschöpft.', 'amount')
  if (i.reduction > i.amount) throw new AppError('Die Kürzung ist höchstens so hoch wie die Hinzurechnung.', 'reduction')
  if (i.reduction) {
    const base = asset.plans.tax ?? asset.plans[mainBook(c)]!
    const plans = { ...asset.plans, tax: { ...base, reduction: (base.reduction ?? 0) + i.reduction } }
    db.update('assets', asset.id, { plans: JSON.stringify(plans) })
    checkPlans(db, c, getAsset(db, c.id, asset.id))
  }
  return db.insert('assetDeductionUses', { clientId: c.id, deductionId: d.id, kind: 'use', fiscalYearId: fy.id, amount: i.amount, reduction: i.reduction, assetId: asset.id, createdAt: new Date().toISOString(), createdBy: userId })
}

export const deductionsApi = {
  deductions: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const calendar = calendarOf(c.db, c.clientId)
    const list = loadDeductions(c.db, c.clientId)
    const usable = loadAssets(c.db, c.clientId).filter((a) => a.type === 'movable' && !a.takeoverDate && !a.parentId && !a.parts.length && a.state === 'active')
    return {
      list: list.map((d) => ({ ...d, overdue: d.open > 0 && fy.start > d.to })),
      off: offBalance(c.db, c.clientId, fy.id),
      profit: taxProfit(c.db, c.client, fy),
      openSum: openAt(list, calendar.at(fy.start)),
      assets: usable.map((a) => ({ id: a.id, number: a.number, name: a.name, cost: fullCost(a), since: inServiceSince(a), yearName: calendar.at(inServiceSince(a)).name })),
    }
  }),
  /** Highest deduction for a plan, with the reasons for a limit. */
  deductionLimit: client('rewe:read', { fiscalYearId: zId, planned: zCents.nonnegative(), profit: zCents }, (c, i) => {
    const calendar = calendarOf(c.db, c.clientId)
    const period = calendar.at(fiscalYear(c.db, c.clientId, i.fiscalYearId).start)
    const { allowed, reasons } = investmentDeduction(i.planned, period.year, i.profit, openAt(loadDeductions(c.db, c.clientId), period))
    return { allowed, reasons, to: calendar.shift(period, useYears).to }
  }),
  saveDeduction: client('rewe:write', { fiscalYearId: zId, name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120), planned: zCents.positive(), amount: zCents.positive(), profit: zCents, note: z.string().trim().max(1000).nullable().default(null) }, (c, i) => {
    const id = saveDeduction(c.db, c.client, i, c.user.id)
    c.audit('create', 'assetDeduction', id, i)
    return { id }
  }),
  useDeduction: client('rewe:write', { id: zId, assetId: zId, amount: zCents.positive(), reduction: zCents.nonnegative() }, (c, i) => {
    const id = useDeduction(c.db, c.client, i, c.user.id)
    c.audit('use', 'assetDeduction', i.id, i)
    return { id }
  }),
  /** Gives up what is open; the tax of the old year goes up again. */
  dissolveDeduction: client('rewe:write', { id: zId, amount: zCents.positive(), note: z.string().trim().max(400).nullable().default(null) }, (c, i) => {
    const d = getDeduction(c.db, c.clientId, i.id)
    if (i.amount > d.open) throw new AppError('So viel ist nicht mehr offen.', 'amount')
    c.db.insert('assetDeductionUses', { clientId: c.clientId, deductionId: d.id, kind: 'dissolve', fiscalYearId: d.fiscalYearId, amount: i.amount, note: i.note, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('dissolve', 'assetDeduction', d.id, i)
    return true
  }),
  reversalInterest: client('rewe:read', { id: zId, amount: zCents.nonnegative(), taxRate: z.number().min(0).max(60), assessed: zDate.optional() }, (c, i) => {
    const d = getDeduction(c.db, c.clientId, i.id)
    // The profit counts for the calendar year in which the fiscal year ends (§ 4a Abs. 2 Nr. 2 EStG)
    return reversalInterest(i.amount, year(fiscalYear(c.db, c.clientId, d.fiscalYearId).end), i.taxRate, i.assessed ?? today())
  }),
  removeDeductionUse: client('rewe:write', { id: zId }, (c, i) => {
    const use = loadDeductions(c.db, c.clientId).flatMap((d) => d.uses).find((u) => u.id === i.id)
    if (!use) throw new AppError('Diesen Vorgang gibt es nicht.')
    if (use.assetId && use.reduction) {
      const asset = getAsset(c.db, c.clientId, use.assetId)
      const { reduction = 0, ...tax } = asset.plans.tax!
      const rest = reduction - use.reduction
      c.db.update('assets', asset.id, { plans: JSON.stringify({ ...asset.plans, tax: { ...tax, ...(rest ? { reduction: rest } : {}) } }) })
    }
    c.db.remove('assetDeductionUses', use.id)
    c.audit('undo', 'assetDeduction', use.deductionId, use)
    return true
  }),
  removeDeduction: client('rewe:write', { id: zId }, (c, i) => {
    const d = getDeduction(c.db, c.clientId, i.id)
    if (d.uses.length) throw new AppError('Dieser Betrag ist schon verwendet oder aufgelöst.')
    c.db.remove('assetDeductions', d.id)
    c.audit('delete', 'assetDeduction', d.id, d)
    return true
  }),
}
