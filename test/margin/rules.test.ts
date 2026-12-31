import { describe, expect, test } from 'bun:test'
import { splitGross } from '../../src/core/money.ts'
import { byYear, countedSteps, goodsMargin, marginLimit, marginOf, totalMargins, travelShare, tripMargin } from '../../src/core/vat/margin.ts'

const euro = (n: number) => Math.round(n * 100)

describe('margin of goods (§ 25a UStG)', () => {
  test('the tax is inside the margin (Abs. 3 Satz 3)', () => {
    expect(marginOf(goodsMargin(euro(5000), euro(4000)))).toEqual({ gross: euro(1000), net: euro(840.34), tax: euro(159.66) })
  })
  test('works of art without a known price: 30 % of the sale price (Abschnitt 25a.1 Abs. 11a UStAE, Beispiel 1)', () => {
    expect(marginOf(goodsMargin(euro(2500), 0, true))).toEqual({ gross: euro(750), net: euro(630.25), tax: euro(119.75) })
  })
  test('a loss counts as 0 and is not set off (Abschnitt 25a.1 Abs. 11 Satz 2 und 3 UStAE)', () => {
    expect(goodsMargin(euro(900), euro(1200))).toBe(0)
  })
  test('price limit of the total margin: 500 euros, since 2025 750 euros (Abs. 4 Satz 2)', () => {
    expect([marginLimit('2024-12-31'), marginLimit('2025-01-01'), marginLimit('2027-06-30')]).toEqual([euro(500), euro(750), euro(750)])
  })
})

describe('total margin of a period (§ 25a Abs. 4 UStG)', () => {
  test('a negative period counts as 0 and is set off within the year (Abschnitt 25a.1 Abs. 13 Satz 5 bis 7 UStAE)', () => {
    const rows = totalMargins([
      { period: '2026-01', sales: euro(300), purchases: euro(800) },
      { period: '2026-02', sales: euro(1700), purchases: euro(700) },
      { period: '2026-03', sales: euro(100), purchases: euro(300) },
    ])
    // -500, then 1,000 less 500, then 200 back out of what was taxed.
    expect(rows.map((r) => [r.difference, r.margin])).toEqual([[euro(-500), 0], [euro(1000), euro(500)], [euro(-200), euro(-200)]])
  })
  test('a year with a loss ends at 0 (Satz 5)', () => {
    const rows = totalMargins([{ period: '2026-Q1', sales: euro(1000), purchases: euro(200) }, { period: '2026-Q2', sales: 0, purchases: euro(1500) }])
    expect(rows.reduce((t, r) => t + r.margin, 0)).toBe(0)
  })
})

describe('when the margin counts', () => {
  const share = (price: number) => goodsMargin(price, euro(4000))
  test('with the sale; a later reduction takes its part back (§ 17 UStG)', () => {
    expect(countedSteps([{ key: 'sale', date: '2026-03-02', price: euro(5000) }, { key: 'credit', date: '2026-04-10', price: euro(-300) }], false, share)).toEqual([
      { key: 'sale', date: '2026-03-02', amount: euro(1000) }, { key: 'credit', date: '2026-04-10', amount: euro(-300) },
    ])
  })
  test('with the money under Ist-Versteuerung (§ 13 Abs. 1 Nr. 1 Buchst. b UStG)', () => {
    expect(countedSteps([{ key: 'sale', date: '2026-03-02', price: euro(5000) }, { key: 'p1', date: '2026-03-20', received: euro(2000) }, { key: 'p2', date: '2026-05-04', received: euro(3000) }], true, share)).toEqual([
      { key: 'p1', date: '2026-03-20', amount: euro(400) }, { key: 'p2', date: '2026-05-04', amount: euro(600) },
    ])
  })
  test('nothing stays when the sale is cancelled', () => {
    const steps = countedSteps([{ key: 'sale', date: '2026-03-02', price: euro(5000) }, { key: 'cancel', date: '2026-06-01', price: euro(-5000) }], false, share)
    expect(steps.map((s) => s.amount)).toEqual([euro(1000), euro(-1000)])
  })
})

describe('the year a change belongs to (§ 17 Abs. 1 UStG)', () => {
  const years = (steps: [string, number][]) => byYear(steps.map(([date, amount]) => ({ date, amount: euro(amount) }))).map((s) => [s.date, s.year, s.amount / 100])
  test('what goes back corrects the year it counted in, the last one first', () => {
    expect(years([['2026-12-10', 1590], ['2027-01-10', -1590]])).toEqual([['2026-12-10', 2026, 1590], ['2027-01-10', 2026, -1590]])
    expect(years([['2026-12-10', 1000], ['2027-01-10', 500], ['2027-03-01', -700]])).toEqual([['2026-12-10', 2026, 1000], ['2027-01-10', 2027, 500], ['2027-03-01', 2027, -500], ['2027-03-01', 2026, -200]])
  })
  test('a reduction that is cancelled later comes back to the year it was taken from', () => {
    expect(years([['2026-12-10', 1590], ['2027-01-10', -119], ['2028-02-01', 119]]).at(-1)).toEqual(['2028-02-01', 2026, 119])
  })
})

describe('margin of a trip (§ 25 UStG), examples of Abschnitt 25.3 UStAE', () => {
  test('Abs. 1 Beispiel 1: train tour, 440 euros a person', () => {
    const t = tripMargin({ price: euro(440), own: null, costs: [{ amount: euro(80), outside: 0 }, { amount: euro(300), outside: 0 }] })
    expect(t).toMatchObject({ margin: euro(60), taxable: euro(60), free: 0 })
    expect(marginOf(t.taxable)).toMatchObject({ tax: euro(9.58), net: euro(50.42) })
  })
  test('Abs. 2 Beispiel 1: own bus, shared by the single prices 130 and 500 euros', () => {
    const t = tripMargin({ price: euro(600), own: { own: euro(130), foreign: euro(500) }, costs: [{ amount: euro(400), outside: 0 }] })
    expect(t).toMatchObject({ ownPart: euro(123.81), travelPart: euro(476.19), margin: euro(76.19) })
    expect(marginOf(t.taxable)).toMatchObject({ tax: euro(12.16), net: euro(64.03) })
    expect(splitGross(t.ownPart, 19).net).toBe(euro(104.04))
  })
  test('Abs. 2 Beispiel 2: own bus, shared by the costs 100 and 400 euros', () => {
    const t = tripMargin({ price: euro(600), own: { own: euro(100), foreign: euro(400) }, costs: [{ amount: euro(400), outside: 0 }] })
    expect(t).toMatchObject({ ownPart: euro(120), travelPart: euro(480), margin: euro(80) })
    expect(marginOf(t.taxable)).toMatchObject({ tax: euro(12.77), net: euro(67.23) })
  })
  test('Abs. 3 Beispiel 1: flight to Moscow, 40 % of the way outside the EU', () => {
    const t = tripMargin({ price: euro(1100), own: null, costs: [{ amount: euro(750), outside: 100 }, { amount: euro(250), outside: 40 }] })
    expect(t).toMatchObject({ margin: euro(100), taxable: euro(15), free: euro(85) })
  })
  test('Abs. 3 Beispiel 2: Geneva, resold twice, 10 % taxable each time', () => {
    const costs = [{ amount: euro(390), outside: 100 }, { amount: euro(90), outside: 200 / 3 }, { amount: euro(20), outside: 0 }]
    const a = tripMargin({ price: euro(600), own: null, costs })
    expect(a).toMatchObject({ taxable: euro(10), free: euro(90) })
    expect(marginOf(a.taxable).tax).toBe(euro(1.6))
    const b = tripMargin({ price: euro(800), own: null, costs: [{ amount: euro(600), outside: 90 }] })
    expect(marginOf(b.taxable).tax).toBe(euro(3.19))
  })
  test('a trip with a loss: nothing to tax', () => {
    expect(tripMargin({ price: euro(500), own: null, costs: [{ amount: euro(620), outside: 0 }] })).toMatchObject({ margin: 0, taxable: 0, free: 0 })
  })
  test('down payment: planned taxable margin times money received, divided by the price (Abs. 5 Satz 5)', () => {
    // Moscow: 15 euros taxable of 1,100; 220 euros down are one fifth.
    expect(travelShare(euro(15), euro(220), euro(1100))).toBe(euro(3))
  })
})
