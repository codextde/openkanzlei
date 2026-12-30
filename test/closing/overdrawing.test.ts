import { describe, expect, test } from 'bun:test'
import { type OverdrawingInput, overdrawing, partnersOverdrawing } from '../../src/core/closing/overdrawing.ts'

const T = 1_000_00
const none = { overdrawing: 0, withdrawals: 0, deposits: 0 }
const input = (i: Partial<OverdrawingInput>): OverdrawingInput => ({ withdrawals: 0, deposits: 0, profit: 0, interest: 0, carried: none, ...i })

/** Expected values: examples of the BMF letter of 2 November 2018, BStBl I 2018, 1207. */
describe('§ 4 Abs. 4a EStG: nicht abziehbare Schuldzinsen', () => {
  test('Beispiel 5 (Rz. 15): ein Verlust erhöht die Überentnahme, gerechnet wird höchstens mit dem Entnahmenüberschuss', () => {
    const first = overdrawing(input({ profit: -100 * T, carried: { overdrawing: -10 * T, withdrawals: 350 * T, deposits: 275 * T } }))
    expect(first).toMatchObject({ year: 100 * T, cumulated: 90 * T, surplus: 75 * T, base: 75 * T })
    const second = overdrawing(input({ profit: 10 * T, carried: first.next }))
    expect(second).toMatchObject({ year: -10 * T, cumulated: 80 * T, surplus: 75 * T, base: 75 * T })
  })

  test('Beispiel 6 (Rz. 17): 6 % von 20.000 € sind 1.200 €, der Höchstbetrag ist 12.950 €', () => {
    expect(overdrawing(input({ withdrawals: 70 * T, deposits: 50 * T, profit: -50 * T, interest: 15 * T }))).toMatchObject({ year: 70 * T, cumulated: 70 * T, surplus: 20 * T, base: 20 * T, flat: 1_200_00, cap: 12_950_00, added: 1_200_00 })
  })

  test('Beispiel 7 (Rz. 21): Unterentnahme des Jahres mindert die Überentnahme des Vorjahres', () => {
    expect(overdrawing(input({ profit: 50 * T, carried: { overdrawing: 60 * T, withdrawals: 60 * T, deposits: 0 } }))).toMatchObject({ year: -50 * T, cumulated: 10 * T, base: 10 * T })
  })

  test('Beispiel 9 (Rz. 38): fortzuführende Beträge bei Einbringung zum Buchwert und zum Teilwert', () => {
    const at = (profit: number) => overdrawing(input({ withdrawals: 100 * T, deposits: 60 * T, profit, carried: { overdrawing: 20 * T, withdrawals: 0, deposits: 0 } }))
    expect(at(50 * T)).toMatchObject({ year: -10 * T, cumulated: 10 * T })
    expect(at(150 * T)).toMatchObject({ year: -110 * T, cumulated: -90 * T, base: 0, added: 0 })
  })

  test('Satz 4: höchstens die um 2.050 € verminderten Schuldzinsen', () => {
    const of = (interest: number) => overdrawing(input({ withdrawals: 100 * T, interest })).added
    expect([of(10 * T), of(3 * T), of(2_050_00), of(500_00)]).toEqual([6 * T, 950_00, 0, 0])
  })

  test('Beispiel 8 (Rz. 29): Überentnahme je Gesellschafter, 2.050 € nur einmal je Gesellschaft', () => {
    const partner = (withdrawals: number) => ({ withdrawals: withdrawals * T, deposits: 0, profit: 40 * T, special: 0, weight: 1, carried: none })
    const [a, b, c] = partnersOverdrawing(10 * T, [partner(20), partner(80), partner(80)])
    expect([a, b, c].map((p) => [p!.base, p!.flat, p!.cap, p!.added])).toEqual([[0, 0, 2_650_00, 0], [40 * T, 2_400_00, 2_650_00, 2_400_00], [40 * T, 2_400_00, 2_650_00, 2_400_00]])
    expect([a, b, c].reduce((n, p) => n + p!.allowance, 0)).toBe(2_050_00)
  })

  test('Anleitung zu Zeile 90 der Anlage SE 2025: Aufteilung auf Gesamthand und Sonderbereich nach dem Zinsaufwand', () => {
    const [p] = partnersOverdrawing(10 * T, [{ withdrawals: 10 * T, deposits: 0, profit: 0, special: 2 * T, weight: 1, carried: none }])
    expect(p).toMatchObject({ interest: 12 * T, added: 600_00, joint: 500_00, special: 100_00 })
  })
})
