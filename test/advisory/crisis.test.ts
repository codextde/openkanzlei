import { expect, test } from 'bun:test'
import { assessCrisis, crisisLetter, type CrisisInput, emptyCrisis } from '../../src/core/advisory/crisis.ts'

const euro = (n: number) => Math.round(n * 100)
const list = (...amounts: number[]) => amounts.map((n, i) => ({ label: `Posten ${i + 1}`, amount: euro(n) }))
const input = (change: Partial<CrisisInput>): CrisisInput => ({ ...emptyCrisis('2026-12-29'), limited: true, ...change })

test('§ 17 InsO: ten percent of the debts that fall due within three weeks (BGH IX ZR 123/04, II ZR 88/16)', () => {
  // Enough on the day itself.
  expect(assessCrisis(input({ funds: list(50_000), due: list(40_000) })).liquidity).toMatchObject({ state: 'able', gapDay: -euro(10_000) })
  // A gap on the day that closes within three weeks is a delay only.
  expect(assessCrisis(input({ funds: list(20_000), due: list(40_000), soonIn: list(60_000), soonOut: list(30_000) })).liquidity).toMatchObject({ state: 'delay', gapDay: euro(20_000), gap: -euro(10_000) })
  // 100,000 due in all, 91,000 at hand: 9 %.
  expect(assessCrisis(input({ funds: list(31_000), due: list(60_000), soonIn: list(60_000), soonOut: list(40_000) })).liquidity).toMatchObject({ state: 'small', gap: euro(9_000), percent: 9 })
  const broke = assessCrisis(input({ funds: list(20_000), creditFree: euro(10_000), due: list(60_000), soonIn: list(60_000), soonOut: list(40_000) }))
  expect(broke.liquidity).toMatchObject({ state: 'unable', gap: euro(10_000), percent: 10 })
  // § 15a Abs. 1 InsO: three weeks at the latest.
  expect(broke.applyUntil).toBe('2027-01-19')
})
test('§ 18 InsO: the first month without cover in 24 months', () => {
  const months = Array.from({ length: 24 }, (_, n) => ({ in: euro(100_000), out: euro(n < 6 ? 90_000 : 115_000), financing: 0 }))
  const r = assessCrisis(input({ funds: list(20_000), creditFree: euro(5_000), months }))
  // 20 + 6 × 10 = 80 after six months, then 15 less each month: below zero with the credit line in the sixth month after.
  expect(r.months[5]!.closing).toBe(euro(80_000))
  expect(r.threatened).toMatchObject({ month: '2027-12', gap: euro(5_000) })
  expect(r.threatened && r.months.find((m) => m.month === '2027-12')!.closing).toBe(-euro(10_000))
  expect(assessCrisis(input({ funds: list(20_000), months: months.map((m) => ({ ...m, out: euro(100_000) })) })).threatened).toBeNull()
})
test('§ 19 InsO: over-indebted only without a going concern, subordinated loans left out', () => {
  const books = { funds: list(10_000), assets: [{ label: 'Maschinen', book: euro(80_000), liquidation: euro(20_000) }, { label: 'Bank', book: euro(10_000), liquidation: null }], debts: [{ label: 'Bank', amount: euro(50_000), subordinated: false }, { label: 'Gesellschafter', amount: euro(40_000), subordinated: true }] }
  expect(assessCrisis(input({ ...books, goingConcern: 'yes' })).debt).toMatchObject({ state: 'concern' })
  const r = assessCrisis(input({ ...books, goingConcern: 'no' }))
  expect(r.debt).toMatchObject({ state: 'over', assets: euro(30_000), debts: euro(50_000), gap: euro(20_000), unvalued: 1 })
  // Six weeks for over-indebtedness.
  expect(r.applyUntil).toBe('2027-02-09')
  expect(assessCrisis(input({ ...books, goingConcern: 'no', limited: false })).debt.state).toBe('none')
  expect(assessCrisis(input({ ...books, goingConcern: 'open' })).debt.state).toBe('open')
})
test('meeting of the shareholders: half of the capital lost, for the UG a threatened insolvency', () => {
  expect(assessCrisis(input({ capital: euro(25_000), equity: euro(12_400) })).meeting).toBe('§ 49 Abs. 3 GmbHG')
  expect(assessCrisis(input({ capital: euro(25_000), equity: euro(12_500) })).meeting).toBeNull()
  expect(assessCrisis(input({ capital: 0, equity: 0 })).meeting).toBeNull()
  expect(assessCrisis(input({ form: 'ag', capital: euro(50_000), equity: euro(20_000) })).meeting).toBe('§ 92 Abs. 1 AktG')
  const ug = { form: 'ug', capital: euro(1_000), equity: -euro(500) } as const
  expect(assessCrisis(input(ug)).meeting).toBeNull()
  expect(assessCrisis(input({ ...ug, months: [{ in: 0, out: euro(100), financing: 0 }] })).meeting).toBe('§ 5a Abs. 4 GmbHG')
})
test('letter under § 102 StaRUG names the reasons and the duties', () => {
  const i = input({ funds: list(0), due: list(100), months: [{ in: 0, out: euro(100), financing: 0 }], capital: euro(25_000), equity: 0 })
  const text = crisisLetter(i, assessCrisis(i), { salutation: 'Sehr geehrter Herr Brandt', company: 'Tischlerei Brandt GmbH', year: '2026' })
  for (const part of ['Tischlerei Brandt GmbH', '§ 102 StaRUG', '§ 17 InsO', '§ 15a', 'drei Wochen', '§ 15b', '§ 49 Abs. 3 GmbHG', '100,00 €']) expect(text).toContain(part)
  expect(text).not.toContain('§ 19 InsO')
})
