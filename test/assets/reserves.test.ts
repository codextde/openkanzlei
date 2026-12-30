import { expect, test } from 'bun:test'
import { holdingEnd, purchaseWindow, releaseSurcharge, replaceable, reserveAge, reserveEnd, reserveTargets, type ReserveTerms, shareLimit } from '../../src/core/assets/reserves.ts'
import { fiscalCalendar, regularCalendar } from '../../src/core/assets/years.ts'

const calendar = regularCalendar()
const land: ReserveTerms = { kind: 'gain', sold: 'land' }

test('H 6b.2 EStH, Gewinnzuschlag: reserve of 01, released in 04 after 300,000 went to a new asset, costs 18,000', () => {
  const years = reserveAge('2021-02-01', '2024-10-01', calendar)
  expect(years).toBe(3)
  expect(releaseSurcharge('gain', 40_000_000 - 30_000_000, years)).toBe(1_800_000)
})

test('§ 6b Abs. 10 Satz 9 EStG: only the part that is not exempt gets the surcharge', () => {
  expect(releaseSurcharge('shares', 10_000_000, 4)).toBe(1_440_000) // 60 % of 100,000 x 24 %
})

test('R 6.6 EStR knows no surcharge', () => {
  expect(releaseSurcharge('replacement', 10_000_000, 1)).toBe(0)
})

test('H 6.6 Abs. 3 EStH, Mehrentschädigung: 20,000 x 40,000 / 50,000 = 16,000', () => {
  expect(replaceable(2_000_000, 5_000_000, 4_000_000)).toBe(1_600_000)
  expect(replaceable(2_000_000, 5_000_000, 5_500_000)).toBe(2_000_000)
})

test.each([
  ['§ 6b Abs. 3 Satz 2', land, '2030-12-31'],
  ['§ 6b Abs. 3 Satz 3', { ...land, building: true }, '2032-12-31'],
  ['§ 6b Abs. 8 Satz 1 Nr. 1', { ...land, urban: true }, '2033-12-31'],
  ['§ 6b Abs. 8 Satz 1 Nr. 1', { ...land, urban: true, building: true }, '2035-12-31'],
  ['§ 6b Abs. 10 Satz 8', { kind: 'shares', sold: 'shares' }, '2030-12-31'],
  ['R 6.6 Abs. 4 Satz 3', { kind: 'replacement', sold: 'movable' }, '2027-12-31'],
  ['R 6.6 Abs. 4 Satz 5', { kind: 'replacement', sold: 'movable', extended: true }, '2030-12-31'],
  ['R 6.6 Abs. 4 Satz 4', { kind: 'replacement', sold: 'building' }, '2030-12-31'],
  ['R 6.6 Abs. 4 Satz 4', { kind: 'replacement', sold: 'building', building: true }, '2032-12-31'],
  ['R 6.6 Abs. 7 Satz 3', { kind: 'damage', sold: 'movable' }, '2027-12-31'],
] as [string, ReserveTerms, string][])('%s: a reserve of 2026 %o ends on %s', (_, terms, end) => {
  expect(reserveEnd(terms, '2026-05-01', calendar)).toBe(end)
})

test('§ 8b EStDV: a short fiscal year is a full one for the period and the surcharge', () => {
  const short = fiscalCalendar([{ start: '2026-01-01', end: '2026-12-31' }, { start: '2027-01-01', end: '2027-06-30' }, { start: '2027-07-01', end: '2028-06-30' }])
  expect(reserveEnd(land, '2026-05-01', short)).toBe('2030-06-30')
  expect(reserveAge('2026-05-01', '2028-06-30', short)).toBe(2)
})

test('§ 6b Abs. 1 Satz 2 EStG: land goes onto land, growth and buildings, a building only onto buildings', () => {
  expect(reserveTargets(land)).toEqual(['land', 'growth', 'building'])
  expect(reserveTargets({ kind: 'gain', sold: 'building' })).toEqual(['building'])
  expect(reserveTargets({ kind: 'gain', sold: 'vessel' })).toEqual(['vessel'])
})

test('§ 6b Abs. 1, 3, 10 EStG: days of purchase that count', () => {
  expect(purchaseWindow(land, 'building', '2026-05-01', calendar)).toEqual({ from: '2025-01-01', to: '2030-12-31' })
  expect(purchaseWindow({ ...land, building: true }, 'building', '2026-05-01', calendar).to).toBe('2032-12-31')
  expect(purchaseWindow({ ...land, building: true }, 'land', '2026-05-01', calendar).to).toBe('2030-12-31')
  const shares: ReserveTerms = { kind: 'shares', sold: 'shares' }
  expect(purchaseWindow(shares, 'movable', '2026-05-01', calendar)).toEqual({ from: '2026-01-01', to: '2028-12-31' })
  expect(purchaseWindow(shares, 'building', '2026-05-01', calendar)).toEqual({ from: '2026-01-01', to: '2030-12-31' })
})

test('§ 6b Abs. 4 Satz 1 Nr. 2, Abs. 8 EStG: six years in the business, two for redevelopment', () => {
  expect(holdingEnd('2020-03-15')).toBe('2026-03-15')
  expect(holdingEnd('2024-03-15', true)).toBe('2026-03-15')
})

test('§ 52 Abs. 14 Satz 7 EStG: 2 million for fiscal years that start after 10 February 2026', () => {
  expect(shareLimit('2026-01-01')).toBe(50_000_000)
  expect(shareLimit('2026-07-01')).toBe(200_000_000)
  expect(shareLimit('2027-01-01')).toBe(200_000_000)
})
