import { describe, expect, test } from 'bun:test'
import { emptyProperty, type Property, sampleBuilding } from '../../src/core/tax/estate/property.ts'
import { valueFactor } from '../../src/core/tax/estate/land.ts'
import { valueProperty } from '../../src/core/tax/estate/rights.ts'

// Expected values: gleich lautende Erlasse der Länder vom 20.03.2023 (examples of Rz. 17, 38, 44, 64, 75, 85, 97, 103)
// and ErbStH 2019 where named; the rest from the statute by hand.
const euro = (n: number) => n * 100
const property = (over: Partial<Property>): Property => ({ ...emptyProperty('p'), ...over })
const building = (over: Partial<Property['buildings'][number]>) => ({ ...sampleBuilding('b'), ...over })
const rent = (over: Partial<Property['rents'][number]>): Property['rents'][number] => ({ id: 'r', label: '', use: 'home', area: 0, flats: 0, garages: 0, let: true, monthly: 0, usual: 0, code: '6.1', building: '', ...over })
const amount = (p: ReturnType<typeof valueProperty>, label: string) => p.steps.find((s) => s.label.startsWith(label))?.amount

describe('Ertragswert, §§ 184 to 188 BewG', () => {
  const flats = property({
    kind: 'rental', area: 1000, landValue: euro(400), buildings: [building({ code: '4.2', year: 1983 })],
    rents: [rent({ area: 900, flats: 10, garages: 10, monthly: euro(7200), usual: euro(7200) })],
  })
  test('example of Rz. 17', () => {
    const r = valueProperty(flats, '2023-02-01')
    expect(r.method).toBe('income')
    expect(amount(r, 'Bewirtschaftungskosten')).toBe(-euro(18_788))
    expect(amount(r, 'Reinertrag des Grundstücks')).toBe(euro(67_612))
    expect(amount(r, 'Gebäudereinertrag')).toBe(euro(53_612))
    expect(amount(r, 'Gebäudeertragswert')).toBe(euro(1_145_152))
    expect(r.value).toBe(euro(1_545_152))
  })
  test('running costs with a commercial part, example of Rz. 38', () => {
    const r = valueProperty({ ...flats, kind: 'mixed', rents: [
      rent({ id: 'a', area: 800, flats: 10, garages: 10, monthly: euro(5600), usual: euro(5600) }),
      rent({ id: 'b', use: 'business', area: 100, garages: 1, monthly: euro(700), usual: euro(700) }),
    ] }, '2023-02-01')
    expect(amount(r, 'Bewirtschaftungskosten')).toBe(-euro(19_094))
  })
  test('the usual rent counts when the rent is more than 20 percent away or nothing is paid', () => {
    const at = (monthly: number, let_ = true) => amount(valueProperty({ ...flats, rents: [rent({ area: 900, flats: 10, monthly: euro(monthly), usual: euro(1000), let: let_ })] }, '2023-02-01'), 'Rohertrag')
    expect(at(800)).toBe(euro(9_600)) // exactly 20 percent: the real rent stays
    expect(at(799)).toBe(euro(12_000))
    expect(at(1201)).toBe(euro(12_000))
    expect(at(900, false)).toBe(euro(12_000))
  })
  test('at least the value of the land', () => {
    expect(valueProperty({ ...flats, rents: [rent({ area: 900, flats: 10, monthly: euro(100), usual: euro(100) })] }, '2023-02-01').value).toBe(euro(400_000))
  })
  test('four decimals from 2025: 40 years at 3.5 percent is 21.3551', () => {
    // 2025: 230 x 120.2 / 77.1 = 358.57 -> 359; 30 -> 47; 9 -> 14.0; 68 -> 106
    // costs 3,590 + 470 + 12,600 + 1,060 + 1,728 = 19,448; 86,400 - 19,448 - 14,000 = 52,952
    const r = valueProperty({ ...flats, buildings: [building({ code: '4.2', year: 1985 })] }, '2025-06-01')
    expect(amount(r, 'Bewirtschaftungskosten')).toBe(-euro(19_448))
    expect(amount(r, 'Gebäudeertragswert')).toBe(Math.floor(52_952 * 21.3551) * 100)
  })
  test('several buildings: remaining life weighted by rent, H B 185.4', () => {
    const r = valueProperty(property({
      kind: 'commercial', area: 1000, landValue: euro(300),
      buildings: [building({ id: 'x', code: '6.1', year: 2004 }), building({ id: 'y', code: '15.4', year: 2004 })],
      rents: [rent({ id: 'a', use: 'business', area: 1000, monthly: euro(100_000) / 12, usual: euro(100_000) / 12, building: 'x' }), rent({ id: 'b', use: 'business', area: 800, monthly: euro(40_000) / 12, usual: euro(40_000) / 12, building: 'y' })],
    }), '2023-02-01')
    expect(r.steps.find((s) => s.label.startsWith('Gewogene Restnutzungsdauer'))?.text).toBe('35 Jahre')
  })
})

describe('Sachwert, §§ 189 to 191 BewG', () => {
  test('example of Rz. 44 with valuable outside facilities', () => {
    const r = valueProperty(property({
      kind: 'house', area: 700, landValue: euro(200),
      buildings: [building({ id: 'a', code: '1.01', stage: 3, area: 220, year: 2009 }), building({ id: 'b', code: '14.1', stage: 4, area: 23, year: 2011 })],
      outside: [{ id: 't', label: 'Terrasse', price: euro(60), amount: 30, life: 40, year: 2011 }, { id: 's', label: 'Schwimmbecken', price: euro(525), amount: 52, life: 30, year: 2011 }],
    }), '2023-02-01')
    expect(r.method).toBe('cost')
    expect(r.steps.filter((s) => s.label.startsWith('Gebäudesachwert')).map((s) => s.amount)).toEqual([euro(248_546), euro(14_893)])
    expect(amount(r, 'Außenanlagen')).toBe(euro(28_929))
    expect(amount(r, 'Vorläufiger Sachwert')).toBe(euro(432_368))
    expect(r.value).toBe(euro(474_307))
  })
  test('outside facilities up to 10 percent of the buildings are covered already', () => {
    const r = valueProperty(property({ kind: 'house', area: 700, landValue: euro(200), buildings: [building({ code: '1.01', stage: 3, area: 220, year: 2009 })], outside: [{ id: 't', label: 'Terrasse', price: euro(60), amount: 30, life: 40, year: 2011 }] }), '2023-02-01')
    expect(amount(r, 'Vorläufiger Sachwert')).toBe(euro(248_546 + 140_000))
  })
  test('Wertzahl by cross interpolation, example of Rz. 64, and no extrapolation', () => {
    expect(valueFactor('condo', euro(70_000), euro(400))).toBe(1.653)
    expect(valueFactor('house', euro(10_000), euro(10))).toBe(1.4)
    expect(valueFactor('house', euro(900_000), euro(3000))).toBe(1.4)
    expect(valueFactor('commercial', euro(5_000_000), euro(3000))).toBe(0.7)
  })
  test('quality of the parts by weight, Anlage 24 part III', () => {
    // walls 23 % and roof 15 % in stage 4, the rest in stage 3: 835 + 38 % of 170 = 899.60
    const r = valueProperty(property({ kind: 'house', area: 700, landValue: euro(200), buildings: [building({ code: '1.01', stage: 3, stages: { walls: 4, roof: 4 }, area: 100, year: 2023 })] }), '2023-02-01')
    expect(r.steps.find((s) => s.label.startsWith('Regelherstellungskosten'))?.text).toBe('899,60 €/m²')
    expect(amount(r, 'Gebäudesachwert')).toBe(euro(147_534)) // 899.60 x 1.64 x 100
  })
  test('remaining life: at least 30 percent, longer after modernisation, shorter with a duty of removal', () => {
    const life = (over: Partial<Property['buildings'][number]>) => valueProperty(property({ kind: 'house', area: 500, landValue: euro(200), buildings: [building({ code: '1.01', area: 100, ...over })] }), '2024-05-01').steps.find((s) => s.label.startsWith('Restnutzungsdauer'))?.text
    expect(life({ year: 1950 })).toBe('24 Jahre')
    expect(life({ year: 1950, points: 14 })).toBe('45 Jahre') // age 74 -> row 70
    expect(life({ year: 1950, points: 18 })).toBe('57 Jahre')
    expect(life({ year: 1950, points: 12 })).toBe('24 Jahre')
    expect(life({ year: 1990, removalYear: 2030 })).toBe('6 Jahre')
  })
  test('a flat has 1.55 times its living space', () => {
    // 2024: 720 (4.1, stage 2) x 1.55 x 80 x 1.779 = 158,829.12 -> 158,829, 54 / 80 = 0.675 -> 107,209
    const r = valueProperty(property({ kind: 'condo', area: 1200, landValue: euro(300), shareNum: 90, shareDen: 1000, buildings: [building({ code: '4.1', stage: 2, area: 80, living: true, year: 1998 })] }), '2024-03-01')
    expect(r.land).toBe(euro(32_400))
    expect(amount(r, 'Gebäudesachwert')).toBe(euro(107_209))
  })
})

describe('Vergleichswert, § 183 BewG, land, § 179 BewG, and lower value, § 198 BewG', () => {
  test('prices with land and factors for the building alone', () => {
    const base = property({ kind: 'house', area: 500, landValue: euro(200), method: 'comparison' })
    expect(valueProperty({ ...base, comparison: { price: euro(3_100), area: 140, withLand: true, adjust: -5 } }, '2025-03-01').value).toBe(euro(412_300))
    expect(valueProperty({ ...base, comparison: { price: euro(1_800), area: 140, withLand: false, adjust: 0 } }, '2025-03-01').value).toBe(euro(352_000))
  })
  test('undeveloped land with a conversion factor and a building under construction', () => {
    const p = property({ kind: 'undeveloped', area: 812, landValue: 185_50, landFactor: 1.08 })
    expect(valueProperty(p, '2025-03-01').value).toBe(euro(162_676)) // 812 x 185.50 x 1.08 = 162,676.08
    expect(valueProperty({ ...p, construction: euro(90_000) }, '2025-03-01').value).toBe(euro(252_676))
  })
  test('a proven lower value is taken, a higher one is not', () => {
    const p = property({ kind: 'undeveloped', area: 1000, landValue: euro(100) })
    expect(valueProperty({ ...p, lower: { proof: 'report', value: euro(80_000), date: null, burdened: false } }, '2025-03-01').value).toBe(euro(80_000))
    expect(valueProperty({ ...p, lower: { proof: 'report', value: euro(120_000), date: null, burdened: false } }, '2025-03-01').value).toBe(euro(100_000))
    const late = valueProperty({ ...p, lower: { proof: 'price', value: euro(80_000), date: '2026-03-02', burdened: false } }, '2025-03-01')
    expect(late.value).toBe(euro(100_000))
    expect(late.notes.join()).toContain('innerhalb eines Jahres')
  })
  test('what is missing is named instead of a wrong value', () => {
    const r = valueProperty(property({ kind: 'rental', area: 500, landValue: euro(200) }), '2025-03-01')
    expect(r.value).toBeNull()
    expect(r.missing.join()).toContain('Miete')
  })
  test('older dates are refused', () => {
    expect(valueProperty(property({ kind: 'undeveloped', area: 500, landValue: euro(200) }), '2022-12-31').value).toBeNull()
  })
})

describe('Erbbaurecht and building on land of somebody else, §§ 192 to 195 BewG', () => {
  const lease = property({
    kind: 'house', area: 500, landValue: euro(250), right: 'leasehold', buildings: [building({ code: '1.01', stage: 3, area: 230, year: 1964 })],
    lease: { ends: '2063-04-01', forever: false, rent: euro(2800), compensation: 75, removal: false, coefficient: null, factor: null, interest: null },
  })
  const short: Property = { ...lease, buildings: [building({ code: '1.01', stage: 3, area: 230, year: 1934 })], lease: { ...lease.lease, ends: '2033-04-01' } }
  test('leasehold, examples of Rz. 75', () => {
    expect(valueProperty(lease, '2023-04-06').value).toBe(euro(164_201))
    expect(valueProperty(short, '2023-04-06').value).toBe(euro(135_838))
  })
  test('land under a leasehold, examples of Rz. 85', () => {
    expect(valueProperty({ ...lease, right: 'leaseholdLand' }, '2023-04-06').value).toBe(euro(116_956))
    expect(valueProperty({ ...short, right: 'leaseholdLand' }, '2023-04-06').value).toBe(euro(145_236))
  })
  test('building on land of somebody else, examples of Rz. 97 and 103', () => {
    const market = property({
      kind: 'commercial', method: 'cost', area: 1000, landValue: euro(200), right: 'building', buildings: [building({ code: '13.1', stage: 4, area: 775, year: 2015, removalYear: 2049 })],
      lease: { ends: '2049-12-31', forever: false, rent: euro(10_000), compensation: 0, removal: true, coefficient: null, factor: null, interest: null },
    })
    expect(valueProperty(market, '2023-03-15').value).toBe(euro(666_386))
    expect(valueProperty({ ...market, right: 'buildingLand' }, '2023-03-15').value).toBe(euro(173_960))
  })
  test('a right without end has the reciprocal of the interest and no land value for the owner', () => {
    const forever = { ...lease, lease: { ...lease.lease, forever: true, ends: null } }
    // 2,800 / 2.5 % = 112,000
    expect(valueProperty({ ...forever, right: 'leaseholdLand' }, '2023-04-06').value).toBe(euro(112_000))
  })
  test('coefficient of the committee first, never below 0', () => {
    expect(valueProperty({ ...lease, right: 'leaseholdLand', lease: { ...lease.lease, coefficient: 0.9 } }, '2023-04-06').value).toBe(euro(112_500))
    expect(valueProperty({ ...lease, buildings: [], kind: 'undeveloped', lease: { ...lease.lease, rent: euro(30_000) } }, '2023-04-06').value).toBe(0)
  })
})
