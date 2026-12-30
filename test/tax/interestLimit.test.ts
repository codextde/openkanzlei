import { describe, expect, test } from 'bun:test'
import { type InterestInput, interestLimit } from '../../src/core/tax/interestLimit.ts'

const mio = 1_000_000_00
/** The letters of the ministry give the 30 % directly. */
const ebitda = (amount: number, i: Pick<InterestInput, 'expenses' | 'income'>) => Math.round((amount * 10) / 3) + i.income - i.expenses
const run = (i: Partial<InterestInput> & { offset?: number }) => {
  const { offset, ...rest } = i
  const base = { year: 2026, expenses: 0, income: 0, depreciation: 0, exception: null, forward: 0, ebitdaForward: [], profit: 0, ...rest }
  return interestLimit({ ...base, ...(offset === undefined ? {} : { profit: ebitda(offset, base) }) })
}

describe('BMF vom 24.03.2025 (BStBl I S. 683)', () => {
  test('Beispiel 6: Stand-alone, Zinsvortrag 80 im EBITDA von 100, EBITDA-Vortrag 20', () => {
    expect(run({ expenses: 60 * mio, income: 10 * mio, forward: 80 * mio, offset: 100 * mio, exception: 'alone' })).toMatchObject({ adjustment: -80 * mio, forward: 0, ebitdaForward: [{ year: 2026, amount: 20 * mio }] })
  })
  test('Beispiel 7: ohne Zinsertrag sind 140 abziehbar', () => {
    const r = run({ expenses: 60 * mio, forward: 80 * mio, offset: 100 * mio, exception: 'alone' })
    expect(r).toMatchObject({ deducted: 140 * mio, forward: 0, ebitdaForward: [{ year: 2026, amount: 20 * mio }] })
  })
  test('Beispiel 8: unter der Freigrenze; der Vortrag nur bis zum EBITDA, nicht gegen den Zinsertrag', () => {
    const r = run({ expenses: mio, income: 200_000_00, forward: mio, offset: 300_000_00 })
    expect(r).toMatchObject({ deducted: 1_300_000_00, forward: 700_000_00, adjustment: -300_000_00, ebitdaForward: [] })
  })
  test('Beispiel 11: Gewinn 3 nach 7 Zinsen, Escape misslingt: 3 abziehbar, Vortrag 4', () => {
    expect(run({ profit: 3 * mio, expenses: 7 * mio })).toMatchObject({ ebitda: 3 * mio, deducted: 3 * mio, adjustment: 4 * mio, forward: 4 * mio })
  })
})

describe('§ 4h EStG', () => {
  test('Abs. 2 Buchst. a: weniger als 3 Mio. € Zinssaldo ist frei, genau 3 Mio. € nicht', () => {
    expect(run({ expenses: 3 * mio - 1, profit: 0 })).toMatchObject({ free: 'limit', adjustment: 0, ebitdaForward: [] })
    expect(run({ expenses: 3 * mio, profit: -3 * mio })).toMatchObject({ free: null, adjustment: 3 * mio })
  })
  test('Abs. 1 Satz 2: Zinsen und Abschreibungen kommen zum Gewinn, Zinserträge gehen ab', () => {
    // (4.000.000 + 5.000.000 + 2.000.000 - 1.000.000) x 30 %
    const r = run({ profit: 4 * mio, expenses: 5 * mio, income: mio, depreciation: 2 * mio })
    expect(r).toMatchObject({ net: 4 * mio, ebitda: 3 * mio, deducted: 4 * mio, adjustment: mio, forward: mio })
  })
  test('Abs. 1 Satz 3, 4: EBITDA-Vorträge in zeitlicher Reihenfolge, nach fünf Jahren verfallen', () => {
    const r = run({ profit: 0, expenses: 5 * mio, ebitdaForward: [{ year: 2025, amount: 2 * mio }, { year: 2020, amount: 9 * mio }, { year: 2022, amount: mio }, { year: 2021, amount: mio }] })
    // 30 % of 5.000.000, then 2021 and 2022, then half a million of 2025; 2020 is gone
    expect(r).toMatchObject({ ebitda: 1_500_000_00, adjustment: 0, forward: 0, ebitdaForward: [{ year: 2025, amount: 500_000_00 }] })
  })
  test('Abs. 1 Satz 3 Halbsatz 2: kein EBITDA-Vortrag bei Zinsüberschuss oder unter der Freigrenze', () => {
    expect(run({ profit: 10 * mio, expenses: mio, income: 2 * mio }).ebitdaForward).toEqual([])
    expect(run({ profit: 10 * mio, expenses: mio }).ebitdaForward).toEqual([])
  })
  test('ein negatives EBITDA zählt als null', () => expect(run({ profit: -20 * mio, expenses: 4 * mio })).toMatchObject({ ebitda: 0, adjustment: 4 * mio }))
})
