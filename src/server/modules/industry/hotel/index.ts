import { z } from 'zod'
import { foodTrades, tradeSource } from '../../../../core/industry/hotel/figures.ts'
import { roles } from '../../../../core/industry/hotel/roles.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, type ClientCtx, corporations, zCents, zDate, zId, zMonth } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { requirePack } from '../store.ts'
import type { PackServer } from '../types.ts'
import { overview } from './books.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { bookMeals, mealRows, saveMeals } from './meals.ts'
import { bookCityTax, monthRows, saveMonth } from './months.ts'
import { hotelRoutes } from './output.ts'
import { fixRates, wrongRates } from './rates.ts'
import { hotelOf, rawSettings, saveSettings, zAccount, zSettings } from './settings.ts'
import { bookSplit, propose, splitsOf, undoSplit } from './split.ts'

const amount = zCents.nonnegative().max(100_000_000)
const count = z.number().int().min(0).max(1_000_000)
const share = z.number().min(0).max(100).nullable().optional()
const zInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('takings'), date: zDate, food: amount, away: amount, drinks: amount, newYearsEve: z.boolean().optional() }),
  z.object({ kind: z.literal('inclusive'), date: zDate, gross: amount, share }),
  z.object({ kind: z.literal('breakfast'), date: zDate, gross: amount, share }),
  z.object({ kind: z.literal('package'), date: zDate, gross: amount, meals: amount, share }),
])
const year = { fiscalYearId: zId }
const on = (c: ClientCtx): { db: Db; client: Client } => (requirePack(c.db, c.clientId, 'hotel'), c)
const names = (db: Db, c: Client, numbers: string[]) => Object.fromEntries(numbers.map((nr) => [nr, getChart(db, c).get(nr)?.name ?? '']))

export const hotel = {
  api: {
    hotelSettings: client('rewe:read', {}, (c) => {
      const { db, client: me } = on(c)
      const h = hotelOf(db, me)
      return { settings: rawSettings(db, me.id), accounts: h.accounts, goods: h.goods, money: h.other.money, names: names(db, me, [...Object.values(h.accounts), ...h.goods.food, ...h.goods.drinks]), roles, trades: foodTrades, tradeSource, company: corporations.includes(me.legalForm) }
    }),
    hotelSaveSettings: client('rewe:write', { settings: zSettings }, (c, i) => {
      const { db, client: me } = on(c)
      saveSettings(db, me, i.settings)
      c.audit('settings', 'industryPack', 'hotel', i.settings)
      return true
    }),
    hotelOverview: client('rewe:read', { ...year, to: zDate }, (c, i) => overview(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.to)),

    hotelSplitPreview: client('rewe:read', { input: zInput }, (c, i) => ({ lines: propose(on(c).db, c.client, i.input) })),
    hotelSplitBook: client('rewe:write', { input: zInput, money: zAccount, text: z.string().trim().max(60), doc1: z.string().trim().max(36).nullable().optional() }, (c, i) => {
      const result = bookSplit(on(c).db, c.client, i, c.user.id)
      c.audit('book', 'hotelSplit', result.id, i)
      return result
    }),
    hotelSplits: client('rewe:read', year, (c, i) => {
      const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
      return splitsOf(on(c).db, c.clientId, fy.start, fy.end)
    }),
    hotelSplitUndo: client('rewe:write', { id: zId }, (c, i) => {
      undoSplit(on(c).db, c.client, i.id, c.user.id)
      c.audit('undo', 'hotelSplit', i.id)
      return true
    }),

    hotelRates: client('rewe:read', year, (c, i) => {
      const rows = wrongRates(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
      return { rows, difference: rows.reduce((n, r) => n + r.difference, 0) }
    }),
    hotelFixRates: client('rewe:write', { entryIds: z.array(zId).min(1).max(2000) }, (c, i) => {
      const result = fixRates(on(c).db, c.client, i.entryIds, c.user.id)
      c.audit('fixRates', 'industryPack', 'hotel', { entries: i.entryIds, ...result })
      return result
    }),

    hotelMonths: client('rewe:read', year, (c, i) => ({ rows: monthRows(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId)) })),
    hotelSaveMonth: client('rewe:write', { month: zMonth, rooms: count, days: z.number().int().min(0).max(31), sold: count.nullable(), guests: count.nullable(), covers: count.nullable(), taxedNights: count.nullable(), cityTax: amount.nullable().default(null) }, (c, i) => {
      saveMonth(on(c).db, c.client, i)
      return true
    }),
    hotelBookCityTax: client('rewe:write', { month: zMonth, from: z.enum(['revenue', 'money']) }, (c, i) => ({ entryId: bookCityTax(on(c).db, c.client, i.month, i.from, c.user.id) })),

    hotelMeals: client('rewe:read', year, (c, i) => mealRows(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))),
    hotelSaveMeals: client('rewe:write', { month: zMonth, breakfast: count, main: count, paid: amount, adults: z.number().int().min(0).max(20), children: z.number().int().min(0).max(20) }, (c, i) => {
      saveMeals(on(c).db, c.client, i)
      return true
    }),
    hotelBookMeals: client('rewe:write', { month: zMonth }, (c, i) => ({ entryIds: bookMeals(on(c).db, c.client, i.month, c.user.id) })),
  },
  routes: hotelRoutes,
  checks,
  demo,
} satisfies PackServer
