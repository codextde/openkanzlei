import { describe, expect, test } from 'bun:test'
import { areaBase, countedAreas, landParts, locationFactor } from '../../src/core/tax/property/area.ts'
import { assess, newValueNeeded, yearlyTax } from '../../src/core/tax/property/assess.ts'
import { farmValue, livestockLimit } from '../../src/core/tax/property/farm.ts'
import { type Building, emptyBuilding, emptyFacts, type Facts, type Farm } from '../../src/core/tax/property/types.ts'

const building = (change: Partial<Building>): Building => ({ ...emptyBuilding(), ...change })
const facts = (area: number, buildings: Partial<Building>[], change: Partial<Facts> = {}): Facts => ({ ...emptyFacts(buildings.length ? 'single' : 'vacant'), zones: [{ area, price: 0, stage: 'ready', separate: false }], buildings: buildings.map(building), ...change })
const zone = (area: number, price: number) => ({ area, price: price * 100, stage: 'ready' as const, separate: false })

describe('Bayern, BayGrStG', () => {
  // Flyer "Grundsteuerreform in Bayern" (grst.bayern.de): 600 m² × 0,04 + 160 m² × 0,50 × 70 % = 24 + 56 = 80 €, 400 % = 320 €
  test('Art. 3 and 4: house of the official flyer', () => {
    const a = assess('BY', facts(600, [{ living: 160 }]), 2025)
    expect(a).toMatchObject({ value: 10_400, base: 8000 })
    expect(yearlyTax('BY', a.base, 400)).toBe(32_000)
  })
  // Sample notice "Wohnhaus LuF" (grundsteuer.bayern.de): 1.261 m², 120 m² living: 1.200 × 0,04 + 61 × 0,02 = 49,22 € and 60,00 €
  test('Art. 3 Abs. 1 Nr. 1: land above ten times the living area at half', () => {
    const r = areaBase('BY', 'by', facts(1261, [{ living: 120, farmer: true }]), 2025)
    expect([r.landValue, r.buildingValue]).toEqual([4922, 6000])
    // Art. 4 Abs. 2: 60 € × 70 % × 75 % = 31,50 €
    expect(r.base).toBe(4922 + 3150)
  })
  test('Art. 4 Abs. 5: reductions one after the other', () => {
    // 100 m²: 50 € × 70 % × 75 % × 75 % = 19,6875 €, land 100 m² = 4 €, together cut to 23,68 €
    expect(assess('BY', facts(100, [{ living: 100, monument: true, subsidised: true }]), 2025).base).toBe(2368)
    // A monument also lowers useful areas, housing support does not: 50 × 75 % = 37,50 €
    expect(assess('BY', facts(100, [{ useful: 100, monument: true, subsidised: true }]), 2025).base).toBe(4150)
  })
  test('Art. 2 Abs. 2 to 4: garages up to 50 m², sheds up to 30 m², nothing below 30 m²', () => {
    const f = facts(500, [{ living: 100 }], { garageArea: 60, shedArea: 35 })
    expect(countedAreas('by', f).map((r) => [r.living, r.useful])).toEqual([[100, 15]])
    expect(countedAreas('by', facts(500, [{ useful: 29.9 }]))).toEqual([])
    expect(countedAreas('by', facts(500, [{ useful: 30 }]))).toHaveLength(1)
  })
  test('Art. 1 Abs. 1: the tax is cut to the cent', () => {
    expect(yearlyTax('BY', 4995, 333)).toBe(16_633) // 166,3335
    expect(yearlyTax('NW', 4995, 333)).toBe(16_633)
    expect([yearlyTax('BY', 4999, 333), yearlyTax('NW', 4999, 333)]).toEqual([16_646, 16_647]) // 166,4667
  })
})

describe('Hamburg, HmbGrStG', () => {
  // Official examples of the Finanzbehörde Hamburg with the rate of 975 %
  test('§ 4: house in a good and in a normal area, flat', () => {
    const tax = (area: number, normal: boolean) => { const { base } = assess('HH', facts(area, [{ living: 100 }], { normal }), 2025); return [base, yearlyTax('HH', base, 975)] }
    expect(tax(1000, false)).toEqual([7500, 73_125])
    expect(tax(1000, true)).toEqual([6625, 64_593])
    expect(tax(25, true)).toEqual([2725, 26_568])
  })
  // § 4 in the version from 1 January 2025: 87 % for useful areas. 1.000 m² shop: 500 € × 87 % = 435 €, land 200 m² = 8 €
  test('§ 4 Abs. 1: useful areas at 87 %', () => {
    expect(assess('HH', facts(200, [{ useful: 1000 }]), 2026).base).toBe(44_300)
  })
  // Erlass zur Anwendung des HmbGrStG, A H 3, examples 1 to 5
  test('§ 3 Abs. 1: land in the official examples', () => {
    const split = (area: number, living: number, useful: number) => { const p = landParts(area, living, useful, true); return [p.full, p.half, p.rest] }
    expect(split(9000, 200, 0)).toEqual([2000, 7000, 0])
    expect(split(30_000, 100, 300)).toEqual([10_000, 0, 20_000])
    expect(split(30_000, 1000, 0)).toEqual([10_000, 0, 20_000])
    expect(split(30_000, 1500, 0)).toEqual([15_000, 0, 15_000])
    expect(split(20_000, 900, 0)).toEqual([9000, 1000, 10_000])
  })
  test('§ 3 Abs. 1 Nr. 2: degressive amount above 10,000 m²', () => {
    // 800^0,7 = 107,6869 and 400 € for the first 10.000 m²
    expect(landParts(30_000, 0, 0, true).cents / 100).toBeCloseTo(507.6869, 4)
    // 0,40^0,7 = 0,5266 is capped at 0,04 € per m²
    expect(landParts(10_010, 0, 0, true).cents).toBeCloseTo(40_040, 6)
    // sealed land has no reduction
    expect(landParts(30_000, 0, 0, false).cents).toBe(120_000)
  })
})

describe('Hessen, HGrStG', () => {
  const house = (price: number) => facts(500, [{ living: 150 }], { zones: [zone(500, price)], average: 15_000 })
  // Anwendungserlass HGrStG zu § 7 (StAnz. 2022 S. 642): 72 € × 0,75 = 54 €, × 1,00 = 72 €, × 1,42 = 102 €
  test('§ 7: factor and Messbetrag of the official example', () => {
    expect([60, 150, 490].map((p) => assess('HE', house(p), 2025).base)).toEqual([5400, 7200, 10_200])
    expect(assess('HE', house(60), 2025).value).toBeNull()
  })
  test('§ 7 Abs. 2: outside the built area a factor of 0,50', () => {
    expect(assess('HE', { ...house(60), rural: true }, 2025).base).toBe(3600)
  })
  // Anwendungserlass zu § 6: monument and social housing add up, 70 % − 17,5 % − 17,5 % = 35 %; land 75 %
  test('§ 6 Abs. 3 and 4: both reductions', () => {
    // 100 m² land at 4 € × 75 % + 100 m² × 0,50 × 35 % = 3 + 17,50 = 20,50 €, cut to 20 €
    expect(assess('HE', facts(100, [{ living: 100, monument: true, subsidised: true }], { zones: [zone(100, 100)], average: 10_000 }), 2025).base).toBe(2000)
  })
  test('§ 5 Abs. 2 and 5: sheds from 30 m² count as living area, garages never', () => {
    expect(countedAreas('he', facts(300, [{ living: 27 }], { shedArea: 15 }))).toEqual([])
    expect(countedAreas('he', facts(300, [{ living: 120 }], { shedArea: 30, garageArea: 40 }))[0]!.living).toBe(150)
  })
})

describe('Niedersachsen, NGrStG', () => {
  // Presentation "Flächen-Lage-Modell" (mf.niedersachsen.de, 6.7.2021): 500 m² and 120 m² with 0,95 give 19 and 57 €, with 1,15 give 23 and 69 €.
  // The slides show the sum in full euros (58 and 71); § 2 Abs. 2 cuts to the cent: 19 + 39,90 = 58,90 and 23 + 48,30 = 71,30 €
  test('§§ 2 to 6: official example', () => {
    const at = (price: number) => areaBase('NI', 'ni', facts(500, [{ living: 120 }], { zones: [zone(500, price)], average: 10_000 }), 2025)
    const low = at(85) // 0,85^0,3 = 0,9524
    expect([low.factor, low.landValue, low.buildingValue, low.base]).toEqual([95, 1900, 5700, 5890])
    const high = at(160) // 1,6^0,3 = 1,1514
    expect([high.factor, high.landValue, high.buildingValue, high.base]).toEqual([115, 2300, 6900, 7130])
  })
  test('§ 5 Abs. 1: factor cut after two decimals', () => {
    expect([locationFactor(100, 100), locationFactor(300, 150), locationFactor(100, 300)]).toEqual([100, 123, 71])
  })
  test('§ 5 Abs. 2: two zones, weighted and cut to full euros', () => {
    // (300 × 100 + 200 × 151) ÷ 500 = 120,40, cut to 120: (120 ÷ 100)^0,3 = 1,0562
    const f = facts(500, [{ living: 100 }], { zones: [zone(300, 100), zone(200, 151)], average: 10_000 })
    expect(areaBase('NI', 'ni', f, 2025).factor).toBe(105)
  })
})

describe('Baden-Württemberg, LGrStG', () => {
  const land = (change: Partial<Facts> = {}) => ({ ...facts(400, [{}], { zones: [zone(400, 250)], living: true }), ...change })
  // By hand: 400 m² × 250 € = 100.000 € × 0,91 ‰ = 91 €; 350 % = 318,50 €
  test('§§ 38, 40: value, 30 % less for living, tax', () => {
    const a = assess('BW', land(), 2025)
    expect(a).toMatchObject({ value: 10_000_000, base: 9100 })
    expect(yearlyTax('BW', a.base, 350)).toBe(31_850)
    expect(assess('BW', land({ living: false }), 2025).base).toBe(13_000)
  })
  test('§ 40 Abs. 4 to 7: percentages add up', () => {
    // 1,30 ‰ × (100 − 30 − 25 − 10) % = 0,455 ‰
    expect(assess('BW', land({ social: 100, monument: 100 }), 2025).base).toBe(4550)
    expect(assess('BW', land({ company: 100 }), 2025).base).toBe(5850)
  })
  test('§ 38 Abs. 4: expert report only when it differs by more than 30 %', () => {
    expect(assess('BW', land({ proven: 7_000_000 }), 2025).value).toBe(10_000_000)
    expect(assess('BW', land({ proven: 6_999_900 }), 2025).value).toBe(6_990_000)
  })
  test('§ 16 Abs. 1: new value above 15,000 €, no limit in Bavaria', () => {
    const at = (area: number) => assess('BW', land({ zones: [zone(area, 250)] }), 2026)
    expect([newValueNeeded(at(400), at(460)), newValueNeeded(at(400), at(461)), newValueNeeded(at(400), at(339))]).toEqual([false, true, true])
    expect(newValueNeeded(assess('BY', facts(400, [{ living: 100 }]), 2026), assess('BY', facts(400, [{ living: 101 }]), 2026))).toBe(true)
  })
})

describe('Betriebe der Land- und Forstwirtschaft', () => {
  const farm = (change: Partial<Farm>): Farm => ({ rows: [], animals: [], leasedOut: 0, leasedIn: 0, buildings: 0, wind: 0, ...change })
  const row = (use: string, area: number, points = 0, forest: number | null = null) => ({ use, area, yield: points, forest })
  // A 239 AEBewGrSt: 50 ha with 175.000 EMZ, 25 ha with 100.000 EMZ, 1,25 ha Hofstelle, 250 VE: 25.041,67 + 15.515,83 = 40.557,50 €, value 754.300 €
  test('Anlage 31 BewG: surcharges for ponds with fish, by yield and by flow', () => {
    const of = (change: Partial<Farm>) => farmValue(farm(change)).yield
    // 100 Ar × 1,00 €, with 2,00 € or 2,50 € more
    expect([of({ rows: [row('water', 10_000)] }), of({ rows: [row('fish', 10_000)] }), of({ rows: [row('fishHigh', 10_000)] })]).toEqual([100_00, 300_00, 350_00])
    expect([of({ flow: 500 }), of({ flow: 600 })]).toEqual([6_250_00, 9_000_00])
  })
  test('§§ 237 to 239 BewG: farm with many animals', () => {
    const r = farmValue(farm({ rows: [row('land', 500_000, 175_000), row('land', 250_000, 100_000), row('yard', 12_500)], animals: [{ index: 14, count: 250 }] }))
    expect(r).toMatchObject({ yield: 4_055_750, value: 75_430_000, notes: [] })
    // § 14 GrStG: 754.300 € × 0,55 ‰ = 414,865 €
    expect(assess('SH', { ...emptyFacts('farm'), farm: farm({ rows: [row('land', 500_000, 175_000), row('land', 250_000, 100_000), row('yard', 12_500)], animals: [{ index: 14, count: 250 }] }) }, 2025).base).toBe(41_487)
  })
  test('§ 241 Abs. 1 BewG: limit of livestock (A 239: 465 VE for 75 ha)', () => {
    expect([200_000, 300_000, 500_000, 750_000, 1_000_000, 1_100_000].map((m) => livestockLimit(m) / 10_000)).toEqual([200, 270, 390, 465, 540, 555])
    expect(farmValue(farm({ rows: [row('land', 10_000)], animals: [{ index: 14, count: 11 }] })).notes).toHaveLength(1)
  })
  // By hand: forest 12,5 ha in Weserbergland 101,93 € = 1.274,13 €; vines 80 Ar × 11,70 = 936,00 €; wine cellar 100 m² × 1,23 × 12 = 1.476,00 €; wind 5 Ar × 59,58 = 297,90 €; together 3.984,03 € × 18,6 = 74.102,96 €
  test('Anlagen 28, 29, 32 and 33 BewG', () => {
    expect(farmValue(farm({ rows: [row('wood', 125_000, 0, 16), row('vines', 8000)], buildings: 100, wind: 500 }))).toMatchObject({ yield: 398_403, value: 7_410_000 })
  })
})
