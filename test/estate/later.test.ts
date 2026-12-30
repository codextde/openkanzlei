import { describe, expect, test } from 'bun:test'
import { emptyBusiness } from '../../src/core/advisory/businessRelief.ts'
import { assessEstate } from '../../src/core/tax/estate/assess.ts'
import { reviewOf } from '../../src/core/tax/estate/later.ts'
import type { Estate, Later } from '../../src/core/tax/estate/types.ts'
import { asset, debt, estate, euro, later, partly, who } from './kit.ts'

// Expected values: ErbStH 2019, the examples named in the tests; dates moved into the years covered here.
const gift = (over: Partial<Estate>) => estate('gift', '2024-06-01', { acquirers: [who({ id: 'e' })], ...over })
const at = (e: Estate, events: Later[] = []) => assessEstate(e, undefined, events).acquirers[0]!
const workers = (percent: number) => ({ business: { ...emptyBusiness, employees: 20, payroll: euro(1_000_000) }, reached: euro(percent * 10_000) })

describe('business sold or emptied too early, § 13a Abs. 3 and 6 ErbStG', () => {
  test('H E 13a.19 example 1: one of two units sold in the fourth year', () => {
    const e = gift({ assets: [asset('business', 800_000, { id: 'a' }), asset('business', 400_000, { id: 'b' })] })
    expect(at(e).assets).toBe(euro(45_000))
    expect(at(e, [later('sale', '2027-07-01')]).assets).toBe(euro(196_000))
  })
  test('H E 13a.19 example 2: sold in the fourth year and payroll of 220 instead of 400 percent', () => {
    const w = workers(220)
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b', business: w.business })] })
    expect(at(e, [later('sale', '2027-07-01'), later('payroll', '2029-06-01', { amount: w.reached })]).assets).toBe(euro(2_130_000))
  })
  test('H E 13a.19 examples 3 and 4: a part sold in the third year, without and with a payroll of 300 percent', () => {
    const w = workers(300)
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b', business: w.business })] })
    const sold = later('sale', '2026-07-01', { percent: 37.5 })
    expect(at(e, [sold]).assets).toBe(euro(1_327_500))
    expect(at(e, [sold, later('payroll', '2029-06-01', { amount: w.reached })]).assets).toBe(euro(1_412_500))
  })
  test('H E 13a.15: withdrawals 200,000 euro too high', () => {
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b' })] })
    const r = at(e, [later('withdrawal', '2027-07-01', { amount: euro(200_000) })])
    expect([at(e).tax, r.assets, r.tax]).toEqual([euro(22_000), euro(770_000), euro(55_500)])
  })
  test('H E 13a.20: the discount for family companies stays when a part is sold', () => {
    const e = gift({ assets: [asset('shares', 4_000_000, { id: 'b', business: { ...partly(200_000), familyPercent: 10 } })] })
    expect(at(e).assets).toBe(euro(713_000))
    expect(at(e, [later('sale', '2027-07-01', { percent: 40 })]).assets).toBe(euro(1_107_020))
  })
  test('R E 13a.2 (2): the discount ends within twenty years and the limit of 26 million is passed', () => {
    // 27,000,000 less 20 % = 21,600,000 at 85 %; without the discount one full step of 750,000 above the limit: 84 %.
    const e = gift({ assets: [asset('shares', 27_000_000, { id: 'b', business: { ...emptyBusiness, familyPercent: 20 } })] })
    expect(at(e).assets).toBe(euro(3_240_000))
    expect(at(e, [later('family', '2028-07-01')]).assets).toBe(euro(27_000_000 * 0.16))
    expect(at(e, [later('family', '2044-06-02')]).assets).toBe(euro(3_240_000))
  })
  test('H E 19a.3: the sold unit loses the relief of the rate as a whole', () => {
    const e = estate('death', '2024-05-01', { acquirers: [who({ id: 'e', relation: 'other' })], assets: [asset('business', 1_200_000, { id: 'a' }), asset('shares', 400_000, { id: 'b' }), asset('bank', 750_000)] })
    const r = at(e, [later('sale', '2027-06-01')])
    expect([at(e).tax, r.taxable, r.relief19a, r.tax]).toEqual([euro(242_062), euro(960_700), euro(4_809), euro(283_401)])
  })
  test('after five years, with the money put back or for another person nothing happens', () => {
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b' })] })
    for (const l of [later('sale', '2029-06-01'), later('sale', '2027-07-01', { reinvested: true }), later('sale', '2027-07-01', { who: 'x' })]) expect(at(e, [l]).assets).toBe(euro(600_000))
    expect(at(e, [later('sale', '2029-05-31')]).assets).toBe(euro(1_280_000))
  })
  test('full relief: seven years, two of them kept', () => {
    // 4,000,000 x 5/7 are taxable again = 2,857,143
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b', business: { ...emptyBusiness, option: 'full' } })] })
    expect(at(e, [later('sale', '2026-07-01')]).assets).toBe(euro(2_857_142))
  })
  test('more favoured property from the same person passes the limit, § 13a Abs. 1 Satz 3, § 13c Abs. 2', () => {
    // 20,000,000 + 7,500,000 = two full steps above the limit: 83 %
    const e = gift({ assets: [asset('business', 20_000_000, { id: 'b' })] })
    expect(at(e, [later('limit', '2030-01-01', { amount: euro(7_500_000) })]).assets).toBe(euro(3_400_000))
    expect(at(e, [later('limit', '2034-06-02', { amount: euro(7_500_000) })]).assets).toBe(euro(3_000_000))
  })
})

describe('home and heritage, § 13 Abs. 1 Nr. 2, 4b, 4c ErbStG', () => {
  const house = estate('death', '2024-05-01', { acquirers: [who({ id: 'e' })], assets: [asset('land', 600_000, { id: 'b', home: { area: 150, by: ['e'] }, total: 150 })] })
  test('the home is given up within ten years', () => {
    expect(at(house).assets).toBe(0)
    expect(at(house, [later('home', '2030-01-01')]).assets).toBe(euro(600_000))
    expect(at(house, [later('home', '2034-05-02')]).assets).toBe(0)
  })
  test('art is sold within ten years', () => {
    const e = estate('gift', '2024-05-01', { acquirers: [who({ id: 'e' })], assets: [asset('movables', 500_000, { id: 'b', heritage: 60 })] })
    expect(at(e, [later('heritage', '2026-01-01')]).assets - at(e).assets).toBe(euro(300_000))
  })
})

describe('what has to be told and paid', () => {
  test('one month after a sale, six months after the payroll period', () => {
    const w = workers(220)
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b', business: w.business })] })
    const events = [later('sale', '2027-07-01'), later('payroll', '2029-06-01', { amount: w.reached })]
    const r = reviewOf(e, events, { state: 'BY' })
    expect(r.events.map((x) => x.due)).toEqual(['2027-08-02', '2029-12-03'])
    expect(r.people).toEqual([{ id: 'e', before: euro(22_000), after: at(e, events).tax, more: at(e, events).tax - euro(22_000) }])
  })
  test('an event without effect says why', () => {
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b' })] })
    const r = reviewOf(e, [later('sale', '2029-07-01')], { state: 'BY' })
    expect(r.events[0]!.effect).toContain('5 Jahre')
    expect(r.people[0]!.more).toBe(0)
  })
  test('a debt on the asset is cut less when the relief falls', () => {
    const e = gift({ assets: [asset('business', 4_000_000, { id: 'b' })], debts: [debt('assumed', 1_000_000, { asset: 'b' })] })
    expect(at(e).debts).toBe(euro(150_000))
    // 1,280,000 of 4,000,000 are taxed after the sale in the fifth year
    expect(at(e, [later('sale', '2028-07-01')]).debts).toBe(euro(320_000))
  })
})
