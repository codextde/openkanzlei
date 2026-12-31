import { z } from 'zod'
import { bwaRow, costRows, outputRows } from '../../../core/costing/bwa.ts'
import { calculatePrice, type PriceInput } from '../../../core/costing/overhead.ts'
import { percentOf, round } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../clients/index.ts'
import { centerList, productionCenters, zPeriod } from './centers.ts'
import { costLines, costSettings, costView, directKind } from './lines.ts'

/** Which cost rows each margin takes off: material first, then own labour, then everything else that is booked on the unit. */
const steps: { id: string; label: string; rows: string[] }[] = [
  { id: 'db1', label: 'Deckungsbeitrag I', rows: ['material', 'warenabgabe'] },
  { id: 'db2', label: 'Deckungsbeitrag II', rows: ['personal'] },
  { id: 'db3', label: 'Deckungsbeitrag III', rows: [...costRows, 'zinsaufwand'].filter((r) => !['material', 'warenabgabe', 'personal'].includes(r)) },
]
export interface MarginRow {
  id: string
  label: string
  kind: 'output' | 'cost' | 'sum'
  values: Record<string, number>
  /** Not booked on any cost unit. */
  open: number
  total: number
}

/** Contribution margins per cost unit. The total column is the operating result of the cost book. */
export function unitMargins(db: Db, c: Client, fy: FiscalYear, from: string, to: string) {
  const view = costView(db, c, fy)
  const rows = new Map<string, MarginRow>()
  const used = new Set<string>()
  for (const l of costLines(db, c.id, fy, from, to)) {
    const account = view.chart.get(l.account)
    const cost = view.costRow(account)
    const id = cost ?? view.outputRow(account)
    if (!id) continue
    const row = rows.get(id) ?? { id, label: bwaRow(id)!.label, kind: cost ? 'cost' : 'output', values: {}, open: 0, total: 0 }
    const amount = cost ? l.amount : -l.amount
    if (l.cost2) {
      row.values[l.cost2] = (row.values[l.cost2] ?? 0) + amount
      used.add(l.cost2)
    } else row.open += amount
    row.total += amount
    rows.set(id, row)
  }
  const units = centerList(db, c.id, 2)
  const columns = [...new Set([...units.filter((u) => u.active).map((u) => u.nr), ...used])].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
  const result: MarginRow[] = []
  const running: MarginRow = { id: 'output', label: 'Erlöse', kind: 'sum', values: {}, open: 0, total: 0 }
  const take = (row: MarginRow, sign: 1 | -1) => {
    result.push(row)
    for (const [nr, v] of Object.entries(row.values)) running.values[nr] = (running.values[nr] ?? 0) + sign * v
    running.open += sign * row.open
    running.total += sign * row.total
  }
  for (const id of outputRows) if (rows.has(id)) take(rows.get(id)!, 1)
  result.push({ ...running, values: { ...running.values } })
  for (const step of steps) {
    for (const id of step.rows) if (rows.has(id)) take(rows.get(id)!, -1)
    result.push({ ...running, id: step.id, label: step.label, values: { ...running.values } })
  }
  return { columns: columns.map((nr) => ({ nr, name: units.find((u) => u.nr === nr)?.name ?? 'Nicht angelegt', group: units.find((u) => u.nr === nr)?.groupName ?? null })), rows: result }
}
export type Margins = ReturnType<typeof unitMargins>

export interface Project {
  nr: string
  name: string
  partner: string | null
  status: string | null
  start: string | null
  end: string | null
  revenue: number
  material: number
  wages: number
  other: number
  overhead: number
  result: number
  /** Percent of revenue. */
  margin: number | null
  planRevenue: number | null
  planCost: number | null
  /** Cost so far in percent of the planned cost. */
  used: number | null
}

/** Every cost unit over its whole life, with overhead by the saved rates. */
export function projects(db: Db, c: Client): Project[] {
  const { rates } = costSettings(c)
  const production = productionCenters(db, c.id)
  const totals = new Map<string, { revenue: number; material: number; wages: number; other: number }>()
  for (const fy of fiscalYears(db, c.id)) {
    const view = costView(db, c, fy)
    for (const l of costLines(db, c.id, fy)) {
      if (!l.cost2) continue
      const account = view.chart.get(l.account)
      const cost = view.costRow(account)
      if (!cost && !view.outputRow(account)) continue
      const t = totals.get(l.cost2) ?? { revenue: 0, material: 0, wages: 0, other: 0 }
      totals.set(l.cost2, t)
      if (!cost) t.revenue -= l.amount
      else t[directKind(view, production, cost, l) ?? 'other'] += l.amount
    }
  }
  return centerList(db, c.id, 2).map((u) => {
    const t = totals.get(u.nr) ?? { revenue: 0, material: 0, wages: 0, other: 0 }
    const made = percentOf(t.material, rates.material) + percentOf(t.wages, rates.production)
    const overhead = made + percentOf(t.material + t.wages + t.other + made, rates.admin + rates.sales)
    const cost = t.material + t.wages + t.other + overhead
    const result = t.revenue - cost
    return { nr: u.nr, name: u.name, partner: u.partner, status: u.status, start: u.start, end: u.end, ...t, overhead, result, margin: t.revenue > 0 ? round((result * 100) / t.revenue, 1) : null, planRevenue: u.planRevenue, planCost: u.planCost, used: u.planCost ? round((cost * 100) / u.planCost, 1) : null }
  })
}

const percent = z.number().min(0).max(1000)
const below = z.number().min(0).max(60)
const zPrice = z.object({
  material: z.array(z.object({ text: z.string().max(80), quantity: z.number(), price: zCents })).max(200),
  wages: z.array(z.object({ text: z.string().max(80), hours: z.number(), rate: zCents })).max(200),
  materialRate: percent, productionRate: percent, specialProduction: zCents, adminRate: percent, salesRate: percent, specialSales: zCents,
  profit: percent, cashDiscount: below, commission: below, discount: below, vat: z.number().min(0).max(30),
})
export interface Calculation {
  id: number
  name: string
  data: PriceInput
  updatedAt: string
}
export function getCalculation(db: Db, clientId: number, id: number): Calculation {
  const row = db.one<Omit<Calculation, 'data'> & { data: string }>('SELECT id, name, data, updatedAt FROM priceCalculations WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Kalkulation gibt es nicht.')
  return { ...row, data: readRow('Kalkulation', row, (r) => JSON.parse(r.data) as PriceInput) }
}

export const unitApi = {
  margins: client('rewe:read', { ...zPeriod }, (c, i) => unitMargins(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)),
  projects: client('rewe:read', {}, (c) => projects(c.db, c.client)),
  calculations: client('rewe:read', {}, (c) =>
    readRows('Kalkulation', c.db.all<{ id: number }>('SELECT id FROM priceCalculations WHERE clientId = ? ORDER BY name', [c.clientId]), ({ id }) => {
      const row = getCalculation(c.db, c.clientId, id)
      const lines = calculatePrice(row.data)
      const amount = (key: string) => lines.find((l) => l.key === key)!.amount
      return { ...row, fullCost: amount('fullCost'), listPrice: amount('listPrice') }
    }),
  ),
  saveCalculation: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(1).max(80), data: zPrice }, (c, i) => {
    if (i.data.cashDiscount + i.data.commission >= 100) throw new AppError('Skonto und Provision sind zusammen zu hoch.')
    const values = { name: i.name, data: JSON.stringify(i.data), updatedAt: new Date().toISOString(), updatedBy: c.user.id }
    if (i.id) getCalculation(c.db, c.clientId, i.id)
    const id = i.id ?? c.db.insert('priceCalculations', { clientId: c.clientId, ...values })
    if (i.id) c.db.update('priceCalculations', i.id, values)
    c.audit('save', 'priceCalculation', id, i)
    return { id }
  }),
  removeCalculation: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'priceCalculation', i.id)
    return c.db.run('DELETE FROM priceCalculations WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
}
