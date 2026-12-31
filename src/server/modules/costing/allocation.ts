import { z } from 'zod'
import { type AllocationLine, type AllocationStep, runAllocations } from '../../../core/costing/allocation.ts'
import { addMonths, endOfMonth, formatMonth } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId, zMonth } from '../../module.ts'
import { checkJson, readRow, readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { centerList, requireCenter, productionCenters } from './centers.ts'
import { costLines, costView, directKind } from './lines.ts'

export const keyKinds = { fixed: 'Feste Anteile', quantity: 'Bezugsmenge', posted: 'Gebuchte Mengen', space: 'Fläche in m²', staff: 'Mitarbeiter', costs: 'Nach Kosten' } as const
export interface CostKey {
  id: number
  name: string
  kind: keyof typeof keyKinds
  unit: string | null
  shares: Record<string, number>
}
interface Allocation {
  id: number
  position: number
  name: string
  sender: string
  method: AllocationStep['method']
  percent: number | null
  price: number | null
  keyId: number
  active: number
}

const parseKey = (row: Omit<CostKey, 'shares'> & { shares: string }): CostKey => ({ ...row, shares: readRow('Umlageschlüssel', row, (r) => JSON.parse(r.shares) as Record<string, number>) })
export const costKeyList = (db: Db, clientId: number): CostKey[] => readRows('Umlageschlüssel', db.all<Omit<CostKey, 'shares'> & { shares: string }>('SELECT id, name, kind, unit, shares FROM costKeys WHERE clientId = ? ORDER BY name', [clientId]), parseKey)
export function getKey(db: Db, clientId: number, id: number): CostKey {
  const row = db.one<Omit<CostKey, 'shares'> & { shares: string }>('SELECT id, name, kind, unit, shares FROM costKeys WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Schlüssel gibt es nicht.', 'keyId')
  return parseKey(row)
}

/** Reference quantities per cost centre in one month. */
export function keyWeights(db: Db, clientId: number, key: CostKey, fy: FiscalYear, month: string): Record<string, number> | 'costs' {
  if (key.kind === 'costs') return 'costs'
  if (key.kind === 'space' || key.kind === 'staff') return Object.fromEntries(centerList(db, clientId, 1).filter((c) => c.active).map((c) => [c.nr, c[key.kind as 'space' | 'staff'] ?? 0]))
  if (key.kind === 'posted') {
    const weights: Record<string, number> = {}
    for (const line of costLines(db, clientId, fy, `${month}-01`, endOfMonth(`${month}-01`))) if (line.cost1 && line.quantity) weights[line.cost1] = (weights[line.cost1] ?? 0) + Math.abs(line.quantity)
    return weights
  }
  return key.shares
}

const allocationList = (db: Db, clientId: number) => db.all<Allocation>('SELECT id, position, name, sender, method, percent, price, keyId, active FROM costAllocations WHERE clientId = ? ORDER BY position, id', [clientId])

/** Overhead per centre in one month; direct cost is left out, as in the BAB. */
export function overheadOf(db: Db, c: Client, fy: FiscalYear, month: string): Record<string, number> {
  const view = costView(db, c, fy)
  const production = productionCenters(db, c.id)
  const costs: Record<string, number> = {}
  for (const line of costLines(db, c.id, fy, `${month}-01`, endOfMonth(`${month}-01`))) {
    const row = view.costRow(view.chart.get(line.account))
    if (!row || !line.cost1 || directKind(view, production, row, line)) continue
    costs[line.cost1] = (costs[line.cost1] ?? 0) + line.amount
  }
  return costs
}

export function planRun(db: Db, c: Client, fy: FiscalYear, month: string): { costs: Record<string, number>; lines: AllocationLine[]; totals: Record<string, number>; problems: string[] } {
  const costs = overheadOf(db, c, fy, month)
  const steps = allocationList(db, c.id).filter((a) => a.active).map((a) => ({ ...a, weights: keyWeights(db, c.id, getKey(db, c.id, a.keyId), fy, month) }))
  return { costs, ...runAllocations(costs, steps) }
}

interface Run {
  id: number
  month: string
  base: number
  createdAt: string
}
export const runsBetween = (db: Db, clientId: number, from: string, to: string) => db.all<Run>('SELECT id, month, base, createdAt FROM costRuns WHERE clientId = ? AND month BETWEEN ? AND ? ORDER BY month', [clientId, from.slice(0, 7), to.slice(0, 7)])
export const runLines = (db: Db, clientId: number, from: string, to: string) =>
  db.all<Omit<AllocationLine, 'position'> & { position: number; month: string }>(
    'SELECT l.position, l.name, l.sender, l.receiver, l.amount, r.month FROM costRunLines l JOIN costRuns r ON r.id = l.runId WHERE r.clientId = ? AND r.month BETWEEN ? AND ? ORDER BY l.position, l.id',
    [clientId, from.slice(0, 7), to.slice(0, 7)],
  )
export function runTotals(db: Db, clientId: number, from: string, to: string): Record<string, number> {
  const totals: Record<string, number> = {}
  for (const l of runLines(db, clientId, from, to)) {
    totals[l.sender] = (totals[l.sender] ?? 0) - l.amount
    totals[l.receiver] = (totals[l.receiver] ?? 0) + l.amount
  }
  return totals
}

function monthsUpTo(fy: FiscalYear, from: string, to: string): string[] {
  const months: string[] = []
  for (let m = `${from}-01`; m.slice(0, 7) <= to && m <= fy.end; m = addMonths(m, 1)) months.push(m.slice(0, 7))
  return months
}

export function executeRuns(db: Db, c: Client, from: string, to: string, userId: number | null): { months: number; problems: string[] } {
  const fy = fiscalYearAt(db, c.id, `${from}-01`)
  if (!fy) throw new AppError('Für diesen Monat ist kein Wirtschaftsjahr angelegt.')
  if (allocationList(db, c.id).every((a) => !a.active)) throw new AppError('Es ist noch keine Umlage angelegt.')
  const problems = new Set<string>()
  let count = 0
  for (const month of monthsUpTo(fy, from, to)) {
    if (db.value('SELECT id FROM costRuns WHERE clientId = ? AND month = ?', [c.id, month])) throw new AppError(`Der ${formatMonth(month)} ist schon umgelegt. Bitte den Lauf zuerst zurücknehmen.`)
    const run = planRun(db, c, fy, month)
    run.problems.forEach((p) => problems.add(p))
    const runId = db.insert('costRuns', { clientId: c.id, month, base: sum(Object.values(run.costs)), createdAt: new Date().toISOString(), createdBy: userId })
    for (const line of run.lines) db.insert('costRunLines', { runId, ...line })
    count++
  }
  return { months: count, problems: [...problems] }
}

export const allocationApi = {
  keys: client('rewe:read', {}, (c) => costKeyList(c.db, c.clientId)),
  saveKey: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(1).max(60), kind: z.enum(Object.keys(keyKinds) as [CostKey['kind']]), unit: z.string().trim().max(20).nullable(), shares: z.record(z.string(), z.number().nonnegative()) }, (c, i) => {
    const { id, ...row } = i
    for (const nr of Object.keys(i.shares)) requireCenter(c.db, c.clientId, 1, nr)
    if ((i.kind === 'fixed' || i.kind === 'quantity') && sum(Object.values(i.shares)) === 0) throw new AppError('Bitte mindestens einen Anteil eintragen.', 'shares')
    if (id) getKey(c.db, c.clientId, id)
    const values = { ...row, shares: JSON.stringify(i.shares) }
    const saved = id ?? c.db.insert('costKeys', { clientId: c.clientId, ...values })
    if (id) c.db.update('costKeys', id, values)
    c.audit('save', 'costKey', saved, i)
    return { id: saved }
  }),
  removeKey: client('rewe:write', { id: zId }, (c, i) => {
    getKey(c.db, c.clientId, i.id)
    checkJson(c.db, 'Vorlage des BAB', 'babTemplates', 'data', 'clientId = $clientId', { clientId: c.clientId })
    if (c.db.value("SELECT 1 FROM costAllocations WHERE keyId = $id UNION ALL SELECT 1 FROM costRules WHERE keyId = $id UNION ALL SELECT 1 FROM babTemplates t, json_tree(t.data) j WHERE t.clientId = $clientId AND j.key = 'keyId' AND j.atom = $id LIMIT 1", { id: i.id, clientId: c.clientId })) throw new AppError('Der Schlüssel wird noch verwendet.')
    c.db.remove('costKeys', i.id)
    c.audit('delete', 'costKey', i.id)
    return true
  }),
  allocations: client('rewe:read', {}, (c) => allocationList(c.db, c.clientId)),
  saveAllocation: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(1).max(60), sender: z.string(), method: z.enum(['step', 'percent', 'price']), percent: z.number().min(0).max(100).nullable(), price: zCents.nonnegative().nullable(), keyId: zId, position: z.number().int().min(1).max(999), active: z.boolean() }, (c, i) => {
    const { id, ...row } = i
    requireCenter(c.db, c.clientId, 1, i.sender)
    const key = getKey(c.db, c.clientId, i.keyId)
    if (i.method === 'percent' && !i.percent) throw new AppError('Bitte den Anteil angeben.', 'percent')
    if (i.method === 'price' && (!i.price || key.kind === 'costs' || key.kind === 'fixed')) throw new AppError(i.price ? 'Für einen Verrechnungspreis braucht der Schlüssel Mengen.' : 'Bitte den Preis je Einheit angeben.', i.price ? 'keyId' : 'price')
    if (id && !c.db.value('SELECT id FROM costAllocations WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diese Umlage gibt es nicht.')
    const saved = id ?? c.db.insert('costAllocations', { clientId: c.clientId, ...row })
    if (id) c.db.update('costAllocations', id, row)
    c.audit('save', 'costAllocation', saved, i)
    return { id: saved }
  }),
  removeAllocation: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'costAllocation', i.id)
    return c.db.run('DELETE FROM costAllocations WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  previewRun: client('rewe:read', { month: zMonth }, (c, i) => {
    const fy = fiscalYearAt(c.db, c.clientId, `${i.month}-01`)
    if (!fy) throw new AppError('Für diesen Monat ist kein Wirtschaftsjahr angelegt.')
    return planRun(c.db, c.client, fy, i.month)
  }),
  /** Months with a run, and whether the cost changed since. */
  runs: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = c.db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE id = ? AND clientId = ?', [i.fiscalYearId, c.clientId])
    if (!fy) throw new AppError('Dieses Wirtschaftsjahr gibt es nicht.')
    return runsBetween(c.db, c.clientId, fy.start, fy.end).map((r) => ({ ...r, stale: sum(Object.values(overheadOf(c.db, c.client, fy, r.month))) !== r.base }))
  }),
  run: client('rewe:write', { from: zMonth, to: zMonth }, (c, i) => {
    const result = executeRuns(c.db, c.client, i.from, i.to, c.user.id)
    c.audit('run', 'costAllocation', `${i.from}:${i.to}`, result)
    return result
  }),
  undoRun: client('rewe:write', { from: zMonth, to: zMonth }, (c, i) => {
    const runs = c.db.run('DELETE FROM costRuns WHERE clientId = ? AND month BETWEEN ? AND ?', [c.clientId, i.from, i.to]).changes
    c.audit('undo', 'costAllocation', `${i.from}:${i.to}`, { runs })
    return { runs }
  }),
}
