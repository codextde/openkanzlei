import { expect, test } from 'bun:test'
import { type Asset, type BookPlan, type RentalHousing, schedule } from '../../src/core/assets/depreciation.ts'

const building = (plan: BookPlan, more: Partial<Asset> = {}) => schedule({ acquired: '2021-07-01', cost: 10_000_000, type: 'building', ...more, books: { tax: plan } }, 'tax')
const amounts = (plan: BookPlan, more: Partial<Asset> = {}) => building(plan, more).years.map((y) => y.depreciation + y.special)
const monument: BookPlan = { method: { kind: 'monument', law: '7i', rate: 200 }, proof: 'Landesdenkmalamt 12.03.2021' }

test('H 7a EStH, Minderung der Anschaffungs- oder Herstellungskosten: § 7i with a subsidy of 40,000 in the third year', () => {
  const { years } = building(monument, { events: [{ type: 'cost', date: '2023-02-10', amount: -4_000_000 }] })
  expect(years[1]!.closing).toBe(8_200_000)
  expect(years.map((y) => y.depreciation)).toEqual([900_000, 900_000, ...Array(6).fill(540_000), 420_000, 420_000, 120_000])
  expect(years.at(-1)!.closing).toBe(0)
})

test('§ 7h Abs. 1 Satz 1 EStG: 9 % for eight years and 7 % for four, whole years also when finished in July', () => {
  expect(amounts({ ...monument, method: { kind: 'monument', law: '7h', rate: 200 } })).toEqual([...Array(8).fill(900_000), ...Array(4).fill(700_000)])
})

test('§ 7h Abs. 1 Satz 5 EStG: what is left after twelve years goes on with the percentage of the building', () => {
  const shares = Object.fromEntries(Array.from({ length: 12 }, (_, n) => [2021 + n, 500]))
  const list = amounts({ ...monument, method: { kind: 'monument', law: '7i', rate: 200, shares } })
  expect(list.slice(0, 12)).toEqual(Array(12).fill(500_000))
  expect(list.slice(12, 14)).toEqual([80_000, 80_000]) // 2 % of 40,000
  expect(list.length).toBe(62)
})

test('§ 7a Abs. 3 EStG: at least the depreciation of § 7 Abs. 4 every year', () => {
  expect(amounts({ ...monument, method: { kind: 'monument', law: '7i', rate: 200, shares: { 2022: 100 } } }).slice(0, 2)).toEqual([100_000, 200_000]) // six months, then the whole year
})

test('H 7i EStH, Veräußerung: the year of the sale counts in full', () => {
  expect(amounts(monument, { disposal: { date: '2023-01-15', kind: 'sale' } })).toEqual([900_000, 900_000, 900_000])
})

test('§ 7h, § 7i EStG: only for buildings, never above the yearly maximum, with a certificate', () => {
  expect(() => building({ ...monument, method: { kind: 'monument', law: '7i', rate: 200, shares: { 2021: 1000 } } })).toThrow('9 %')
  expect(() => building({ ...monument, method: { kind: 'monument', law: '7i', rate: 200, shares: { 2029: 800 } } })).toThrow('7 %')
  expect(() => building(monument, { type: 'movable' })).toThrow('Gebäude')
  expect(() => building({ ...monument, special: { kind: 'rentalHousing', shares: { 2021: 500 } } })).toThrow('§ 7a Abs. 5')
  expect(building({ method: monument.method }).warnings.join()).toContain('Bescheinigung')
})

const flat = (housing: Partial<RentalHousing>, cost = 50_000_000, acquired = '2025-01-10', shares: Record<number, number> = { 2025: 500, 2026: 500, 2027: 500, 2028: 500 }) =>
  building({ method: { kind: 'building', rate: 300 }, special: { kind: 'rentalHousing', shares, housing: { area: 100, application: '2023-03-01', efficient: true, ...housing } } }, { cost, acquired })

test('§ 7b Abs. 3 EStG: 5 % of at most 4,000 euro per square metre, or 2,000 for old applications', () => {
  expect(flat({}).years.slice(0, 5).map((y) => y.special)).toEqual([2_000_000, 2_000_000, 2_000_000, 2_000_000, 0])
  expect(flat({ application: '2021-12-31' }, 30_000_000, '2023-01-10', { 2023: 500 }).years[0]!.special).toBe(1_000_000)
})

test('§ 7b Abs. 2 EStG: cost limit per square metre, days of the application, energy standard', () => {
  expect(() => flat({}, 52_000_001)).toThrow('5.200')
  expect(() => flat({ application: '2021-06-01' }, 30_000_001, '2023-01-10', { 2023: 500 })).toThrow('3.000')
  for (const application of ['2018-08-31', '2022-06-01', '2029-10-01']) expect(() => flat({ application })).toThrow('Bauantrag')
  expect(() => flat({ efficient: false })).toThrow('Effizienzhaus 40')
  expect(flat({ application: '2021-06-01', efficient: false }, 20_000_000, '2023-01-10', { 2023: 500 }).years[0]!.special).toBe(1_000_000)
})

test('§ 52 Abs. 15a EStG: applications up to 2021 count for the last time in 2026', () => {
  expect(flat({ application: '2021-06-01' }, 20_000_000, '2024-01-10', { 2024: 500, 2025: 500, 2026: 500 }).years[2]!.special).toBe(1_000_000)
  expect(() => flat({ application: '2021-06-01' }, 20_000_000, '2024-01-10', { 2024: 500, 2027: 500 })).toThrow('2026')
  // A fiscal year that ends in 2027 comes too late
  const plan: BookPlan = { method: { kind: 'building', rate: 300 }, special: { kind: 'rentalHousing', shares: { 2026: 500 }, housing: { area: 100, application: '2021-06-01', efficient: false } } }
  expect(() => schedule({ acquired: '2024-08-01', cost: 20_000_000, type: 'building', books: { tax: plan } }, 'tax', { fiscalYearStart: 7 })).toThrow('2026')
})

test('§ 7b Abs. 4 Satz 1 Nr. 3 EStG: later cost above the limit within three years undoes everything', () => {
  const plan: BookPlan = { method: { kind: 'building', rate: 300 }, special: { kind: 'rentalHousing', shares: { 2025: 500 }, housing: { area: 100, application: '2023-03-01', efficient: true } } }
  const later = (date: string) => building(plan, { cost: 50_000_000, acquired: '2025-01-10', events: [{ type: 'cost', date, amount: 3_000_000 }] }).warnings.join()
  expect(later('2028-06-01')).toContain('rückgängig')
  expect(later('2029-06-01')).toBe('')
})

test('§ 7 Abs. 5a EStG: begun or bought after 30.09.2023 and before 01.10.2029, 5 % of the book value beside § 7b', () => {
  const declining = (begun?: string): BookPlan => ({ method: { kind: 'buildingDeclining', begun } })
  for (const begun of ['2023-09-30', '2029-10-01']) expect(() => building(declining(begun), { acquired: '2025-01-10' })).toThrow('§ 7 Abs. 5a')
  expect(building(declining(), { acquired: '2025-01-10' }).warnings.join()).toContain('Baubeginn')
  const both = building({ ...declining('2023-10-01'), special: { kind: 'rentalHousing', shares: { 2025: 500, 2026: 500 }, housing: { area: 100, application: '2023-10-01', efficient: true } } }, { cost: 40_000_000, acquired: '2025-01-10' })
  expect(both.warnings).toEqual([])
  expect(both.years.slice(0, 2).map((y) => [y.depreciation, y.special])).toEqual([[2_000_000, 2_000_000], [1_800_000, 2_000_000]])
})
