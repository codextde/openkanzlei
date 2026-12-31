import { beforeAll, expect, test } from 'bun:test'
import { managementCosts, type PropertyInput, splitPrice, splitRule } from '../../src/core/assets/priceSplit.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const base: Omit<PropertyInput, 'method' | 'price' | 'contract' | 'built' | 'area' | 'land'> = { share: [1, 1], totalLife: 80, remainingLife: null, comparison: null, income: null, cost: null }
const euro = (n: number) => n * 100
/** The three examples of the guide of the Federal Ministry of Finance (KPA 2, March 2026). */
const flat: PropertyInput = { ...base, method: 'comparison', price: euro(220_000), contract: '2024-06-01', built: 2000, area: 90, land: [{ area: 1200, value: euro(550) }], share: [1, 8], comparison: { perMetre: euro(2450), extras: 0 } }
const house: PropertyInput = { ...base, method: 'income', price: euro(1_100_000), contract: '2025-02-01', built: 1981, area: 800, land: [{ area: 1000, value: euro(380) }], income: { rent: euro(5000), units: 9, condominium: false, business: false, garages: 0, interest: 3.5 } }
const home: PropertyInput = { ...base, method: 'cost', price: euro(550_000), contract: '2025-05-02', built: 2002, area: 140, land: [{ area: 500, value: euro(250) }, { area: 200, value: euro(63) }], cost: { perMetre: euro(835), conversion: 2.3, outdoor: 3, index: 189.1, regional: 1, market: 1.1, extras: 0 } }

test('BMF Arbeitshilfe Kaufpreisaufteilung, Beispiel Vergleichswertverfahren', () => {
  expect(splitPrice(flat)).toMatchObject({ land: euro(82_500), building: euro(138_000), total: euro(220_500), landShare: 37.41, buildingShare: 62.59, landPrice: euro(82_302), buildingPrice: euro(137_698) })
})

test('BMF Arbeitshilfe Kaufpreisaufteilung, Beispiel Ertragswertverfahren', () => {
  const result = splitPrice(house)
  expect(result).toMatchObject({ land: euro(380_000), building: euro(630_406), total: euro(1_010_406), landShare: 37.6, buildingShare: 62.4, landPrice: euro(413_600), buildingPrice: euro(686_400) })
  expect(result.steps.map((s) => s.amount)).toEqual(expect.arrayContaining([euro(60_000), euro(15_631), euro(44_369), euro(13_300), euro(31_069)]))
})

test('BMF Arbeitshilfe Kaufpreisaufteilung, Beispiel Sachwertverfahren', () => {
  const result = splitPrice(home)
  expect(result).toMatchObject({ land: euro(137_600), building: euro(424_324), total: euro(561_924), landShare: 24.48, buildingShare: 75.52, landPrice: euro(134_640), buildingPrice: euro(415_360) })
  expect(result.steps.map((s) => s.amount)).toEqual(expect.arrayContaining([euro(1921), euro(1979), euro(3742), euro(2666), euro(373_240)]))
})

test('BMF Arbeitshilfe, Bewirtschaftungskosten: values by year, three and four percent for business', () => {
  expect(managementCosts({ rent: euro(5000), units: 9, condominium: false, business: false, garages: 2, interest: 3.5 }, 800, 2026)).toBe(euro(9 * 367 + 2 * 48 + 800 * 14.4 + 2 * 108 + 1200))
  expect(managementCosts({ rent: euro(5000), units: 9, condominium: false, business: true, garages: 0, interest: 6 }, 800, 2025)).toBe(euro(1800 + 11_200 + 2400))
})

test('ImmoWertV: at least 30 % of the life is left, a proven one counts as it is', () => {
  expect(splitPrice({ ...house, built: 1920 }).remainingLife).toBe(24)
  expect(splitPrice({ ...house, built: 1920, remainingLife: 15 }).remainingLife).toBe(15)
})

test('land that is worth more than the whole has no split', () => {
  expect(() => splitPrice({ ...flat, share: [1, 1] })).toThrow('Bodenwert')
})

test('§ 6f Abs. 3 EStG: for contracts after 22 December 2026 only an expert who has seen the place can prove another split', () => {
  expect(splitRule('2026-12-22')).toContain('BFH vom 10.10.2000')
  expect(splitRule('2026-12-23')).toContain('§ 6f Abs. 1 EStG')
  expect(splitRule('2026-12-23')).toContain('Besichtigung')
})

test('the split becomes two cards, and the purchase posting is divided with them', async () => {
  const c = testClient(w.db)
  const [entryId] = post(w.db, c.id, [{ date: '2026-02-01', amount: euro(1_100_000), side: 'S', account: '0100', contra: '1200', taxKey: null, text: 'Kauf Musterstraße 1' }])
  const { id } = await w.call('assets.savePriceSplit', { clientId: c.id, name: 'Musterstraße 1', input: { ...house, contract: '2026-01-15' } })
  const [saved] = await w.call('assets.priceSplits', { clientId: c.id })
  expect(saved).toMatchObject({ id, name: 'Musterstraße 1', landId: null })
  const { landId, buildingId } = await w.call('assets.applyPriceSplit', { clientId: c.id, id, acquired: '2026-02-01', landAccount: '0085', buildingAccount: '0100', residential: true, entryId, entryAccount: '0100' })
  const fiscalYearId = fiscalYearAt(w.db, c.id, '2026-02-01')!.id
  const card = (x: number) => w.call('assets.asset', { clientId: c.id, id: x, fiscalYearId })
  const [land, building] = [await card(landId), await card(buildingId)]
  expect(land.asset.cost + building.asset.cost).toBe(euro(1_100_000))
  expect(land.asset).toMatchObject({ type: 'land', account: '0085' })
  expect(building.asset).toMatchObject({ type: 'building', plans: { hgb: { method: { kind: 'building', rate: 200 } } } }) // § 7 Abs. 4 Satz 1 Nr. 2 Buchst. b EStG
  const balance = (account: string) => w.db.value<number>('SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = ?', [c.id, account])
  expect([balance('0085'), balance('0100')]).toEqual([land.asset.cost, building.asset.cost])
  await expect(w.call('assets.applyPriceSplit', { clientId: c.id, id, acquired: '2026-02-01', landAccount: '0085', buildingAccount: '0100', residential: true })).rejects.toThrow('schon')
  await expect(w.call('assets.removePriceSplit', { clientId: testClient(w.db).id, id })).rejects.toThrow('gibt es nicht')
  const pdf = await w.fetch(`assets/${c.id}/split/${id}`)
  expect(pdf.headers.get('content-type')).toBe('application/pdf')
})
