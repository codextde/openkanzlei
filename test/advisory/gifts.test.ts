import { describe, expect, test } from 'bun:test'
import { emptyBusiness, type BusinessInput } from '../../src/core/advisory/businessRelief.ts'
import { emptyTransfer } from '../../src/core/advisory/cases.ts'
import type { Item, Transfer } from '../../src/core/advisory/giftTax.ts'
import { assessScenario } from '../../src/core/advisory/scenario.ts'

// Expected values by hand from the ErbStG.
const euro = (n: number) => n * 100
let n = 0
const item = (kind: Item['kind'], value: number, more: Partial<Item> = {}): Item => ({ id: `i${++n}`, label: '', kind, value: euro(value), debts: 0, ...more })
const firm = (value: number, business: Partial<BusinessInput> = {}) => item('business', value, { business: { ...emptyBusiness, ...business } })
const transfer = (items: Item[], more: Partial<Transfer> = {}): Transfer => ({ ...emptyTransfer(`t${++n}`, '2026-05-01'), giver: 'Eva', receiver: 'Jan', items, ...more })
const all = (...t: Transfer[]) => assessScenario(t).transfers
const one = (items: Item[], more: Partial<Transfer> = {}) => all(transfer(items, more))[0]!
const death = { kind: 'death' as const }

test('§ 13 Abs. 1 Nr. 1: allowances once for each person, not for each item', () => {
  const things = [item('household', 10_000), item('movables', 10_000), item('movables', 5_000)]
  expect(one(things, { relation: 'sibling' }).acquisition).toBe(euro(13_000))
  // Class I: household goods up to 41,000, other things up to 12,000 on their own.
  expect(one(things).acquisition).toBe(euro(3_000))
})

test('§ 10 Abs. 6: general debts are cut when a part of the estate is exempt', () => {
  const home = item('home', 400_000, { home: { area: 150, selfUse: true } })
  // Half of the estate is exempt, so half of the 200,000 counts; the lump sum counts in full.
  expect(one([home, item('money', 400_000)], { ...death, estateDebts: euro(200_000) }).acquisition).toBe(euro(400_000 - 100_000 - 15_000))
})

describe('§§ 13a, 13b, 19a: business property', () => {
  test('sliding deduction once over all businesses', () => {
    // 2,000,000 at 85 % leaves 300,000; 150,000 less half of the 150,000 above gives 75,000.
    expect(one([firm(1_000_000), firm(1_000_000)]).acquisition).toBe(euro(225_000))
    expect(one([firm(1_000_000)]).acquisition).toBe(0)
  })
  test('and once in ten years from the same person', () => {
    const [first, second, late] = all(transfer([firm(1_000_000)], { date: '2026-05-01' }), transfer([firm(1_000_000)], { date: '2028-05-01' }), transfer([firm(1_000_000)], { date: '2036-06-01' }))
    expect([first!.acquisition, second!.acquisition, late!.acquisition]).toEqual([0, euro(150_000), 0])
  })
  test('§ 19a: classes II and III pay as class I', () => {
    // 750,000 less 20,000: class I 19 % of 730,000; class II 25 % of 600,000 and half of the rest (§ 19 Abs. 3).
    const r = one([firm(5_000_000)], { relation: 'nephew' })
    expect([r.taxable, r.tax]).toEqual([euro(730_000), euro(138_700)])
    expect(r.steps.find((s) => s.law === '§ 19a ErbStG')!.amount).toBe(-euro(215_000 - 138_700))
  })
  test('option of 100 % with more than 20 % administrative assets: nothing is exempt (BFH II R 25/20)', () => {
    expect(one([firm(1_000_000, { option: 'full', adminAssets: euro(250_000) })]).acquisition).toBe(euro(1_000_000))
    expect(one([firm(1_000_000, { option: 'full' })]).acquisition).toBe(0)
  })
  test('§ 13a Abs. 6: sold after three of five years, two fifths of the relief are lost', () => {
    expect(one([firm(10_000_000, { soldAfter: 3 })]).acquisition).toBe(euro(1_500_000 + 3_400_000))
    expect(one([firm(10_000_000, { soldAfter: 5 })]).acquisition).toBe(euro(1_500_000))
    // Only the relief of 85 % is lost by the year (Satz 2); the deduction of 150,000 goes as a whole.
    expect(one([firm(1_000_000, { soldAfter: 4 })]).acquisition).toBe(euro(170_000 + 150_000))
  })
})

test('§ 10 Abs. 5 Nr. 3: 10,300 until 2024, 15,000 since, once for each estate; more only when it was spent', () => {
  const money = [item('money', 500_000)]
  expect(one(money, { ...death, date: '2024-12-31' }).acquisition).toBe(euro(489_700))
  expect(one(money, { ...death, date: '2025-01-01' }).acquisition).toBe(euro(485_000))
  expect(all(transfer(money, death), transfer(money, { ...death, receiver: 'Lea' })).map((r) => r.acquisition)).toEqual([euro(492_500), euro(492_500)])
  expect(one(money, { ...death, estateCosts: euro(18_000) }).acquisition).toBe(euro(482_000))
  expect(one(money).acquisition).toBe(euro(500_000))
})

test('§ 5: accrued gains, cut when the estate is partly exempt', () => {
  const money = [item('money', 1_500_000)]
  expect(one(money, { ...death, relation: 'spouse', accruedGains: euro(400_000) }).acquisition).toBe(euro(1_500_000 - 15_000 - 400_000))
  const home = item('home', 500_000, { home: { area: 150, selfUse: true } })
  // 500,000 of 2,000,000 are exempt: three quarters of the claim count.
  expect(one([...money, home], { ...death, relation: 'spouse', accruedGains: euro(400_000) }).acquisition).toBe(euro(1_500_000 - 15_000 - 300_000))
  // The deceased left 4,000,000 in all: seven eighths.
  expect(one([...money, home], { ...death, relation: 'spouse', accruedGains: euro(400_000), finalAssets: euro(4_000_000) }).acquisition).toBe(euro(1_500_000 - 15_000 - 350_000))
})

test('a gift before 2023 counts towards the ten years, with a note on the older law', () => {
  const [old, now] = all(transfer([item('money', 400_000)], { date: '2020-01-10' }), transfer([item('money', 100_000)], { date: '2026-01-10' }))
  expect([old!.tax, now!.tax]).toEqual([0, euro(11_000)])
  expect(old!.notes.join()).toContain('2023')
  expect(now!.notes.join()).not.toContain('2023')
})
