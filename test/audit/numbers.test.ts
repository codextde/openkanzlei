import { describe, expect, test } from 'bun:test'
import { digitOf, digitTest, firstExpected, secondExpected } from '../../src/core/audit/benford.ts'
import { materiality, riskLevel, suggestBase } from '../../src/core/audit/materiality.ts'
import { poissonLimit, projectRandom, projectUnits, randomSample, unitPlan, unitSample } from '../../src/core/audit/sampling.ts'
import { positionFor } from '../../src/core/audit/programme.ts'
import { compareTrade, monthSeries, type TradeClass, tradeFigures } from '../../src/core/audit/series.ts'
import skr03 from '../../src/data/skr03.json' with { type: 'json' }
import skr04 from '../../src/data/skr04.json' with { type: 'json' }
import richtsatz from '../../src/data/richtsatz.json' with { type: 'json' }

describe('Benford', () => {
  test('shares of the first and second digit as in the published table (Nigrini 2012, table 1.1)', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => Number(firstExpected(d).toFixed(5)))).toEqual([0.30103, 0.17609, 0.12494, 0.09691, 0.07918, 0.06695, 0.05799, 0.05115, 0.04576])
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => Number(secondExpected(d).toFixed(5)))).toEqual([0.11968, 0.11389, 0.10882, 0.10433, 0.10031, 0.09668, 0.09337, 0.09035, 0.08757, 0.085])
  })
  test('digits come from the amount in euros; below 10 euros nothing counts', () => {
    expect([digitOf(123_45, 1), digitOf(123_45, 2), digitOf(10_00, 2), digitOf(9_99, 1), digitOf(-7_050_00, 1)]).toEqual([1, 2, 0, null, 7])
  })
  test('powers of two follow the law, amounts of one size do not', () => {
    const powers = Array.from({ length: 1000 }, (_, i) => Math.floor(10 ** (((i + 1) * Math.log10(2)) % 1 + 5)))
    const good = digitTest(powers, 1)
    expect(good.chi2).toBeLessThan(15.507)
    expect(good.fit).toBe('close')
    const bad = digitTest(Array.from({ length: 1000 }, (_, i) => 40_000 + i), 1)
    expect(bad.rows.find((r) => r.digit === 4)!.actual).toBe(1)
    expect(bad.fit).toBe('none')
    // One cell full, the others empty: chi² = n (1 / p - 1).
    expect(bad.chi2).toBeCloseTo(1000 * (1 / Math.log10(1.25) - 1), 3)
  })
})

describe('samples', () => {
  test('confidence factors of the Poisson distribution as in audit tables', () => {
    expect([0, 1, 2, 3, 4].map((k) => Number(poissonLimit(0.95, k).toFixed(2)))).toEqual([3, 4.74, 6.3, 7.75, 9.15])
    expect([0, 1, 2].map((k) => Number(poissonLimit(0.9, k).toFixed(2)))).toEqual([2.3, 3.89, 5.32])
  })
  test('the same seed draws the same items, another one others', () => {
    const items = Array.from({ length: 500 }, (_, i) => ({ id: i + 1, amount: 100 + i }))
    const ids = (seed: number) => randomSample(items, 20, seed).map((i) => i.id)
    expect(ids(7)).toEqual(ids(7))
    expect(ids(7)).not.toEqual(ids(8))
    expect(new Set(ids(7)).size).toBe(20)
    expect(randomSample(items, 900, 1)).toHaveLength(500)
  })
  test('monetary units: step from tolerable error, large items for certain, hits add up to the size', () => {
    const plan = unitPlan(1_000_000_00, 30_000_00, 0.95)
    expect(plan.interval).toBe(Math.floor(30_000_00 / poissonLimit(0.95, 0)))
    expect(plan.size).toBe(100)
    const items = [{ id: 1, amount: 500_000_00 }, ...Array.from({ length: 500 }, (_, i) => ({ id: i + 2, amount: 1_000_00 }))]
    const hits = unitSample(items, plan.interval, 42)
    expect(hits[0]).toMatchObject({ item: { id: 1 }, certain: true })
    expect(Math.abs(hits.reduce((n, h) => n + h.hits, 0) - 100)).toBeLessThanOrEqual(1)
  })
  test('no error: upper limit is the factor times the step', () => {
    const p = projectUnits([{ book: 1_000_00, audited: 1_000_00 }], 10_000_00, 0.95)
    expect(p).toMatchObject({ errors: 0, known: 0, likely: 0 })
    expect(p.upper).toBe(Math.round(poissonLimit(0.95, 0) * 10_000_00))
  })
  test('one item 20 % too high: projected 20 % of the step, upper limit 3.00 + 0.2 × 1.74 steps', () => {
    const p = projectUnits([{ book: 1_000_00, audited: 800_00 }], 10_000_00, 0.95)
    expect([p.known, p.likely]).toEqual([200_00, 2_000_00])
    expect(p.upper / 10_000_00).toBeCloseTo(2.996 + 0.2 * (4.744 - 2.996), 2)
  })
  test('an item above the step counts with its own error only', () => {
    const p = projectUnits([{ book: 50_000_00, audited: 49_000_00, certain: true }], 10_000_00, 0.95)
    expect([p.known, p.likely]).toEqual([1_000_00, 1_000_00])
  })
  test('random sample: error grows with the share of the value looked at', () => {
    expect(projectRandom([{ book: 900_00, audited: 900_00 }, { book: 100_00, audited: 50_00 }], 20_000_00)).toEqual({ errors: 1, known: 50_00, likely: 1_000_00 })
  })
})

describe('materiality', () => {
  test('5 % of the profit, 70 % for positions, 5 % as lower limit, rounded down', () => {
    expect(materiality(480_000_00, { base: 'profit', percent: 5, performancePercent: 70, trivialPercent: 5 })).toMatchObject({ total: 24_000_00, performance: 16_500_00, trivial: 1_200_00, unusual: false })
    expect(materiality(480_000_00, { base: 'revenue', percent: 5, performancePercent: 70, trivialPercent: 5 }).unusual).toBe(true)
    // Small businesses keep a lower limit above zero.
    expect(materiality(46_000_00, { base: 'profit', percent: 4, performancePercent: 70, trivialPercent: 5 })).toMatchObject({ total: 1_800_00, trivial: 90_00 })
  })
  test('thin or negative profit leads to turnover', () => {
    expect(suggestBase({ profit: 50_000_00, revenue: 900_000_00, assets: 1, equity: 1 })).toBe('profit')
    expect(suggestBase({ profit: 5_000_00, revenue: 900_000_00, assets: 1, equity: 1 })).toBe('revenue')
    expect(suggestBase({ profit: -5_000_00, revenue: 0, assets: 1, equity: 1 })).toBe('assets')
  })
  test('risk matrix', () => expect([[3, 3], [2, 3], [1, 3], [2, 2], [1, 2], [1, 1]].map(([a, b]) => riskLevel(a!, b!))).toEqual(['high', 'high', 'medium', 'medium', 'low', 'low']))
})

describe('Richtsatzsammlung 2025 (BMF 25.06.2026)', () => {
  const trade = (name: string) => richtsatz.classes.find((c) => c.name.startsWith(name)) as unknown as TradeClass
  test('markup of a café: 285 % on goods, inside 186 to 525 %', () => {
    const { rows } = compareTrade(trade('Cafés'), { sales: 385_00, goods: 100_00, productionWages: 0, general: 35_00, special: 150_00 })
    expect(rows.find((r) => r.key === 'markup')).toMatchObject({ own: 285, low: 186, high: 525, state: 'inside' })
    expect(rows.find((r) => r.key === 'gross1')!.own).toBe(74)
    expect(rows.find((r) => r.key === 'net')).toMatchObject({ own: 26 })
  })
  test('the class follows the turnover of a full year', () => {
    const f = { sales: 300_000_00, goods: 100_000_00, productionWages: 0, general: 0, special: 0 }
    expect(compareTrade(trade('Bäckerei'), f).rate.to).toBe(500_000)
    expect(compareTrade(trade('Bäckerei'), f, 600_000_00).rate.from).toBe(500_000)
  })
  test('number 8: employer contributions are general, rent is special, income tax stays out', () => {
    const a = (name: string, kind: string, bwa: string, amount: number) => ({ account: { nr: '1', name, kind, bwa } as never, amount })
    expect(tradeFigures([a('Erlöse', 'revenue', 'umsatz', -1000), a('Material', 'expense', 'material', 300), a('Löhne', 'expense', 'personal', 200), a('Gesetzliche soziale Aufwendungen', 'expense', 'personal', 40), a('Miete', 'expense', 'raum', 60), a('Körperschaftsteuer', 'expense', 'steuern_ee', 50), a('Bürobedarf', 'expense', 'sonstige', 10)], 0.5))
      .toEqual({ sales: 1000, goods: 300, productionWages: 100, general: 50, special: 160 })
  })
})

test('a month far from the usual markup stands out, once there are six', () => {
  const rows = [100, 110, 95, 105, 100, 300, 102].map((goods, i) => ({ month: `2026-0${i + 1}`, sales: 300, goods }))
  expect(monthSeries(rows).points.map((p) => p.odd)).toEqual([false, false, false, false, false, true, false])
  expect(monthSeries(rows.slice(3)).points.some((p) => p.odd)).toBe(false)
})

test('every account of the statements belongs to a position of the programme', () => {
  const lost = [...skr03, ...skr04].filter((a) => 'hgb' in a && a.hgb && !a.hgb.startsWith('guv.verwendung') && !positionFor(a as never))
  expect(lost.map((a) => `${a.nr} ${a.hgb}`)).toEqual([])
})
