import { z } from 'zod'
import { endOfMonth, today } from '../../../../core/dates.ts'
import { termsAt, dueTotal } from '../../../../core/industry/estate/lease.ts'
import { costKeys, type CostKey } from '../../../../core/industry/estate/costs.ts'
import { type OwnerPlan, ownerPlan } from '../../../../core/industry/estate/weg.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { balancesAt } from '../../reports/data.ts'
import { requirePack } from '../store.ts'
import { arrears } from './dues.ts'
import { type EstateObject, getObject, leasesOf, objects, pack, unitsOf } from './objects.ts'
import { pendingStatements } from './statements.ts'

export interface AccountLine { nr: string; name: string; amount: number }
/** Income and costs of one object, its bank account and what tenants owe. */
export function houseAccount(db: Db, c: Client, o: EstateObject, fy: FiscalYear) {
  const chart = getChart(db, c)
  const rows = db.all<{ account: string; amount: number }>("SELECT account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND cost1 = ? AND phase <> 'open' AND book IN ('all', 'hgb') GROUP BY account ORDER BY account", [c.id, fy.id, o.cost1])
  const of = (kind: 'revenue' | 'expense'): AccountLine[] => rows.flatMap((r) => (chart.get(r.account)?.kind === kind && r.amount !== 0 ? [{ nr: r.account, name: chart.get(r.account)!.name, amount: kind === 'revenue' ? r.amount : -r.amount }] : []))
  const [income, costs] = [of('revenue'), of('expense')]
  const until = today() < fy.end ? today() : fy.end
  const bank = o.bank ? (balancesAt(db, c, fy, until).list.find((b) => b.account.nr === chart.std(o.bank!) || b.account.nr === o.bank)?.amount ?? 0) : null
  const late = arrears(db, c, until).filter((a) => a.objectId === o.id)
  return { income, costs, totalIncome: sum(income.map((r) => r.amount)), totalCosts: sum(costs.map((r) => r.amount)), bank, arrears: late, until }
}

export interface PlanRow { id: number; year: number; lines: { text: string; amount: number; key: CostKey; unitId: number | null }[]; reserve: number; decidedOn: string | null }
export function plans(db: Db, clientId: number, objectId: number): PlanRow[] {
  return readRows('Wirtschaftsplan', db.all<Omit<PlanRow, 'lines'> & { lines: string }>('SELECT id, year, lines, reserve, decidedOn FROM estatePlans WHERE clientId = ? AND objectId = ? ORDER BY year DESC', [clientId, objectId]), (p) => ({ ...p, lines: json<PlanRow['lines']>(p.lines, []) }))
}
export interface PlanOwner extends OwnerPlan { unit: string; partner: string | null; leaseId: number | null }
export function planOwners(db: Db, clientId: number, o: EstateObject, p: Pick<PlanRow, 'lines' | 'reserve' | 'year'>): PlanOwner[] {
  const units = unitsOf(db, clientId, o.id)
  const leases = leasesOf(db, clientId, o.id)
  return ownerPlan({ lines: p.lines, reserve: p.reserve, units }).map((r) => {
    const owner = leases.filter((l) => l.unitId === r.unitId && l.start <= `${p.year}-12-31` && (l.end === null || l.end >= `${p.year}-01-01`)).at(-1)
    return { ...r, unit: units.find((u) => u.id === r.unitId)!.nr, partner: owner?.partner ?? null, leaseId: owner?.id ?? null }
  })
}

const wegOnly = (o: EstateObject) => {
  if (o.kind !== 'weg') throw new AppError('Einen Wirtschaftsplan gibt es nur für eine Eigentümergemeinschaft.')
  return o
}
export const houseApi = {
  /** All objects with the figures of today. */
  estateObjects: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    const day = today()
    const late = arrears(c.db, c.client, day)
    return objects(c.db, c.clientId).map((o) => {
      const units = unitsOf(c.db, c.clientId, o.id)
      const leases = leasesOf(c.db, c.clientId, o.id).filter((l) => l.start <= endOfMonth(day) && (l.end === null || l.end >= day))
      const homes = units.filter((u) => u.area > 0)
      return {
        ...o, units: units.length, area: sum(units.map((u) => u.area)), mea: sum(units.map((u) => u.mea)), vacant: homes.filter((u) => !leases.some((l) => l.unitId === u.id)).length,
        monthly: sum(leases.map((l) => { const t = termsAt(l.terms, day.slice(0, 7)); return t ? dueTotal(t) : 0 })), arrears: sum(late.filter((a) => a.objectId === o.id).map((a) => a.open)), pending: pendingStatements(c.db, c.clientId, o, day)[0] ?? null,
      }
    })
  }),
  estateHouse: client('rewe:read', { objectId: zId, fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    return houseAccount(c.db, c.client, getObject(c.db, c.clientId, i.objectId), fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
  estatePlans: client('rewe:read', { objectId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const o = wegOnly(getObject(c.db, c.clientId, i.objectId))
    return plans(c.db, c.clientId, o.id).map((p) => ({ ...p, owners: planOwners(c.db, c.clientId, o, p) }))
  }),
  estateSavePlan: client('rewe:write', {
    objectId: zId, year: z.number().int().min(2000).max(2100), reserve: zCents.min(0),
    lines: z.array(z.object({ text: z.string().trim().min(1).max(80), amount: zCents.min(0), key: z.enum(Object.keys(costKeys) as [CostKey]), unitId: zId.nullable() })).min(1).max(60),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const o = wegOnly(getObject(c.db, c.clientId, i.objectId))
    if (plans(c.db, c.clientId, o.id).some((p) => p.year === i.year && p.decidedOn)) throw new AppError('Dieser Wirtschaftsplan ist schon beschlossen.')
    c.db.run('INSERT INTO estatePlans (clientId, objectId, year, lines, reserve) VALUES (?, ?, ?, ?, ?) ON CONFLICT (objectId, year) DO UPDATE SET lines = excluded.lines, reserve = excluded.reserve', [c.clientId, o.id, i.year, JSON.stringify(i.lines), i.reserve])
    c.audit('save', 'estatePlan', o.id, i)
  }),
  /** The owners resolved the plan: its advances become the monthly amounts from a day on. */
  estateDecidePlan: client('rewe:write', { id: zId, decidedOn: zDate, from: zDate }, (c, i) => {
    const row = c.db.one<{ objectId: number }>('SELECT objectId FROM estatePlans WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diesen Plan gibt es nicht.', undefined, 404)
    const o = getObject(c.db, c.clientId, row.objectId)
    const plan = plans(c.db, c.clientId, o.id).find((p) => p.id === i.id)!
    if (plan.decidedOn) throw new AppError('Dieser Wirtschaftsplan ist schon beschlossen.')
    const owners = planOwners(c.db, c.clientId, o, plan).filter((p) => p.leaseId !== null)
    const done = c.db.value<string>('SELECT MAX(d.month) FROM estateDues d JOIN estateLeases l ON l.id = d.leaseId JOIN estateUnits u ON u.id = l.unitId WHERE u.objectId = ?', [o.id])
    if (done && i.from.slice(0, 7) <= done) throw new AppError(`Bis ${done.slice(5)}/${done.slice(0, 4)} ist das Hausgeld schon gebucht. Bitte einen späteren Monat wählen.`, 'from')
    c.db.tx(() => {
      for (const p of owners) c.db.run(`INSERT INTO estateTerms (clientId, leaseId, "from", rent, costs, heating, parking, reserve) VALUES (?, ?, ?, 0, ?, 0, 0, ?) ON CONFLICT (leaseId, "from") DO UPDATE SET costs = excluded.costs, heating = 0, reserve = excluded.reserve`, [c.clientId, p.leaseId, i.from, p.monthlyCost, p.monthlyReserve])
      c.db.update('estatePlans', plan.id, { decidedOn: i.decidedOn })
      c.audit('decide', 'estatePlan', plan.id, i)
    })
    return { owners: owners.length }
  }),
}
