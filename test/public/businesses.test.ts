import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getClient } from '../../src/server/access.ts'
import { defaultServices } from '../../src/core/practice/fee.ts'
import { planDefaults } from '../../src/core/practice/plan.ts'
import { xml } from '../../src/core/xml.ts'
import { ebilanzOf, instanceOf } from '../../src/server/modules/closing/ebilanz.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { gewstFigures, kstFigures } from '../../src/server/modules/taxes/corporate.ts'
import { shipped, states } from '../../src/core/public/state.ts'
import { vatAccounts } from '../../src/core/public/vat.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { eur } from '../../src/server/modules/reports/service.ts'
import { returnFiled } from '../../src/server/modules/vat/filed.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { serviceAccounts } from '../../src/server/modules/public/businesses.ts'
import { testClient, world } from '../helpers.ts'
import { order, town, type Town } from './town.ts'

const w = await world()
const start = { opening: { '1891': 300_000_00, '2011': -300_000_00 } }
const flags = { sovereign: false, assets: false, lease: false, competition: false, vatRule: '' }
/** A pool with 90.000 € of tickets, 60.000 € of water and power. */
async function withPool(): Promise<{ t: Town; id: number }> {
  const t = await town(w, start)
  const { clientId, clerk, cashA } = t
  await w.call('public.saveProduct', { clientId, nr: '424', name: 'Freibad' })
  await order(t, { direction: 'in', date: '2026-06-30', amount: 90_000_00, product: '424', account: '4411', text: 'Eintritt' })
  await order(t, { direction: 'out', date: '2026-07-10', amount: 60_000_00, product: '424', account: '5241', text: 'Wasser und Strom' })
  await order(t, { direction: 'in', date: '2026-07-01', amount: 20_000_00, product: '541', account: '4321', text: 'Parkgebühren' })
  const [item] = await cashA.call('public.items', { clientId, direction: 'in' })
  await cashA.call('public.receive', { clientId, date: '2026-07-05', account: '1891', amount: 90_000_00, reference: item.reference })
  const { id } = await clerk.call('public.saveActivity', { clientId, name: 'Freibad', products: ['424'], accounts: ['4411'], ...flags })
  return { t, id }
}

describe('Betriebe gewerblicher Art und § 2b UStG', () => {
  test('jedes Land hat Zeilen für Entgelte in der Ergebnisrechnung', () => {
    for (const s of shipped) expect(serviceAccounts({ profile: states[s]! }).length).toBeGreaterThan(1)
  })
  test('eigener Gewinn je Tätigkeit, offene Erträge, altes Recht bis Ende 2026 (§ 27 Abs. 22a UStG)', async () => {
    const { t: { clientId, clerk } } = await withPool()
    const view = () => clerk.call('public.activities', { clientId, year: 2026 })
    const v = await view()
    expect(v.rows[0]).toMatchObject({ name: 'Freibad', turnover: 90_000_00, income: 90_000_00, expense: 60_000_00, profit: 30_000_00, state: 'business', vat: 'taxed' })
    expect(v.open).toEqual([expect.objectContaining({ product: '541', account: '4321', amount: 20_000_00 })])
    const parking = { clientId, name: 'Parken', products: ['541'], accounts: ['4321'], ...flags, sovereign: true }
    const { id } = await clerk.call('public.saveActivity', parking)
    expect((await view()).rows[1]).toMatchObject({ state: 'sovereign', vat: 'check' })
    await clerk.call('public.setOldVat', { clientId, on: true })
    expect((await view()).rows.map((r: { vat: string }) => r.vat)).toEqual(['taxed', 'free'])
    await expect(clerk.call('public.saveActivity', { ...parking, name: 'Parkplatz' })).rejects.toThrow('gehören schon zu Parken')
    await expect(clerk.call('public.saveActivity', { ...parking, id, lease: true })).rejects.toThrow('öffentlichen Gewalt')
  })
  test('eigene Bücher: Übernahme ist vollständig, wiederholbar und führt zu Körperschaftsteuer, Gewerbesteuer und E-Bilanz (§ 4 KStG)', async () => {
    const { t, id } = await withPool()
    const { clientId, clerk } = t
    const pool = testClient(w.db, { name: 'Gemeinde Musterau, Freibad', legalForm: 'bga', vatMethod: 'none', vatPeriod: 'none', tradeTaxRate: 400, street: 'Badweg 1', zip: '59999', city: 'Musterau', fiscalYearStart: '2026-01-01' })
    w.db.insert('clientAccess', { userId: clerk.id, clientId: pool.id, perms: JSON.stringify({ rewe: 'write' }) })
    const { needed } = await clerk.call('public.businessBooks', { clientId, id, year: 2026, booksId: pool.id })
    expect(needed.map((n: { nr: string; amount: number }) => [n.nr, n.amount])).toEqual([['1771', 0], ['3511', -60_000_00], ['4411', -90_000_00], ['5241', 60_000_00]])
    const link = { clientId, id, booksId: pool.id, settling: '1890', mapping: { '1771': '1410', '3511': '1610', '4411': '8200', '5241': '4240' } }
    await expect(clerk.call('public.linkBusiness', { ...link, booksId: testClient(w.db).id })).rejects.toThrow()
    await clerk.call('public.linkBusiness', { ...link, mapping: { '4411': '8200' } })
    await expect(clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).rejects.toThrow('kein Gegenstück: 1771')
    await clerk.call('public.linkBusiness', link)
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count: 3 })
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count: 0 })
    await order(t, { direction: 'out', date: '2026-07-20', amount: 4_000_00, product: '424', account: '5241', text: 'Chlor' })
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count: 1 })
    const [row] = (await clerk.call('public.activities', { clientId, year: 2026 })).rows
    expect([row.profit, row.books.profit]).toEqual([26_000_00, 26_000_00])

    expect((await w.call('taxes.returns', { clientId: pool.id })).kinds).toEqual(['kst', 'gewst'])
    for (const kind of ['kst', 'gewst']) await w.call('taxes.open', { clientId: pool.id, year: 2026, kind })
    const [kst, gewst] = [kstFigures(w.db, getClient(w.db, pool.id), 2026).result, gewstFigures(w.db, getClient(w.db, pool.id), 2026).result]
    // 26.000 less 5.000 (§ 24 KStG) at 15 %; trade tax (26.000 - 5.000) x 3,5 % x 400 %.
    expect([kst.taxableIncome, kst.corporateTax, gewst.tax]).toEqual([21_000_00, 3_150_00, 2_940_00])
    // The taxonomy is not part of the repository.
    if (!existsSync(join(import.meta.dir, '../../src/data/ebilanz/taxonomy-6.9.json'))) return
    const report = ebilanzOf(w.db, getClient(w.db, pool.id), fiscalYearAt(w.db, pool.id, '2026-06-30')!)
    expect(xml(instanceOf(report))).toContain('genInfo.company.id.entityWithTaxablePurposeBusiness.publicLaw')
  })
  test('Betrieb mit Einnahmenüberschussrechnung (§ 4 Abs. 3 EStG): nur Bezahltes zählt, die Umsatzsteuer geht durch Einnahmen und Ausgaben', async () => {
    const t = await town(w, start)
    const { clientId, clerk, cashA } = t
    const { received, refunded, paid, remitted } = vatAccounts.NW!
    await w.call('public.setUpVat', { clientId, method: 'soll', period: 'month', extension: false, product: '111', received, refunded, paid, remitted })
    await w.call('public.saveProduct', { clientId, nr: '573', name: 'Kiosk' })
    await clerk.call('public.saveVatKey', { clientId, product: '573', year: 2026, basis: 'full', share: null })
    await order(t, { direction: 'in', date: '2026-02-10', amount: 47_600_00, product: '573', account: '4411', vat: 'UST19' } as never)
    await order(t, { direction: 'out', date: '2026-03-10', amount: 11_900_00, product: '573', account: '5241', vat: 'VST19' } as never)
    const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
    // Half of the claim is paid in 2026, the invoice not at all.
    await cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount: 23_800_00, reference: claim.reference })
    const { id } = await clerk.call('public.saveActivity', { clientId, name: 'Kiosk', products: ['573'], accounts: ['4411'], ...flags })
    const kiosk = testClient(w.db, { name: 'Gemeinde Musterau, Kiosk', legalForm: 'bga', profitMethod: 'euer', vatMethod: 'soll', vatPeriod: 'none', street: 'Badweg 1', zip: '59999', city: 'Musterau', fiscalYearStart: '2026-01-01' })
    w.db.insert('clientAccess', { userId: clerk.id, clientId: kiosk.id, perms: JSON.stringify({ rewe: 'write' }) })
    const needed = async () => (await clerk.call('public.businessBooks', { clientId, id, year: 2026, booksId: kiosk.id })).needed.map((n: { nr: string; amount: number }) => [n.nr, n.amount])
    expect(await needed()).toEqual([['3713', -3_800_00], ['4411', -20_000_00]])
    await w.call('vat.prepare', { clientId, period: '2026-02' })
    returnFiled(w.db, getFiling(w.db, clientId, w.db.value<number>('SELECT filingId FROM vatReturns WHERE clientId = ?', [clientId])!), 1)
    // The return of February was due on 10 March: 7.600 € of tax went to the tax office, more than was received.
    expect(await needed()).toEqual([['3713', -3_800_00], ['3714', 7_600_00], ['4411', -20_000_00]])
    await clerk.call('public.linkBusiness', { clientId, id, booksId: kiosk.id, settling: '1890', mapping: { '3713': '1776', '3714': '1780', '4411': '8200' } })
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count: 3 })
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count: 0 })
    // 20.000 + 3.800 received, 7.600 paid to the tax office.
    expect(eur(w.db, kiosk.id, fiscalYearAt(w.db, kiosk.id, '2026-06-30')!).profit).toBe(16_200_00)
    await w.call('taxes.open', { clientId: kiosk.id, year: 2026, kind: 'kst' })
    expect(kstFigures(w.db, getClient(w.db, kiosk.id), 2026).result.taxableIncome).toBe(11_200_00)
    // Its books only repeat what the municipality declares.
    expect(vatOf(w.db, getClient(w.db, clientId), '2026-02').payable).toBe(7_600_00)
  })
  test('die Gemeinde selbst: keine Ertragsteuer, keine E-Bilanz, keine Gebühr für die Gewerbesteuer im Honorarangebot', async () => {
    const { clientId } = await town(w)
    w.db.update('clients', clientId, { tradeTaxRate: 411 })
    const c = getClient(w.db, clientId)
    expect((await w.call('taxes.returns', { clientId })).kinds).toEqual([])
    expect(() => ebilanzOf(w.db, c, fiscalYearAt(w.db, clientId, '2026-06-30')!)).toThrow('nur für ihre Betriebe')
    expect(defaultServices('returns', c).map((s) => s.service)).toEqual([])
    expect(defaultServices('returns', { ...c, legalForm: 'bga' }).map((s) => s.service)).toEqual(['24.1.3', '24.1.5'])
    expect(planDefaults({ ...c, vatExtension: false }, false).returns).toEqual([])
  })
})
