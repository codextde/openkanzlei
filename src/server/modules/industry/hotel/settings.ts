import { z } from 'zod'
import { foodTrades } from '../../../../core/industry/hotel/figures.ts'
import { type OwnTrade, ownTrades } from '../../../../core/industry/hotel/meals.ts'
import { goodsAccounts, otherAccounts, type Role, type RoleAccounts, roleAccounts, roles } from '../../../../core/industry/hotel/roles.ts'
import type { Account } from '../../../../core/ledger/types.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zCents } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { packSettings, savePackSettings } from '../store.ts'

export const zAccount = z.string().regex(/^\d{4,8}$/, 'Kontonummer')
const roleKeys = Object.keys(roles) as Role[]
export const zSettings = z.object({
  /** restaurant: no rooms, so nothing about nights and city tax. */
  scope: z.enum(['hotel', 'restaurant']),
  rooms: z.number().int().min(0).max(5000),
  seats: z.number().int().min(0).max(10_000),
  /** Trade of the Richtsatzsammlung. */
  trade: z.enum(foodTrades as [string]).nullable(),
  own: z.enum(Object.keys(ownTrades) as [OwnTrade]),
  cityTax: z.object({ mode: z.enum(['none', 'guest', 'house']), name: z.string().trim().max(40), perNight: zCents.nonnegative() }),
  /** Own accounts instead of those of the pack. */
  accounts: z.object(Object.fromEntries(roleKeys.map((r) => [r, zAccount])) as Record<Role, typeof zAccount>).nullable(),
  goods: z.object({ food: z.array(zAccount).max(20), drinks: z.array(zAccount).max(20) }).nullable(),
})
export type HotelSettings = z.output<typeof zSettings>
const fallback: HotelSettings = { scope: 'hotel', rooms: 0, seats: 0, trade: null, own: 'warm', cityTax: { mode: 'none', name: 'Kurtaxe', perNight: 0 }, accounts: null, goods: null }

export interface Hotel extends Omit<HotelSettings, 'accounts' | 'goods'> {
  /** With the numbers of the pack where nothing else was chosen. */
  accounts: RoleAccounts
  goods: { food: string[]; drinks: string[] }
  other: Record<keyof (typeof otherAccounts)['skr03'], string>
}
export const rawSettings = (db: Db, clientId: number): HotelSettings => packSettings(db, clientId, 'hotel', fallback)
export function hotelOf(db: Db, client: Client): Hotel {
  const { std } = getChart(db, client)
  const s = rawSettings(db, client.id)
  const all = <T extends Record<string, string>>(list: T) => Object.fromEntries(Object.entries(list).map(([k, nr]) => [k, std(nr)])) as T
  const goods = s.goods ?? goodsAccounts[client.chart]
  return { ...s, accounts: all(s.accounts ?? roleAccounts[client.chart]), goods: { food: goods.food.map(std), drinks: goods.drinks.map(std) }, other: all(otherAccounts[client.chart]) }
}

export function saveSettings(db: Db, client: Client, s: HotelSettings): void {
  const chart = getChart(db, client)
  const need = (nr: string, kind: Account['kind'], field: string) => {
    if (chart.get(nr)?.kind !== kind) throw new AppError(`Konto ${nr} ist kein ${kind === 'revenue' ? 'Erlöskonto' : 'Aufwandskonto'}.`, field)
  }
  for (const role of roleKeys) if (s.accounts) need(s.accounts[role], 'revenue', role)
  for (const nr of [...(s.goods?.food ?? []), ...(s.goods?.drinks ?? [])]) need(nr, 'expense', 'goods')
  if (s.scope === 'restaurant' && s.cityTax.mode !== 'none') throw new AppError('Eine Kurtaxe gibt es nur mit Übernachtungen.', 'cityTax')
  savePackSettings(db, client.id, 'hotel', s)
}

/** Roles that share an account; the first one decides whether it is food or drinks. */
export const rolesOf = (h: Hotel, account: string): Role[] => roleKeys.filter((r) => h.accounts[r] === account)
