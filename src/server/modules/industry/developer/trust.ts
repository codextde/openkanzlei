import { today, year } from '../../../../core/dates.ts'
import { type Condition } from '../../../../core/industry/developer/plan.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { type Client, client } from '../../../module.ts'
import { fiscalYears } from '../../clients/index.ts'
import { balancesAt } from '../../reports/data.ts'
import { requirePack } from '../store.ts'
import { pack, sites, unitSheets } from './sites.ts'
import { siteCosts } from './stock.ts'

export interface TrustUnit { unitId: number; unit: string; buyer: string | null; received: number; allowed: number; excess: number; open: Condition[]; guaranteed: number; handedOver: boolean }
export interface TrustRow {
  siteId: number
  site: string
  received: number
  allowed: number
  /** Above the instalments that may be asked for: it still belongs to the buyers. */
  excess: number
  escrow: string | null
  escrowBalance: number
  /** Excess that does not stand on the separate account. */
  missing: number
  cost: number
  /** Money of the buyers that did not go into the building yet, § 4 MaBV. */
  unused: number
  units: TrustUnit[]
}
export function trust(db: Db, c: Client, day = today()): TrustRow[] {
  const years = fiscalYears(db, c.id)
  const fy = years.filter((y) => y.start <= day).at(-1) ?? years[0]!
  const balances = new Map(balancesAt(db, c, fy, day > fy.end ? fy.end : day, 'hgb').list.map((a) => [a.account.nr, a.amount]))
  const costs = siteCosts(db, c, fy)
  const all = unitSheets(db, c, { day })
  return sites(db, c.id).map((s) => {
    const list = all.filter((u) => u.siteId === s.id && u.partnerId).map((u): TrustUnit => ({ unitId: u.id, unit: `${u.nr} ${u.name}`, buyer: u.buyer, received: u.received, allowed: u.allowed, excess: u.excess, open: u.open, guaranteed: u.guaranteed, handedOver: u.handoverOn !== null && u.handoverOn <= day }))
    const total = (key: 'received' | 'allowed' | 'excess') => sum(list.map((u) => u[key]))
    const spent = costs.get(s.nr)
    const cost = (spent ? spent.land + spent.building : 0) + s.costBefore
    const escrowBalance = s.escrow ? (balances.get(s.escrow) ?? 0) : 0
    return { siteId: s.id, site: `${s.nr} ${s.name}`, received: total('received'), allowed: total('allowed'), excess: total('excess'), escrow: s.escrow, escrowBalance, missing: Math.max(0, total('excess') - Math.max(0, escrowBalance)), cost, unused: Math.max(0, total('received') - cost), units: list }
  })
}

/** § 16 Abs. 1 MaBV: report of an auditor for a calendar year, due on 31 December of the next one. */
export function auditDue(db: Db, c: Client, day = today()): { year: number; until: string } | null {
  const last = year(day) - 1
  const busy = unitSheets(db, c, { day: `${last}-12-31` }).some((u) => u.received > 0 && (!u.handoverOn || u.handoverOn >= `${last}-01-01`))
  return busy ? { year: last, until: `${last + 1}-12-31` } : null
}

export const trustApi = {
  devTrust: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    return { rows: trust(c.db, c.client), audit: auditDue(c.db, c.client) }
  }),
}
