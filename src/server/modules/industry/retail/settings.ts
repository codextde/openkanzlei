import { z } from 'zod'
import { clearingAccounts, type GoodsGroup, goodsGroups, retailAccounts, transitAccount } from '../../../../core/industry/retail/accounts.ts'
import { type RetailAccounts, type RetailRole, retailRoles } from '../../../../core/industry/retail/proposal.ts'
import { feeKinds, type FeeRule, taxesOf } from '../../../../core/industry/retail/feeTax.ts'
import { type Platform, platforms } from '../../../../core/industry/retail/types.ts'
import { retailTrades } from '../../../../core/industry/retail/trades.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zDate } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { packSettings, savePackSettings } from '../store.ts'

export const zAccount = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
const roleKeys = Object.keys(retailRoles) as RetailRole[]
const platformKeys = Object.keys(platforms) as Platform[]
const accountList = z.array(zAccount).max(30)
export const zSettings = z.object({
  /** Rate for sales in Germany when the file shows none. */
  rate: z.union([z.literal(7), z.literal(19)]),
  /** Sales to consumers in other EU countries: taxed there (true), below the threshold here (false), not decided yet (null). A registration for the One-Stop-Shop goes before it from 2027. */
  oss: z.boolean().nullable(),
  /** Where a payout waits for the bank statement. */
  transit: zAccount.nullable(),
  accounts: z.object(Object.fromEntries(roleKeys.map((r) => [r, zAccount.nullable()])) as Record<RetailRole, z.ZodNullable<typeof zAccount>>).nullable(),
  clearing: z.object(Object.fromEntries(platformKeys.map((p) => [p, zAccount])) as Record<Platform, typeof zAccount>).nullable(),
  groups: z.array(z.object({ id: z.string().min(1).max(20), name: z.string().trim().min(1).max(60), revenue: accountList, goods: accountList, stock: zAccount.nullable(), category: z.string().trim().max(80).nullable() })).max(20).nullable(),
  feeRules: z.array(z.object({ platform: z.enum(platformKeys as [Platform]), kind: z.enum(feeKinds), from: zDate, tax: z.enum(['shown', 'reverse', 'free']) })).max(200).default([]),
  /** Trade of the Richtsatzsammlung. */
  trade: z.enum(retailTrades as [string]).nullable(),
})
export type RetailSettings = z.output<typeof zSettings>
const fallback: RetailSettings = { rate: 19, oss: null, transit: null, accounts: null, clearing: null, groups: null, feeRules: [], trade: null }

export interface Shop {
  rate: 7 | 19
  oss: boolean | null
  transit: string
  accounts: RetailAccounts
  clearing: Record<Platform, string>
  groups: GoodsGroup[]
  feeRules: FeeRule[]
  trade: string | null
}
/** Settings with the accounts of the pack where nothing else was chosen. */
export function shopOf(db: Db, client: Client): Shop {
  const { std } = getChart(db, client)
  const s = packSettings(db, client.id, 'retail', fallback)
  const all = <K extends string, V extends string | null>(list: Record<K, V>) => Object.fromEntries(Object.entries(list).map(([k, nr]) => [k, nr === null ? null : std(nr as string)])) as Record<K, V>
  return {
    rate: s.rate, oss: s.oss, trade: s.trade, feeRules: s.feeRules, transit: std(s.transit ?? transitAccount[client.chart]), accounts: all({ ...retailAccounts[client.chart], ...s.accounts }), clearing: all(s.clearing ?? clearingAccounts[client.chart]),
    groups: (s.groups ?? goodsGroups[client.chart]).map((g) => ({ ...g, revenue: g.revenue.map(std), goods: g.goods.map(std), stock: g.stock && std(g.stock) })),
  }
}

/** What the invoice of a marketplace showed holds from a day on. */
export function saveFeeRules(db: Db, client: Client, rules: FeeRule[]): void {
  const s = packSettings(db, client.id, 'retail', fallback)
  const same = (a: FeeRule, b: FeeRule) => a.platform === b.platform && a.kind === b.kind && a.from === b.from
  for (const r of rules) if (!taxesOf(r.kind).includes(r.tax)) throw new AppError('Diese Gebühr ist nicht steuerfrei.', 'tax')
  savePackSettings(db, client.id, 'retail', { ...s, feeRules: [...s.feeRules.filter((x) => !rules.some((n) => same(n, x))), ...rules] })
}

export function saveSettings(db: Db, client: Client, s: RetailSettings): void {
  const chart = getChart(db, client)
  const need = (nr: string | null) => {
    if (nr && !chart.get(nr)) throw new AppError(`Das Konto ${nr} gibt es nicht.`, 'accounts')
  }
  for (const nr of [s.transit, ...Object.values(s.accounts ?? {}), ...Object.values(s.clearing ?? {})]) need(nr)
  const seen = new Map<string, string>()
  for (const g of s.groups ?? []) {
    need(g.stock)
    for (const nr of [...g.revenue, ...g.goods]) {
      need(nr)
      if (seen.has(nr)) throw new AppError(`Das Konto ${nr} steht in zwei Warengruppen: ${seen.get(nr)} und ${g.name}.`, 'groups')
      seen.set(nr, g.name)
    }
  }
  if (new Set((s.groups ?? []).map((g) => g.id)).size !== (s.groups ?? []).length) throw new AppError('Zwei Warengruppen haben dieselbe Kennung.', 'groups')
  savePackSettings(db, client.id, 'retail', s)
}
