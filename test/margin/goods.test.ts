import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { currentClient, testClient, type World, world } from '../helpers.ts'

setSystemTime(new Date('2026-12-20T09:00:00Z'))
afterAll(() => void setSystemTime())

const euro = (n: number) => Math.round(n * 100)
let w: World
let c: Client
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
const buy = async (more = {}) => (await call('margin.saveItem', { item: { name: 'VW Golf 1.5', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200', ...more } })).id as number
const sell = async (itemId: number, more = {}) => (await call('margin.sell', { sale: { itemId, date: '2026-10-20', price: euro(5000), contra: '1200', ...more } })).id as number
const booked = (nr: string, until = '2026-12-31') => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ? AND date <= ?', [c.id, nr, until])!
const vat = async (period: string) => (await call('vat.period', { period })).figures.values as Record<string, number>
const lock = () => { for (const b of w.db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(w.db, c.id, b.id) }

/** The advance return as the tax office has it. */
const file = async (period: string) => {
  const { figures } = await call('vat.period', { period })
  w.db.insert('vatReturns', { clientId: c.id, kind: 'ustva', period, figures: JSON.stringify(figures.values), options: '{}', payable: figures.payable, corrected: 0, status: 'filed', filedAt: `${period}-28`, createdAt: `${period}-28T09:00:00Z` })
}
const state = async (period: string) => (await call('vat.year', { year: 2026 })).periods.find((p: { period: string }) => p.period === period).state as string

beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
})

describe('one piece (§ 25a Abs. 3 UStG)', () => {
  test('purchase without input tax, sale with the tax in the margin, Kz 81 takes only the margin', async () => {
    await sell(await buy())
    expect([booked('3200'), booked('1576'), booked('1200')]).toEqual([euro(4000), 0, euro(1000)])
    expect([booked('8193'), booked('8191'), booked('1776')]).toEqual([-euro(4000), -euro(840.34), -euro(159.66)])
    expect(await vat('2026-10')).toMatchObject({ 81: euro(840) })
  })
  test('SKR04 uses its own accounts', async () => {
    c = testClient(w.db, { chart: 'skr04' })
    await sell(await buy({ contra: '1800' }), { contra: '1800' })
    expect([booked('5200'), booked('4138'), booked('4136'), booked('3806')]).toEqual([euro(4000), -euro(4000), -euro(840.34), -euro(159.66)])
  })
  test('a loss is not set off with another piece (Abschnitt 25a.1 Abs. 11 UStAE)', async () => {
    await sell(await buy({ name: 'Opel Corsa', price: euro(6000) }))
    await sell(await buy({ name: 'VW Golf' }))
    expect([booked('8193'), booked('1776')]).toEqual([-euro(9000), -euro(159.66)])
  })
  test('works of art at 30 % when the price is unknown (Abs. 3 Satz 2)', async () => {
    await expect(buy({ flat: true, price: 0 })).rejects.toThrow('nur für Kunstgegenstände')
    await sell(await buy({ name: 'Ölgemälde', kind: 'art', flat: true, price: 0, contra: null }), { price: euro(2500) })
    expect(booked('1776')).toBe(-euro(119.75))
  })
  test('works of art bought for up to 750 euros without tax: 30 % by law, no choice (Abschnitt 25a.1 Abs. 11a Satz 1, 3 und 10 UStAE)', async () => {
    await sell(await buy({ name: 'Grafik', kind: 'art', price: euro(100) }), { price: euro(3000) })
    expect([booked('8191'), booked('1776')]).toEqual([-euro(756.3), -euro(143.7)])
    await sell(await buy({ name: 'Vase um 1900', kind: 'collector', price: euro(100) }), { price: euro(3000) })
    expect(booked('8191')).toBe(-euro(756.3 + 2436.97))
    await sell(await buy({ name: 'Aquarell', kind: 'art', price: euro(751) }), { price: euro(3000) })
    expect(booked('8191')).toBe(-euro(756.3 + 2436.97 + 1889.92))
    await expect(buy({ name: 'Aquarell', kind: 'art', price: euro(751), flat: true })).rejects.toThrow('nicht ermitteln')
  })
  test('the limit counts without the tax in the price: 892.50 with tax are 750', async () => {
    await call('margin.declare', { kind: 'art', years: { from: 2026, until: null } })
    await sell(await buy({ name: 'Skulptur', kind: 'art', source: 'taxed', inputRate: 19, inputTax: euro(142.5), price: euro(892.5) }), { price: euro(3000) })
    expect(booked('1776')).toBe(-euro(143.7))
  })
  test('works of art bought together for one price: 30 % for each (Beispiel 2)', async () => {
    const lot = await buy({ name: 'Sammlung Meier', kind: 'art', lot: true, price: euro(5000) })
    await sell(lot, { price: euro(3000) })
    await sell(lot, { price: euro(1000) })
    expect(booked('1776')).toBe(-euro(143.7 + 47.9))
  })
  test('another purchase price after the return was filed: the filed month stays, the difference counts today', async () => {
    const item = { name: 'VW Golf 1.5', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200' }
    const id = await buy()
    await sell(id)
    await file('2026-10')
    await call('margin.saveItem', { id, item: { ...item, price: euro(4119) } })
    expect([(await vat('2026-10'))['81'], (await vat('2026-12'))['81'], await state('2026-10')]).toEqual([euro(840), -euro(100), 'filed'])
    // A sale typed late belongs to its month all the same: the return is to be corrected (§ 153 AO).
    await sell(await buy({ name: 'Opel Corsa' }))
    expect([(await vat('2026-10'))['81'], (await vat('2026-12'))['81'], await state('2026-10')]).toEqual([euro(1680), -euro(100), 'changed'])
  })
  test('waiver per piece: taxed as usual (Abs. 8)', async () => {
    await sell(await buy(), { rate: 19, price: euro(5950) })
    expect([booked('8400'), booked('1776'), booked('8193')]).toEqual([-euro(5000), -euro(950), 0])
  })
  test('given back in a later month: the tax goes back then, the piece can be sold again', async () => {
    const id = await buy()
    const sale = await sell(id)
    await expect(sell(id)).rejects.toThrow('schon verkauft')
    await call('margin.takeBack', { saleId: sale, date: '2026-11-15' })
    expect((await vat('2026-11'))['81']).toBe(-euro(840))
    await sell(id, { date: '2026-12-01', price: euro(4595) })
    expect(booked('1776')).toBe(-euro(95))
  })
  test('nothing changes with a second run; a locked entry stays and gets the difference', async () => {
    const id = await buy()
    await sell(id)
    lock()
    const count = () => w.db.value('SELECT COUNT(*) FROM entries WHERE clientId = ?', [c.id])
    const before = count()
    const item = { name: 'VW Golf 1.5', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200' }
    await call('margin.saveItem', { id, item: { ...item, name: 'VW Golf 1.5 TSI' } })
    expect(count()).toBe(before)
    await call('margin.saveItem', { id, item: { ...item, price: euro(4400) } })
    expect([booked('3200'), booked('8191') + booked('1776')]).toEqual([euro(4400), -euro(600)])
    // Each entry splits its own tax, so the difference may leave one cent.
    expect(Math.abs(booked('1776') + euro(95.8))).toBeLessThanOrEqual(1)
  })
})

describe('Ist-Versteuerung (§ 20 UStG)', () => {
  test('the tax on the margin comes with the money, in its share', async () => {
    c = testClient(w.db, { vatMethod: 'ist' })
    savePartner(w.db, c, { kind: 'customer', name: 'Autofreund', account: '10001' })
    await sell(await buy(), { contra: '10001', doc1: 'V1' })
    expect(booked('1776')).toBe(0)
    post(w.db, c.id, [{ date: '2026-11-10', amount: euro(2500), side: 'S', account: '1200', contra: '10001', doc1: 'V1' }])
    expect([booked('1776', '2026-10-31'), booked('1776')]).toEqual([0, -euro(79.83)])
    post(w.db, c.id, [{ date: '2026-12-10', amount: euro(2500), side: 'S', account: '1200', contra: '10001', doc1: 'V1' }])
    expect(booked('8191')).toBe(-euro(840.34))
  })
})

describe('total margin (§ 25a Abs. 4 UStG)', () => {
  beforeEach(() => call('margin.setMethod', { year: 2026, total: true }))
  test('goods bought and sold in the period, whichever they are; dear pieces stay on their own', async () => {
    const chair = await buy({ name: 'Stuhl', price: euro(100) })
    await buy({ name: 'Lampe', price: euro(200) })
    await sell(chair, { price: euro(657) })
    await sell(await buy({ name: 'Schrank', price: euro(800) }), { price: euro(919) })
    // 657 less 300 bought in October = 357 with 57 tax; the wardrobe above 750 euros: 119 with 19 tax.
    expect(booked('1776')).toBe(-euro(76))
  })
  test('a loss of one month is set off with the next one of the year (Abschnitt 25a.1 Abs. 13 UStAE)', async () => {
    const lamp = await buy({ name: 'Lampe', price: euro(700), boughtOn: '2026-10-05' })
    expect(booked('1776')).toBe(0)
    await sell(lamp, { date: '2026-11-03', price: euro(938) })
    expect(booked('1776')).toBe(-euro(38))
  })
  test('a lot for one price, sold in parts; without the total margin it is refused', async () => {
    const lot = await buy({ name: 'Nachlass Meier', lot: true, price: euro(3300) })
    await sell(lot, { price: euro(3000) })
    await sell(lot, { price: euro(1490), date: '2026-10-25' })
    expect(booked('1776')).toBe(-euro(190))
    await expect(call('margin.setMethod', { year: 2026, total: false })).rejects.toThrow('Posten')
  })
  test('no waiver (Abs. 8), and stolen goods leave the sum of the purchases', async () => {
    const chair = await buy({ name: 'Stuhl', price: euro(100) })
    await expect(sell(chair, { rate: 19 })).rejects.toThrow('nicht verzichten')
    const lamp = await buy({ name: 'Lampe', price: euro(300) })
    await sell(chair, { price: euro(519) })
    expect(booked('1776')).toBe(-euro(19))
    await call('margin.setGone', { id: lamp, gone: { on: '2026-10-30', why: 'lost' } })
    expect(booked('8191')).toBe(-splitNet(419))
  })
  test('a purchase typed late, the months filed: they stay, the difference counts today', async () => {
    await sell(await buy({ name: 'Uhr', price: euro(500), boughtOn: '2026-01-05' }), { date: '2026-02-05', price: euro(1690) })
    await file('2026-02')
    await buy({ name: 'Lampe', price: euro(595), boughtOn: '2026-01-15' })
    expect([(await vat('2026-02'))['81'], (await vat('2026-12'))['81'], await state('2026-02')]).toEqual([euro(1000), -euro(500), 'filed'])
    expect(await call('margin.check', { year: 2026 })).toMatchObject({ register: euro(595), books: euro(595) })
  })
  test('works of art up to the limit stay out of it: they go with 30 % of their own price', async () => {
    await buy({ name: 'Lampe', price: euro(300) })
    await sell(await buy({ name: 'Grafik', kind: 'art', price: euro(100) }), { price: euro(3000) })
    expect(booked('1776')).toBe(-euro(143.7))
  })
  test('given back in the next year: the tax of the old year goes back then (§ 17 Abs. 1 Satz 8, Abs. 2 Nr. 3 UStG)', async () => {
    try {
      setSystemTime(new Date('2027-02-20T09:00:00Z'))
      w.db.run("UPDATE sessions SET expiresAt = '2027-12-31T00:00:00Z'")
      c = currentClient(w.db)
      await call('margin.setMethod', { year: 2026, total: true })
      const watch = await buy({ name: 'Uhr', price: euro(400), boughtOn: '2026-12-01' })
      const sale = await sell(watch, { date: '2026-12-10', price: euro(1590) })
      await buy({ name: 'Lampe', price: euro(200), boughtOn: '2027-01-05' })
      await call('margin.takeBack', { saleId: sale, date: '2027-01-10' })
      expect([(await vat('2026-12'))['81'], (await vat('2027-01'))['81']]).toEqual([euro(1000), -euro(1000)])
      expect((await call('margin.goods', { year: 2027 })).totals.filter((t: { of: number | null }) => t.of)).toMatchObject([{ period: '2027-01', of: 2026, sales: -euro(1590), purchases: 0, margin: -euro(1190) }])
      // The purchase counted in 2026 and does not count again: 1,390 less the lamp for 200.
      await sell(watch, { date: '2027-02-01', price: euro(1390) })
      expect((await vat('2027-02'))['81']).toBe(euro(1000))
      expect(await call('margin.check', { year: 2027 })).toMatchObject({ register: 0, books: 0 })
    } finally {
      setSystemTime(new Date('2026-12-20T09:00:00Z'))
    }
  })
})
const splitNet = (gross: number) => Math.round((gross * 100) / 1.19)

describe('own imports and taxed works of art (§ 25a Abs. 2 UStG)', () => {
  const art = { name: 'Skulptur', kind: 'art', source: 'import', price: euro(1190), inputTax: euro(190), inputRate: 19 }
  test('only with the declaration, which binds two years', async () => {
    const id = await buy(art)
    await expect(sell(id, { price: euro(2380) })).rejects.toThrow('Erklärung')
    await expect(call('margin.declare', { kind: 'art', years: { from: 2026, until: 2026 } })).rejects.toThrow('zwei Kalenderjahre')
    await call('margin.declare', { kind: 'art', years: { from: 2026, until: null } })
    await sell(id, { price: euro(2380) })
    expect([booked('1776'), booked('1588')]).toEqual([-euro(190), 0])
  })
  test('a reduced rate on the purchase rules it out since 2025 (Abs. 7 Nr. 1 Buchst. c)', async () => {
    await call('margin.declare', { kind: 'art', years: { from: 2026, until: null } })
    await expect(sell(await buy({ ...art, inputTax: euro(77.85), inputRate: 7 }), { price: euro(2380) })).rejects.toThrow('ermäßigter Steuersatz')
  })
  test('with the waiver the import tax is deducted with the sale (Abs. 8 Satz 2)', async () => {
    await sell(await buy(art), { price: euro(2380), rate: 7 })
    expect([booked('1588'), booked('3200')]).toEqual([euro(190), euro(1000)])
    expect(await vat('2026-10')).toMatchObject({ 62: euro(190) })
  })
})

describe('stock and rights', () => {
  test('a piece in the stock comes in with its price and leaves with the sale', async () => {
    const { id: articleId } = await call('invoicing.saveArticle', { article: { number: 'GW-1', name: 'VW Golf', price: 0, rate: 19, stock: true } })
    const id = await buy({ articleId })
    const stock = async () => (await call('invoicing.stock', {})).rows ?? (await call('invoicing.stock', {}))
    expect((await stock()).find((r: any) => r.articleId === articleId)).toMatchObject({ quantity: 1, value: euro(4000) })
    await sell(id)
    expect((await stock()).find((r: any) => r.articleId === articleId)).toMatchObject({ quantity: 0 })
  })
  test('the piece of another client is refused', async () => {
    const id = await buy()
    c = currentClient(w.db)
    await expect(sell(id)).rejects.toThrow('gibt es nicht')
    await expect(call('margin.removeItem', { id })).rejects.toThrow('gibt es nicht')
  })
  test('small business: nothing to tax (§ 19 UStG)', async () => {
    c = testClient(w.db, { vatMethod: 'none' })
    await expect(sell(await buy())).rejects.toThrow('§ 19')
  })
})

test('a receipt that is closed to somebody cannot be put behind a piece or a trip', async () => {
  const documentId = saveDocument(w.db, { clientId: c.id, name: 'geheim.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 geheim'), kind: 'letter', source: 'upload', userId: 1 })
  w.db.update('documents', documentId, { limited: 1 })
  const clerk = await person(w, { email: 'clerk@x.example', kind: 'staff', role: 'staff', allClients: true, perms: { rewe: 'write', belege: 'read' } as never })
  const item = { name: 'Golf', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200' }
  await expect(clerk.call('margin.saveItem', { clientId: c.id, item: { ...item, documentId } })).rejects.toThrow('Diesen Beleg gibt es nicht.')
  const { id: tripId } = await clerk.call<{ id: number }>('margin.saveTrip', { clientId: c.id, trip: { name: 'Toskana', startsOn: '2026-10-03', endsOn: '2026-10-10', price: euro(1000) } })
  const cost = { tripId, kind: 'lodging', supplier: 'Hotel', planned: euro(500), documentId }
  await expect(clerk.call('margin.saveCost', { clientId: c.id, cost })).rejects.toThrow('Diesen Beleg gibt es nicht.')
  const { id } = await clerk.call<{ id: number }>('margin.saveItem', { clientId: c.id, item })
  await expect(clerk.call('margin.saveItem', { clientId: c.id, id, item: { ...item, documentId } })).rejects.toThrow('Diesen Beleg gibt es nicht.')
})
