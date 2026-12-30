import { describe, expect, test } from 'bun:test'
import { assess, yearlyTax } from '../../src/core/tax/property/assess.ts'
import { buildingValue, costRate, effectiveYear, federalValue, grossRent, interest, remainingLife, valueFactor } from '../../src/core/tax/property/federal.ts'
import { discount, federalRate, landSizeFactor, multiplier } from '../../src/core/tax/property/tables.ts'
import { type Building, emptyBuilding, emptyFacts, type Facts, type Kind } from '../../src/core/tax/property/types.ts'

const building = (change: Partial<Building>): Building => ({ ...emptyBuilding(), ...change })
const facts = (kind: Kind, area: number, price: number, change: Partial<Facts> = {}): Facts => ({ ...emptyFacts(kind), zones: [{ area, price: price * 100, stage: 'ready', separate: false }], ...change })
const homes = (...rows: [count: number, area: number][]) => rows.map(([count, area]) => ({ count, area }))
const value = (state: Parameters<typeof federalValue>[0], f: Facts) => federalValue(state, f).value / 100

describe('Ertragswert, official sample notices', () => {
  // Schleswig-Holstein, "Erläuterungen zum Bescheid über den Grundsteuerwert, Ein- und Zweifamilienhaus/Wohneigentum" (schleswig-holstein.de, Musterbescheid EFH):
  // 175 m² × 6,14 € = 1.074,50 €, garage 35 €, gross rent 13.314,00 €, 25 % costs, × 18,42 = 183.932,91 €, land 118.070,40 € × 0,5394 = 63.687,17 €, together 247.620,08 €
  test('§§ 252 to 257 BewG: detached house of 1967, rent level 3 (sample SH)', () => {
    const f = facts('single', 1004, 140, { level: 3, buildings: [building({ year: 1967, garages: 1, homes: homes([0, 0], [0, 0], [1, 175]) })] })
    expect(grossRent('SH', 'single', f.buildings[0]!, 3).yearly).toBe(1_331_400)
    expect(value('SH', f)).toBe(247_600)
  })
  // Bremen, "Muster Grundsteuerwertbescheid mit Anmerkungen" (finanzen.bremen.de): 1980, 120 m², level 4, 1 garage, 365 m² × 150 €: 208.725,88 €
  test('§ 254 BewG: rent level 4 adds 10 %, rounded per square metre (sample HB)', () => {
    const f = facts('single', 365, 150, { level: 4, buildings: [building({ year: 1980, garages: 1, homes: homes([0, 0], [0, 0], [1, 120]) })] })
    expect(grossRent('HB', 'single', f.buildings[0]!, 4).yearly).toBe(1_013_880)
    expect(value('HB', f)).toBe(208_700)
  })
  // Brandenburg, "Erläuterung Grundsteuerwertbescheid Einfamilienhaus" (01/2026): before 1949, 95 m², level 2, 1 garage: gross rent 7.879,20 €, capitalised net 105.660,07 €.
  // The sample takes 0,92 (from 700 m²) for a parcel of 661 m²; Anlage 36 says 0,94 from 650 m²: 661 × 140 × 0,94 × 0,5529 = 48.095,44 €, together 153.755,51 €
  test('§ 253 Abs. 2 BewG: old house keeps 24 years (sample BB)', () => {
    const f = facts('single', 661, 140, { level: 2, buildings: [building({ year: 1930, garages: 1, homes: homes([0, 0], [1, 95], [0, 0]) })] })
    expect(grossRent('BB', 'single', f.buildings[0]!, 2).yearly).toBe(787_920)
    const { groups } = federalValue('BB', f)
    expect(groups.find((g) => g.title === 'Kapitalisierter Reinertrag')!.lines.at(-1)!.value).toBe('105.660,07 €')
    expect(value('BB', f)).toBe(153_700)
  })
  // Nordrhein-Westfalen, "Beispiel Grundsteuermessbescheid" (finanzverwaltung.nrw.de): 386.900 € × 0,31 ‰ = 119,939 €, shown as 119,94 €. The law has no rounding rule;
  // the sample of Brandenburg cuts 47,337 € to 47,33 €, so notices may differ by one cent.
  test('§§ 13, 15 Abs. 1 GrStG: Messbetrag to the cent (sample NW)', () => {
    // 500 m² × 1.031,80 € × 75 % = 386.925 € as minimum value of a small old house
    const f = facts('single', 500, 1031.8, { buildings: [building({ year: 1950, homes: homes([1, 30], [0, 0], [0, 0]) })] })
    expect(assess('NW', f, 2025)).toMatchObject({ value: 38_690_000, base: 11_994 })
  })
})

describe('Ertragswert, single rules', () => {
  // By hand, North Rhine-Westphalia, 1995, level 5 (+20 %): 4 flats 200 m² × 10,68 + 4 flats 320 m² × 8,28 + office 60 m² × 10,68 = 5.426,40 € a month, 65.116,80 € a year.
  // 53 years left, 23 % costs = 14.976,86 €, net 50.139,94 € × 20,07 (4,5 %) = 1.006.308,60 €; land 900 × 400 × 0,0970 = 34.920,00 €; 1.041.228,60 €
  test('§§ 254, 256 Abs. 1 BewG: let house with 8 flats and an office', () => {
    const f = facts('rental', 900, 400, { level: 5, buildings: [building({ year: 1995, useful: 60, homes: homes([4, 200], [4, 320], [0, 0]) })] })
    expect(grossRent('NW', 'rental', f.buildings[0]!, 5).yearly).toBe(6_511_680)
    expect(value('NW', f)).toBe(1_041_200)
    const a = assess('NW', f, 2026)
    expect(a.base).toBe(32_277) // 322,772
    expect(yearlyTax('NW', a.base, 950)).toBe(306_632) // 3.066,315
  })
  // By hand, Rhineland-Palatinate, 2020, 80 m², level 6 (+30 %): 8,62 + 2,59 = 11,21 €, × 80 × 12 = 10.761,60 €; 78 years left, 23 % costs = 2.475,17 €; net 8.286,43 € × 32,40 (2,7 %) = 268.480,33 €;
  // land 1.000 m² × 125/1000 × 2.300 € = 287.500 € × 0,1252 = 35.995,00 €; together 304.475,33 €
  test('§ 249 Abs. 5, § 256 Abs. 3 BewG: flat with a share of 125/1000 of the land', () => {
    const f = facts('flat', 1000, 2300, { numerator: 125, denominator: 1000, level: 6, buildings: [building({ year: 2020, homes: homes([0, 0], [1, 80], [0, 0]) })] })
    expect(value('RP', f)).toBe(304_400)
  })
  test('§ 256 BewG: interest falls 0,1 for each full 100 € (A 256 AEBewGrSt)', () => {
    expect(interest('single', 93_000, 1)).toBe(21)
    expect(interest('single', 170_000, 1)).toBe(15)
    expect(interest('single', 59_999, 1)).toBe(25)
    expect(interest('single', 60_000, 1)).toBe(24)
    expect(interest('flat', 230_000, 1)).toBe(27)
    expect(interest('flat', 300_000, 1)).toBe(20)
    expect([interest('rental', 10_000, 6), interest('rental', 10_000, 7)]).toEqual([40, 45])
  })
  test('§ 253 Abs. 2 BewG: remaining life (A 253.1 AEBewGrSt)', () => {
    expect(remainingLife({ year: 1970, renewed: 2008, demolition: null })).toBe(58)
    expect(remainingLife({ year: 1982, renewed: null, demolition: 2030 })).toBe(8)
    expect(remainingLife({ year: 1992, renewed: null, demolition: null })).toBe(50)
    expect(remainingLife({ year: 1965, renewed: null, demolition: null })).toBe(24)
    expect(remainingLife({ year: 1966, renewed: null, demolition: null })).toBe(24)
    expect(remainingLife({ year: 2024, renewed: null, demolition: null })).toBe(80)
  })
  // As in A 253.2 AEBewGrSt with the rents of North Rhine-Westphalia: 28 years × 21.463,20 € and 63 years × 30.110,40 € give 48,43, rounded 48 years
  test('§ 253 BewG: several buildings, weighted by gross rent', () => {
    const a = building({ name: 'A', year: 1970, homes: homes([4, 220], [0, 0], [0, 0]) })
    const b = building({ name: 'B', year: 2005, homes: homes([0, 0], [4, 340], [0, 0]) })
    expect([a, b].map((x) => [remainingLife(x), grossRent('NW', 'rental', x, 3).yearly])).toEqual([[28, 2_146_320], [63, 3_011_040]])
    const { groups } = federalValue('NW', facts('rental', 1000, 100, { buildings: [a, b] }))
    expect(groups.find((g) => g.title === 'Kapitalisierter Reinertrag')!.lines[2]!.label).toBe('Vervielfältiger bei 4,5 % und 48 Jahren')
  })
  test('Anlage 39 BewG: a Kernsanierung moves the house to a later rent class (A 254 Abs. 4)', () => {
    expect(effectiveYear({ year: 1970, renewed: 2012 }, 80)).toBe(2004)
    // North Rhine-Westphalia, detached house 100 m² and more: 1949–1978 5,82 €, from 2001 6,88 €
    const rent = (renewed: number | null) => grossRent('NW', 'single', building({ year: 1970, renewed, homes: homes([0, 0], [0, 0], [1, 100]) }), 3).yearly
    expect([rent(null), rent(2012)]).toEqual([698_400, 825_600])
  })
  test('Anlage 40 BewG: costs by remaining life', () => {
    expect([80, 60, 59, 40, 39, 20, 19].map((n) => costRate('single', n))).toEqual([18, 18, 21, 21, 25, 25, 27])
    expect([costRate('flat', 78), costRate('rental', 78)]).toEqual([23, 21])
  })
  test('Anlagen 36, 37 and 41 BewG: values of the tables', () => {
    expect([249, 250, 299, 300, 500, 800, 1200, 1999, 2000, 5000].map(landSizeFactor)).toEqual([124, 119, 119, 114, 100, 89, 80, 65, 64, 64])
    expect([multiplier(1, 15), multiplier(24, 25), multiplier(53, 45), multiplier(78, 30), multiplier(0, 25)]).toEqual([99, 1788, 2007, 3001, 0])
    expect([discount(1, 15), discount(50, 25), discount(30, 45), discount(78, 27), discount(0, 25)]).toEqual([9852, 2909, 2670, 1252, 10_000])
  })
  // A 251 AEBewGrSt: 920 m² × 1.200 € × 0,86 × 75 % = 712.080 €
  test('§ 251 BewG: at least 75 % of the land value with Anlage 36', () => {
    const f = facts('single', 920, 1200, { buildings: [building({ year: 1950, homes: homes([1, 30], [0, 0], [0, 0]) })] })
    expect(value('BE', f)).toBe(712_000)
  })
  // A 257.4 Abs. 2 AEBewGrSt: 600 m² with 0,95, the other 600 m² at full value and not discounted
  test('§ 257 Abs. 3 BewG: separate part of the parcel', () => {
    const f = facts('single', 600, 100, { zones: [{ area: 600, price: 10_000, stage: 'ready', separate: false }, { area: 600, price: 10_000, stage: 'ready', separate: true }], buildings: [building({ year: 1992, homes: homes([0, 0], [0, 0], [1, 100]) })] })
    // Saxony-Anhalt, 100 m² × 5,62 × 12 = 6.744,00 € less 21 % = 5.327,76 € × 28,36 = 151.095,27 €; land 57.000 € × 0,2909 = 16.581,30 € and 60.000 €
    expect(value('ST', f)).toBe(227_600)
  })
  test('§ 254 BewG: office in a detached house counts as living area (A 254 Abs. 3)', () => {
    // 90 m² + 20 m² = 110 m² fall into the class of 100 m² and more: 110 × 5,82 × 12
    expect(grossRent('NW', 'single', building({ year: 1960, useful: 20, homes: homes([0, 0], [1, 90], [0, 0]) }), 3).yearly).toBe(768_240)
  })
})

describe('Sachwert', () => {
  // Schleswig-Holstein, Musterbescheid Teileigentum, Geschäftsgrundstück, gemischt genutztes Grundstück: 1912, 221 m² gross, 1.832 m² × 120 €: 259.481,39 €
  test('§§ 258 to 260 BewG: mixed use, building of 1912 (sample SH)', () => {
    const old = building({ year: 1912, type: '1', gross: 221 })
    expect(buildingValue(old).value).toBe(6_847_265)
    expect(value('SH', facts('mixed', 1832, 120, { buildings: [old] }))).toBe(259_400)
  })
  // By hand: office of 2010, 1.200 m² gross: 1.736 × 148,6 % = 2.579,70 €; × 1.200 = 3.095.640 €; 12 of 60 years = 619.128 €; 2.476.512 €
  // + land 1.500 × 350 = 525.000 € = 3.001.512 € above 3 million, value above 300 € per m²: × 0,70 = 2.101.058,40 €
  test('Anlagen 38, 42 and 43 BewG: office just above a limit', () => {
    const f = facts('business', 1500, 350, { buildings: [building({ year: 2010, type: '3', gross: 1200 })] })
    expect(buildingValue(f.buildings[0]!).value).toBe(247_651_200)
    expect(value('NW', f)).toBe(2_101_000)
  })
  test('Anlage 43 BewG: limits belong to the lower step (A 260)', () => {
    expect([valueFactor(50_000_000, 10_000), valueFactor(50_000_001, 10_000), valueFactor(50_000_000, 10_001), valueFactor(50_000_000, 30_001), valueFactor(400_000_000, 10_000)]).toEqual([80, 75, 90, 100, 50])
  })
  test('§ 259 Abs. 4 BewG: Kernsanierung and demolition', () => {
    // A 259.5: 1970, renewed 2008, 50 years: counted as 2003
    expect(effectiveYear({ year: 1970, renewed: 2008 }, 50)).toBe(2003)
    // 1982, to be torn down in 2030: 40 of 48 years, no minimum of 30 %. Garage 500 € × 148,6 % = 743 € × 100 m² = 74.300 €
    expect(buildingValue(building({ year: 1982, demolition: 2030, type: '17', gross: 100 })).value).toBe(1_238_333)
  })
})

describe('Value and rate', () => {
  test('§ 247 BewG: undeveloped land and land before building stage (A 247.3)', () => {
    expect(value('NW', facts('vacant', 777, 123))).toBe(95_500) // 95.571 €
    expect(value('NW', facts('vacant', 1000, 100, { zones: [{ area: 1000, price: 10_000, stage: 'planned', separate: false }] }))).toBe(25_000)
    expect(value('NW', facts('vacant', 1000, 100, { zones: [{ area: 1000, price: 10_000, stage: 'raw', separate: false }] }))).toBe(50_000)
  })
  // A 220 AEBewGrSt: 400.000 € against a market value of 285.000 € is 40,35 % more, against 325.000 € only 23,08 %
  test('§ 220 Abs. 2 BewG: lower market value from 40 %', () => {
    const at = (proven: number) => value('NW', facts('vacant', 1000, 400, { proven: proven * 100 }))
    expect([at(285_000), at(325_000)]).toEqual([285_000, 400_000])
    expect(at(285_714.28)).toBe(285_700)
  })
  test('§ 15 Abs. 1 GrStG and the states with other rates, 2026 and 2027', () => {
    const rates = (state: Parameters<typeof federalRate>[0], year: number) => (['vacant', 'rental', 'business'] as const).map((k) => federalRate(state, k, year).rate)
    expect(rates('NW', 2026)).toEqual([34, 31, 34])
    expect(rates('SN', 2026)).toEqual([36, 36, 72])
    expect(rates('SL', 2026)).toEqual([64, 34, 64])
    expect(rates('BE', 2026)).toEqual([45, 31, 45])
    expect(rates('HB', 2026)).toEqual([75, 31, 75])
    expect(rates('TH', 2026)).toEqual([34, 31, 34])
    expect(rates('TH', 2027)).toEqual([34, 23, 59])
  })
  test('§ 15 Abs. 2 to 5 GrStG: reductions add up to 35 % and count by area (A 15.5, A 15.7)', () => {
    // Vacant land has no reduction; 1.000.000 € would give 310 € for a house. The minimum value of a small house on dear land is used: 1.333.300 € × 75 %
    const f = facts('single', 500, 2000, { buildings: [building({ year: 1950, homes: homes([1, 30], [0, 0], [0, 0]) })] })
    const base = (change: Partial<Facts>) => assess('NW', { ...f, ...change }, 2026).base
    expect(value('NW', f)).toBe(750_000)
    expect(base({})).toBe(23_250) // 232,50
    expect(base({ social: 100, monument: 100 })).toBe(15_113) // × 65 % = 151,125
    expect(base({ social: 100, company: 100 })).toBe(17_438) // only one of both: 174,375
    expect(base({ social: 50 })).toBe(20_344) // × 87,5 % = 203,4375
  })
  test('§ 22 GrStG: part of a municipality', () => {
    const f = facts('vacant', 1000, 100, { split: 60 })
    expect(assess('NW', f, 2026)).toMatchObject({ fullBase: 3400, base: 2040 })
  })
})
