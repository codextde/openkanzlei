import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { validate } from '../../src/core/einvoice/validate.ts'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import type { Client } from '../../src/server/module.ts'
import { getDoc, toInvoice } from '../../src/server/modules/invoicing/docs.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { settleDue } from '../../src/server/modules/margin/trips.ts'
import { pdfPages } from '../invoicing/pdf.ts'
import { testClient, type World, world } from '../helpers.ts'

setSystemTime(new Date('2026-12-20T09:00:00Z'))
afterAll(() => void setSystemTime())

const euro = (n: number) => Math.round(n * 100)
const master = { street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', vatId: 'DE811128135', contact: 'Jonas Brandt', phone: '0791 5550210', email: 'buero@brandt.example', iban: 'DE02120300000000202051' }
let w: World
let c: Client
let customer: { id: number; account: string }
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
const start = async (more = {}) => {
  c = testClient(w.db, { ...master, ...more })
  const { id } = await call('invoicing.saveCustomer', { customer: { name: 'Karl Weber', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'weber@example.com', termDays: 14 } })
  customer = { id, account: w.db.value<string>('SELECT account FROM partners WHERE id = ?', [id])! }
}
const buy = async (more = {}) => (await call('margin.saveItem', { item: { name: 'VW Golf 1.5', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200', ...more } })).id as number
const line = (name: string, unitPrice: number, more = {}) => ({ name, quantity: 1, unit: 'H87', unitPrice, rate: 19, ...more })
const make = async (lines: object[], more = {}, kind = 'invoice') => (await call('invoicing.save', { kind, doc: { date: '2026-10-20', partnerId: customer.id, deliveryDate: '2026-10-20', dueDate: '2026-11-03', taxCase: 'margin', lines, ...more } })).id as number
const finish = async (...o: Parameters<typeof make>) => call('invoicing.finalize', { id: await make(...o) })
const advance = async (lines: object[], more: object) => call('invoicing.finalize', { id: (await call('invoicing.createFrom', { ids: [(await finish(lines, more, 'order')).id], kind: 'advance', options: { percent: 30 } })).id })
const booked = (...nrs: string[]) => nrs.map((nr) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])!)
const vat = async (period: string) => (await call('vat.period', { period })).figures.values as Record<string, number>
const pay = (doc1: string, amount: number, date: string) => post(w.db, c.id, [{ date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: '1200', contra: customer.account, doc1 }], { userId: null, origin: 'bank' })

beforeEach(async () => {
  w = await world()
  await start()
})

describe('invoice with the tax in the margin (§ 25a UStG)', () => {
  test('the note of § 14a Abs. 6, category E with its code, no tax shown; the margin is booked by itself', async () => {
    const { id } = await finish([line('VW Golf 1.5', euro(5000), { marginItemId: await buy() })])
    expect(booked(customer.account, '8193', '8191', '1776')).toEqual([euro(5000), -euro(4000), -euro(840.34), -euro(159.66)])
    const doc = getDoc(w.db, c.id, id)
    expect([doc.net, doc.tax, doc.gross]).toEqual([euro(5000), 0, euro(5000)])
    for (const format of ['zugferd', 'xrechnung'] as const) {
      const xml = buildCii({ ...toInvoice(w.db, c, doc, doc.number!), buyerReference: 'B-1' }, format)
      expect(xml).toContain('<ram:ExemptionReason>Gebrauchtgegenstände/Sonderregelung</ram:ExemptionReason>')
      expect(xml).toContain('<ram:CategoryCode>E</ram:CategoryCode>')
      expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-EU-F</ram:ExemptionReasonCode>')
      expect(validate(xml).filter((f) => f.severity === 'error')).toEqual([])
    }
    const text = (await pdfPages(new Uint8Array(await (await w.fetch(`invoicing/${c.id}/${id}/pdf`)).arrayBuffer()))).join(' ')
    expect(text).toContain('Gebrauchtgegenstände/Sonderregelung')
    expect(text).not.toContain('19 %')
    const row = (await call('margin.goods', { year: 2026 })).rows[0]
    expect(row).toMatchObject({ state: 'sold', deals: [{ docId: id, number: doc.number, buyer: 'Karl Weber', price: euro(5000), margin: euro(1000), tax: euro(159.66), scheme: 'single' }] })
  })
  test('works of art and antiques have their own words and codes, in English too (Abschnitt 14a.1 Abs. 10 UStAE)', async () => {
    const art = await finish([line('Ölbild', euro(900), { marginItemId: await buy({ name: 'Ölbild', kind: 'art' , price: euro(500) }) })])
    const both = await finish([line('Truhe', euro(900), { marginItemId: await buy({ name: 'Truhe', kind: 'collector', price: euro(500) }) }), line('Radio', euro(90), { marginItemId: await buy({ name: 'Radio', price: euro(50) }) })], { language: 'en' })
    const of = (id: number) => { const i = toInvoice(w.db, c, getDoc(w.db, c.id, id), 'X'); return [i.exemptionReason, i.exemptionCode ?? null] }
    expect(of(art.id)).toEqual(['Kunstgegenstände/Sonderregelung', 'VATEX-EU-I'])
    expect(of(both.id)).toEqual(["Margin scheme – Collectors's items and antiques, Margin scheme – Second-hand goods", null])
  })
  test('shipping belongs to the price of the pieces', async () => {
    await finish([line('Uhr', euro(100), { marginItemId: await buy({ name: 'Uhr', price: euro(60) }) }), line('Radio', euro(300), { marginItemId: await buy({ name: 'Radio', price: euro(400) }) }), line('Versand', euro(20))])
    // 420 euros: 105 for the watch, 315 for the radio, which was sold at a loss.
    expect((await call('margin.goods', { year: 2026 })).rows.map((r: any) => [r.deals[0].price, r.deals[0].margin])).toEqual([[euro(105), euro(45)], [euro(315), 0]])
    expect(booked('8191', '1776').reduce((a, b) => a + b)).toBe(-euro(45))
  })
  test('a credit note lowers the margin, a cancellation takes it back and frees the piece', async () => {
    const itemId = await buy()
    const { id } = await finish([line('VW Golf 1.5', euro(5000), { marginItemId: itemId })])
    const { id: credit } = await call('invoicing.createFrom', { ids: [id], kind: 'credit' })
    const { doc } = await call('invoicing.get', { id: credit })
    await call('invoicing.save', { id: credit, doc: { ...doc, date: '2026-11-10', lines: [{ ...doc.lines[0], name: 'Nachlass Kratzer', unitPrice: euro(405) }] } })
    await call('invoicing.finalize', { id: credit })
    expect(booked('1776', '8193')).toEqual([-euro(95), -euro(4000)])
    expect((await vat('2026-11'))['81']).toBe(-euro(340))
    await call('invoicing.cancel', { id: credit, date: '2026-12-01' })
    await call('invoicing.cancel', { id, date: '2026-12-01' })
    expect(booked(customer.account, '8193', '8191', '1776')).toEqual([0, 0, 0, 0])
    await finish([line('VW Golf 1.5', euro(4595), { marginItemId: itemId })], { date: '2026-12-05', deliveryDate: '2026-12-05', dueDate: '2026-12-19' })
    expect(booked('1776')).toEqual([-euro(95)])
  })
  test('Ist-Versteuerung: the tax comes with the money', async () => {
    await start({ vatMethod: 'ist' })
    const { number } = await finish([line('VW Golf 1.5', euro(5000), { marginItemId: await buy() })])
    expect(booked('8191', '1776')).toEqual([0, 0])
    pay(number, euro(2500), '2026-11-15')
    expect(booked('8191', '1776').reduce((a, b) => a + b)).toBe(-euro(500))
    expect((await vat('2026-11'))['81']).toBe(euro(420))
  })
  test('waiver: the usual tax on the invoice (Abs. 8); also for a delivery free of tax to a company in the EU (Abs. 7 Nr. 3)', async () => {
    await finish([line('VW Golf 1.5', euro(5000), { marginItemId: await buy() })], { taxCase: 'domestic' })
    expect(booked('8400', '1776', '8193')).toEqual([-euro(5000), -euro(950), 0])
    expect((await call('margin.goods', { year: 2026 })).rows[0].deals[0]).toMatchObject({ scheme: 'normal', price: euro(5950), tax: euro(950) })
  })
  test('money before the delivery brings its share of the margin (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG), the delivery the rest', async () => {
    setSystemTime(new Date('2026-04-02T09:00:00Z'))
    try {
      const itemId = await buy({ price: euro(1000), boughtOn: '2026-01-05' })
      const { number } = await finish([line('VW Golf', euro(2190), { marginItemId: itemId })], { date: '2026-03-02', deliveryDate: '2026-05-12', dueDate: '2026-05-12' })
      expect((await vat('2026-03'))['81'] ?? 0).toBe(0)
      pay(number, euro(219), '2026-03-10')
      expect((await vat('2026-03'))['81']).toBe(euro(100))
      setSystemTime(new Date('2026-05-13T09:00:00Z'))
      expect(settleDue(w.db, c)).toEqual([])
      expect([(await vat('2026-03'))['81'], (await vat('2026-05'))['81']]).toEqual([euro(100), euro(900)])
      const count = w.db.value('SELECT COUNT(*) FROM entries')
      settleDue(w.db, c)
      expect(w.db.value('SELECT COUNT(*) FROM entries')).toBe(count)
    } finally {
      setSystemTime(new Date('2026-12-20T09:00:00Z'))
    }
  })
  test('total margin: an export is exempt and leaves the sums (Abs. 5 Satz 2)', async () => {
    await call('margin.setMethod', { year: 2026, total: true })
    const watch = await buy({ name: 'Uhr', price: euro(400), boughtOn: '2026-02-01' })
    await finish([line('Radio', euro(1190), { marginItemId: await buy({ name: 'Radio', price: euro(119), boughtOn: '2026-02-01' }) })])
    expect((await vat('2026-10'))['81']).toBe(euro(563))
    const { id: urs } = await call('invoicing.saveCustomer', { customer: { name: 'Urs Meier', street: 'Seestrasse 1', zip: '8001', city: 'Zürich', country: 'CH' } })
    const { id } = await finish([line('Uhr', euro(1000), { marginItemId: watch })], { taxCase: 'export', partnerId: urs })
    // 1,190 less 119: the watch is in neither sum.
    expect(await vat('2026-10')).toMatchObject({ 43: euro(1000), 81: euro(900) })
    expect(booked('8120')).toEqual([-euro(1000)])
    await call('margin.setMethod', { year: 2026, total: true })
    await call('invoicing.cancel', { id, date: '2026-11-05' })
    expect((await vat('2026-11'))['81']).toBe(-euro(336))
    await expect(finish([line('Uhr', euro(1000), { marginItemId: watch })], { taxCase: 'domestic' })).rejects.toThrow('nicht verzichten')
  })
  test('what does not fit stops the invoice', async () => {
    const itemId = await buy()
    await expect(finish([line('VW Golf', euro(5000))])).rejects.toThrow('das Stück')
    await expect(finish([line('VW Golf', euro(5000), { marginItemId: itemId, quantity: 2 })])).rejects.toThrow('Die Menge ist 1')
    await expect(advance([line('VW Golf', euro(5000), { marginItemId: itemId })], {})).rejects.toThrow('keine Abschlags')
    await finish([line('VW Golf', euro(5000), { marginItemId: itemId })])
    await expect(finish([line('VW Golf', euro(5000), { marginItemId: itemId })])).rejects.toThrow('schon verkauft')
    const other = testClient(w.db, master)
    await expect(w.call('invoicing.save', { clientId: other.id, kind: 'invoice', doc: { date: '2026-10-20', partnerId: null, lines: [line('VW Golf', 1, { marginItemId: itemId })] } })).rejects.toThrow('gibt es nicht')
  })
  test('a piece in the stock leaves it with the invoice and comes back with the cancellation, once each', async () => {
    const { id: articleId } = await call('invoicing.saveArticle', { article: { number: 'GW-1', name: 'VW Golf', price: 0, rate: 19, stock: true } })
    const itemId = await buy({ articleId })
    const stock = () => w.db.value('SELECT SUM(quantity) FROM stockMoves WHERE articleId = ?', [articleId])
    await expect(finish([line('VW Golf', euro(5000), { marginItemId: itemId })])).rejects.toThrow('Artikel')
    const { id } = await finish([line('VW Golf', euro(5000), { marginItemId: itemId, articleId })])
    expect(stock()).toBe(0)
    await call('invoicing.cancel', { id, date: '2026-12-01' })
    expect(stock()).toBe(1)
  })
})

describe('invoice for a trip (§ 25 UStG)', () => {
  const trip = async (more = {}, outside = 0) => {
    const { id } = await call('margin.saveTrip', { trip: { name: 'Toskana mit dem Bus', startsOn: '2026-10-03', endsOn: '2026-10-10', price: euro(5000), ...more } })
    await call('margin.saveCost', { cost: { tripId: id, kind: 'lodging', supplier: 'Hotel Firenze', planned: euro(4000), outside } })
    return id as number
  }
  test('the note, no tax shown; down payments taxed with the planned margin, the rest with the end of the trip', async () => {
    const id = await trip()
    const { number, id: docId } = await finish([line('Reise', euro(5000), { marginTripId: id })], { taxCase: 'travel', date: '2026-07-01', deliveryDate: '2026-10-10' })
    const invoice = toInvoice(w.db, c, getDoc(w.db, c.id, docId), number)
    expect([invoice.exemptionReason, invoice.exemptionCode ?? null]).toEqual(['Sonderregelung für Reisebüros', null])
    expect(validate(buildCii(invoice)).filter((f) => f.severity === 'error')).toEqual([])
    pay(number, euro(1000), '2026-07-15')
    expect((await vat('2026-07'))['81']).toBe(euro(168))
    expect((await vat('2026-10'))['81']).toBe(euro(672))
    expect(booked(customer.account, '1593', '1710', '1718', '8193', '8191', '1776')).toEqual([euro(4000), 0, 0, 0, -euro(4000), -euro(840.34), -euro(159.66)])
  })
  test('services outside of the EU: the share free of tax stands on the invoice (Abschnitt 25.2 Abs. 7 UStAE) and in Kz 43', async () => {
    const { id } = await finish([line('Reise', euro(5000), { marginTripId: await trip({ name: 'Marokko' }, 40) })], { taxCase: 'travel' })
    const invoice = toInvoice(w.db, c, getDoc(w.db, c.id, id), 'X')
    expect(invoice.exemptionReason).toContain('40 %')
    expect(await vat('2026-10')).toMatchObject({ 43: euro(400), 81: euro(504) })
  })
  test('insurance is a supply of its own (Abschnitt 25.1 Abs. 13 UStAE): no line beside the trip', async () => {
    const id = await trip({ price: euro(1800) })
    await expect(finish([line('Reise', euro(1800), { marginTripId: id }), line('Reiserücktrittsversicherung', euro(200))], { taxCase: 'travel' })).rejects.toThrow('Position 2: Bitte die Reise wählen')
    await finish([line('Reise', euro(1800), { marginTripId: id }), line('Einzelzimmer', euro(200), { marginTripId: id })], { taxCase: 'travel' })
    const { sold, persons, bookings } = await call('margin.trip', { id })
    expect([sold, persons]).toEqual([euro(2000), 2])
    await call('margin.setPersons', { id: bookings[1].id, persons: 0 })
    expect((await call('margin.trip', { id })).persons).toBe(1)
  })
  test('services of our own in the price: a business gets told that the tax does not stand on the invoice', async () => {
    const id = await trip({ price: euro(600), ownBy: 'costs', own: euro(1000) })
    // Own 1,000, bought 4,000: 120 of 600 are our own, with 19.16 tax.
    const lines = [line('Reise', euro(600), { marginTripId: id })]
    const issues = async (more = {}) => (await call('invoicing.issues', { id: await make(lines, { taxCase: 'travel', ...more }) })).filter((i: { path: string }) => i.path === 'taxCase')
    expect(await issues()).toEqual([])
    const { id: firm } = await call('invoicing.saveCustomer', { customer: { name: 'Vogel GmbH', street: 'Am Markt 1', zip: '74523', city: 'Schwäbisch Hall', vatId: 'DE136695976' } })
    expect(await issues({ partnerId: firm })).toMatchObject([{ level: 'warning', message: expect.stringContaining('19,16') }])
  })
  test('a trip needs its own case, and no down payment invoice', async () => {
    const id = await trip()
    await expect(finish([line('Reise', euro(5000), { marginTripId: id })], { taxCase: 'domestic' })).rejects.toThrow('§ 25 UStG')
    await expect(finish([line('Reise', euro(5000))], { taxCase: 'travel' })).rejects.toThrow('die Reise')
    await expect(advance([line('Reise', euro(5000), { marginTripId: id })], { taxCase: 'travel' })).rejects.toThrow('keine Abschlagsrechnung')
  })
})
