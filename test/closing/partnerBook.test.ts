import { describe, expect, test } from 'bun:test'
import { regularCalendar } from '../../src/core/assets/years.ts'
import { assetPlan, type BookAsset, type BookEntry, partnerBook } from '../../src/core/closing/partnerBook.ts'

const entry = (debit: string, credit: string, amount: number, opening = false): BookEntry => ({ debit, credit, amount, opening })
const asset = (more: Partial<BookAsset>): BookAsset => ({ acquired: '2026-01-01', cost: 0, months: null, rate: null, takeover: null, left: null, ...more })
const plan = (a: BookAsset, until = 2027) => assetPlan(a, regularCalendar(), until).map((y) => [y.year, y.depreciation, y.closing])

describe('Sonderbilanz eines Mitunternehmers (§ 15 Abs. 1 Satz 1 Nr. 2 EStG)', () => {
  // Land 50,000 and a building of 200,000 let to the partnership, bank loan 150,000, rent 18,000, interest 6,000, 3 % depreciation.
  const first = partnerBook('special', null, [
    entry('0100', '2100', 50_000_00), entry('0200', '2100', 200_000_00), entry('2200', '3100', 150_000_00), entry('2200', '4100', 18_000_00), entry('5100', '2100', 6_000_00), entry('5000', '0200', 6_000_00),
  ])
  test('Miete ist Sonderbetriebseinnahme, Zinsen und Abschreibung sind Sonderbetriebsausgaben', () => {
    expect(first).toMatchObject({ income: 18_000_00, costs: 12_000_00, result: 6_000_00, assets: 244_000_00, debts: 150_000_00 })
    expect(first.capital).toEqual({ opening: 0, deposits: 256_000_00, withdrawals: 168_000_00, result: 6_000_00, closing: 94_000_00 })
    expect(first.assets - first.debts).toBe(first.capital.closing)
  })
  test('Das Folgejahr beginnt mit den Endbeständen, Ertrag und Aufwand mit null', () => {
    const next = partnerBook('special', first, [entry('2200', '4100', 18_000_00)])
    expect(next.capital).toEqual({ opening: 94_000_00, deposits: 0, withdrawals: 18_000_00, result: 18_000_00, closing: 94_000_00 })
    expect(next.rows.find((r) => r.nr === '0200')).toMatchObject({ start: 194_000_00, end: 194_000_00 })
  })
  test('Anfangsbestände aus früheren Jahren stehen im Anfangskapital, nicht bei den Einlagen', () => {
    const book = partnerBook('special', null, [entry('0200', '2000', 150_000_00, true), entry('2000', '3100', 90_000_00, true)])
    expect(book.capital).toEqual({ opening: 60_000_00, deposits: 0, withdrawals: 0, result: 0, closing: 60_000_00 })
  })
})

describe('Ergänzungsbilanz nach Kauf eines Anteils', () => {
  test('Mehrwert 40.000 €: Firmenwert 15 Jahre (§ 7 Abs. 1 Satz 3 EStG), Gebäude 3 %, ab Juli zeitanteilig', () => {
    expect(plan(asset({ acquired: '2026-07-01', cost: 30_000_00, months: 180 }))[0]).toEqual([2026, 1_000_00, 29_000_00])
    expect(plan(asset({ acquired: '2026-07-01', cost: 10_000_00, rate: 300 }))[0]).toEqual([2026, 150_00, 9_850_00])
    const book = partnerBook('supplement', null, [entry('0100', '2100', 30_000_00), entry('0300', '2100', 10_000_00), entry('5000', '0100', 1_000_00), entry('5000', '0300', 150_00)])
    expect([book.result, book.capital.closing]).toEqual([-1_150_00, 38_850_00])
  })
  test('Minderwert: die Auflösung ist Ertrag', () => {
    expect(plan(asset({ cost: -12_000_00, months: 60 }))).toEqual([[2026, -2_400_00, -9_600_00], [2027, -2_400_00, -7_200_00], [2028, -2_400_00, -4_800_00], [2029, -2_400_00, -2_400_00], [2030, -2_400_00, 0]])
    const book = partnerBook('supplement', null, [entry('2200', '0400', 12_000_00), entry('0400', '4000', 2_400_00)])
    expect([book.result, book.capital.closing]).toEqual([2_400_00, -9_600_00])
  })
  test('Älteres Gut: weiter mit dem Buchwert vom Beginn des ersten Jahres', () => {
    expect(plan(asset({ acquired: '2016-01-01', cost: 200_000_00, rate: 300, takeover: { date: '2026-01-01', value: 140_000_00 } }))[0]).toEqual([2026, 6_000_00, 134_000_00])
  })
})
