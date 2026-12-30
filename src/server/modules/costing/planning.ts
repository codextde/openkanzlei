import { z } from 'zod'
import { bwaRows, withSums } from '../../../core/costing/bwa.ts'
import type { PlanData, ScenarioName } from '../../../core/costing/plan.ts'
import { addDays, monthsBetween, today } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId, zMonth } from '../../module.ts'
import { addFiscalYear, type FiscalYear, fiscalYear, fiscalYearAt } from '../clients/index.ts'
import { actualRows, newPlan, yearBefore } from './planBase.ts'
import { activePlan, type PlanRow, planResult } from './service.ts'

export function getPlan(db: Db, clientId: number, id: number): PlanRow {
  const row = db.one<PlanRow>('SELECT * FROM businessPlans WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Planung gibt es nicht.')
  return row
}

/** Last month of the year with bookings of the past; the current month only when it is the last one there is. */
export function lastMonth(db: Db, clientId: number, fy: FiscalYear): string {
  const month = db.value<string>("SELECT substr(MAX(date), 1, 7) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' AND date < ?", [clientId, fy.id, `${today().slice(0, 7)}-01`])
  return month ?? (today() > fy.end ? fy.end : today() < fy.start ? fy.start : today()).slice(0, 7)
}

export type ForecastMethod = 'plan' | 'trend'
export interface CompareRow {
  id: string
  label: string
  type: 'accounts' | 'sum'
  /** cost: a higher figure is worse. */
  side: 'credit' | 'debit' | 'sum'
  plan: number
  actual: number
  before: number
  planYear: number
  /** Booked months plus the rest of the year. */
  forecast: number
  beforeYear: number
}

/** Plan and actual up to a month, with the forecast for the year (Hochrechnung). */
export function comparePlan(db: Db, c: Client, plan: PlanRow, month: string, method: ForecastMethod): { month: string; rows: CompareRow[]; months: string[]; actual: number[]; planned: number[] } {
  const fy = fiscalYear(db, c.id, plan.fiscalYearId)
  const length = monthsBetween(fy.start, fy.end) + 1
  const upTo = Math.min(length, Math.max(1, monthsBetween(fy.start, `${month}-01`) + 1))
  const planned = planResult(db, c.id, plan)
  const actual = withSums(actualRows(db, c, fy), length)
  const last = yearBefore(db, c.id, fy)
  const before = withSums(last ? actualRows(db, c, last) : {}, length)
  const until = (values: number[], n = upTo) => sum(values.slice(0, n))
  const forecast: Record<string, number> = {}
  for (const row of bwaRows) {
    if (row.type !== 'accounts') continue
    const rest = sum(planned.rows[row.id]!.slice(upTo, length))
    const plan = until(planned.rows[row.id]!)
    const done = until(actual[row.id]!)
    forecast[row.id] = done + (method === 'plan' ? rest : plan ? round((rest * done) / plan) : round((done / upTo) * (length - upTo)))
  }
  const totals = withSums(Object.fromEntries(Object.entries(forecast).map(([id, v]) => [id, [v]])), 1)
  return {
    month,
    rows: bwaRows.map((r) => ({
      id: r.id, label: r.label, type: r.type, side: r.type === 'sum' ? (['gesamtkosten', 'neutr_aufwand_summe'].includes(r.id) ? 'debit' : 'sum') : r.side!,
      plan: until(planned.rows[r.id]!), actual: until(actual[r.id]!), before: until(before[r.id]!), planYear: until(planned.rows[r.id]!, length), forecast: totals[r.id]![0]!, beforeYear: until(before[r.id]!, length),
    })),
    months: planned.months.slice(0, length),
    actual: actual.vorl_ergebnis!.slice(0, upTo),
    planned: planned.rows.vorl_ergebnis!.slice(0, length),
  }
}

/** Base and opening balance of a year whose predecessor still runs: booked months, then its plan. */
function fromForecast(db: Db, c: Client, fy: FiscalYear, years: number): PlanData {
  const data = newPlan(db, c, fy, years)
  const last = yearBefore(db, c.id, fy)
  const plan = last && activePlan(db, c.id, last.id)
  if (!last || !plan) return data
  const planned = planResult(db, c.id, plan)
  const done = monthsBetween(last.start, `${lastMonth(db, c.id, last)}-01`)
  const length = monthsBetween(last.start, last.end) + 1
  const actual = actualRows(db, c, last)
  const base: PlanData['base'] = {}
  for (const row of bwaRows) if (row.type === 'accounts') base[row.id] = Array.from({ length }, (_, i) => (i <= done ? (actual[row.id]?.[i] ?? 0) : planned.rows[row.id]![i]!))
  const at = (key: keyof typeof planned.balance) => planned.balance[key][length]!
  return {
    ...data, base, rows: { ...data.rows, abschreibung: { method: 'year', year: sum(base.abschreibung!), spread: 'even' } },
    opening: { fixed: at('fixed'), stock: at('stock'), receivables: at('receivables'), otherAssets: at('otherAssets'), cash: at('cash') - at('overdraft'), equity: at('equity'), provisions: at('provisions'), loans: at('loans'), payables: at('payables'), vat: at('vat'), otherLiabilities: at('otherLiabilities') },
  }
}

const cents12 = z.array(zCents).max(12)
const percent = z.number().min(-100).max(1000)
const accountRows = bwaRows.filter((r) => r.type === 'accounts').map((r) => r.id)
const zRows = z.record(z.string(), z.object({ method: z.enum(['percent', 'year', 'months', 'share', 'drivers', 'lists']), percent: percent.optional(), year: zCents.optional(), spread: z.enum(['season', 'even']).optional(), months: cents12.optional(), share: percent.optional() }))
  .refine((rows) => Object.keys(rows).every((id) => accountRows.includes(id)), 'Unbekannte Zeile')
const name = z.string().trim().max(80)
const zScenario = z.object({ revenue: percent, material: percent, costs: percent, customerDays: z.number().min(-90).max(180) })
export const zPlanData = z.object({
  base: z.record(z.string(), z.array(zCents).max(12)),
  opening: z.object({ fixed: zCents, stock: zCents, receivables: zCents, otherAssets: zCents, cash: zCents, equity: zCents, provisions: zCents, loans: zCents, payables: zCents, vat: zCents, otherLiabilities: zCents })
    .refine((o) => o.fixed + o.stock + o.receivables + o.otherAssets + o.cash === o.equity + o.provisions + o.loans + o.payables + o.vat + o.otherLiabilities, 'Die Anfangsbilanz geht nicht auf'),
  years: z.number().int().min(1).max(5),
  rows: zRows,
  drivers: z.array(z.object({ name, unit: z.string().trim().max(20), quantity: z.number().min(0), price: zCents })).max(100),
  staff: z.array(z.object({ name, count: z.number().min(0).max(5000), pay: zCents.nonnegative(), from: zMonth.nullable(), to: zMonth.nullable(), extra: z.number().min(0).max(4), raise: percent, raiseFrom: zMonth.nullable() })).max(300),
  investments: z.array(z.object({ name, amount: zCents.nonnegative(), month: zMonth, years: z.number().min(0.5).max(60) })).max(100),
  loans: z.array(z.object({ name, amount: zCents.nonnegative(), rate: z.number().min(0).max(30), kind: z.enum(['annuity', 'linear', 'bullet']), months: z.number().int().min(1).max(480), grace: z.number().int().min(0).max(120), start: zMonth, existing: z.boolean() }).refine((l) => l.grace < l.months, 'Die tilgungsfreie Zeit ist länger als die Laufzeit')).max(50),
  params: z.object({
    customerDays: z.number().min(0).max(180), supplierDays: z.number().min(0).max(180), vat: z.record(z.string(), z.number().min(0).max(30)), vatPeriod: z.enum(['month', 'quarter', 'year', 'none']), vatMethod: z.enum(['soll', 'ist', 'none']), vatExtension: z.boolean(),
    investmentVat: z.number().min(0).max(30), socialRate: z.number().min(0).max(60), taxRate: z.number().min(0).max(60), taxPrepayment: zCents.nonnegative(), withdrawals: zCents.nonnegative(), contribution: zCents, contributionMonth: zMonth.nullable(),
    creditLine: zCents.nonnegative(), overdraftRate: z.number().min(0).max(30), growthRevenue: percent, growthCosts: percent,
  }),
  scenarios: z.object({ better: zScenario, worse: zScenario }),
})
const zScenarioName = z.enum(['base', 'better', 'worse'])

function activate(db: Db, clientId: number, plan: Pick<PlanRow, 'id' | 'fiscalYearId'>) {
  db.run('UPDATE businessPlans SET active = 0 WHERE clientId = ? AND fiscalYearId = ?', [clientId, plan.fiscalYearId])
  db.update('businessPlans', plan.id, { active: 1 })
}

export function createPlan(db: Db, clientId: number, fiscalYearId: number, planName: string, data: PlanData, userId: number | null): number {
  const id = db.insert('businessPlans', { clientId, fiscalYearId, name: planName, active: 0, data: JSON.stringify(data), updatedAt: new Date().toISOString(), updatedBy: userId })
  if (!activePlan(db, clientId, fiscalYearId)) activate(db, clientId, { id, fiscalYearId })
  return id
}

export const planningApi = {
  plans: client('beratung:read', {}, (c) =>
    c.db.all<{ id: number; name: string; fiscalYearId: number; year: string; active: number; scenario: ScenarioName; updatedAt: string }>(
      'SELECT p.id, p.name, p.fiscalYearId, f.name AS year, p.active, p.scenario, p.updatedAt FROM businessPlans p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = ? ORDER BY f.start DESC, p.active DESC, p.name',
      [c.clientId],
    ),
  ),
  plan: client('beratung:read', { id: zId }, (c, i) => {
    const { data, ...row } = getPlan(c.db, c.clientId, i.id)
    const fy = fiscalYear(c.db, c.clientId, row.fiscalYearId)
    return { ...row, data: JSON.parse(data) as PlanData, year: fy, firstYear: monthsBetween(fy.start, fy.end) + 1, lastMonth: lastMonth(c.db, c.clientId, fy) }
  }),
  createPlan: client('beratung:write', { fiscalYearId: zId.nullable(), name: name.min(1), years: z.number().int().min(1).max(5), basis: z.enum(['actual', 'forecast']), copyFrom: zId.optional() }, (c, i) => {
    let yearId = i.fiscalYearId
    // null: the year after the last one, which is created when it is planned.
    if (yearId === null) {
      const last = c.db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? ORDER BY start DESC LIMIT 1', [c.clientId])
      if (!last) throw new AppError('Es gibt noch kein Wirtschaftsjahr.')
      const start = addDays(last.end, 1)
      yearId = fiscalYearAt(c.db, c.clientId, start)?.id ?? addFiscalYear(c.db, c.clientId, start)
    }
    const fy = fiscalYear(c.db, c.clientId, yearId)
    const copied = i.copyFrom ? getPlan(c.db, c.clientId, i.copyFrom) : null
    if (copied && copied.fiscalYearId !== fy.id) throw new AppError('Kopieren geht nur innerhalb eines Jahres.')
    const data = copied ? (JSON.parse(copied.data) as PlanData) : i.basis === 'forecast' ? fromForecast(c.db, c.client, fy, i.years) : newPlan(c.db, c.client, fy, i.years)
    const id = createPlan(c.db, c.clientId, fy.id, i.name, data, c.user.id)
    c.audit('create', 'plan', id, { name: i.name, year: fy.name })
    return { id }
  }),
  savePlanData: client('beratung:write', { id: zId, name: name.min(1), scenario: zScenarioName, note: z.string().max(10_000).nullable(), data: zPlanData, updatedAt: z.string() }, (c, i) => {
    const before = getPlan(c.db, c.clientId, i.id)
    if (before.updatedAt !== i.updatedAt) throw new AppError('Die Planung wurde inzwischen von jemand anderem geändert. Bitte neu laden.')
    // The time is the version, so it has to move on even when two saves fall into one millisecond.
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(before.updatedAt) + 1)).toISOString()
    c.db.update('businessPlans', i.id, { name: i.name, scenario: i.scenario, note: i.note, data: JSON.stringify(i.data), updatedAt, updatedBy: c.user.id })
    c.audit('save', 'plan', i.id, { name: i.name, scenario: i.scenario })
    return { updatedAt }
  }),
  activatePlan: client('beratung:write', { id: zId }, (c, i) => {
    activate(c.db, c.clientId, getPlan(c.db, c.clientId, i.id))
    c.audit('activate', 'plan', i.id)
    return true
  }),
  removePlan: client('beratung:write', { id: zId }, (c, i) => {
    getPlan(c.db, c.clientId, i.id)
    c.audit('delete', 'plan', i.id)
    return c.db.remove('businessPlans', i.id) > 0
  }),
  /** Last year's figures and the opening balance as the books show them now; the assumptions stay. */
  freshBase: client('beratung:read', { id: zId }, (c, i) => {
    const plan = getPlan(c.db, c.clientId, i.id)
    const { base, opening } = newPlan(c.db, c.client, fiscalYear(c.db, c.clientId, plan.fiscalYearId))
    return { base, opening }
  }),
  comparePlan: client('beratung:read', { id: zId, month: zMonth, method: z.enum(['plan', 'trend']) }, (c, i) => comparePlan(c.db, c.client, getPlan(c.db, c.clientId, i.id), i.month, i.method)),
}
