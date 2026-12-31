import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { settleDue } from '../../src/server/modules/margin/trips.ts'
import { currentClient, testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
const at = (day: string) => {
  setSystemTime(new Date(`${day}T09:00:00Z`))
  w?.db.run("UPDATE sessions SET expiresAt = '2027-12-31T00:00:00Z'")
}
afterAll(() => void setSystemTime())

const euro = (n: number) => Math.round(n * 100)
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
const traveller = async (name = 'Eva Koch') => w.db.value<string>('SELECT account FROM partners WHERE id = ?', [(await call('invoicing.saveCustomer', { customer: { name } })).id])!
const trip = async (more = {}) => (await call('margin.saveTrip', { trip: { name: 'Toskana mit dem Bus', startsOn: '2026-10-03', endsOn: '2026-10-10', price: euro(5000), ...more } })).id as number
const cost = async (tripId: number, more = {}, id?: number) => (await call('margin.saveCost', { id, cost: { tripId, kind: 'lodging', supplier: 'Hotel Firenze', planned: euro(4000), ...more } })).id as number
const book = async (tripId: number, contra: string, more = {}) => (await call('margin.addBooking', { booking: { tripId, date: '2026-07-01', price: euro(5000), contra, doc1: 'B-1', ...more } })).id as number
const pay = (account: string, amount: number, date: string, doc1 = 'B-1') => post(w.db, c.id, [{ date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: c.chart === 'skr03' ? '1200' : '1800', contra: account, doc1 }], { userId: null, origin: 'bank' })
const booked = (...nrs: string[]) => nrs.map((nr) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr]))
const vat = async (period: string) => (await call('vat.period', { period })).figures.values as Record<string, number>
/** The advance return as the tax office has it. */
const file = async (period: string) => {
  const { figures } = await call('vat.period', { period })
  w.db.insert('vatReturns', { clientId: c.id, kind: 'ustva', period, figures: JSON.stringify(figures.values), options: '{}', payable: figures.payable, corrected: 0, status: 'filed', filedAt: '2026-07-05', createdAt: '2026-07-05T09:00:00Z' })
}
const state = async (period: string) => (await call('vat.year', { year: 2026 })).periods.find((p: { period: string }) => p.period === period).state as string

beforeEach(async () => {
  at('2026-07-20')
  w = await world()
  c = testClient(w.db)
})

describe('down payments (Abschnitt 25.3 Abs. 5 UStAE)', () => {
  test('planned taxable margin times the money received, divided by the price', async () => {
    const id = await trip()
    await cost(id)
    const eva = await traveller()
    await book(id, eva)
    expect(await vat('2026-07')).toEqual(expect.not.objectContaining({ 81: expect.any(Number) }))
    pay(eva, euro(1000), '2026-07-15')
    // 1,000 x 1,000 / 5,000 = 200 euros of margin: 168.07 + 31.93 tax.
    expect(booked('1710', '1718', '1776', '8193', '8191')).toEqual([-euro(800), -euro(168.07), -euro(31.93), 0, 0])
    expect((await vat('2026-07'))['81']).toBe(euro(168))
  })
  test('the job of the night books a trip that is over, once', async () => {
    const id = await trip()
    await cost(id)
    const eva = await traveller()
    await book(id, eva)
    pay(eva, euro(1000), '2026-07-15')
    at('2026-10-11')
    expect(settleDue(w.db, c)).toEqual([])
    const count = () => w.db.value('SELECT COUNT(*) FROM entries')
    const before = count()
    expect(booked('1593', '1710', '1718', '8193', '8191', '1776')).toEqual([0, 0, 0, -euro(4000), -euro(840.34), -euro(159.66)])
    settleDue(w.db, c)
    await call('margin.settleTrip', { id })
    expect(count()).toBe(before)
  })
  test('a booking cancelled before the trip: the tax goes back with the money, not before (Satz 9)', async () => {
    const id = await trip()
    await cost(id)
    const eva = await traveller()
    const booking = await book(id, eva)
    pay(eva, euro(1000), '2026-07-15')
    await call('margin.cancelBooking', { id: booking, date: '2026-07-18' })
    expect(booked('1776')).toEqual([-euro(31.93)])
    at('2026-10-11')
    settleDue(w.db, c)
    expect(booked('1718', '1776')).toEqual([-euro(168.07), -euro(31.93)])
    pay(eva, -euro(1000), '2026-10-11')
    expect(booked(eva, '1593', '1710', '1718', '1776')).toEqual([0, 0, 0, 0, 0])
  })
  test('SKR04 with its own accounts', async () => {
    c = testClient(w.db, { chart: 'skr04' })
    const id = await trip()
    await cost(id)
    const eva = await traveller()
    await book(id, eva)
    pay(eva, euro(1000), '2026-07-15')
    expect(booked('3250', '3272', '3806')).toEqual([-euro(800), -euro(168.07), -euro(31.93)])
    at('2026-10-11')
    settleDue(w.db, c)
    expect(booked('1495', '3250', '3272', '4138', '4136', '3806')).toEqual([0, 0, 0, -euro(4000), -euro(840.34), -euro(159.66)])
  })
  test('cash basis with tax on receipt: income when paid, at the end only what was paid', async () => {
    c = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist' })
    const id = await trip()
    await cost(id)
    const eva = await traveller()
    await book(id, eva)
    pay(eva, euro(1000), '2026-07-15')
    expect((await vat('2026-07'))['81']).toBe(euro(168))
    at('2026-10-11')
    settleDue(w.db, c)
    expect(booked('1776')).toEqual([-euro(31.93)])
    pay(eva, euro(4000), '2026-10-11')
    expect((await vat('2026-10'))['81']).toBe(euro(672))
  })
})

describe('an invoice of a supplier after the return was filed (Abschnitt 25.3 Abs. 5 Satz 7 UStAE)', () => {
  const june = { startsOn: '2026-06-03', endsOn: '2026-06-10', price: euro(2000) }
  test('the filed month stays, the difference counts in the running one, entries locked or not', async () => {
    const id = await trip(june)
    const hotel = await cost(id, { planned: euro(1405) })
    await book(id, await traveller(), { price: euro(2000), date: '2026-01-10' })
    await call('margin.settleTrip', { id })
    expect((await vat('2026-06'))['81']).toBe(euro(500))
    await file('2026-06')
    at('2026-08-20')
    await cost(id, { amount: euro(1524), date: '2026-08-15' }, hotel)
    expect([(await vat('2026-06'))['81'], (await vat('2026-08'))['81'], await state('2026-06')]).toEqual([euro(500), -euro(100), 'filed'])
    // A second run and a new day change nothing.
    at('2026-09-02')
    await call('margin.settleTrip', { id })
    expect([(await vat('2026-08'))['81'], (await vat('2026-09'))['81'] ?? 0]).toEqual([-euro(100), 0])
    expect(await call('margin.check', { year: 2026 })).toMatchObject({ register: euro(476), books: euro(476) })
  })
  test('a month nobody has filed yet is corrected itself', async () => {
    const id = await trip(june)
    const hotel = await cost(id, { planned: euro(1405) })
    await book(id, await traveller(), { price: euro(2000), date: '2026-01-10' })
    await call('margin.settleTrip', { id })
    await cost(id, { amount: euro(1524), date: '2026-07-15' }, hotel)
    expect([(await vat('2026-06'))['81'], (await vat('2026-07'))['81'] ?? 0]).toEqual([euro(400), 0])
  })
  test('another planned price: the filed month of the down payment stays', async () => {
    at('2026-04-05')
    const id = await trip(june)
    await cost(id, { planned: euro(1405) })
    const eva = await traveller()
    await book(id, eva, { price: euro(2000), date: '2026-01-10' })
    pay(eva, euro(400), '2026-03-15')
    expect((await vat('2026-03'))['81']).toBe(euro(100))
    await file('2026-03')
    await call('margin.saveTrip', { id, trip: { name: 'Toskana mit dem Bus', ...june, price: euro(4000) } })
    // Planned margin 2,595 x 400 / 4,000 = 259.50, so 140.50 more: 118.07 net.
    expect([(await vat('2026-03'))['81'], (await vat('2026-04'))['81'], await state('2026-03')]).toEqual([euro(100), euro(118), 'filed'])
  })
})

describe('margin of the trip', () => {
  beforeEach(() => at('2026-11-20'))
  test('own coach at the usual rate, bought services by their costs (Abschnitt 25.3 Abs. 2 Beispiel 2)', async () => {
    // The example per person: 600 euros, own costs 100, hotel 400. Own part 120, margin 80.
    const id = await trip({ price: euro(600), ownBy: 'costs', own: euro(100) })
    await cost(id, { planned: euro(400), amount: euro(400) })
    await book(id, await traveller(), { price: euro(600) })
    expect(booked('8400', '8191', '8193')).toEqual([-euro(100.84), -euro(67.23), -euro(400)])
    expect(booked('1776')).toEqual([-euro(19.16 + 12.77)])
  })
  test('share outside of the EU free of tax: flight to Moscow (Abs. 3 Beispiel 1)', async () => {
    const id = await trip({ name: 'Moskau', price: euro(1100) })
    await cost(id, { planned: euro(750), outside: 100 })
    await cost(id, { kind: 'transport', supplier: 'Fluggesellschaft', planned: euro(250), outside: 40 })
    await book(id, await traveller(), { price: euro(1100) })
    expect(booked('8194', '8193', '8191', '1776')).toEqual([-euro(85), -euro(1000), -euro(12.61), -euro(2.39)])
    expect(await vat('2026-10')).toMatchObject({ 43: euro(85), 81: euro(12) })
  })
  test('a trip with a loss is not set off with another one (§ 25 Abs. 3 UStG since 2022)', async () => {
    for (const planned of [euro(6000), euro(4000)]) {
      const id = await trip()
      await cost(id, { planned })
      await book(id, await traveller(`Reisende ${planned}`), { doc1: `B-${planned}` })
    }
    expect(booked('8191', '1776')).toEqual([-euro(840.34), -euro(159.66)])
  })
  test('bought services: no input tax, a down payment of our own until the trip is over; a later invoice corrects the margin', async () => {
    const id = await trip()
    const hotel = await cost(id, { amount: euro(4000), date: '2026-09-01', contra: '1200' })
    await book(id, await traveller())
    expect(booked('1510', '3100', '1576')).toEqual([0, euro(4000), 0])
    expect(w.db.value('SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = ? AND date < ?', [c.id, '1510', '2026-10-10'])).toBe(euro(4000))
    await cost(id, { amount: euro(4405), date: '2026-11-02', contra: '1200' }, hotel)
    expect(booked('3100', '8191')).toEqual([euro(4405), -euro(500)])
    expect((await call('margin.trip', { id })).booked).toBe(euro(95))
  })
  test('each customer on his own: one below cost counts as 0 and lowers nobody else (Abs. 1 Beispiel 1 Satz 5 und 6)', async () => {
    const id = await trip({ price: euro(1300) })
    await cost(id, { planned: euro(1000) })
    const [anna, ben] = [await traveller('Anna Beck'), await traveller('Ben Cordes')]
    await book(id, anna, { price: euro(1000), persons: 1 })
    await book(id, ben, { price: euro(300), persons: 1, doc1: 'B-2' })
    // Costs 500 a head: Anna 500, Ben -200 and thus 0.
    expect(booked('8191', '1776', '8193')).toEqual([-euro(420.17), -euro(79.83), -euro(800)])
    expect((await call('margin.trip', { id })).real).toMatchObject({ margin: euro(500), tax: euro(79.83), costs: euro(1000), below: 1 })
    expect(await call('margin.check', { year: 2026 })).toMatchObject({ register: euro(500), books: euro(500) })
  })
  test('prices of 2,000 and 100 euros, costs of 1,000 a head', async () => {
    const id = await trip({ price: euro(3000) })
    await cost(id, { planned: euro(2000) })
    await book(id, await traveller('Anna Beck'), { price: euro(2000) })
    await book(id, await traveller('Ben Cordes'), { price: euro(100), doc1: 'B-2' })
    expect(booked('8191', '1776')).toEqual([-euro(840.34), -euro(159.66)])
  })
  // Hotel 1,000 for both, 500 each. Only for Anna: a single room for 100 and a flight outside of the EU for 300.
  const single = async (more = {}) => {
    const id = await trip({ price: euro(1800), ...more })
    await cost(id, { planned: euro(1000) })
    const [anna, ben] = [await book(id, await traveller('Anna Beck'), { price: euro(1200), persons: 1, buyer: 'Anna Beck' }), await book(id, await traveller('Ben Cordes'), { price: euro(600), persons: 1, buyer: 'Ben Cordes', doc1: 'B-2' })]
    const room = await cost(id, { supplier: 'Hotel Firenze, Einzelzimmer', planned: euro(100), bookingId: anna })
    const flight = await cost(id, { kind: 'transport', supplier: 'Swiss', planned: euro(300), outside: 100, bookingId: anna })
    return { id, anna, ben, room, flight }
  }
  const customers = async (id: number) => (await call('margin.trip', { id })).customers.map((k: Record<string, unknown>) => [k.name, k.price, k.costs, k.margin, k.free, k.tax])
  test('what was bought for one traveller lowers his margin only, the rest is split by heads', async () => {
    const { id, room, flight } = await single()
    // Anna 1,200 - 500 - 100 - 300 = 300, of it 300 of 900 outside of the EU: 100 free of tax. Ben 600 - 500 = 100.
    expect(await customers(id)).toEqual([['Anna Beck', euro(1200), euro(900), euro(300), euro(100), euro(31.93)], ['Ben Cordes', euro(600), euro(500), euro(100), 0, euro(15.97)]])
    expect((await call('margin.trip', { id })).real).toMatchObject({ costs: euro(1400), margin: euro(400), free: euro(100), net: euro(252.1), tax: euro(47.9), below: 0 })
    expect(booked('8191', '1776', '8194')).toEqual([-euro(252.1), -euro(47.9), -euro(100)])
    expect(await call('margin.check', { year: 2026 })).toMatchObject({ register: euro(300), books: euro(300) })
    // By heads again: 700 each, so Ben pays 100 less than his share.
    await cost(id, { supplier: 'Hotel Firenze, Einzelzimmer', planned: euro(100) }, room)
    await cost(id, { kind: 'transport', supplier: 'Swiss', planned: euro(300) }, flight)
    expect((await customers(id)).map((k: unknown[]) => [k[2], k[3]])).toEqual([[euro(700), euro(500)], [euro(700), 0]])
    expect(booked('8191', '1776')).toEqual([-euro(420.17), -euro(79.83)])
  })
  test('own services by costs: the price of each customer is split by what was spent on him (Abschnitt 25.3 Abs. 2 UStAE)', async () => {
    const id = await trip({ price: euro(5000), ownBy: 'costs', own: euro(1000) })
    await cost(id, { planned: euro(1000) })
    const anna = await book(id, await traveller('Anna Beck'), { price: euro(3000), persons: 1, buyer: 'Anna Beck' })
    await book(id, await traveller('Ben Cordes'), { price: euro(2000), persons: 1, buyer: 'Ben Cordes', doc1: 'B-2' })
    await cost(id, { kind: 'transport', supplier: 'Swiss', planned: euro(500), bookingId: anna })
    // Anna: own 500 and bought 1,000, so 1,000 of 3,000 are our own and 2,000 - 1,000 the margin. Ben: 500 and 500, 1,000 of 2,000, margin 500.
    expect((await call('margin.trip', { id })).customers.map((k: Record<string, unknown>) => [k.ownPart, k.margin])).toEqual([[euro(1000), euro(1000)], [euro(1000), euro(500)]])
    expect((await call('margin.trip', { id })).real).toMatchObject({ ownPart: euro(2000), margin: euro(1500) })
  })
  test('the traveller cancels: his flight burdens nobody else; the booking has to be one of this trip', async () => {
    const { id, anna } = await single()
    await call('margin.cancelBooking', { id: anna, date: '2026-09-01' })
    // The hotel is all on Ben now.
    expect((await customers(id)).map((k: unknown[]) => k.slice(0, 4))).toEqual([['Ben Cordes', euro(600), euro(1000), 0]])
    const other = await trip()
    await expect(cost(other, { bookingId: anna })).rejects.toThrow('gehört nicht zu dieser Reise')
  })
  test('one customer who books twice gets one supply (§ 25 Abs. 1 Satz 3 UStG); heads split the costs', async () => {
    const id = await trip({ price: euro(2300) })
    await cost(id, { planned: euro(1600) })
    const [anna, ben] = [await traveller('Anna Beck'), await traveller('Ben Cordes')]
    await book(id, anna, { price: euro(900), persons: 1 })
    await book(id, anna, { price: euro(300), persons: 1, doc1: 'B-2' })
    await book(id, ben, { price: euro(1100), persons: 2, doc1: 'B-3' })
    // 400 a head: Anna 1,200 - 800, Ben 1,100 - 800.
    expect(booked('8191', '1776')).toEqual([-euro(588.24), -euro(111.76)])
  })
  test('cash basis: the money of one customer brings only his own margin', async () => {
    c = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist' })
    const id = await trip({ price: euro(1300) })
    await cost(id, { planned: euro(1000) })
    const [anna, ben] = [await traveller('Anna Beck'), await traveller('Ben Cordes')]
    await book(id, anna, { price: euro(1000) })
    await book(id, ben, { price: euro(300), doc1: 'B-2' })
    pay(ben, euro(300), '2026-10-15', 'B-2')
    expect(booked('1776')).toEqual([0])
    pay(anna, euro(500), '2026-11-15')
    // Half of her price, half of her margin of 500.
    expect(booked('8191', '1776')).toEqual([-euro(210.08), -euro(39.92)])
  })
  test('what belongs to another client is refused; a trip with travellers stays', async () => {
    const id = await trip()
    const eva = await traveller()
    await book(id, eva)
    await expect(call('margin.removeTrip', { id })).rejects.toThrow('Buchungen')
    c = currentClient(w.db)
    await expect(cost(id)).rejects.toThrow('gibt es nicht')
    await expect(call('margin.trip', { id })).rejects.toThrow('gibt es nicht')
  })
})
