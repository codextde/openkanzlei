import { expect, test } from 'bun:test'
import { slipTax } from '../../src/core/payroll/slip.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// R 39b.9 LStR, § 14 Abs. 2 SGB IV: what the employer bears is pay itself; of several gross amounts the lowest counts. The net of an ordinary slip leads back to its gross.
test('net pay agreement: the way back from an ordinary slip', async () => {
  const w = await world()
  const cases = [
    { salary: 4_000_00 }, { salary: 2_600_00, taxClass: 3, church: 'ev' as const, parent: true }, { salary: 7_900_00, taxClass: 1 }, { salary: 1_500_00, taxClass: 1 }, { salary: 9_200_00, taxClass: 5, church: 'rk' as const },
  ]
  for (const record of cases) {
    const { slip } = person(w.db, { record }).lock('2026-07')
    const net = person(w.db, { record: { ...record, salary: slip.net, netPay: 'all' } }).lock('2026-07')
    expect(net.slip.net).toBe(slip.net)
    expect(net.slip.payout).toBe(slip.net)
    // The monthly tax rises in steps of a twelfth of a euro.
    expect(slip.gross - net.slip.gross).toBeGreaterThanOrEqual(0)
    expect(slip.gross - net.slip.gross).toBeLessThanOrEqual(30)
    expect(net.slip.taxable.regular).toBe(net.slip.gross)
  }
})

test('only the taxes, or only the contributions', async () => {
  const w = await world()
  const of = (netPay: 'tax' | 'social') => person(w.db, { record: { salary: 3_000_00, netPay } }).lock('2026-07').slip
  const tax = of('tax')
  expect(tax.gross - slipTax(tax)).toBe(3_000_00)
  expect(tax.net).toBe(3_000_00 - tax.sv.employee)
  const social = of('social')
  expect(social.gross - social.sv.employee).toBe(3_000_00)
})

test('one-time pay net: beside a gross salary, and beside a net one', async () => {
  const w = await world()
  const plain = person(w.db).lock('2026-07').slip
  const bonus = person(w.db).lock('2026-07', [{ nr: '2030', amount: 2_000_00 }]).slip
  const wanted = bonus.net - plain.net
  const net = person(w.db).lock('2026-07', [{ nr: '2095', amount: wanted }])
  expect(net.slip.net).toBe(bonus.net)
  expect(Math.abs(net.slip.taxable.once - 2_000_00)).toBeLessThanOrEqual(200)
  expect(net.line('2096')!.amount).toBe(net.slip.taxable.once - wanted)
  const both = person(w.db, { record: { salary: 2_500_00, netPay: 'all' } }).lock('2026-07', [{ nr: '2095', amount: 1_000_00 }]).slip
  expect(both.net).toBe(3_500_00)
})
