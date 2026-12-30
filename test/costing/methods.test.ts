import { describe, expect, test } from 'bun:test'
import { type Inclusion, methodFor, methodProblem, proportion, proportionBySide, reasonFor, suggestInfluence } from '../../src/core/costing/methods.ts'
import { type Move, move } from '../../src/core/costing/stake.ts'
import { equitySpan } from '../../src/core/costing/stakeYear.ts'
import { sum } from '../../src/core/money.ts'

describe('method from share and influence', () => {
  test('§ 290 Abs. 2 Nr. 1, § 311 Abs. 1: the share proposes, the influence decides', () => {
    expect([100, 50.1, 50, 20, 19.9].map((share) => suggestInfluence(share))).toEqual(['control', 'control', 'significant', 'significant', 'none'])
    expect((['control', 'joint', 'significant', 'none'] as const).map(methodFor)).toEqual(['full', 'proportional', 'equity', 'cost'])
  })
  const m = (share: number, influence: Inclusion['influence'], method: Inclusion['method']): Inclusion => ({ share, influence, method, reason: '' })
  test('§ 290: a holding without control is not included in full', () => {
    expect(methodProblem(m(30, 'significant', 'full'))).toContain('nicht beherrscht')
    expect(methodProblem(m(30, null, 'full'))).toContain('nicht festgehalten')
    expect(methodProblem(m(80, 'control', 'full'))).toBeNull()
    expect(methodProblem(m(80, 'control', 'proportional'))).toContain('§ 310')
    expect(methodProblem(m(10, 'none', 'equity'))).toContain('§ 311')
    // § 310 is a choice: a joint venture may stand at equity.
    expect(methodProblem(m(50, 'joint', 'equity'))).toBeNull()
  })
  test('§ 313 Abs. 2: departures from the rule need their reason', () => {
    expect(reasonFor(m(80, 'control', 'full'))).toBeNull()
    expect(reasonFor(m(45, 'control', 'full'))).toContain('§ 290 Abs. 2')
    expect(reasonFor(m(80, 'control', 'cost'))).toContain('§ 296')
    expect(reasonFor(m(30, 'significant', 'equity'))).toBeNull()
    expect(reasonFor(m(30, 'significant', 'cost'))).toContain('§ 311 Abs. 2')
    expect(reasonFor(m(30, 'none', 'cost'))).toContain('widerlegt')
    expect(reasonFor(m(10, 'none', 'cost'))).toBeNull()
    expect(reasonFor(m(50, 'joint', 'proportional'))).toContain('§ 310')
  })
})

describe('at equity, book value method (§ 312 HGB)', () => {
  /** 30 % for 100.000, equity 200.000, hidden reserves 50.000 over ten years, goodwill over five, tax 30 %. */
  const bought: Move = { day: '2025-01-01', share: 30, method: 'equity', price: 10_000_000, reserves: 5_000_000, reserveYears: 10, goodwillYears: 5 }
  const plain = (equity: number) => ({ equity, currency: 0 })
  const buy = (more: Partial<Move> = {}) => move(null, { ...bought, ...more }, plain(20_000_000), 30, 'purchase')
  const { stake, is } = buy()
  const year = (y: number, equity: number, result: number, paid: number) => equitySpan({ stake: stake!, from: `${y}-01-01`, to: `${y}-12-31`, start: plain(equity), end: plain(equity + result - paid), result, paid }, 30)
  test('Abs. 1, 2: difference 40.000, of it goodwill 29.500; share of the result less write-off', () => {
    // 100.000 − 30 % of 200.000 = 40.000; reserves 15.000 less 4.500 tax = 10.500; goodwill 29.500, a fifth is 5.900; reserves 1.500 less 450 = 1.050.
    expect(is).toMatchObject({ value: 10_000_000, goodwill: 2_950_000, reserves: 1_500_000, tax: 450_000 })
    // 24.000 − 5.900 − 1.050 = 17.050.
    expect(year(2025, 20_000_000, 8_000_000, 0)).toEqual({ opening: 10_000_000, share: 2_400_000, goodwillNow: 590_000, reservesNow: 105_000, suspended: 0, dividends: 0, other: 0, income: 1_705_000, value: 11_705_000 })
  })
  test('Abs. 4: the next year starts with the old value, payouts come off', () => {
    // 12.000 − 6.950 = 5.050; 30 % of 30.000 paid out.
    expect(year(2026, 28_000_000, 4_000_000, 3_000_000)).toMatchObject({ opening: 11_705_000, income: 505_000, dividends: 900_000, value: 11_310_000 })
  })
  test('losses stop at zero and are caught up first', () => {
    // Raw value 100.000 − 30 % of 310.000 − 20.850 = −13.850.
    expect(year(2027, 29_000_000, -40_000_000, 0)).toMatchObject({ opening: 11_310_000, value: 0, income: -11_310_000, share: -12_000_000, suspended: 1_385_000 })
    // 30.000 − 6.950 − 13.850 = 9.200.
    expect(year(2028, -11_000_000, 10_000_000, 0)).toMatchObject({ opening: 0, value: 920_000, income: 920_000, share: 3_000_000, suspended: -1_385_000 })
  })
  test('bought in July: goodwill for six months; new capital is no result', () => {
    const half = equitySpan({ stake: buy({ day: '2025-07-01', reserves: 0 }).stake!, from: '2025-07-01', to: '2025-12-31', start: plain(20_000_000), end: plain(25_000_000), result: 1_000_000, paid: 0 }, 30)
    // Goodwill 40.000 over 60 months, six of them: 4.000. New capital 40.000, a share of 12.000.
    expect(half).toMatchObject({ goodwillNow: 400_000, share: 300_000, other: 1_200_000, value: 11_100_000 })
  })
  test('bought below its equity: the difference stays and is not written off', () => {
    const cheap = buy({ price: 5_000_000, reserves: 0 })
    expect(cheap.is).toMatchObject({ goodwill: 0, negative: -1_000_000, value: 5_000_000 })
    expect(equitySpan({ stake: cheap.stake!, from: '2025-01-01', to: '2025-12-31', start: plain(20_000_000), end: plain(21_000_000), result: 1_000_000, paid: 0 }, 30)).toMatchObject({ goodwillNow: 0, income: 300_000, value: 5_300_000 })
  })
})

describe('part of a joint venture (§ 310 HGB)', () => {
  test('odd cents never break the balance', () => {
    const half = proportion({ 'aktiva.B.IV': 101, 'passiva.A.I': -50, 'passiva.A.IV': -51 }, 0.5)
    expect(sum(Object.values(half))).toBe(0)
    expect(half['aktiva.B.IV']).toBe(51)
  })
  test('claim and debt of the same amount stay the same', () => {
    expect(sum(Object.values(proportionBySide({ a: 33, b: 34, c: 34 }, 0.5)))).toBe(-sum(Object.values(proportionBySide({ x: -101 }, 0.5))))
  })
})
