import { z } from 'zod'
import { addDays, addMonths, monthsBetween } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYear, saveClientSetting } from '../clients/index.ts'
import { type CostLine, costLines, costSettings, costView } from './lines.ts'
import { yearBefore } from './planBase.ts'
import { runTotals } from './allocation.ts'

export const areas = { general: 'Allgemeine Kostenstelle', material: 'Material', production: 'Fertigung', admin: 'Verwaltung', sales: 'Vertrieb', none: 'Ohne Bereich' } as const
export type CostArea = keyof typeof areas

export interface Center {
  id: number | null
  dimension: 1 | 2
  nr: string
  name: string
  active: number
  parent: string | null
  area: CostArea
  type: string | null
  groupName: string | null
  responsible: string | null
  space: number | null
  staff: number | null
  start: string | null
  end: string | null
  partnerId: number | null
  partner: string | null
  planRevenue: number | null
  planCost: number | null
  status: string | null
  note: string | null
}

export const centerList = (db: Db, clientId: number, dimension: 1 | 2): Center[] =>
  db.all<Center>(
    `SELECT c.id, c.dimension, c.nr, c.name, c.active, i.parent, COALESCE(i.area, 'none') AS area, i.type, i.groupName, i.responsible, i.space, i.staff, i.start, i."end", i.partnerId, p.name AS partner, i.planRevenue, i.planCost, i.status, i.note
     FROM costCenters c LEFT JOIN costCenterInfo i ON i.clientId = c.clientId AND i.dimension = c.dimension AND i.nr = c.nr LEFT JOIN partners p ON p.id = i.partnerId
     WHERE c.clientId = ? AND c.dimension = ? ORDER BY c.nr`,
    [clientId, dimension],
  )
/** Centres where wages are direct cost. */
export const productionCenters = (db: Db, clientId: number): Set<string> => new Set(centerList(db, clientId, 1).filter((c) => c.area === 'production').map((c) => c.nr))

export function requireCenter(db: Db, clientId: number, dimension: 1 | 2, nr: string): void {
  if (!db.value('SELECT id FROM costCenters WHERE clientId = ? AND dimension = ? AND nr = ?', [clientId, dimension, nr])) throw new AppError(`${dimension === 1 ? 'Die Kostenstelle' : 'Den Kostenträger'} ${nr} gibt es nicht.`, `cost${dimension}`)
}

/** Chain from a centre up to its top; index 0 is the top. */
export function pathOf(centers: Map<string, Pick<Center, 'nr' | 'parent'>>, nr: string): string[] {
  const path = [nr]
  for (let parent = centers.get(nr)?.parent; parent && !path.includes(parent) && path.length < 12; parent = centers.get(parent)?.parent) path.unshift(parent)
  return path
}

export interface CostPlanRow {
  nr: string
  row: string
  months: number[]
}
export const costPlans = (db: Db, clientId: number, fiscalYearId: number, dimension: 1 | 2): CostPlanRow[] =>
  readRows('Kostenplan', db.all<{ nr: string; row: string; months: string }>('SELECT nr, row, months FROM costPlans WHERE clientId = ? AND fiscalYearId = ? AND dimension = ?', [clientId, fiscalYearId, dimension]), (r) => ({ ...r, months: JSON.parse(r.months) as number[] }))

/** Months of a fiscal year inside a period, as indexes. */
export const monthRange = (fy: FiscalYear, from: string, to: string) => ({ first: Math.max(0, monthsBetween(fy.start, from)), last: Math.min(monthsBetween(fy.start, fy.end), monthsBetween(fy.start, to)) })
const inRange = (months: number[], range: { first: number; last: number }) => sum(months.slice(range.first, range.last + 1))

export const keyOf = (line: CostLine, dimension: 1 | 2) => (dimension === 1 ? line.cost1 : line.cost2)

/** Same period one year earlier. */
export function periodBefore(db: Db, clientId: number, fy: FiscalYear, from: string, to: string): { fy: FiscalYear; from: string; to: string } | null {
  const last = yearBefore(db, clientId, fy)
  return last && { fy: last, from: addMonths(from, -12), to: addDays(addMonths(addDays(to, 1), -12), -1) }
}

export interface CenterFigures extends Center {
  costs: number
  revenue: number
  /** Net effect of the allocation runs, positive when costs came in. */
  allocated: number
  plan: number
  before: number
}

export function centerFigures(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, from: string, to: string): { rows: CenterFigures[]; open: { costs: number; revenue: number } } {
  const totals = (year: FiscalYear, a: string, b: string) => {
    const view = costView(db, c, year)
    const map = new Map<string | null, { costs: number; revenue: number }>()
    for (const line of costLines(db, c.id, year, a, b)) {
      const account = view.chart.get(line.account)
      const cost = view.costRow(account)
      const output = cost ? null : view.outputRow(account)
      if (!cost && !output) continue
      const key = keyOf(line, dimension)
      const entry = map.get(key) ?? { costs: 0, revenue: 0 }
      if (cost) entry.costs += line.amount
      else entry.revenue -= line.amount
      map.set(key, entry)
    }
    return map
  }
  const now = totals(fy, from, to)
  const last = periodBefore(db, c.id, fy, from, to)
  const before = last ? totals(last.fy, last.from, last.to) : new Map<string | null, { costs: number }>()
  const range = monthRange(fy, from, to)
  const plan = new Map<string, number>()
  for (const p of costPlans(db, c.id, fy.id, dimension)) plan.set(p.nr, (plan.get(p.nr) ?? 0) + inRange(p.months, range))
  const allocated = dimension === 1 ? runTotals(db, c.id, from, to) : {}
  const known = centerList(db, c.id, dimension)
  const names = new Set(known.map((k) => k.nr))
  // Booked with a number nobody has set up: still shown, so that nothing gets lost.
  for (const nr of now.keys()) {
    if (nr !== null && !names.has(nr)) known.push({ id: null, dimension, nr, name: 'Nicht angelegt', active: 1, parent: null, area: 'none', type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, partner: null, planRevenue: null, planCost: null, status: null, note: null })
  }
  return {
    rows: known.map((k) => ({ ...k, costs: now.get(k.nr)?.costs ?? 0, revenue: now.get(k.nr)?.revenue ?? 0, allocated: allocated[k.nr] ?? 0, plan: plan.get(k.nr) ?? 0, before: before.get(k.nr)?.costs ?? 0 })),
    open: now.get(null) ?? { costs: 0, revenue: 0 },
  }
}

/** Plans every centre from last year's cost, plus or minus a percentage. Replaces the plan of the year. */
export function planFromLastYear(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, percent: number): number {
  const last = yearBefore(db, c.id, fy)
  if (!last) throw new AppError('Es gibt kein Vorjahr.')
  const view = costView(db, c, last)
  const rows = new Map<string, number[]>()
  for (const line of costLines(db, c.id, last)) {
    const nr = keyOf(line, dimension)
    const row = view.costRow(view.chart.get(line.account))
    if (!nr || !row) continue
    const key = JSON.stringify([nr, row])
    const months = rows.get(key) ?? (Array(12).fill(0) as number[])
    months[monthsBetween(last.start, `${line.month}-01`)]! += line.amount
    rows.set(key, months)
  }
  db.run('DELETE FROM costPlans WHERE clientId = ? AND fiscalYearId = ? AND dimension = ?', [c.id, fy.id, dimension])
  for (const [key, months] of rows) {
    const [nr, row] = JSON.parse(key) as [string, string]
    db.insert('costPlans', { clientId: c.id, fiscalYearId: fy.id, dimension, nr, row, months: JSON.stringify(months.map((m) => round(m * (1 + percent / 100)))) })
  }
  return rows.size
}

const zDimension = z.union([z.literal(1), z.literal(2)])
export const zPeriod = { fiscalYearId: zId, from: zDate, to: zDate }
const text = (max: number) => z.string().trim().max(max).nullable()
const rate = z.number().min(0).max(1000)

export const centerApi = {
  centers: client('rewe:read', { dimension: zDimension }, (c, i) => centerList(c.db, c.clientId, i.dimension)),
  centerFigures: client('rewe:read', { dimension: zDimension, ...zPeriod }, (c, i) => centerFigures(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.dimension, i.from, i.to)),
  saveCenter: client(
    'rewe:write',
    {
      dimension: zDimension, nr: z.string().trim().regex(/^[\p{L}\p{N}._/-]{1,36}$/u, 'Nummer ohne Leerzeichen'), name: z.string().trim().min(1).max(80), active: z.boolean().default(true),
      parent: text(36), area: z.enum(Object.keys(areas) as [CostArea]).default('none'), type: text(40), groupName: text(60), responsible: text(80),
      space: z.number().nonnegative().nullable(), staff: z.number().nonnegative().nullable(), start: zDate.nullable(), end: zDate.nullable(),
      partnerId: zId.nullable(), planRevenue: zCents.nullable(), planCost: zCents.nullable(), status: text(20), note: text(2000),
    },
    (c, i) => {
      const { dimension, nr, name, active, ...info } = i
      if (info.parent) {
        requireCenter(c.db, c.clientId, dimension, info.parent)
        const all = new Map(centerList(c.db, c.clientId, dimension).map((x) => [x.nr, x]))
        if (pathOf(all, info.parent).includes(nr)) throw new AppError('Eine Kostenstelle kann nicht unter sich selbst liegen.', 'parent')
        if (pathOf(all, info.parent).length >= 5) throw new AppError('Mehr als fünf Ebenen sind nicht möglich.', 'parent')
      }
      if (info.partnerId && !c.db.value('SELECT id FROM partners WHERE id = ? AND clientId = ?', [info.partnerId, c.clientId])) throw new AppError('Diesen Kunden gibt es nicht.', 'partnerId')
      c.db.run('INSERT INTO costCenters (clientId, dimension, nr, name, active) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, active = excluded.active', [c.clientId, dimension, nr, name, active])
      c.db.run('DELETE FROM costCenterInfo WHERE clientId = ? AND dimension = ? AND nr = ?', [c.clientId, dimension, nr])
      c.db.insert('costCenterInfo', { clientId: c.clientId, dimension, nr, ...info })
      c.audit('save', 'costCenter', `${dimension}:${nr}`, i)
      return true
    },
  ),
  removeCenter: client('rewe:write', { dimension: zDimension, nr: z.string() }, (c, i) => {
    const column = i.dimension === 1 ? 'cost1' : 'cost2'
    const used = c.db.value(`SELECT 1 FROM entries WHERE clientId = $clientId AND ${column} = $nr UNION ALL SELECT 1 FROM costAssignments WHERE clientId = $clientId AND ${column} = $nr UNION ALL SELECT 1 FROM costCenterInfo WHERE clientId = $clientId AND dimension = $dimension AND parent = $nr LIMIT 1`, { clientId: c.clientId, nr: i.nr, dimension: i.dimension })
    if (used) throw new AppError('Darauf ist gebucht oder etwas ist untergeordnet. Bitte stattdessen auf „nicht aktiv“ stellen.')
    if (i.dimension === 1 && c.db.value('SELECT id FROM costAllocations WHERE clientId = ? AND sender = ?', [c.clientId, i.nr])) throw new AppError('Für diese Kostenstelle gibt es eine Umlage. Bitte zuerst die Umlage löschen.')
    c.db.run('DELETE FROM costCenterInfo WHERE clientId = ? AND dimension = ? AND nr = ?', [c.clientId, i.dimension, i.nr])
    c.db.run('DELETE FROM costPlans WHERE clientId = ? AND dimension = ? AND nr = ?', [c.clientId, i.dimension, i.nr])
    c.audit('delete', 'costCenter', `${i.dimension}:${i.nr}`)
    return c.db.run('DELETE FROM costCenters WHERE clientId = ? AND dimension = ? AND nr = ?', [c.clientId, i.dimension, i.nr]).changes > 0
  }),
  settings: client('rewe:read', {}, (c) => costSettings(c.client)),
  saveSettings: client('rewe:write', { wages: z.array(z.string().regex(/^\d{4,8}$/)).max(20), interest: z.boolean(), rates: z.object({ material: rate, production: rate, admin: rate, sales: rate }) }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'costing', i)
    c.audit('setting', 'costing', c.clientId, i)
    return true
  }),
  savePlan: client('rewe:write', { dimension: zDimension, nr: z.string(), fiscalYearId: zId, rows: z.record(z.string(), z.array(zCents).max(12)) }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    requireCenter(c.db, c.clientId, i.dimension, i.nr)
    c.db.run('DELETE FROM costPlans WHERE clientId = ? AND fiscalYearId = ? AND dimension = ? AND nr = ?', [c.clientId, fy.id, i.dimension, i.nr])
    for (const [row, months] of Object.entries(i.rows)) if (months.some((m) => m !== 0)) c.db.insert('costPlans', { clientId: c.clientId, fiscalYearId: fy.id, dimension: i.dimension, nr: i.nr, row, months: JSON.stringify(months) })
    c.audit('save', 'costPlan', `${fy.name}:${i.nr}`, i.rows)
    return true
  }),
  planFromLastYear: client('rewe:write', { dimension: zDimension, fiscalYearId: zId, percent: z.number().min(-100).max(500) }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    c.audit('save', 'costPlan', fy.name, { percent: i.percent })
    return { rows: planFromLastYear(c.db, c.client, fy, i.dimension, i.percent) }
  }),
}
