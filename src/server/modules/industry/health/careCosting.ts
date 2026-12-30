import { z } from 'zod'
import { careCenter, careCenters, careCosts, centersFor, type Split } from '../../../../core/industry/health/costing.ts'
import type { CareType } from '../../../../core/industry/health/care.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { centerList, pathOf } from '../../costing/centers.ts'
import { costLines } from '../../costing/lines.ts'
import { getChart } from '../../ledger/chart.ts'
import { requirePack, savePackSettings } from '../store.ts'
import { careView } from './care.ts'
import { zRange } from './income.ts'
import { healthSettings } from './settings.ts'

/** Cost accounting after § 7 PBV out of the entries: a cost centre of the house counts for the centre of annex 5 above it. */
export function careCosting(db: Db, c: Client, fy: FiscalYear, from: string, to: string) {
  const { splits, weights } = healthSettings(db, c)
  const chart = getChart(db, c)
  const view = careView(db, c, from, to)
  const centers = new Map(centerList(db, c.id, 1).map((x) => [x.nr, x]))
  const costs = new Map<string | null, number>()
  const loose = new Map<string, number>()
  let earned = 0
  for (const l of costLines(db, c.id, fy, from, to)) {
    const account = chart.get(l.account)
    // Taxes on the profit and its use are no cost of running the house.
    if (!account?.hgb?.startsWith('guv.') || /^guv\.(14|verwendung)/.test(account.hgb)) continue
    if (account.kind !== 'expense') {
      earned -= l.amount
      continue
    }
    const home = l.cost1 ? (careCenter(l.cost1)?.nr ?? pathOf(centers, l.cost1).findLast((nr) => careCenter(nr)) ?? null) : null
    costs.set(home, (costs.get(home) ?? 0) + l.amount)
    if (!home) loose.set(l.cost1 ?? '', (loose.get(l.cost1 ?? '') ?? 0) + l.amount)
  }
  const result = careCosts({ costs: [...costs].map(([nr, amount]) => ({ nr, amount })), income: view.rows, other: earned - sum(view.rows.map((r) => r.total)), splits, days: view.occupancy.perGrade, weights })
  return {
    ...result, weights,
    centers: careCenters.map((x) => ({ nr: x.nr, name: x.name, split: x.split ? (splits[x.nr] ?? x.split) : null, amount: costs.get(x.nr) ?? 0, known: centers.has(x.nr) })).filter((x) => x.known || x.amount),
    loose: [...loose].map(([nr, amount]) => ({ nr, name: centers.get(nr)?.name ?? null, amount })).filter((x) => x.amount !== 0),
  }
}

const percent = z.number().int().min(0).max(100)
export const costingApi = {
  healthCosting: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return careCosting(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)
  }),
  /** Creates the cost centres of annex 5 that are not there yet. */
  healthCreateCenters: client('rewe:write', { types: z.array(z.enum(['ambulant', 'teil', 'voll', 'kurz'] as [CareType, ...CareType[]])).min(1) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    const known = new Set(centerList(c.db, c.clientId, 1).map((x) => x.nr))
    const missing = centersFor(i.types).filter((x) => !known.has(x.nr))
    c.db.tx(() => {
      for (const x of missing) c.db.insert('costCenters', { clientId: c.clientId, dimension: 1, nr: x.nr, name: x.name.slice(0, 80) })
    })
    c.audit('create', 'healthCenters', null, { types: i.types, added: missing.length })
    return { added: missing.length }
  }),
  healthSaveCosting: client('rewe:write', { splits: z.record(z.string(), z.tuple([percent, percent, percent, percent])), weights: z.array(z.number().min(0).max(20)).length(5) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    for (const [nr, split] of Object.entries(i.splits)) {
      if (!careCenter(nr)?.split) throw new AppError(`Die Kostenstelle ${nr} lässt sich nicht aufteilen.`)
      if (sum(split) !== 100) throw new AppError(`Die Anteile der Kostenstelle ${nr} ergeben zusammen nicht 100 %.`, 'splits')
    }
    savePackSettings(c.db, c.clientId, 'health', { ...healthSettings(c.db, c.client), splits: i.splits as Record<string, Split>, weights: i.weights })
    c.audit('settings', 'healthCosting', null, i)
    return true
  }),
}
