import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { getClient } from '../../src/server/access.ts'
import { goodsRegister } from '../../src/server/modules/margin/register.ts'
import { pdfPages } from '../invoicing/pdf.ts'
import { testClient, type World, world } from '../helpers.ts'

setSystemTime(new Date('2026-12-20T09:00:00Z'))
afterAll(() => void setSystemTime())

const euro = (n: number) => Math.round(n * 100)
let w: World
let c: Client
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })

beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
})

/** A car bought for 4,000 and sold for 5,000, a trip with a margin of 1,000 of which 40 % arise outside of the EU, and 1,190 euros of usual turnover. */
async function books() {
  const { id: itemId } = await call('margin.saveItem', { item: { name: 'VW Golf', kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(4000), contra: '1200' } })
  await call('margin.sell', { sale: { itemId, date: '2026-10-20', price: euro(5000), contra: '1200' } })
  const { id: tripId } = await call('margin.saveTrip', { trip: { name: 'Marokko', startsOn: '2026-10-03', endsOn: '2026-10-10', price: euro(5000) } })
  await call('margin.saveCost', { cost: { tripId, kind: 'lodging', supplier: 'Hotel Atlas', planned: euro(4000), outside: 40 } })
  const { id } = await call('invoicing.saveCustomer', { customer: { name: 'Eva Koch' } })
  await call('margin.addBooking', { booking: { tripId, date: '2026-07-01', price: euro(5000), contra: w.db.value<string>('SELECT account FROM partners WHERE id = ?', [id]) } })
  post(w.db, c.id, [{ date: '2026-10-12', amount: euro(1190), side: 'S', account: '1200', contra: '8400' }], { userId: null })
}

describe('VAT returns', () => {
  test('advance return: the margins in Kz 81, the share free of tax in Kz 43', async () => {
    await books()
    // 1,000.00 + 840.34 + 504.20
    expect((await call('vat.period', { period: '2026-10' })).figures.values).toMatchObject({ 81: euro(2344), 43: euro(400) })
  })
  test('annual return 2026: lines of their own for §§ 25, 25 Abs. 2 and 25a (Kz 308, 309, 310)', async () => {
    await books()
    const { rows, tax } = await call('vat.annual', { year: 2026 })
    const value = (id: string) => rows.find((r: any) => r.id === id).value
    expect([value('E3003303'), value('E3005401'), value('E3005402'), value('E3005403'), value('E3005404'), value('E3104101')]).toEqual([euro(1000), euro(504), euro(95.76), euro(840), euro(159.6), euro(400)])
    expect(tax).toBe(euro(190 + 95.76 + 159.6))
  })
  test('reconciliation: what stands on the accounts is what the returns take', async () => {
    await books()
    const { accounts } = await call('vat.annual', { year: 2026 })
    const row = accounts.find((a: any) => a.account === '8191')
    expect(row).toMatchObject({ balance: euro(840.34 + 504.2), base: euro(840.34 + 504.2), difference: 0, kz: '81' })
  })

  // Ten pieces for 300 and two for 595 bought, two sold for 1,000 and 2,595: the year ends with a loss.
  test('reconciliation: the part of the price without tax is no difference, turnover without a tax key is one', async () => {
    await call('margin.setMethod', { year: 2026, total: true })
    const buy = async (price: number, boughtOn: string) => (await call('margin.saveItem', { item: { name: 'Stück', kind: 'used', source: 'private', boughtOn, price: euro(price), contra: '1200' } })).id as string
    const ids: string[] = []
    for (let i = 0; i < 10; i++) ids.push(await buy(300, '2026-01-05'))
    await call('margin.sell', { sale: { itemId: ids[0], date: '2026-01-20', price: euro(1000), contra: '1200' } })
    await call('margin.sell', { sale: { itemId: ids[1], date: '2026-02-10', price: euro(2595), contra: '1200' } })
    for (const day of ['2026-03-05', '2026-03-06']) await buy(595, day)
    post(w.db, c.id, [{ date: '2026-10-12', amount: euro(100), side: 'S', account: '1200', contra: '8200' }], { userId: null })
    const { accounts } = await call('vat.annual', { year: 2026 })
    expect(accounts.find((a: any) => a.account === '8193')).toMatchObject({ balance: euro(3595), difference: 0 })
    expect(accounts.find((a: any) => a.account === '8200')).toMatchObject({ balance: euro(100), difference: euro(100) })
  })
})

describe('registers (§ 25a Abs. 6, § 25 Abs. 5 UStG)', () => {
  test('purchase price, sale price and base per piece; the margin per trip; both agree with the books', async () => {
    await books()
    const text = async (path: string) => new TextDecoder().decode(await (await w.fetch(`margin/${c.id}/${path}`)).arrayBuffer())
    expect((await text('goods/2026/csv')).split('\r\n')[1]).toBe('"DB-2026-0001";"VW Golf";"Gebrauchtgegenstände";"Privatperson";"05.10.2026";;4000,00;"20.10.2026";;;5000,00;"Einzeldifferenz";1000,00;840,34;159,66;""')
    expect((await text('trips/2026/csv')).split('\r\n')[1]).toBe('"RV-2026-001";"Marokko";"03.10.2026";"10.10.2026";"0";5000,00;0,00;4000,00;1000,00;400,00;504,20;95,80;"beendet"')
    const goods = (await pdfPages(new Uint8Array(await (await w.fetch(`margin/${c.id}/goods/2026/pdf`)).arrayBuffer()))).join(' ')
    for (const word of ['§ 25a Abs. 6', 'VW Golf', '4.000,00', '5.000,00', '840,34', '159,66']) expect(goods).toContain(word)
    const trips = (await pdfPages(new Uint8Array(await (await w.fetch(`margin/${c.id}/trips/2026/pdf`)).arrayBuffer()))).join(' ')
    for (const word of ['Hotel Atlas', '400,00', '504,20', '95,80']) expect(trips).toContain(word)
    expect(await call('margin.check', { year: 2026 })).toEqual({ register: euro(1600), books: euro(1600), account: '8191' })
    post(w.db, c.id, [{ date: '2026-11-02', amount: euro(119), side: 'S', account: '1200', contra: '8191' }], { userId: null })
    expect(await call('margin.check', { year: 2026 })).toMatchObject({ books: euro(1719) })
  })
  test('the margin of each customer, with what was bought for him alone', async () => {
    const { id: tripId } = await call('margin.saveTrip', { trip: { name: 'Marokko', startsOn: '2026-10-03', endsOn: '2026-10-10', price: euro(1800) } })
    const guest = async (buyer: string, price: number) => {
      const { id } = await call('invoicing.saveCustomer', { customer: { name: buyer } })
      return (await call('margin.addBooking', { booking: { tripId, date: '2026-07-01', price: euro(price), persons: 1, buyer, contra: w.db.value<string>('SELECT account FROM partners WHERE id = ?', [id]) } })).id as number
    }
    const [anna] = [await guest('Anna Beck', 1200), await guest('Ben Cordes', 600)]
    await call('margin.saveCost', { cost: { tripId, kind: 'lodging', supplier: 'Hotel Atlas', planned: euro(1000) } })
    await call('margin.saveCost', { cost: { tripId, kind: 'transport', supplier: 'Swiss', planned: euro(400), bookingId: anna } })
    const lines = new TextDecoder().decode(await (await w.fetch(`margin/${c.id}/customers/2026/csv`)).arrayBuffer()).split('\r\n')
    expect(lines[1]).toBe('"RV-2026-001";"Marokko";"10.10.2026";"Anna Beck";"RV-2026-001-1";"1";1200,00;0,00;900,00;300,00;0,00;252,10;47,90;"beendet"')
    expect(lines[2]).toBe('"RV-2026-001";"Marokko";"10.10.2026";"Ben Cordes";"RV-2026-001-2";"1";600,00;0,00;500,00;100,00;0,00;84,03;15,97;"beendet"')
    const pdf = (await pdfPages(new Uint8Array(await (await w.fetch(`margin/${c.id}/trips/2026/pdf`)).arrayBuffer()))).join(' ')
    for (const word of ['Marge je Kunde', 'Ben Cordes', '900,00', '84,03', 'nur Anna Beck']) expect(pdf).toContain(word)
  })
  test('what is still there at the end of the year stands in the register, what was sold before does not', async () => {
    const buy = async (name: string) => (await call('margin.saveItem', { item: { name, kind: 'used', source: 'private', boughtOn: '2026-10-05', price: euro(400) } })).id
    await buy('Vitrine')
    await call('margin.sell', { sale: { itemId: await buy('Truhe'), date: '2026-10-20', price: euro(500), contra: '1200' } })
    const names = (year: number) => goodsRegister(w.db, getClient(w.db, c.id), year).map((r) => r.item.name)
    expect([names(2025), names(2026), names(2027)]).toEqual([[], ['Vitrine', 'Truhe'], ['Vitrine']])
  })
})
