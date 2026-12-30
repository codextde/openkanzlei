import { describe, expect, test } from 'bun:test'
import { type LimitedInput, limitedLoss, type LimitedResult } from '../../src/core/tax/limitedLoss.ts'

const none: LimitedInput = { opening: 0, deposits: 0, withdrawals: 0, result: 0, registeredBefore: 200_000_00, registered: 200_000_00, paidBefore: 0, paid: 0, unlikely: false, forward: 0, extendedUsed: 0, deductedBefore: 0 }
const year = (input: Partial<LimitedInput>) => limitedLoss({ ...none, ...input })
/** The next year starts where the last one ended. */
const next = (last: LimitedResult, before: Partial<LimitedInput>, input: Partial<LimitedInput>) =>
  year({ opening: last.closing, forward: last.forward, extendedUsed: last.extendedUsed, deductedBefore: (before.deductedBefore ?? 0) + last.deducted, paidBefore: before.paid, paid: before.paid, ...input })

describe('H 15a EStH, Beispiele', () => {
  test('Grundfall: 110.000 eingezahlt, Verlust 300.000', () => {
    expect(year({ opening: 110_000_00, result: -300_000_00, paidBefore: 110_000_00, paid: 110_000_00 })).toMatchObject({ closing: -190_000_00, deductible: 110_000_00, extended: 90_000_00, restricted: 100_000_00, forward: 100_000_00 })
  })
  test('Spätere Rückzahlung der Hafteinlage', () => {
    const paid = { paidBefore: 100_000_00, paid: 100_000_00 }
    const first = year({ opening: 100_000_00, result: -250_000_00, ...paid })
    expect(first).toMatchObject({ deductible: 100_000_00, extended: 100_000_00, restricted: 50_000_00 })
    const second = next(first, paid, { deposits: 100_000_00, paid: 200_000_00, result: -50_000_00 })
    expect(second).toMatchObject({ deductible: 0, extended: 0, restricted: 50_000_00, forward: 100_000_00 })
    const third = next(second, { paid: 200_000_00, deductedBefore: first.deducted }, { withdrawals: 60_000_00, paid: 140_000_00, result: -40_000_00 })
    expect(third).toMatchObject({ deductible: 0, extended: 0, restricted: 40_000_00, attributed: 0, forward: 140_000_00 })
  })
  test('Gewinne und Entnahmen bei vorhandenem verrechenbaren Verlust', () => {
    const paid = { paidBefore: 200_000_00, paid: 200_000_00 }
    const first = year({ opening: 200_000_00, result: -220_000_00, ...paid })
    expect(first).toMatchObject({ closing: -20_000_00, deductible: 200_000_00, restricted: 20_000_00 })
    const second = next(first, paid, { withdrawals: 60_000_00, result: 40_000_00, paid: 140_000_00 })
    expect(second).toMatchObject({ closing: -40_000_00, offset: 20_000_00, taxable: 20_000_00, attributed: 0, forward: 0 })
  })
})

describe('§ 15a Abs. 3 EStG', () => {
  // Contributed far more than the registered amount, so no liability comes back with the money taken out.
  const above = { registered: 10_000_00, registeredBefore: 10_000_00, paidBefore: 10_000_00, paid: 10_000_00 }
  test('Satz 1, 4: eine Einlageminderung ist Gewinn und mindert spätere Gewinne', () => {
    const first = year({ ...above, opening: 100_000_00, result: -80_000_00 })
    expect(first).toMatchObject({ deductible: 80_000_00, restricted: 0, closing: 20_000_00 })
    const second = next(first, above, { ...above, withdrawals: 50_000_00 })
    expect(second).toMatchObject({ closing: -30_000_00, attributed: 30_000_00, taxable: 30_000_00, forward: 30_000_00 })
    expect(next(second, above, { ...above, result: 40_000_00 })).toMatchObject({ offset: 30_000_00, taxable: 10_000_00, forward: 0 })
  })
  test('Satz 2: höchstens die Verluste, die in elf Jahren ausgleichsfähig waren', () => {
    expect(year({ ...above, withdrawals: 50_000_00, deductedBefore: 12_000_00 }).attributed).toBe(12_000_00)
  })
  test('Satz 3: eine Haftungsminderung nach erweitertem Ausgleich', () => {
    const paid = { paidBefore: 110_000_00, paid: 110_000_00 }
    const first = year({ opening: 110_000_00, result: -200_000_00, ...paid })
    expect(first.extended).toBe(90_000_00)
    // The registered amount falls from 200,000 to 150,000: 50,000 less liability.
    expect(next(first, paid, { registered: 150_000_00 })).toMatchObject({ attributed: 50_000_00, taxable: 50_000_00, forward: 50_000_00, extendedUsed: 40_000_00 })
  })
})

test('Abs. 1 Satz 3: ohne Eintragung oder bei ausgeschlossener Haftung kein erweiterter Ausgleich', () =>
  expect(year({ opening: 110_000_00, result: -300_000_00, paidBefore: 110_000_00, paid: 110_000_00, unlikely: true })).toMatchObject({ deductible: 110_000_00, extended: 0, restricted: 190_000_00 }))
test('Abs. 1a: eine Einlage gleicht den Verlust desselben Jahres aus, nicht den verrechenbaren aus Vorjahren', () => {
  const paid = { registeredBefore: 10_000_00, registered: 10_000_00, paidBefore: 10_000_00, paid: 10_000_00 }
  expect(year({ ...paid, opening: -50_000_00, forward: 50_000_00, deposits: 30_000_00, result: -40_000_00 })).toMatchObject({ deductible: 30_000_00, restricted: 10_000_00, forward: 60_000_00 })
})
