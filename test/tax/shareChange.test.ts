import { describe, expect, test } from 'bun:test'
import { computeGewst } from '../../src/core/tax/gewst.ts'
import { computeKst, type KstInput } from '../../src/core/tax/kst.ts'
import { hiddenReserves, type ShareChange } from '../../src/core/tax/kst/shareChange.ts'

const e = (euro: number) => Math.round(euro * 100)
const change = (more: Partial<ShareChange> = {}): ShareChange => ({ part: 0, rescue: 'none', ...more })
const kst = (profit: number, forward: number, shareChange?: ShareChange, more: Partial<KstInput> = {}) => {
  const r = computeKst({ year: 2026, profit: e(profit), lossForward: e(forward), shareChange, ...more })
  return { taxable: r.taxableIncome / 100, lost: r.lossForfeited / 100, closing: r.lossForward / 100, bound: r.lossBound / 100, left: r.reservesLeft, text: r.warnings.join(' ') }
}

describe('§ 8c Abs. 1 KStG', () => {
  test('bis zum Erwerb zählt der alte Verlust noch gegen den Gewinn dieser Monate', () => {
    // Half of 50,000 was earned before: 25,000 are used, 75,000 are gone.
    expect(kst(50_000, 100_000, change({ part: 0.5 }))).toMatchObject({ taxable: 25_000, lost: 75_000, closing: 0 })
    expect(kst(50_000, 100_000, change({ part: 0.5, until: e(40_000) }))).toMatchObject({ taxable: 10_000, lost: 60_000, closing: 0 })
  })
  test('auch der Verlust des laufenden Jahres bis zum Erwerb geht unter', () => {
    expect(kst(-40_000, 10_000, change({ part: 0.25 }))).toMatchObject({ taxable: -40_000, lost: 20_000, closing: 30_000 })
  })
  test('erst mehr als 50 % schaden', () => {
    expect(kst(0, 100_000, change({ percent: 50 }))).toMatchObject({ lost: 0, closing: 100_000 })
    expect(kst(0, 100_000, change({ percent: 50.1 }))).toMatchObject({ lost: 100_000, closing: 0, left: 0 })
  })
  test('Satz 9: ab dem Veranlagungszeitraum 2027 gehen auch gesonderte Verluste unter', () => {
    expect(kst(0, 100_000, change(), { year: 2027 }).text).toContain('§ 8c Abs. 1 Satz 9 KStG')
    expect(kst(0, 100_000, change(), { year: 2026 }).text).not.toContain('Satz 9')
    expect(kst(0, 100_000, change({ percent: 50 }), { year: 2027 }).text).not.toContain('Satz 9')
  })
  test('Satz 4, Konzernklausel: nur mit einer der drei Ketten', () => {
    expect(kst(0, 100_000, change({ rescue: 'group', chain: 'same' }))).toMatchObject({ lost: 0, closing: 100_000, left: null })
    expect(kst(0, 100_000, change({ rescue: 'group' }))).toMatchObject({ lost: 100_000 })
  })
  test('Satz 5 bis 8, stille Reserven', () => {
    const reserves = { shares: e(300_000), assets: 0, equity: e(50_000), untaxed: e(100_000) }
    expect(kst(0, 400_000, change({ rescue: 'reserves', reserves }))).toMatchObject({ lost: 250_000, closing: 150_000, left: 0 })
    expect(kst(0, 60_000, change({ rescue: 'reserves', reserves }))).toMatchObject({ lost: 0, closing: 60_000, left: e(90_000) })
    // Negative equity: the fair value of the assets, not the price of the shares.
    expect(hiddenReserves({ shares: e(1), assets: e(20_000), equity: e(-80_000), untaxed: 0 })).toBe(e(100_000))
    expect(hiddenReserves({ shares: e(10_000), assets: 0, equity: e(30_000), untaxed: 0 })).toBe(0)
  })
  test('Abs. 1a, Sanierung: nicht nach Einstellung oder Branchenwechsel', () => {
    expect(kst(0, 100_000, change({ rescue: 'restructuring', restructuring: { kept: 'wages', stopped: false } }))).toMatchObject({ lost: 0 })
    expect(kst(0, 100_000, change({ rescue: 'restructuring', restructuring: { kept: 'wages', stopped: true } }))).toMatchObject({ lost: 100_000 })
    expect(kst(0, 100_000, change({ rescue: 'restructuring', restructuring: { stopped: false } }))).toMatchObject({ lost: 100_000 })
  })
})

describe('§ 8d KStG', () => {
  const continued = { sameBusiness: true, noEvent: true, independent: true }
  test('der ganze Verlust am Jahresende wird gebunden, wenn alle Voraussetzungen stimmen', () => {
    expect(kst(-40_000, 100_000, change({ part: 0.5, rescue: 'continued', continued }))).toMatchObject({ lost: 0, closing: 140_000, bound: 140_000 })
    expect(kst(0, 100_000, change({ rescue: 'continued', continued: { ...continued, independent: false } }))).toMatchObject({ lost: 100_000, bound: 0 })
  })
  test('er wird zuerst abgezogen und fällt bei einem Ereignis bis auf die stillen Reserven weg', () => {
    const bound = (ended: boolean, reserves = 0) => ({ continuedLoss: { forward: e(140_000), ended, reserves: e(reserves) } })
    expect(kst(50_000, 160_000, undefined, bound(false))).toMatchObject({ taxable: 0, closing: 110_000, bound: 90_000 })
    expect(kst(0, 160_000, undefined, bound(true, 30_000))).toMatchObject({ lost: 110_000, closing: 50_000, bound: 30_000 })
  })
})

test('§ 10a Satz 10 GewStG: der Gewerbeverlust folgt denselben Regeln', () => {
  const r = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(50_000), lossForward: e(100_000), shareChange: change({ part: 0.5 }), municipalities: [{ name: 'Ulm', multiplier: 400 }] })
  expect([r.taxableIncome, r.lossForfeited, r.lossForward]).toEqual([e(25_000), e(75_000), 0])
})
