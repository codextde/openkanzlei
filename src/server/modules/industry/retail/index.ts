import { z } from 'zod'
import { feeFacts, feeKinds } from '../../../../core/industry/retail/feeTax.ts'
import { retailRoles } from '../../../../core/industry/retail/proposal.ts'
import { tradeSource } from '../../../../core/industry/hotel/figures.ts'
import { retailTrades } from '../../../../core/industry/retail/trades.ts'
import { type Platform, platforms } from '../../../../core/industry/retail/types.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, type ClientCtx, zCents, zDate, zId, zMonth } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { requirePack } from '../store.ts'
import type { PackServer } from '../types.ts'
import { thresholdWaiver } from '../../vat/service.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { retailRoutes } from './output.ts'
import { bookSettlement, removeSettlement, settlementDetail, settlementsOf, undoSettlement } from './settlements.ts'
import { saveFeeRules, saveSettings, shopOf, zAccount, zSettings } from './settings.ts'
import { figuresOf, saveStock, stockMonths } from './stock.ts'

const year = { fiscalYearId: zId }
const zLine = z.object({ key: z.string().max(80), account: zAccount.nullable(), taxKey: z.string().regex(/^\d{1,4}$/).nullable(), country: z.string().regex(/^[A-Z]{2}$/).nullable(), vatRate: z.number().min(0).max(50).nullable(), amount: zCents })
const on = (c: ClientCtx): { db: Db; client: Client } => (requirePack(c.db, c.clientId, 'retail'), c)

export const retail = {
  api: {
    retailSettings: client('rewe:read', {}, (c) => {
      const { db, client: me } = on(c)
      const categories = db.all<{ category: string }>("SELECT DISTINCT category FROM articles WHERE clientId = ? AND stock = 1 AND category IS NOT NULL AND category <> '' ORDER BY category", [me.id]).map((r) => r.category)
      return { settings: shopOf(db, me), waiver: thresholdWaiver(db, me), roles: retailRoles, platforms, trades: retailTrades, tradeSource, categories, feeFacts }
    }),
    retailSaveSettings: client('rewe:write', { settings: zSettings }, (c, i) => {
      const { db, client: me } = on(c)
      saveSettings(db, me, i.settings)
      c.audit('settings', 'industryPack', 'retail', i.settings)
      return true
    }),

    /** Which invoice came for the fees of a marketplace: remembered for the settlements from a day on. */
    retailFeeTax: client('rewe:write', { platform: z.enum(Object.keys(platforms) as [Platform]), from: zDate, kinds: z.array(z.object({ kind: z.enum(feeKinds), tax: z.enum(['shown', 'reverse', 'free']) })).min(1).max(4) }, (c, i) => {
      const { db, client: me } = on(c)
      saveFeeRules(db, me, i.kinds.map((k) => ({ ...k, platform: i.platform, from: i.from })))
      c.audit('feeTax', 'industryPack', 'retail', i)
      return true
    }),

    retailSettlements: client('rewe:read', year, (c, i) => settlementsOf(on(c).db, c.clientId, fiscalYear(c.db, c.clientId, i.fiscalYearId))),
    retailSettlement: client('rewe:read', { id: zId }, (c, i) => settlementDetail(on(c).db, c.client, i.id)),
    retailBook: client('rewe:write', { id: zId, lines: z.array(zLine).max(500), fxRate: z.number().positive().max(100_000).nullable().default(null) }, (c, i) => {
      const entryIds = bookSettlement(on(c).db, c.client, i, c.user.id)
      c.audit('book', 'retailSettlement', i.id, { entries: entryIds.length })
      return { entryIds }
    }),
    retailUndo: client('rewe:write', { id: zId }, (c, i) => {
      undoSettlement(on(c).db, c.client, i.id, c.user.id)
      c.audit('undo', 'retailSettlement', i.id)
      return true
    }),
    retailRemove: client('rewe:write', { id: zId }, (c, i) => {
      removeSettlement(on(c).db, c.client, i.id)
      c.audit('delete', 'retailSettlement', i.id)
      return true
    }),

    retailStocks: client('rewe:read', year, (c, i) => stockMonths(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))),
    retailSaveStock: client('rewe:write', { month: zMonth, values: z.array(z.object({ group: z.string().max(20), value: zCents.nonnegative().nullable() })).max(20) }, (c, i) => {
      saveStock(on(c).db, c.client, i.month, i.values)
      return true
    }),
    retailFigures: client('rewe:read', { ...year, to: zDate }, (c, i) => figuresOf(on(c).db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.to)),
  },
  routes: retailRoutes,
  checks,
  demo,
} satisfies PackServer
