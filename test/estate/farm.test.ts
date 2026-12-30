import { describe, expect, test } from 'bun:test'
import { emptyFarm, type Farm, type FarmUse, livestock, livestockUnits, valueFarm } from '../../src/core/tax/estate/farm.ts'
import { type FarmJoint, type FarmPartner, splitFarm } from '../../src/core/tax/estate/farmJoint.ts'
import { emptyProperty, sampleBuilding } from '../../src/core/tax/estate/property.ts'

// Expected values: ErbStH 2019, H B 163 (3) to (7), 164 (1), 164 (9), 165; the rest from §§ 160 to 169 BewG by hand.
const euro = (n: number) => n * 100
const ha = (n: number) => Math.round(n * 10_000)
const use = (over: Partial<FarmUse>): FarmUse => ({ id: 'u', group: 'agriculture', code: '', age: 1, owned: 0, worked: 0, profit: 0, stock: 0, ...over })
const farm = (over: Partial<Farm>): Farm => ({ ...emptyFarm('f'), region: 'Oberbayern', ...over })
const run = (over: Partial<Farm>, date = '2025-05-01') => valueFarm(farm(over), date, [])

const crops = [{ code: 'D/01', amount: 30 }, { code: 'D/10', amount: 40 }, { code: 'D/26', amount: 30 }, { code: 'D/04', amount: 2.501 }, { code: 'D/03', amount: 2.501 }]
const agriculture = { margins: crops, uses: [use({ owned: ha(50), worked: ha(105.002) })] }
const forest = [use({ group: 'forest', code: 'spruce1', age: 3, owned: ha(3.51), worked: ha(3.51) }), use({ group: 'forest', code: 'pine1', age: 3, owned: ha(3.12), worked: ha(3.12) }), use({ group: 'forest', code: 'oak1', age: 3, owned: ha(4.17), worked: ha(4.17) })]

describe('business part, §§ 162 to 165 BewG', () => {
  test('field crops: standard margins give form and size', () => {
    const r = run({ ...agriculture, debts: euro(57_000) })
    expect(r.margin).toBe(euro(130_835.92))
    expect([r.form, r.size]).toEqual(['field', 2]) // 109.03 EGE
    expect(r.going).toBe(euro(101_370))
    expect(r.minimum).toBe(euro(365_967))
    expect(r.business).toBe(euro(365_967))
  })
  test('forest', () => {
    const r = run({ uses: forest, debts: euro(3500) })
    expect([r.going, r.minimum]).toEqual([euro(15_344), euro(9_372)])
    expect(r.business).toBe(euro(15_344))
  })
  test('wine: negative profit, so the minimum counts', () => {
    const r = run({ uses: [use({ group: 'wine', code: 'bottle', owned: ha(5.625), worked: ha(10) }), use({ group: 'wine', code: 'barrel', owned: ha(2.25), worked: ha(4) }), use({ group: 'wine', code: 'grapes', owned: ha(1.125), worked: ha(2) })] })
    expect([r.going, r.minimum, r.business]).toEqual([euro(-78_155), euro(489_884), euro(489_884)])
  })
  test('gardening with debts', () => {
    const row = (code: string, n: number) => use({ group: 'garden', code, owned: ha(n), worked: ha(n) })
    const r = run({ debts: euro(301_000), uses: [row('vegetables', 1), row('vegetablesGlass', 1), row('flowers', 2), row('flowersGlass', 0.5), row('fruit', 1), row('nursery', 3)] })
    expect([r.going, r.minimum]).toEqual([euro(65_100), euro(180_396)])
  })
  test('special crops', () => {
    expect(run({ uses: [use({ group: 'special', code: 'asparagus', owned: ha(10.105), worked: ha(10.105) })] }).going).toBe(euro(-256_556))
  })
  test('the minimum never falls below 0', () => {
    const r = run({ uses: forest, debts: euro(500_000) })
    expect([r.minimum, r.business]).toEqual([0, euro(15_344)])
  })
  test('land let for 15 years or more counts with the minimum only, H B 164 (9)', () => {
    const r = run({ region: 'Rheinland-Pfalz', leasedOut: true, form: 'field', size: 0, uses: [use({ owned: ha(22.5) }), use({ group: 'wine', code: 'barrel', owned: ha(3) }), use({ group: 'garden', code: 'vegetables', owned: ha(5) }), use({ group: 'garden', code: 'fruit', owned: ha(2.5) })] })
    expect(r.business).toBe(euro(196_128))
  })
  test('poor land 5.40 and waste land 0 euro a hectare, other uses with their own profit', () => {
    // 10 ha x 5.40 x 18.6 = 1,004.40; 2 ha x 400 x 18.6 = 14,880
    const r = run({ uses: [use({ group: 'poor', owned: ha(10) }), use({ group: 'waste', owned: ha(4) }), use({ group: 'other', code: 'Fischzucht', owned: ha(2), profit: euro(400) })] })
    expect(r.going).toBe(euro(15_884))
    // 10 x 5.40 x 18.6 + 2 x 171 x 18.6 = 1,004.40 + 6,361.20
    expect(r.minimum).toBe(euro(7_366))
  })
  test('a proven lower value replaces the business part', () => {
    expect(run({ ...agriculture, lower: euro(300_000) }).business).toBe(euro(300_000))
  })
  test('sale within 15 years: liquidation value, example of H B 166 (2)', () => {
    const r = run({ ...agriculture, debts: euro(154_720), liquidation: { landValue: euro(1_200_000), other: euro(360_800) } })
    expect(r.liquidation).toBe(euro(1_250_000))
  })
  test('form and size need margins or a choice', () => {
    expect(run({ uses: [use({ owned: ha(10), worked: ha(10) })] }).business).toBeNull()
  })
})

describe('form of the farm, R B 163 (3) ErbStR', () => {
  const formOf = (margins: Farm['margins']) => run({ margins, uses: [use({ owned: ha(50), worked: ha(50) })] }).form
  test('by the shares of the branches', () => {
    expect(formOf([{ code: 'J/07', amount: 60 }])).toBe('dairy')
    expect(formOf([{ code: 'J/08', amount: 60 }])).toBe('forage')
    expect(formOf([{ code: 'J/13', amount: 900 }])).toBe('pigs')
    // Oberbayern: 100 ha wheat 59,800; 340 pigs 22,780; 60 suckler cows 15,960: 60.7, 23.1 and 16.2 percent
    expect(formOf([{ code: 'D/01', amount: 100 }, { code: 'J/13', amount: 340 }, { code: 'J/08', amount: 60 }])).toBe('plantMix')
    expect(formOf([{ code: 'J/13', amount: 500 }, { code: 'J/08', amount: 100 }])).toBe('animalMix')
    // wheat 29,900; cows 26,600: both above one third
    expect(formOf([{ code: 'D/01', amount: 50 }, { code: 'J/08', amount: 100 }])).toBe('mixed')
  })
  test('with grazing animals the forage areas do not count again', () => {
    const r = run({ margins: [{ code: 'J/07', amount: 50 }, { code: 'F/01', amount: 40 }], uses: [use({ owned: ha(40), worked: ha(40) })] })
    expect(r.margin).toBe(euro(1270 * 50))
  })
})

describe('homes on the farm, § 167 BewG', () => {
  const home = { ...emptyProperty('h'), kind: 'house' as const, area: 1140, landValue: euro(175), costFactor: 0.8, buildings: [{ ...sampleBuilding('b'), area: 300, year: 2004 }] }
  test('land up to five times the built area, 15 percent less next to the farm, debts off', () => {
    // 2024: land 500 x 175 = 87,500; 835 x 300 x 1.779 = 445,639.5 -> 445,639; 60 / 80 -> 334,229; (87,500 + 334,229) x 0.8 = 337,383.2
    // 15 % = 50,607.45 -> 50,608; 337,383 - 50,608 = 286,775; less 20,000
    const r = valueFarm(farm({ uses: forest, homes: [{ id: 'x', property: 'h', use: 'owner', built: 100, near: true, debts: euro(20_000) }] }), '2024-05-01', [home])
    expect(r.homes[0]!.value).toBe(euro(266_775))
    expect(r.value).toBe(euro(15_344 + 266_775))
  })
  test('a home on its own keeps its value', () => {
    const r = valueFarm(farm({ uses: forest, homes: [{ id: 'x', property: 'h', use: 'staff', built: 100, near: false, debts: 0 }] }), '2024-05-01', [home])
    expect(r.homes[0]!.value).toBe(euro(337_383))
  })
})

test('livestock limit of § 169 BewG', () => {
  // 60 ha: 20 x 10 + 10 x 7 + 20 x 6 + 10 x 3 = 420
  expect(livestock([{ unit: 'Mastschweine', count: 2000 }], 60)).toEqual({ units: 320, limit: 420 })
  // 120 ha: 200 + 70 + 120 + 150 + 20 x 1.5
  expect(livestock([], 120).limit).toBe(570)
})

describe('side business and own result, § 163 Abs. 8 BewG', () => {
  test('average of five years less the wage, times 18.6', () => {
    // (30,000 + 32,000 + 28,000 + 35,000 + 25,000) / 5 = 30,000 less 18,000 = 12,000 x 18.6 = 223,200; stock at its market value for the minimum.
    const side = use({ group: 'side', code: 'Räucherei', results: [30_000, 32_000, 28_000, 35_000, 25_000].map(euro), wage: euro(18_000), stock: euro(40_000) })
    const r = run({ uses: [side] })
    expect([r.going, r.minimum, r.business]).toEqual([euro(223_200), euro(40_000), euro(223_200)])
    expect(run({ uses: [use({ group: 'side', code: 'Brennerei' })] }).missing.join()).toContain('Ergebnisse')
  })
  test('a loss year counts; land for quarrying with its own result instead of 270 euro a hectare', () => {
    // (−2,000 + 6,000) / 2 = 2,000 x 18.6 = 37,200; without years 1 ha x 270 x 18.6 = 5,022
    expect(run({ uses: [use({ group: 'quarry', owned: ha(1), results: [euro(-2_000), euro(6_000), null, null, null] })] }).going).toBe(euro(37_200))
    expect(run({ uses: [use({ group: 'quarry', owned: ha(1) })] }).going).toBe(euro(5_022))
  })
})

describe('shared farm, § 168 Abs. 3 to 6 BewG, examples of H B 168 ErbStH', () => {
  const partner = (id: string, over: Partial<FarmPartner> = {}): FarmPartner => ({ id, name: id, share: 50, goods: 0, debts: 0, area: 0, units: 0, ...over })
  test('land and buildings of V, machines of X, land of the company', () => {
    const j: FarmJoint = { kind: 'company', goods: 0, mine: 'V', given: 100, givenOwn: 100, partners: [partner('V', { goods: euro(20_000) }), partner('X', { goods: euro(180_000), debts: euro(10_000) })] }
    const split = splitFarm(j, { business: euro(142_700), grounds: [{ owner: '', value: euro(46_500) }, { owner: 'V', value: euro(46_500) }], stock: euro(83_700), debts: euro(24_000), homes: [] })
    expect(split.map((p) => p.value)).toEqual([euro(66_120), euro(76_580)])
  })
  test('gift of half the share with the whole tractor', () => {
    const j: FarmJoint = { kind: 'company', goods: euro(650_000), mine: 'B', given: 50, givenOwn: 100, partners: [partner('A', { goods: euro(300_000) }), partner('B', { goods: euro(200_000) })] }
    const [, b] = splitFarm(j, { business: euro(1_000_000), grounds: [{ owner: '', value: euro(750_000) }], stock: euro(250_000), debts: 0, homes: [{ owner: '', value: euro(600_000) }, { owner: '', value: euro(400_000) }] })
    // 187,500 + 35,326 + 43,478 for the business part
    expect(b!.given.business).toBe(26_630_435)
    expect(b!.given.homes).toEqual([euro(150_000), euro(100_000)])
  })
  test('the farm takes over the part that passes', () => {
    const uses = [use({ group: 'forest', code: 'other', owned: ha(10), owner: 'V' }), use({ group: 'forest', code: 'other', owned: ha(10) })]
    const joint: FarmJoint = { kind: 'company', goods: 0, mine: 'V', given: 100, givenOwn: 100, partners: [partner('V'), partner('X')] }
    const r = run({ uses, joint })
    // 20 ha x 11 x 18.6 = 4,092; the land stands 3 to 1 for V.
    expect([r.going, r.value]).toEqual([euro(4_092), euro(3_069)])
    expect(run({ uses, joint: { ...joint, partners: [partner('V')] } }).missing.join()).toContain('zusammen 100 %')
  })
  test('joint livestock: minimum value only, limits of § 13b Abs. 1 EStG', () => {
    const joint: FarmJoint = { kind: 'livestock', goods: 0, mine: 'A', given: 100, givenOwn: 100, partners: [partner('A', { area: ha(30), units: 200 }), partner('B', { area: ha(20), units: 150 })] }
    const animals = [{ unit: livestockUnits.find(([, n]) => n === 1)![0], count: 340 }]
    const r = run({ form: 'pigs', size: 1, uses: [use({ owned: 0, worked: ha(5) })], animals, joint })
    expect(r.business).toBe(r.portions[0]!.value)
    expect(r.portions[0]!.value * 2).toBe(r.minimum)
    // 350 units are handed over, but 55 ha allow 20 x 10 + 10 x 7 + 20 x 6 + 5 x 3 = 405: the units handed over decide.
    expect(r.notes.join()).toContain('erlaubt sind 350')
    expect(run({ form: 'pigs', size: 1, uses: [use({ worked: ha(5) })], animals: [{ ...animals[0]!, count: 410 }], joint }).notes.join()).toContain('350 übertragene Vieheinheiten und 405')
  })
})
