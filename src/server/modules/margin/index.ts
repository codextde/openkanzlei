import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import { AppError, client, type ClientCtx, defineModule, fileResponse, zDate, zId } from '../../module.ts'
import { requireLink } from '../documents/access.ts'
import { requireStaff } from '../portal/service.ts'
import { demo } from './demo.ts'
import { choices } from './docs.ts'
import { declare, goodsList, removeItem, saveItem, sell, setGone, setMethod, takeBack, zItem, zSale } from './goods.ts'
import { marginSettings, totalIn, totalYear } from './goodsTax.ts'
import { customersCsv, goodsCsv, goodsPdf, marginCheck, tripsCsv, tripsPdf } from './register.ts'
import { marginSchema } from './schema.ts'
import './settled.ts'
import { addBooking, cancelBooking, getTrip, removeCost, removeTrip, saveCost, saveTrip, setPersons, settleDue, tripList, tripView, zBooking, zCost, zTrip } from './trips.ts'
import { settleTrip } from './tripsTax.ts'

const zYear = z.number().int().min(2020).max(2100)
const staff = (c: ClientCtx) => requireStaff(c.user)

export default defineModule({
  migrations: marginSchema,
  api: {
    /** Pieces with their sales; the tax follows from them. */
    goods: client('rewe:read', { year: zYear }, (c, i) => {
      const settings = marginSettings(c.client)
      return { rows: goodsList(c.db, c.client), total: totalIn(settings, i.year), totals: totalYear(c.db, c.client, i.year), settings }
    }),
    saveItem: client('rewe:write', { id: zId.optional(), item: zItem }, (c, i) => {
      requireLink(c, c.clientId, i.item.documentId, c.db.value<number>('SELECT documentId FROM marginItems WHERE id = ? AND clientId = ?', [i.id ?? 0, c.clientId]))
      const id = saveItem(c.db, c.client, i.item, i.id, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'marginItem', id, i.item)
      return { id }
    }),
    removeItem: client('rewe:write', { id: zId }, (c, i) => {
      removeItem(c.db, c.client, i.id, c.user.id)
      c.audit('delete', 'marginItem', i.id)
      return true
    }),
    sell: client('rewe:write', { sale: zSale }, (c, i) => {
      const id = sell(c.db, c.client, i.sale, c.user.id)
      c.audit('sell', 'marginItem', i.sale.itemId, i.sale)
      return { id }
    }),
    takeBack: client('rewe:write', { saleId: zId, date: zDate }, (c, i) => {
      takeBack(c.db, c.client, i.saleId, i.date, c.user.id)
      c.audit('takeBack', 'marginSale', i.saleId, { date: formatDate(i.date) })
      return true
    }),
    setGone: client('rewe:write', { id: zId, gone: z.object({ on: zDate, why: z.enum(['lost', 'private']) }).nullable() }, (c, i) => {
      setGone(c.db, c.client, i.id, i.gone, c.user.id)
      c.audit('gone', 'marginItem', i.id, i.gone)
      return true
    }),
    setMethod: client('steuern:write', { year: zYear, total: z.boolean() }, (c, i) => {
      staff(c)
      if (c.client.vatMethod === 'none') throw new AppError('Für dieses Unternehmen ist keine Umsatzsteuer eingerichtet.')
      setMethod(c.db, c.client, i.year, i.total, c.user.id)
      c.audit('setting', 'client', c.clientId, { marginTotal: i })
      return true
    }),
    declare: client('steuern:write', { kind: z.enum(['art', 'collector']), years: z.object({ from: zYear, until: zYear.nullable() }).nullable() }, (c, i) => {
      staff(c)
      declare(c.db, c.client, i.kind, i.years)
      c.audit('setting', 'client', c.clientId, { marginDeclared: i })
      return true
    }),

    /** Register beside the books. */
    check: client('rewe:read', { year: zYear }, (c, i) => marginCheck(c.db, c.client, i.year)),
    /** What an invoice can sell. */
    choices: client('auftrag:read', {}, (c) => choices(c.db, c.client)),

    trips: client('rewe:read', { year: zYear }, (c, i) => tripList(c.db, c.client, i.year)),
    trip: client('rewe:read', { id: zId }, (c, i) => tripView(c.db, c.client, getTrip(c.db, c.clientId, i.id))),
    saveTrip: client('rewe:write', { id: zId.optional(), trip: zTrip }, (c, i) => {
      const id = saveTrip(c.db, c.client, i.trip, i.id, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'marginTrip', id, i.trip)
      return { id }
    }),
    removeTrip: client('rewe:write', { id: zId }, (c, i) => {
      removeTrip(c.db, c.client, i.id, c.user.id)
      c.audit('delete', 'marginTrip', i.id)
      return true
    }),
    saveCost: client('rewe:write', { id: zId.optional(), cost: zCost }, (c, i) => {
      requireLink(c, c.clientId, i.cost.documentId, c.db.value<number>('SELECT documentId FROM marginTripCosts WHERE id = ? AND clientId = ?', [i.id ?? 0, c.clientId]))
      const id = saveCost(c.db, c.client, i.cost, i.id, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'marginTripCost', id, i.cost)
      return { id }
    }),
    removeCost: client('rewe:write', { id: zId }, (c, i) => {
      removeCost(c.db, c.client, i.id, c.user.id)
      c.audit('delete', 'marginTripCost', i.id)
      return true
    }),
    addBooking: client('rewe:write', { booking: zBooking }, (c, i) => {
      const id = addBooking(c.db, c.client, i.booking, c.user.id)
      c.audit('create', 'marginBooking', id, i.booking)
      return { id }
    }),
    setPersons: client('rewe:write', { id: zId, persons: z.number().int().min(0).max(10_000) }, (c, i) => {
      setPersons(c.db, c.client, i.id, i.persons, c.user.id)
      c.audit('update', 'marginBooking', i.id, { persons: i.persons })
      return true
    }),
    cancelBooking: client('rewe:write', { id: zId, date: zDate }, (c, i) => {
      cancelBooking(c.db, c.client, i.id, i.date, c.user.id)
      c.audit('cancel', 'marginBooking', i.id, { date: i.date })
      return true
    }),
    /** Books a trip that is over, without waiting for the night. */
    settleTrip: client('rewe:write', { id: zId }, (c, i) => {
      settleTrip(c.db, c.client, getTrip(c.db, c.clientId, i.id).id, c.user.id)
      return true
    }),
  },
  routes: {
    'GET /margin/:clientId/:list/:year/:format': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const { list, format } = c.params
      const year = zYear.parse(Number(c.params.year))
      const made = { goods: { name: 'Differenzbesteuerung', pdf: goodsPdf, csv: goodsCsv }, trips: { name: 'Margenbesteuerung Reisen', pdf: tripsPdf, csv: tripsCsv }, customers: { name: 'Margenbesteuerung Reisen je Kunde', pdf: tripsPdf, csv: customersCsv } }[list as 'goods' | 'trips' | 'customers']
      if (!made) throw new AppError('Diese Liste gibt es nicht.', undefined, 404)
      const name = `${made.name} ${year} ${owner.number}`
      return format === 'csv' ? fileResponse(new TextEncoder().encode(made.csv(c.db, owner, year)), `${name}.csv`, 'text/csv; charset=utf-8') : fileResponse(await made.pdf(c.db, owner, year), `${name}.pdf`, 'application/pdf', true)
    },
  },
  demo,
  jobs: [{ name: 'trips', every: 360, run: (db) => {
    const problems = db.all<{ clientId: number }>('SELECT clientId FROM marginTrips UNION SELECT clientId FROM marginSales WHERE docId IS NOT NULL').flatMap((r) => settleDue(db, getClient(db, r.clientId)))
    if (problems.length) throw new Error(problems.join(' '))
  } }],
})
