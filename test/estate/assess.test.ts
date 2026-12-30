import { describe, expect, test } from 'bun:test'
import { emptyBusiness } from '../../src/core/advisory/businessRelief.ts'
import type { TransferKind } from '../../src/core/advisory/giftTax.ts'
import { assessEstate } from '../../src/core/tax/estate/assess.ts'
import { type Acquirer, type Asset, type AssetKind, type Debt, type DebtKind, emptyAcquirer, emptyAsset, emptyDebt, emptyEstate, type Estate, type Prior } from '../../src/core/tax/estate/types.ts'

// Expected values: ErbStH 2019 (examples named in the tests, dates moved into the years covered here where nothing depends on them),
// gleich lautende Erlasse vom 13.09.2021 (BStBl 2021 I S. 1837) and vom 22.12.2023 (BStBl 2024 I S. 69); the rest from the statute by hand.
const euro = (n: number) => n * 100
let n = 0
const id = () => `x${++n}`
const who = (over: Partial<Acquirer>): Acquirer => ({ ...emptyAcquirer(over.id ?? id()), ...over })
const asset = (kind: AssetKind, value: number, over: Partial<Asset> = {}): Asset => ({ ...emptyAsset(over.id ?? id(), kind), value: euro(value), ...over })
const debt = (kind: DebtKind, value: number, over: Partial<Debt> = {}): Debt => ({ ...emptyDebt(id(), kind), value: euro(value), ...over })
const estate = (kind: TransferKind, date: string, over: Partial<Estate>): Estate => ({ ...emptyEstate(kind, date), ...over })
const prior = (date: string, value: number, allowance: number, tax: number): Prior => ({ id: id(), date, label: '', value: euro(value), allowance: euro(allowance), tax: euro(tax), favoured: 0, office: '' })
/** Business of which a part is young administrative property and so not favoured. */
const partly = (bad: number, option: 'regular' | 'full' = 'regular') => ({ ...emptyBusiness, option, adminAssets: euro(bad), youngAdmin: euro(bad) })
const one = (e: Estate) => assessEstate(e).acquirers[0]!
const heir = (over: Partial<Acquirer>) => [who(over)]

describe('business property and § 19a ErbStG', () => {
  test('H E 19a.2: great-nephew with a business, part of a company and its debt', () => {
    const r = one(estate('death', '2024-05-01', {
      acquirers: heir({ relation: 'other' }), assets: [asset('business', 800_000), asset('shares', 400_000, { id: 'g', business: partly(50_000) }), asset('bank', 750_000)], debts: [debt('loan', 200_000, { asset: 'g' })],
    }))
    expect(r.assets).toBe(euro(833_750))
    expect(r.taxable).toBe(euro(773_300))
    expect(r.relief19a).toBe(euro(3_038))
    expect(r.tax).toBe(euro(228_952))
  })
  test('H E 19a.3', () => {
    const r = one(estate('death', '2024-05-01', { acquirers: heir({ relation: 'other' }), assets: [asset('business', 1_200_000), asset('shares', 400_000), asset('bank', 750_000)] }))
    expect([r.taxable, r.relief19a, r.tax]).toEqual([euro(854_700), euro(14_348), euro(242_062)])
  })
  test('H E 28 (4): part of the tax that can be deferred for a business', () => {
    const r = one(estate('death', '2024-05-01', { acquirers: heir({}), assets: [asset('shares', 1_400_000, { id: 'g', business: partly(100_000) }), asset('bank', 750_000)], debts: [debt('loan', 200_000, { asset: 'g' })] }))
    expect([r.taxable, r.tax, r.deferral.business]).toEqual([euro(483_200), euro(72_480), euro(4_697)])
  })
  test('the option holds for each business on its own, decree of 22.12.2023 Rz. 14', () => {
    const r = one(estate('death', '2025-05-01', { acquirers: heir({}), assets: [asset('business', 500_000), asset('shares', 800_000), asset('shares', 5_000_000, { business: { ...emptyBusiness, sharePercent: 100, option: 'full' } })] }))
    expect(r.assets).toBe(euro(67_500))
  })
  test('option declared but more than 20 percent administrative assets: no relief at all, Rz. 11', () => {
    const r = one(estate('death', '2025-05-01', { acquirers: heir({}), assets: [asset('business', 1_000_000, { business: partly(250_000, 'full') })] }))
    expect(r.assets).toBe(euro(1_000_000))
    expect(r.notes.join()).toContain('II R 25/20')
  })
  test('26 million: one percent less for each full 750,000 euro, earlier acquisitions count, § 13c', () => {
    // 27,500,000: two full steps of 750,000 above the limit, so 83 %; remaining 4,675,000, no deduction
    const at = (value: number, favoured: number) => one(estate('gift', '2025-05-01', { acquirers: heir({ prior: [{ ...prior('2020-01-01', 0, 0, 0), favoured: euro(favoured) }] }), assets: [asset('business', value)] })).assets
    expect(at(27_500_000, 0)).toBe(euro(4_675_000))
    // 10,000,000 now and 17,500,000 five years ago: 83 % as well
    expect(at(10_000_000, 17_500_000)).toBe(euro(1_700_000))
  })
  test('the deduction of 150,000 euro only once in ten years', () => {
    expect(one(estate('gift', '2025-05-01', { acquirers: heir({ deductionUsed: true }), assets: [asset('business', 1_000_000)] })).assets).toBe(euro(150_000))
    expect(one(estate('gift', '2025-05-01', { acquirers: heir({}), assets: [asset('business', 1_000_000)] })).assets).toBe(0)
    // 85 % of 224,807 is rounded up to 191,086; the deduction takes the 33,721 that are left and not a euro of the bank account.
    expect(one(estate('gift', '2025-05-01', { acquirers: heir({}), assets: [asset('business', 224_807), asset('bank', 10_000)] })).assets).toBe(euro(10_000))
  })
})

describe('debts of exempt assets, § 10 Abs. 6 and 6a ErbStG', () => {
  test('decree of 13.09.2021, part 3 example 1', () => {
    const r = assessEstate(estate('death', '2023-06-01', {
      acquirers: [who({ id: 't' }), who({ id: 's', num: 0 })],
      assets: [asset('shares', 1_500_000, { id: 'g' }), asset('business', 500_000), asset('land', 1_500_000, { id: 'l' }), asset('bank', 1_000_000)],
      debts: [debt('loan', 600_000, { asset: 'g' }), debt('loan', 400_000, { asset: 'l' }), debt('other', 20_000), debt('compulsory', 867_000, { receiver: 's' }), debt('funeral', 12_000)],
    }))
    expect(r.acquirers[0]!.debts).toBe(euro(1_051_615))
    expect(r.acquirers[0]!.enrichment).toBe(euro(1_673_385))
    expect(r.acquirers[1]!.enrichment).toBe(euro(867_000))
  })
  test('decree of 13.09.2021, part 3 example 2: mixed gift', () => {
    const r = one(estate('gift', '2023-06-01', {
      acquirers: heir({}), assets: [asset('land', 750_000, { id: 'm', rented: 100, total: 100 }), asset('shares', 4_500_000, { id: 'g', business: partly(500_000) })],
      debts: [debt('assumed', 150_000, { asset: 'm' }), debt('assumed', 200_000, { asset: 'g' }), debt('annuity', 800_000), debt('costs', 3_000)],
    }))
    expect([r.debts, r.enrichment]).toEqual([euro(446_663), euro(1_328_337)])
  })
})

describe('family home and let homes, § 13 Abs. 1 Nr. 4a to 4c, § 13d ErbStG', () => {
  test('H E 13.4 example 1: two children, 200 of 300 m²', () => {
    const r = assessEstate(estate('death', '2024-05-01', {
      acquirers: [who({ id: 'a', den: 2 }), who({ id: 'b', den: 2 })], assets: [asset('land', 450_000, { id: 'h', home: { area: 300, by: ['a', 'b'] }, total: 300 })], debts: [debt('loan', 90_000, { asset: 'h' })],
    }))
    for (const a of r.acquirers) {
      expect(a.assets).toBe(euro(75_000))
      expect(a.debts).toBe(euro(15_000 + 5_150))
    }
  })
  test('H E 13.4 example 2: no limit for the spouse', () => {
    const r = assessEstate(estate('death', '2024-05-01', { acquirers: [who({ id: 'f', relation: 'spouse', den: 2 }), who({ id: 't', den: 2 })], assets: [asset('land', 600_000, { home: { area: 300, by: ['f', 't'] }, total: 300 })] }))
    expect(r.acquirers.map((a) => a.assets)).toEqual([0, euro(100_000)])
  })
  test('H E 13.4 example 3: one heir takes the house for other assets', () => {
    const r = assessEstate(estate('death', '2024-05-01', {
      acquirers: [who({ id: 't', den: 2 }), who({ id: 's', den: 2 })], assets: [asset('land', 800_000, { id: 'h', home: { area: 100, by: ['t'] }, total: 400, takenBy: 't' }), asset('bank', 5_000_000)], debts: [debt('loan', 150_000, { asset: 'h' })],
    }))
    expect(r.acquirers.map((a) => a.enrichment)).toEqual([euro(2_657_350), euro(2_819_850)])
  })
  test('H E 13d: a doctor uses a quarter of the house', () => {
    expect(one(estate('death', '2024-05-01', { acquirers: heir({}), assets: [asset('land', 1_200_000, { rented: 300, total: 400 })] })).assets).toBe(euro(1_110_000))
  })
  test('outside the EEA only from 2025, the home never', () => {
    const at = (date: string, over: Partial<Asset>) => one(estate('death', date, { acquirers: heir({ id: 'k' }), assets: [asset('land', 500_000, { place: 'third', total: 100, ...over })] })).assets
    expect(at('2024-12-31', { rented: 100 })).toBe(euro(500_000))
    expect(at('2025-01-01', { rented: 100 })).toBe(euro(450_000))
    expect(at('2025-01-01', { home: { area: 100, by: ['k'] } })).toBe(euro(500_000))
  })
  test('among the living only the spouse has the home tax-free, wherever he lives', () => {
    const at = (relation: 'spouse' | 'child') => one(estate('gift', '2025-05-01', { acquirers: heir({ id: 'k', relation }), assets: [asset('land', 500_000, { home: { area: 150, by: [] }, total: 150 })] })).assets
    expect([at('spouse'), at('child')]).toEqual([0, euro(500_000)])
  })
})

describe('accrued gains, § 5 Abs. 1 ErbStG, decree of 13.09.2021', () => {
  test('example 1: widow as sole heir', () => {
    const r = one(estate('death', '2023-01-10', {
      acquirers: heir({ id: 'w', relation: 'spouse', gains: { claim: euro(500_000), market: 0, taxValue: 0 }, pensionValue: euro(300_000) }),
      assets: [asset('bank', 900_000), asset('land', 600_000, { id: 'h', home: { area: 150, by: ['w'] }, total: 150 })], debts: [debt('loan', 200_000, { asset: 'h' })],
    }))
    expect(r.gains).toBe(euro(346_154))
    expect(r.taxable).toBe(euro(43_500))
  })
  test('example 2: widow with a legacy, the exemptions of the son do not count', () => {
    const w = [{ who: 'w', num: 1, den: 1 }]
    const r = assessEstate(estate('death', '2023-01-10', {
      acquirers: [who({ id: 'w', relation: 'spouse', num: 0, gains: { claim: euro(580_000), market: 0, taxValue: 0 } }), who({ id: 's' })],
      assets: [asset('bank', 500_000, { to: w, via: 'legacy' }), asset('land', 600_000, { to: w, via: 'legacy', home: { area: 150, by: ['w'] }, total: 150 }), asset('business', 900_000)],
    }))
    expect(r.acquirers[0]!.gains).toBe(euro(406_000))
    expect(r.acquirers[0]!.enrichment - r.acquirers[0]!.gains).toBe(euro(94_000))
  })
  test('market value above the tax value cuts the claim, sentence 5', () => {
    const r = one(estate('death', '2025-01-10', { acquirers: heir({ relation: 'spouse', gains: { claim: euro(400_000), market: euro(2_000_000), taxValue: euro(1_600_000) } }), assets: [asset('bank', 1_600_000)] }))
    expect(r.gains).toBe(euro(320_000))
  })
})

describe('earlier acquisitions, § 14 ErbStG', () => {
  const gift = (relation: Acquirer['relation'], value: number, p: Prior[], date = '2024-06-01') => one(estate('gift', date, { acquirers: heir({ relation, prior: p }), assets: [asset('cash', value)] }))
  test('H E 14.1 (3): partner then, wife now: minimum tax', () => {
    const r = gift('spouse', 800_000, [prior('2018-06-01', 150_000, 20_000, 39_000)])
    expect(r.tax).toBe(euro(33_000))
  })
  test('H E 14.1 (3): nothing is paid back', () => {
    expect(gift('child', 50_000, [prior('2014-10-01', 400_000, 205_000, 21_450)]).tax).toBe(0)
  })
  test('H E 14.1 (4): chain of gifts', () => {
    expect(gift('child', 500_000, [prior('2018-01-02', 300_000, 484, 49_006)], '2028-01-01').tax).toBe(euro(11_000))
  })
  test('H E 14.3 and decree of 13.09.2021 part 5', () => {
    expect(gift('spouse', 550_000, [prior('2021-01-01', 120_000, 20_000, 30_000)]).tax).toBe(euro(3_500))
    expect(gift('nephew', 45_000, [prior('2024-01-15', 30_000, 20_000, 1_500)]).tax).toBe(euro(6_750))
    expect(gift('nephew', 45_000, [prior('2024-01-15', 70_000, 20_000, 7_500)]).tax).toBe(euro(11_500))
  })
  test('ten years are counted back from the day of the last acquisition', () => {
    expect(gift('child', 400_000, [prior('2014-06-02', 100_000, 100_000, 0)]).prior).toBe(euro(100_000))
    expect(gift('child', 400_000, [prior('2014-06-01', 100_000, 100_000, 0)]).prior).toBe(0)
  })
  test('H E 14.2 (3): with relief under § 19a', () => {
    expect(gift('nephew', 500_000, [prior('2016-01-01', 45_000, 20_000, 3_750)]).tax).toBe(euro(127_500))
    const r = one(estate('gift', '2024-06-01', { acquirers: heir({ relation: 'nephew', prior: [prior('2016-01-01', 500_000, 20_000, 120_000)] }), assets: [asset('business', 1_200_000, { business: partly(100_000) })] }))
    expect(r.assets).toBe(euro(122_500))
    expect(r.tax).toBe(euro(29_045))
    const third = one(estate('death', '2024-06-01', { acquirers: heir({ relation: 'other', prior: [prior('2014-11-01', 1_250_000, 5_200, 435_680)] }), assets: [asset('business', 2_000_000), asset('bank', 900_000)] }))
    expect(third.tax).toBe(euro(304_326))
  })
})

describe('same assets taxed twice, § 27 ErbStG', () => {
  const widow = (papers: number, owed: number) => one(estate('death', '2024-08-01', {
    acquirers: heir({ relation: 'spouse', repeat: { date: '2021-02-02', then: euro(900_000), now: euro(papers - owed), tax: euro(133_000) } }),
    assets: [asset('securities', papers, { id: 'p' }), asset('land', 1_200_000, { id: 'l' })], debts: [debt('loan', owed, { asset: 'p' }), debt('loan', 500_000, { asset: 'l' })],
  }))
  test('examples 1 to 3 of H E 27', () => {
    expect([widow(1_000_000, 100_000).relief27, widow(1_000_000, 100_000).tax]).toEqual([euro(31_186), euro(127_217)])
    expect([widow(1_500_000, 50_000).relief27, widow(1_500_000, 50_000).tax]).toEqual([euro(38_528), euro(224_375)])
    expect(widow(800_000, 50_000).relief27).toBe(euro(23_520))
  })
  test('only by death, class I and within ten years', () => {
    const base = { then: euro(900_000), now: euro(900_000), tax: euro(133_000) }
    const at = (kind: TransferKind, relation: Acquirer['relation'], date: string) => one(estate(kind, '2024-08-01', { acquirers: heir({ relation, repeat: { ...base, date } }), assets: [asset('bank', 2_000_000)] })).relief27
    expect(at('gift', 'child', '2021-02-02')).toBe(0)
    expect(at('death', 'sibling', '2021-02-02')).toBe(0)
    expect(at('death', 'child', '2014-07-31')).toBe(0)
    expect(at('death', 'child', '2014-08-01')).toBeGreaterThan(0)
  })
})

describe('allowances, lump sums and rounding', () => {
  test('household and movables: 41,000 and 12,000 in class I, 12,000 together in the others', () => {
    const at = (relation: Acquirer['relation']) => one(estate('gift', '2025-05-01', { acquirers: heir({ relation }), assets: [asset('household', 30_000), asset('household', 20_000), asset('movables', 10_000), asset('metals', 5_000)] })).assets
    expect(at('child')).toBe(euro(9_000 + 5_000))
    expect(at('nephew')).toBe(euro(48_000 + 5_000))
  })
  test('lump sum for the funeral: 10,300 euro until 2024, 15,000 from 2025, higher cost with grave care times 9.3', () => {
    const at = (date: string, debts: Debt[] = []) => one(estate('death', date, { acquirers: heir({}), assets: [asset('bank', 500_000)], debts })).debts
    expect([at('2024-12-31'), at('2025-01-01')]).toEqual([euro(10_300), euro(15_000)])
    // 9,000 + 4,000 + 600 x 9.3 - 1,000 = 17,580
    expect(at('2025-01-01', [debt('funeral', 9_000), debt('grave', 4_000), debt('graveCare', 600), debt('reimbursed', 1_000)])).toBe(euro(17_580))
    expect(at('2025-01-01', [debt('funeral', 9_000)])).toBe(euro(15_000))
  })
  test('H E 10.9: a legatee pays the gravestone, the heir keeps the rest of the lump sum', () => {
    const r = assessEstate(estate('death', '2024-05-01', { acquirers: [who({ id: 'e' }), who({ id: 'v', num: 0 })], assets: [asset('bank', 100_000)], debts: [debt('grave', 3_300, { to: [{ who: 'v', num: 1, den: 1 }] }), debt('legacy', 30_000, { receiver: 'v' })] }))
    expect(r.acquirers.map((a) => a.debts)).toEqual([euro(37_000), euro(3_300)])
  })
  test('H E 10.5: the giver pays the tax', () => {
    const r = one(estate('gift', '2024-05-01', { acquirers: heir({ relation: 'other', taxPaidByGiver: true }), assets: [asset('securities', 205_736)] }))
    expect([r.enrichment, r.tax]).toEqual([euro(261_446), euro(72_420)])
  })
  test('hardship rule § 19 Abs. 3 and no tax up to 50 euro, § 22', () => {
    const at = (value: number) => one(estate('gift', '2025-05-01', { acquirers: heir({}), assets: [asset('cash', value)] })).tax
    // Limit of H E 19 for class I: 82,600. 5,250 + half of 7,600 = 9,050; at 82,700 the 11 % are lower.
    expect([at(480_000), at(482_600), at(482_700)]).toEqual([euro(7_750), euro(9_050), euro(9_097)])
    expect([at(400_700), at(400_800)]).toEqual([0, euro(56)])
  })
  test('care allowance up to 20,000 euro', () => {
    const at = (care: number) => one(estate('death', '2025-05-01', { acquirers: heir({ relation: 'other', care: euro(care) }), assets: [asset('bank', 100_000)] })).enrichment
    expect([at(12_000), at(50_000)]).toEqual([euro(73_000), euro(65_000)])
  })
  test('a usufruct kept by the giver is a debt of the asset, at most an 18.6th a year', () => {
    // man of 65 in 2025: factor 11.362; 30,000 a year is above 372,000 / 18.6 = 20,000
    const right = { yearly: euro(30_000), until: 'life' as const, birthDate: '1960-01-01', sex: 'm' as const }
    const r = one(estate('gift', '2025-05-01', { acquirers: heir({}), assets: [asset('land', 372_000, { id: 'h' })], debts: [debt('usufruct', 0, { asset: 'h', right })] }))
    expect(r.debts).toBe(euro(227_240))
    // A payment is no use of the house: 30,000 x 11.362 without the limit.
    expect(one(estate('gift', '2025-05-01', { acquirers: heir({}), assets: [asset('land', 372_000, { id: 'h' })], debts: [debt('annuity', 0, { asset: 'h', right })] })).debts).toBe(euro(340_860))
  })
  test('shares of heirs and of the giver', () => {
    const r = assessEstate(estate('death', '2025-05-01', { acquirers: [who({ num: 3, den: 4 }), who({ num: 1, den: 4 })], assets: [asset('land', 800_000, { num: 1, den: 2 })] }))
    expect(r.acquirers.map((a) => a.assets)).toEqual([euro(300_000), euro(100_000)])
    expect(assessEstate(estate('death', '2025-05-01', { acquirers: [who({ num: 1, den: 2 })], assets: [] })).missing.join()).toContain('Erbteile')
  })
})
