import { z } from 'zod'
import { farmYears, type FarmYear } from '../../../../core/industry/farming/year.ts'
import { client, type ClientCtx, zId } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { requireFirm } from '../../clients/setup.ts'
import type { PackServer } from '../types.ts'
import { checks } from './checks.ts'
import { cropsFrom, cropsView, removeCrop, saveCrop, saveRelief, zCrop, zRelief } from './crops.ts'
import { demo } from './demo.ts'
import { herdView, removeHerd, removeMove, saveHerd, saveMove, zHerd, zMove } from './herds.ts'
import { landView, ownRow, saveParcel, saveRow, zParcel, zPayment } from './land.ts'
import { farmingRoutes } from './output.ts'
import { profitView, saveAverage, zGain, zManual, zMethod } from './profit.ts'
import { farm, farmSettings, saveSettings, zSettings } from './settings.ts'
import { bookStock, removeStock, saveStock, stockFromHerds, stockFromLastYear, stockView, zStock, zStockKind } from './stock.ts'
import { bookVat, vatView } from './vat.ts'
import { changeYear, yearPlan } from './years.ts'

const inYear = { fiscalYearId: zId }
const optionalId = zId.optional()
const zYearChange = { target: z.enum(Object.keys(farmYears) as [FarmYear, ...FarmYear[]]), startYear: z.number().int().min(2000).max(2100) }
const yearOf = (c: ClientCtx, id: number) => fiscalYear(farm(c).db, c.clientId, id)

export const farming = {
  api: {
    farmSettings: client('rewe:read', {}, (c) => ({ settings: farmSettings(farm(c).db, c.clientId) })),
    farmSaveSettings: client('rewe:write', { settings: zSettings }, (c, i) => {
      saveSettings(farm(c).db, c.client, i.settings)
      c.audit('settings', 'industryPack', 'farming', i.settings)
      return true
    }),

    farmVat: client('rewe:read', inYear, (c, i) => vatView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmBookVat: client('rewe:write', { period: z.string() }, (c, i) => {
      const result = bookVat(farm(c).db, c.client, i.period, c.user.id)
      c.audit('book', 'farmVat', i.period, result)
      return result
    }),

    farmLand: client('rewe:read', inYear, (c, i) => landView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmSaveParcel: client('rewe:write', { id: optionalId, parcel: zParcel }, (c, i) => {
      const id = saveParcel(farm(c).db, c.client, i.id, i.parcel)
      c.audit(i.id ? 'update' : 'create', 'farmParcel', id, i.parcel)
      return { id }
    }),
    farmRemoveParcel: client('rewe:write', { id: zId }, (c, i) => {
      const before = ownRow(farm(c).db, 'farmParcels', c.clientId, i.id)
      c.db.remove('farmParcels', i.id)
      c.audit('delete', 'farmParcel', i.id, before)
      return true
    }),
    farmSavePayment: client('rewe:write', { id: optionalId, payment: zPayment }, (c, i) => ({ id: saveRow(farm(c).db, 'farmPayments', c.clientId, i.id, i.payment) })),
    farmRemovePayment: client('rewe:write', { id: zId }, (c, i) => {
      ownRow(farm(c).db, 'farmPayments', c.clientId, i.id)
      c.db.remove('farmPayments', i.id)
      return true
    }),

    farmCrops: client('rewe:read', inYear, (c, i) => cropsView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmSaveCrop: client('rewe:write', { ...inYear, id: optionalId, crop: zCrop }, (c, i) => {
      const id = saveCrop(c.db, c.client, yearOf(c, i.fiscalYearId), i.id, i.crop)
      c.audit(i.id ? 'update' : 'create', 'farmCrop', id, i.crop)
      return { id }
    }),
    farmRemoveCrop: client('rewe:write', { id: zId }, (c, i) => {
      c.audit('delete', 'farmCrop', i.id, removeCrop(farm(c).db, c.client, i.id))
      return true
    }),
    farmCropsFrom: client('rewe:write', { ...inYear, source: z.enum(['lastYear', 'parcels']) }, (c, i) => {
      const rows = cropsFrom(c.db, c.client, yearOf(c, i.fiscalYearId), i.source)
      c.audit('copy', 'farmCrop', i.fiscalYearId, { source: i.source, rows })
      return { rows }
    }),
    farmSaveCropYear: client('rewe:write', { ...inYear, relief: zRelief }, (c, i) => {
      saveRelief(c.db, c.client, yearOf(c, i.fiscalYearId), i.relief)
      c.audit('save', 'farmCropYear', i.fiscalYearId, { relief: i.relief })
      return true
    }),

    farmHerds: client('rewe:read', inYear, (c, i) => herdView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmSaveHerd: client('rewe:write', { id: optionalId, herd: zHerd }, (c, i) => ({ id: saveHerd(farm(c).db, c.client, i.id, i.herd) })),
    farmRemoveHerd: client('rewe:write', { id: zId }, (c, i) => {
      removeHerd(farm(c).db, c.client, i.id)
      return true
    }),
    farmSaveMove: client('rewe:write', { id: optionalId, move: zMove }, (c, i) => {
      const id = saveMove(farm(c).db, c.client, i.id, i.move)
      c.audit(i.id ? 'update' : 'create', 'farmMove', id, i.move)
      return { id }
    }),
    farmRemoveMove: client('rewe:write', { id: zId }, (c, i) => {
      removeMove(farm(c).db, c.client, i.id)
      c.audit('delete', 'farmMove', i.id)
      return true
    }),

    farmStock: client('rewe:read', inYear, (c, i) => stockView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmSaveStock: client('rewe:write', { ...inYear, id: optionalId, row: zStock }, (c, i) => ({ id: saveStock(c.db, c.client, yearOf(c, i.fiscalYearId), i.id, i.row) })),
    farmRemoveStock: client('rewe:write', { id: zId }, (c, i) => {
      removeStock(farm(c).db, c.client, i.id)
      return true
    }),
    farmStockFrom: client('rewe:write', { ...inYear, source: z.enum(['herds', 'lastYear']) }, (c, i) => ({ rows: (i.source === 'herds' ? stockFromHerds : stockFromLastYear)(c.db, c.client, yearOf(c, i.fiscalYearId)) })),
    farmBookStock: client('rewe:write', { ...inYear, kind: zStockKind }, (c, i) => {
      const result = bookStock(c.db, c.client, yearOf(c, i.fiscalYearId), i.kind, c.user.id)
      c.audit('book', 'farmStock', result.id, { ...i, ...result })
      return result
    }),

    farmProfit: client('rewe:read', inYear, (c, i) => profitView(c.db, c.client, yearOf(c, i.fiscalYearId))),
    farmSaveAverage: client('rewe:write', { ...inYear, method: zMethod, manual: zManual }, (c, i) => {
      saveAverage(c.db, c.client, yearOf(c, i.fiscalYearId), i.method, i.manual)
      return true
    }),
    farmSaveGain: client('rewe:write', { id: optionalId, gain: zGain }, (c, i) => ({ id: saveRow(farm(c).db, 'farmGains', c.clientId, i.id, i.gain) })),
    farmRemoveGain: client('rewe:write', { id: zId }, (c, i) => {
      ownRow(farm(c).db, 'farmGains', c.clientId, i.id)
      c.db.remove('farmGains', i.id)
      return true
    }),

    farmYearPlan: client('rewe:read', zYearChange, (c, i) => yearPlan(farm(c).db, c.client, i.target, i.startYear)),
    farmChangeYear: client('rewe:write', zYearChange, (c, i) => {
      requireFirm(c.user)
      const plan = changeYear(farm(c).db, c.client, i.target, i.startYear)
      c.audit('changeYear', 'client', c.clientId, plan)
      return plan
    }),
  },
  routes: farmingRoutes,
  checks,
  demo,
} satisfies PackServer
