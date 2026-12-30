/** Pay for a month of an earlier year is taxed in the month it is paid (§ 38a Abs. 1 Satz 3 EStG, R 39b.2 Abs. 2 Satz 1 Nr. 8 LStR), once, whatever is calculated again later. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { certificate } from '../../src/core/payroll/reports.ts'
import { type Slip, slipTax } from '../../src/core/payroll/slip.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { approveRun, lockRun, storedRun } from '../../src/server/modules/payroll/run.ts'
import { addMovement } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

/** A bonus of 3,000 for November 2026, entered in January 2027. `old`: stored without the figure, as versions before did. */
function late({ old = false } = {}) {
  const { db } = w
  const p = person(db, { record: { salary: 3_500_00 } })
  addFiscalYear(db, p.client.id, '2027-01-01')
  const enter = (month: string, nr: string, more: object) => addMovement(db, p.client.id, { employeeId: p.employeeId, month, nr, ...more })
  const lock = (month: string) => {
    const client = getClient(db, p.client.id)
    const { id } = approveRun(db, client, month)
    if (old) for (const r of db.all<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE runId = ?', [id])) db.update('payslips', r.id, { data: JSON.stringify({ ...JSON.parse(r.data), late: undefined }) })
    return new Map(storedRun(db, lockRun(db, client, id, null, true)).map((r) => [r.month, r]))
  }
  lock('2026-11')
  lock('2026-12')
  enter('2026-11', '2000', { amount: 3_000_00 })
  return { p, enter, lock, january: lock('2027-01') }
}
const taxable = (s: Slip) => s.taxable.regular + s.taxable.once

describe.each([{ old: false }, { old: true }])('a bonus for November paid in January (%p)', (how) => {
  test('January is calculated again: the bonus stays taxed in it', () => {
    const { enter, lock, january } = late(how)
    const first = january.get('2027-01')!.slip
    expect([taxable(january.get('2026-11')!.slip), taxable(first)]).toEqual([3_500_00, 6_500_00])
    enter('2027-01', '1100', { quantity: 1 })
    const { slip, before } = lock('2027-02').get('2027-01')!
    // One hour of a month with 40 a week: 3,500 / (40 × 4.35) = 20.11.
    expect(taxable(slip)).toBe(6_520_11)
    expect(slipTax(slip)).toBeGreaterThanOrEqual(slipTax(first))
    expect(slip.payout - before!.payout).toBeLessThan(20_11)
    expect(certificate([slip]).lines['3']).toBe(6_520_11)
  })
  test('November is calculated once more: only what comes on top is taxed', () => {
    const { enter, lock } = late(how)
    enter('2026-11', '2030', { amount: 100_00 })
    const run = lock('2027-02')
    expect(taxable(run.get('2026-11')!.slip)).toBe(3_500_00)
    expect(taxable(run.get('2027-02')!.slip)).toBe(3_600_00)
  })
  test('a change that makes no difference to November taxes nothing again', () => {
    const { p, lock } = late(how)
    w.db.insert('payRecalc', { employeeId: p.employeeId, clientId: p.client.id, month: '2026-11', reason: 'Test' })
    const run = lock('2027-02')
    expect([[...run.keys()], taxable(run.get('2027-02')!.slip)]).toEqual([['2027-02'], 3_500_00])
  })
})

describe('one-time pay in the year somebody joins (§ 39b Abs. 3 EStG)', () => {
  const hint = (slip: { warnings: string[] }) => slip.warnings.find((x) => x.includes('früheren Arbeitsverhältnissen')) ?? null
  test('the pay of earlier jobs counts for its tax: the slip says how to enter it, and it leaves the certificate alone', async () => {
    const make = () => person(w.db, { record: { start: '2026-10-01', salary: 3_000_00 } })
    const p = make()
    expect(hint(p.lock('2026-10').slip)).toBeNull()
    const { slip } = p.lock('2026-11', [{ nr: '2000', amount: 3_000_00 }])
    expect(hint(slip)).toContain('3.000,00 € für jeden Monat dort')
    // Nine months of 3,000.00 elsewhere, no certificate of them.
    const known = make()
    await w.call('payroll.saveCarry', { clientId: known.client.id, employeeId: known.employeeId, year: 2026, svDays: 0, counted: { kv: 0, pv: 0, rvAlv: 0 }, taxRegular: 27_000_00, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {} })
    known.lock('2026-10')
    const after = known.lock('2026-11', [{ nr: '2000', amount: 3_000_00 }]).slip
    expect([hint(after), slip.tax.once.wage, after.tax.once.wage > 500_00]).toEqual([null, 0, true])
    const { lines, letters } = certificate([after], { '3': 0 })
    expect([lines['3'], letters]).toEqual([6_000_00, ['S']])
  })
  test('not for somebody who came on 1 January, nor for another job (class VI)', () => {
    for (const record of [{ start: '2026-01-01' }, { start: '2026-10-01', taxClass: 6 as const }]) expect(hint(person(w.db, { record }).lock('2026-11', [{ nr: '2000', amount: 3_000_00 }]).slip)).toBeNull()
  })
})
