import { describe, expect, test } from 'bun:test'
import { checkRecord } from '../../src/core/payroll/checks.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { changeEmployee, employee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const make = async (record: Partial<RecordInput>, year = 2026) => {
  const { db } = await world()
  return { db, p: person(db, { record: { contributionGroup: '9111', parent: true, ...record }, year }) }
}
const line = (s: Slip, gruppe: string) => s.sv.lines.filter((l) => l.gruppe === gruppe).map((l) => [l.basis, l.gesamt, l.arbeitgeber])
const sum = (s: Slip, gruppe: string) => s.sv.lines.filter((l) => l.gruppe === gruppe).reduce((n, l) => n + l.gesamt, 0)

describe('the firm pays for a voluntary member: always from the ceiling, rounded once (§ 240 Abs. 1 SGB V, § 257 Abs. 1 SGB V)', () => {
  test('5,600 in 2026: 14.6, 2.99 and 3.6 % of 5,812.50; the firm bears half of what 5,600 would cost', async () => {
    const { p } = await make({ salary: 5_600_00 })
    const { slip } = p.lock('2026-03')
    expect(line(slip, '9000')).toEqual([[5_812_50, 848_63, 408_80]])
    expect(line(slip, 'ZBF')).toEqual([[5_812_50, 173_79, 83_72]])
    expect(line(slip, 'PVF')).toEqual([[5_812_50, 209_25, 100_80]])
    // Health and care are paid for the employee after the net pay, with the subsidy beside it.
    expect(slip.lines.filter((l) => l.nr === '8020' || l.nr === '9020').map((l) => l.amount)).toEqual([1_231_67, 593_32])
  })
  test('the subsidy can be agreed from the ceiling', async () => {
    const { p } = await make({ salary: 5_600_00, voluntary: { subsidy: 'ceiling' } })
    expect(line(p.lock('2026-03').slip, '9000')).toEqual([[5_812_50, 848_63, 424_31]])
  })
  test('2027: 930.75, 190.61 and 229.50 from 6,375', async () => {
    const { p } = await make({ salary: 7_000_00 }, 2027)
    const { slip } = p.lock('2027-03')
    expect(['9000', 'ZBF', 'PVF'].map((g) => sum(slip, g))).toEqual([930_75, 190_61, 229_50])
  })
  test('one-time pay does not raise the contribution, but the subsidy up to its half', async () => {
    const { p } = await make({ salary: 4_000_00 })
    const { slip } = p.lock('2026-07', [{ nr: '2000', amount: 6_000_00 }])
    expect(line(slip, '9000')).toEqual([[5_812_50, 848_63, 424_31]])
    expect(slip.sv.lines.find((l) => l.branch === 'rv')!.basis).toBe(8_450_00)
  })
  test('the first month of unpaid leave costs the whole contribution, and the employee bears it', async () => {
    const { db, p } = await make({ salary: 7_000_00 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-06-01', end: '2026-06-30' })
    expect(line(p.lock('2026-06').slip, '9000')).toEqual([[5_812_50, 848_63, 0]])
  })
  test('without a claim to Krankengeld the reduced rate of 14.0 % counts (§ 243 SGB V)', async () => {
    const { p } = await make({ salary: 7_000_00, privateSickPay: false })
    expect(line(p.lock('2026-03').slip, '9000')).toEqual([[5_812_50, 813_75, 406_88]])
  })
})

describe('members who pay the insurer themselves', () => {
  test('the subsidy comes with the pay: 7.3 + 1.495 % and 1.8 % of the pay', async () => {
    const { p } = await make({ salary: 5_000_00, contributionGroup: '0110', voluntary: { selfPays: true } })
    const { slip } = p.lock('2026-03')
    expect(slip.subsidy).toEqual({ kv: 439_75, pv: 90_00, fund: 0 })
    expect(slip.lines.filter((l) => /^(9020|9011|8020|9010)$/.test(l.nr)).map((l) => [l.nr, l.amount])).toEqual([['9011', 90_00], ['9020', 439_75]])
    expect(slip.sv.lines.filter((l) => l.branch === 'kv' || l.branch === 'pv')).toEqual([])
  })
  test('the group may say 0111: care insurance is paid by the member too', async () => {
    const { p } = await make({ salary: 5_000_00, contributionGroup: '0111', voluntary: { selfPays: true } })
    const { slip } = p.lock('2026-03')
    expect(slip.subsidy).toEqual({ kv: 439_75, pv: 90_00, fund: 0 })
    expect(slip.sv.lines.filter((l) => l.branch === 'kv' || l.branch === 'pv')).toEqual([])
    const { db, p: open } = await make({ salary: 5_000_00, contributionGroup: '0111' })
    expect(checkRecord(employee(db, open.client.id, open.employeeId, '2026-03-01'), '2026-03', 40).map((f) => f.field)).toContain('contributionGroup')
  })
})

describe('short-time work of a voluntary member (§ 257 Abs. 1, § 249 Abs. 2 SGB V)', () => {
  // 6,000 a month, half of the 184 hours lost: 3,000 paid, 80 % of 3,000 = 2,400 count as lost pay.
  const half = [{ nr: '6000', quantity: 92 }]
  test('the contribution stays at the ceiling', async () => {
    const { p } = await make({ salary: 6_000_00 })
    const { slip } = p.lock('2026-07', half)
    // Firm: 3,000 × 7.3 % + 2,400 × 14.6 %.
    expect(line(slip, '9000')).toEqual([[5_812_50, 848_63, 219_00 + 350_40]])
    expect(sum(slip, '0001')).toBe(0)
  })
  test('after an application for lower contributions the pay and the lost pay count, all in the groups of voluntary members', async () => {
    const { p } = await make({ salary: 6_000_00, voluntary: { reducedFrom: '2026-07-01' } })
    const { slip } = p.lock('2026-07', half)
    expect(line(slip, '9000').map((l) => l[0])).toEqual([3_000_00, 2_400_00])
    expect(line(slip, 'PVF').map((l) => l[0])).toEqual([3_000_00, 2_400_00])
    expect([sum(slip, '0001'), sum(slip, '1000'), sum(slip, 'ZBP')]).toEqual([0, 0, 0])
    // Without the benefit the ceiling counts again.
    expect(line(p.lock('2026-08').slip, '9000')[0]![0]).toBe(5_812_50)
  })
})

describe('lost pay of short-time work', () => {
  test('it uses up the ceilings for later one-time pay (§ 23a Abs. 3 SGB IV)', async () => {
    const { p } = await make({ contributionGroup: '1111', salary: 5_000_00 })
    // Half of the planned hours of each month are lost: 2,500 paid, 2,000 count as lost pay.
    for (const [m, days] of [['01', 22], ['02', 20], ['03', 22], ['04', 22], ['05', 21], ['06', 22]] as const) p.lock(`2026-${m}`, [{ nr: '6000', quantity: days * 4 }])
    const { slip } = p.lock('2026-07', [{ nr: '2030', amount: 30_000_00 }])
    // 7 × 5,812.50 − 6 × 4,500 − 5,000 = 8,687.50; 7 × 8,450 − 32,000 = 27,150.
    expect([slip.sv.once.kv, slip.sv.once.rvAlv]).toEqual([8_687_50, 27_150_00])
  })
  test('the employer bears the reduced contribution on it as well (§ 249 Abs. 2 Nr. 3 SGB V)', async () => {
    const { p } = await make({ contributionGroup: '3111', salary: 3_000_00 })
    const { slip } = p.lock('2026-07', [{ nr: '6000', quantity: 92 }])
    expect(line(slip, '3000')).toEqual([[1_500_00, 210_00, 105_00], [1_200_00, 168_00, 168_00]])
    expect(line(slip, 'ZBP')[1]).toEqual([1_200_00, 35_88, 35_88])
  })
  test('subsidy for a private insurance: the whole rate on the lost pay, then half of the premium that is left (§ 257 Abs. 2 SGB V)', async () => {
    const { p } = await make({ contributionGroup: '0110', salary: 8_000_00, privateHealth: 700_00, privateCare: 100_00 })
    const { slip } = p.lock('2026-07', [{ nr: '6000', quantity: 92 }])
    // Lost pay up to the ceiling: 1,812.50 × 17.5 % = 317.19, half of the other 382.81 = 191.40. Care: 65.25 + 17.37.
    expect(slip.subsidy).toEqual({ kv: 508_59, pv: 82_62, fund: 0 })
  })
})

describe('one-time pay and the subsidy for earlier months (§ 257 Abs. 2 SGB V, § 23a Abs. 3 SGB IV)', () => {
  const hint = (warnings: string[]) => warnings.find((x) => x.includes('Lohnart 9012'))
  test('private insurance: the most that is left below the ceilings of the months before', async () => {
    const { p } = await make({ salary: 4_000_00, contributionGroup: '0110', privateHealth: 900_00, privateCare: 100_00 })
    p.lock('2026-05')
    expect(hint(p.lock('2026-06').slip.warnings)).toBeUndefined()
    const { slip } = p.lock('2026-07', [{ nr: '2010', amount: 6_000_00 }])
    // Paid 8.75 % of 4,000 = 350.00 of 450.00, twice; the care subsidy was half the premium already. The bonus leaves 6,000 − 1,812.50.
    expect(hint(slip.warnings)).toContain('für Mai 2026 bis Juni 2026')
    expect(hint(slip.warnings)).toContain('höchstens 200,00 €')
  })
  test('no more for a month that began with the job when half of the premium for its days is paid', async () => {
    const { p } = await make({ contributionGroup: '0110', start: '2026-06-21', salary: 8_250_00, privateHealth: 600_00, privateCare: 90_00 })
    // 10 of 30 days: 100.00 and 15.00 are half of the premium for them.
    expect(p.lock('2026-06').slip.subsidy).toMatchObject({ kv: 100_00, pv: 15_00 })
    p.lock('2026-07')
    expect(p.lock('2026-08', [{ nr: '2030', amount: 5_000_00 }]).slip.warnings.filter((x) => x.includes('höheren Zuschuss'))).toEqual([])
  })
  test('what is paid later goes to the certificate and is not asked for again', async () => {
    const { p } = await make({ salary: 4_000_00, contributionGroup: '0110', privateHealth: 900_00, privateCare: 100_00 })
    p.lock('2026-06')
    const { slip } = p.lock('2026-07', [{ nr: '2010', amount: 6_000_00 }, { nr: '9012', amount: 100_00 }])
    expect(hint(slip.warnings)).toBeUndefined()
    expect(certificate([slip]).lines['24b']).toBe(550_00)
    expect([slip.sv.regular, slip.taxable.regular]).toEqual([4_000_00, 4_000_00])
  })
})

test('premiums that stay in the record when the private insurance ends count no more (§ 39b Abs. 2 Satz 5 Nr. 3 EStG)', async () => {
  const { db } = await world()
  const july = (record: Partial<RecordInput>, patch?: Partial<RecordInput>) => {
    const p = person(db, { record })
    if (patch) changeEmployee(db, p.client.id, p.employeeId, patch as object, { validFrom: '2026-07-01' })
    return p.lock('2026-07').slip.tax.regular.wage
  }
  const before = { contributionGroup: '0110', privateHealth: 600_00, privateCare: 90_00, salary: 7_000_00 }
  expect([july(before, { contributionGroup: '9111' }), july({ salary: 7_000_00, contributionGroup: '9111' })]).toEqual([1_429_16, 1_429_16])
  expect([july(before, { contributionGroup: '1111', salary: 5_000_00 }), july({ salary: 5_000_00 })]).toEqual([781_66, 781_66])
  // Back in the private insurance they are there again.
  expect(july({ ...before, contributionGroup: '9111' }, { contributionGroup: '0110' })).toBe(july(before))
})
