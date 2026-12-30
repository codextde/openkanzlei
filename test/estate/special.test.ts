import { describe, expect, test } from 'bun:test'
import { emptyBusiness } from '../../src/core/advisory/businessRelief.ts'
import { assessEstate } from '../../src/core/tax/estate/assess.ts'
import { complete, type Estate } from '../../src/core/tax/estate/types.ts'
import { asset, debt, estate, euro, later, who } from './kit.ts'

// Expected values: ErbStH 2019 where a test names an example (dates moved into the years covered here), else by hand from the statute.
const one = (e: Estate, events: Parameters<typeof assessEstate>[2] = []) => assessEstate(e, undefined, events).acquirers[0]!
const prior = (over: object) => ({ id: 'p', date: '2020-06-01', label: '', value: 0, allowance: 0, tax: 0, favoured: 0, office: '', ...over })

describe('limited tax liability, § 2 Abs. 1 Nr. 3 ErbStG, § 121 BewG', () => {
  const abroad = (over: Partial<Estate>, date = '2024-06-01') => estate('death', date, { liability: 'limited', acquirers: [who({ id: 'e', relation: 'spouse' })], ...over })
  test('H E 16: the allowance shrinks by the assets that are not taxed here', () => {
    const r = one(abroad({
      acquirers: [who({ id: 'e', relation: 'spouse', prior: [prior({ outside: euro(200_000) })] })],
      assets: [asset('land', 400_000, { place: 'eea' }), asset('land', 800_000, { rented: 100, total: 100 })],
    }))
    expect([r.assets, r.taxable, r.tax]).toEqual([euro(720_000), euro(423_900), euro(63_585)])
  })
  test('only land, farms, businesses and holdings from ten percent count, or what is marked', () => {
    const small = asset('shares', 200_000, { business: { ...emptyBusiness, option: 'none', sharePercent: 9 } })
    const big = asset('shares', 300_000, { business: { ...emptyBusiness, option: 'none', sharePercent: 10 } })
    const r = one(abroad({ assets: [asset('bank', 100_000), asset('rights', 50_000, { inland: true }), small, big, asset('household', 60_000)] }))
    expect(r.pieces.map((p) => p.value)).toEqual([euro(50_000), euro(300_000)])
    expect(r.assets).toBe(euro(350_000))
  })
  test('general debts: a share from 2025, none before; the lump sum stays whole, § 10 Abs. 6', () => {
    const parts = { assets: [asset('land', 1_000_000, { id: 'h' }), asset('bank', 600_000)], debts: [debt('loan', 200_000, { asset: 'h' }), debt('tax', 70_000)] }
    // 800,000 of 1,400,000 net: 40,000 of the 70,000
    expect(one(abroad(parts, '2025-06-01')).debts).toBe(euro(200_000 + 40_000 + 15_000))
    expect(one(abroad(parts, '2024-06-01')).debts).toBe(euro(200_000 + 10_300))
    // proven costs of 28,000 are cut the same way to 16,000
    expect(one(abroad({ ...parts, debts: [...parts.debts, debt('funeral', 28_000)] }, '2025-06-01')).debts).toBe(euro(200_000 + 40_000 + 16_000))
  })
  test('the pension allowance needs administrative assistance, § 17 Abs. 3; no foreign tax is set off', () => {
    const e = abroad({ assets: [asset('land', 1_000_000)], acquirers: [who({ id: 'e', relation: 'spouse', foreignTax: euro(5_000) })] })
    expect(one(e).taxable).toBe(euro(1_000_000 - 10_300 - 500_000))
    expect(one({ ...e, assistance: true }).taxable).toBe(euro(1_000_000 - 10_300 - 500_000 - 256_000))
    expect(one(e).steps.some((s) => s.law === '§ 21 ErbStG')).toBe(false)
  })
})

describe('subsequent heirs, § 6 ErbStG', () => {
  test('H E 14.1 (2): bound assets first, own assets of the prior heir a year later', () => {
    const after = { on: true, relation: 'grandchild' as const, paid: 0, kept: 0 }
    const first = one(estate('gift', '2023-01-15', { acquirers: [who({ id: 'e', relation: 'nephew', after })], assets: [asset('cash', 290_000, { bound: true })] }))
    expect(first.tax).toBe(euro(9_900))
    const second = one(estate('death', '2024-08-01', {
      acquirers: [who({ id: 'e', relation: 'nephew', after, prior: [prior({ date: '2023-01-15', value: euro(290_000), allowance: euro(200_000), tax: euro(9_900), bound: true })] })], assets: [asset('bank', 70_000)],
    }))
    expect([second.taxable, second.tax]).toEqual([euro(149_700), euro(11_940)])
  })
  test('both at once: own allowance only out of what the other leaves, each part at the rate for the whole', () => {
    // son of the first deceased, stepmother is prior heir and leaves 150,000 of her own to a nephew-like class II relation:
    // bound 300,000 below 400,000, 100,000 are left, own allowance 20,000: 130,000 + 0 taxable, 20 % of class II
    const at = (bound: number, own: number) => one(estate('gift', '2025-06-01', { acquirers: [who({ id: 'e', relation: 'nephew', after: { on: true, relation: 'child', paid: 0, kept: 0 } })], assets: [asset('cash', bound, { bound: true }), asset('cash', own)] }))
    expect([at(300_000, 150_000).taxable, at(300_000, 150_000).tax]).toEqual([euro(130_000), euro(26_000)])
    // bound 700,000: 300,000 taxable; own 150,000 without allowance; 450,000 together: 15 % and 25 %
    expect([at(700_000, 150_000).taxable, at(700_000, 150_000).tax]).toEqual([euro(450_000), euro(45_000 + 37_500)])
    expect(at(390_000, 150_000).taxable).toBe(euro(140_000))
  })
  test('without the request everything comes from the prior heir', () => {
    const r = one(estate('gift', '2025-06-01', { acquirers: [who({ id: 'e', relation: 'nephew' })], assets: [asset('cash', 100_000, { bound: true })] }))
    // 80,000 in class II: 11,250 plus half of the 5,000 above the bracket
    expect(r.tax).toBe(euro(13_750))
  })
  test('the prior heir did not die: his tax is set off less the tax on what he really got, § 6 Abs. 3', () => {
    const r = one(estate('death', '2025-06-01', { acquirers: [who({ id: 'e', relation: 'sibling', after: { on: false, relation: 'child', paid: euro(30_000), kept: euro(8_000) } })], assets: [asset('bank', 335_000)] }))
    // 335,000 - 15,000 - 20,000 = 300,000 at 20 % less 22,000
    expect(r.tax).toBe(euro(38_000))
  })
})

describe('family foundations', () => {
  const periodic = (value: number, over: Partial<Estate> = {}) => one(estate('gift', '2025-06-01', { periodic: true, acquirers: [who({ id: 'e' })], assets: [asset('securities', value)], ...over }))
  test('tax every 30 years: double allowance and the rate for half, § 15 Abs. 2 Satz 3', () => {
    // 1,400,000 - 800,000 = 600,000, half 300,000: 11 %; 2,000,000: 1,200,000, half 600,000: 15 %
    expect([periodic(1_400_000).tax, periodic(2_000_000).tax]).toEqual([euro(66_000), euro(180_000)])
    expect(periodic(800_000).tax).toBe(0)
    // half of 610,000 is 305,000: 11 % on 300,000 = 33,000 plus half of the 5,000 above, twice (§ 19 Abs. 3)
    expect(periodic(1_410_000).tax).toBe(euro(71_000))
  })
  test('the reliefs for businesses count, payments to beneficiaries do not, § 13a Abs. 11, § 10 Abs. 7', () => {
    expect(periodic(0, { assets: [asset('business', 10_000_000)] }).taxable).toBe(euro(700_000))
  })
  test('thirty equal yearly amounts with 5.5 percent, § 24', () => {
    // 180,000 / ((1 - 1.055^-30) / 0.055) = 180,000 / 14.533745, paid at the end of each year
    expect(periodic(2_000_000).annuity).toBe(12_384_97)
  })
  test('founding: class of the most distant beneficiary, later endowments class III', () => {
    const at = (over: object) => one(estate('gift', '2025-06-01', { acquirers: [who({ id: 'e', ...over })], assets: [asset('securities', 500_000)] }))
    expect([at({ relation: 'grandchild', foundation: 'family' }).taxable, at({ relation: 'grandchild', foundation: 'family' }).tax]).toEqual([euro(300_000), euro(33_000)])
    expect([at({ relation: 'grandchild', foundation: 'later' }).cls, at({ relation: 'grandchild', foundation: 'later' }).tax]).toEqual([3, euro(144_000)])
  })
  test('dissolution: half of the last tax within two years, a quarter within four, § 26', () => {
    const at = (date: string) => one(estate('gift', '2025-06-01', { acquirers: [who({ id: 'e', dissolved: { date, tax: euro(40_000) } })], assets: [asset('securities', 700_000)] })).tax
    expect([at('2023-06-01'), at('2023-05-31'), at('2021-05-31')]).toEqual([euro(13_000), euro(23_000), euro(33_000)])
  })
})

describe('test of need, § 28a ErbStG', () => {
  const firm = (over: object = {}, own = 2_000_000) => estate('death', '2024-06-01', {
    acquirers: [who({ id: 'e', need: { on: true, own: euro(own) } })],
    assets: [asset('shares', 100_000_000, { id: 'b', business: { ...emptyBusiness, adminAssets: euro(5_000_000), youngAdmin: euro(5_000_000), familyPercent: 5, ...over } }), asset('securities', 25_000_000)], debts: [debt('loan', 3_000_000, { asset: 'b' })],
  })
  test('H E 28a.1 and 28a.2', () => {
    const r = one(firm())
    expect([r.enrichment + euro(10_300), r.taxable, r.tax]).toEqual([euro(117_392_500), euro(116_982_200), euro(35_094_660)])
    expect(r.remission).toEqual({ onBusiness: euro(26_173_598), available: euro(15_919_850), amount: euro(10_253_748) })
  })
  test('more assets within ten years: half of them is available too, Abs. 4 Nr. 3', () => {
    const r = one(firm(), [later('acquired', '2030-01-01', { asset: '', amount: euro(4_000_000) })])
    expect(r.remission!.amount).toBe(euro(8_253_748))
    expect(one(firm(), [later('acquired', '2034-06-02', { asset: '', amount: euro(4_000_000) })]).remission!.amount).toBe(euro(10_253_748))
  })
  test('sold after three of seven years and payroll missed, Abs. 4 Nr. 1 and 2', () => {
    // 3/7 of 10,253,748 stay
    expect(one(firm(), [later('sale', '2027-07-01')]).remission!.amount).toBe(euro(4_394_464))
    // payroll of 350 instead of 700 percent: half
    const w = firm({ employees: 40, payroll: euro(10_000_000) })
    expect(one(w, [later('payroll', '2031-06-01', { amount: euro(35_000_000) })]).remission!.amount).toBe(euro(5_126_874))
  })
  test('not below 26 million', () => {
    const r = one(estate('gift', '2025-06-01', { acquirers: [who({ id: 'e', need: { on: true, own: 0 } })], assets: [asset('business', 20_000_000)] }))
    expect(r.remission).toBeNull()
    expect(r.assets).toBe(euro(3_000_000))
    expect(r.notes.join()).toContain('26 Mio')
  })
})

test('cases saved before these fields existed are completed', () => {
  const old = JSON.parse(JSON.stringify(estate('death', '2025-01-10', { acquirers: [who({ id: 'e' })], assets: [asset('bank', 500_000)] })))
  for (const key of ['liability', 'assistance', 'periodic']) delete old[key]
  for (const key of ['after', 'foundation', 'dissolved', 'need']) delete old.acquirers[0][key]
  for (const key of ['inland', 'bound']) delete old.assets[0][key]
  expect(one(complete(old)).tax).toBe(euro(9_350))
})
