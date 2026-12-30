import { describe, expect, test } from 'bun:test'
import { measure, type Move, move, type Stake, type Worth } from '../../src/core/costing/stake.ts'

const euro = (n: number) => Math.round(n * 100)
const at = (equity: number, currency = 0): Worth => ({ equity: euro(equity), currency: euro(currency) })
const step = (day: string, share: number, method: Move['method'], price: number, more: Partial<Move> = {}): Move => ({ day, share, method, price: euro(price), reserves: 0, reserveYears: 10, goodwillYears: 10, ...more })
const first = (m: Move, w: Worth) => move(null, m, w, 30, 'purchase').stake!
const value = (s: Stake | null, w: Worth, day: string) => measure(s, w, day, 30)

describe('from at equity to a subsidiary and back (§§ 301, 307, 312 HGB, DRS 23, DRS 26)', () => {
  // 30 % for 100.000 of an equity of 200.000: goodwill 40.000 over five years.
  const a = first(step('2025-01-01', 30, 'equity', 100_000, { goodwillYears: 5 }), at(200_000))
  // 40 % more for 160.000 when the equity is 250.000 and hidden reserves of 100.000 are found.
  const control = move(a, step('2026-01-01', 70, 'full', 160_000, { reserves: euro(100_000) }), at(250_000), 30, 'purchase')

  test('control gained: the old share counts with its value at equity, everything is valued on that day', () => {
    // 100.000 + 30 % of 50.000 − 8.000.
    expect(control.was.value).toBe(euro(107_000))
    // 267.000 for 70 % of 250.000 + 100.000 − 30.000 tax: goodwill 43.000, others 96.000, no result.
    expect(control.is).toMatchObject({ goodwill: euro(43_000), reserves: euro(100_000), tax: euro(30_000), minority: euro(96_000), value: euro(267_000) })
    expect([control.gain, control.stake!.cost, control.stake!.basis]).toEqual([0, euro(260_000), '2026-01-01'])
    // A result of 40.000 later: 267.000 + 70 % of (40.000 − 7.000) − 4.300.
    expect(value(control.stake, at(290_000), '2026-12-31')).toMatchObject({ goodwill: euro(38_700), reserves: euro(90_000), tax: euro(27_000), minority: euro(105_900), value: euro(285_800) })
  })

  test('control lost by selling half: the result compares the price with the group value, the rest goes on at equity', () => {
    const out = move(control.stake, step('2027-07-01', 35, 'equity', 160_000), at(310_000), 30, 'purchase')
    // 70 % of (310.000 + 59.500) + 36.550 = 295.200; half of it was sold.
    expect([out.was.value, out.gain, out.is.value]).toEqual([euro(295_200), euro(12_400), euro(147_600)])
    // The parent paid 260.000 and shows 160.000 − 130.000.
    expect([out.costSold, out.stake!.cost]).toEqual([euro(130_000), euro(130_000)])
    // Half a year with 20.000: + 7.000 − 1.225 reserves − 1.075 goodwill. The old terms run on.
    expect(value(out.stake, at(330_000), '2027-12-31').value).toBe(euro(152_300))
  })

  test('the whole holding sold: assets, debts and the others leave in full', () => {
    const out = move(control.stake, step('2027-07-01', 0, 'full', 300_000), at(310_000), 30, 'purchase')
    expect([out.stake, out.gain, out.costSold]).toEqual([null, euro(4_800), euro(260_000)])
    expect(out.is).toMatchObject({ value: 0, minority: 0, goodwill: 0 })
  })

  test('what is left without influence goes on at its value in the group', () => {
    const out = move(control.stake, step('2027-07-01', 7, 'cost', 270_000), at(310_000), 30, 'purchase')
    // A tenth of 295.200 stays; 270.000 − 265.680.
    expect([out.gain, out.is.value, out.stake!.cost]).toEqual([euro(4_320), euro(29_520), euro(26_000)])
  })
})

describe('shares bought from and sold to others while control stays (DRS 23.171 to .177)', () => {
  // 80 % for 200.000; equity 180.000, hidden reserves 20.000: goodwill 44.800.
  const a = first(step('2025-01-01', 80, 'full', 200_000, { reserves: euro(20_000) }), at(180_000))
  const w = at(210_000)
  test('before: 210.000 + 12.600 reserves, a fifth belongs to others', () => {
    expect(value(a, w, '2025-12-31')).toMatchObject({ goodwill: euro(40_320), reserves: euro(18_000), tax: euro(5_400), minority: euro(44_520), value: euro(218_400) })
  })
  test('ten points more as a purchase: goodwill of its own', () => {
    const more = move(a, step('2026-01-01', 90, 'full', 30_000), w, 30, 'purchase')
    expect([more.gain, more.equity, more.is.minority, more.is.goodwill, more.is.value]).toEqual([0, 0, euro(22_260), euro(48_060), euro(248_400)])
    // New reserves of 50.000 in the company count with the tenth that was bought: 5.000 less 1.500 tax.
    const found = move(a, step('2026-01-01', 90, 'full', 30_000, { reserves: euro(50_000) }), w, 30, 'purchase')
    expect(found.is).toMatchObject({ reserves: euro(23_000), tax: euro(6_900), minority: euro(22_260), goodwill: euro(44_560) })
    // The two purchases are written off each over its own time: 40.320 − 4.480 and 7.740 − 774.
    expect(value(more.stake, w, '2026-12-31').goodwill).toBe(euro(42_806))
  })
  test('ten points more among owners: the difference goes to the equity', () => {
    const more = move(a, step('2026-01-01', 90, 'full', 30_000), w, 30, 'capital')
    expect([more.gain, more.equity, more.is.minority, more.is.goodwill]).toEqual([0, euro(-7_740), euro(22_260), euro(40_320)])
  })
  test('twenty points less as a sale: result, and a quarter of the goodwill now belongs to others', () => {
    const less = move(a, step('2026-01-01', 60, 'full', 70_000), w, 30, 'purchase')
    // 218.400 · 20/80 = 54.600; others 40 % of 222.600 + 10.080.
    expect([less.gain, less.is.minority, less.is.goodwill, less.is.value]).toEqual([euro(15_400), euro(99_120), euro(40_320), euro(163_800)])
    // Bought back: the part of the goodwill comes home, only the difference is new.
    const back = move(less.stake, step('2026-01-01', 80, 'full', 60_000), w, 30, 'purchase')
    expect([back.is.minority, back.is.goodwill, back.is.value]).toEqual([euro(49_560), euro(50_760), euro(223_800)])
  })
  test('twenty points less among owners: no result, the goodwill stays', () => {
    const less = move(a, step('2026-01-01', 60, 'full', 70_000), w, 30, 'capital')
    expect([less.gain, less.equity, less.is.minority]).toEqual([0, euro(25_480), euro(89_040)])
  })
})

describe('joint ventures, associates and holdings at cost', () => {
  const half = first(step('2025-01-01', 50, 'proportional', 60_000), at(100_000))
  test('§ 310, § 301: from the half to the whole', () => {
    // 50 % of 116.000 + 9.000 goodwill = 67.000; with 70.000 more against 116.000.
    const all = move(half, step('2026-01-01', 100, 'full', 70_000), at(116_000), 30, 'purchase')
    expect([all.was.value, all.is.goodwill, all.is.minority, all.is.value, all.gain]).toEqual([euro(67_000), euro(21_000), 0, euro(137_000), 0])
  })
  test('DRS 26: more shares at equity stand beside the first ones, fewer give a result', () => {
    const a = first(step('2025-01-01', 20, 'equity', 50_000), at(200_000))
    const more = move(a, step('2026-01-01', 30, 'equity', 30_000), at(240_000), 30, 'purchase')
    // 50.000 + 8.000 − 1.000; the new tenth: 24.000 and goodwill 6.000.
    expect([more.was.value, more.is.value, more.is.goodwill]).toEqual([euro(57_000), euro(87_000), euro(15_000)])
    const less = move(more.stake, step('2026-07-01', 20, 'equity', 40_000), at(240_000), 30, 'purchase')
    // Half a year: 500 and 300 less, a third of 86.200 sold.
    expect([less.was.value, less.gain]).toEqual([euro(86_200), euro(40_000) - (euro(86_200) - less.is.value)])
    expect(less.is.value).toBe(5_746_667)
  })
  test('§ 312 Abs. 3: influence gained later, the cost of all shares counts on that day', () => {
    const a = first(step('2024-03-01', 10, 'cost', 15_000), at(0))
    const more = move(a, step('2026-01-01', 25, 'equity', 40_000), at(200_000), 30, 'purchase')
    expect([more.was.value, more.is.value, more.is.goodwill]).toEqual([euro(15_000), euro(55_000), euro(5_000)])
  })
})

describe('other currencies (§ 308a Satz 4 HGB)', () => {
  test('the difference that belongs to the parent goes through the result when the company leaves', () => {
    const a = first(step('2025-01-01', 80, 'full', 80_000), at(100_000))
    // Equity 100.000 at the old rate, 10.000 less at the new one.
    expect(value(a, at(100_000, -10_000), '2026-12-31')).toMatchObject({ minority: euro(20_000), minorityCurrency: euro(-2_000), currency: euro(-8_000), value: euro(72_000) })
    const out = move(a, step('2027-01-01', 0, 'full', 75_000), at(100_000, -10_000), 30, 'purchase')
    // 75.000 − 72.000 − 8.000.
    expect([out.gain, out.released]).toEqual([euro(-5_000), euro(-8_000)])
  })
})
