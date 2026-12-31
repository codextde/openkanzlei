import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { certificate, contributionRows, contributions } from '../../src/core/payroll/reports.ts'
import { type Slip, svParts } from '../../src/core/payroll/slip.ts'
import { changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

/** Two periods in July 2026: 1 to 15 July has 11 of the 23 working days, 16 to 31 July has 12. A whole month has 30 SV days, so the second has 15 of them too. */
async function changed(record: Partial<RecordInput>, patch: Partial<RecordInput>, validFrom = '2026-07-16') {
  const { db } = w
  const p = person(db, { record })
  changeEmployee(db, p.client.id, p.employeeId, patch as object, { validFrom })
  return { db, p }
}
const list = (slip: Slip) => [{ slip, before: null }]
const parts = (slip: Slip) => svParts(slip).map((p) => [p.from, p.to, p.days, p.regular])

describe('a month with another insurer or group from the 16th has two periods (§ 1 Abs. 2 BVV, § 28a Abs. 1 SGB IV)', () => {
  test('each insurer gets the contributions of its days', async () => {
    const { p } = await changed({}, { insurer: '15027365' })
    const { slip } = p.lock('2026-07')
    // 4,000 × 11/23 = 1,913.04, the rest is 2,086.96.
    expect(parts(slip)).toEqual([['2026-07-01', '2026-07-15', 15, 1_913_04], ['2026-07-16', '2026-07-31', 15, 2_086_96]])
    expect(slip.days.sv).toBe(30)
    const groups = contributions(list(slip))
    // 7.3 % of each, doubled; pension 9.3 %.
    expect([groups.get('67450665')!['1000'], groups.get('67450665')!['0100']]).toEqual([279_30, 355_82])
    expect([groups.get('15027365')!['1000'], groups.get('15027365')!['0100']]).toEqual([304_70, 388_18])
    expect(contributionRows(list(slip)).map((r) => [r.insurer, r.days, r.pay])).toEqual([['67450665', 15, 1_913_04], ['15027365', 15, 2_086_96]])
    expect([slip.gross, slip.net]).toEqual([4_000_00, slip.gross - slip.tax.regular.wage - slip.sv.employee])
  })
  test('each period has its own ceiling: twice 5,812.50 × 15/30, in a long month no more than that of a month (§ 223 Abs. 2 Satz 2 SGB V)', async () => {
    const { p } = await changed({ salary: 13_800_00, contributionGroup: '1111' }, { insurer: '15027365' })
    const { slip } = p.lock('2026-07')
    expect(svParts(slip).map((x) => [x.counted.kv, x.counted.rvAlv])).toEqual([[2_906_25, 4_225_00], [2_906_25, 4_225_00]])
  })
  test('from compulsory to private health insurance: the subsidy counts for the second period only', async () => {
    const { p } = await changed({ salary: 7_000_00 }, { contributionGroup: '0110', privateHealth: 900_00, privateCare: 90_00 })
    const { slip } = p.lock('2026-07')
    expect(svParts(slip).map((x) => x.contributionGroup)).toEqual(['1111', '0110'])
    // 7,000 × 12/23 = 3,652.17, ceiling 2,906.25 × 8.75 % = 254.30, but at most half of 900 × 15/30.
    expect(slip.subsidy.kv).toBe(225_00)
    expect(slip.sv.lines.filter((l) => l.branch === 'kv').map((l) => [l.part, l.basis])).toEqual([[0, 2_906_25]])
  })
  test('from private insurance to a voluntary one the firm pays for: each period has its own subsidy, and the month can be locked', async () => {
    const { p } = await changed({ salary: 8_000_00, contributionGroup: '0110', privateHealth: 600_00, privateCare: 90_00 }, { contributionGroup: '9111', privateHealth: 0, privateCare: 0 }, '2026-06-16')
    const { slip, line } = p.lock('2026-06')
    // Half of 600 and 90 for 15 of 30 days. Then 8.795 % and 1.8 % of the ceiling of 2,906.25.
    expect(slip.lines.filter((l) => /^90/.test(l.nr)).map((l) => [l.nr, l.amount, l.lstb])).toEqual([['9010', 150_00, '24b'], ['9011', 22_50, '24c'], ['9020', 307_92, '24a']])
    expect(slip.subsidy).toEqual({ kv: 150_00, pv: 22_50, fund: 0 })
    // 2,906.25 × (14.6 % + 2.99 %) = 511.21, half of it from the firm.
    expect(certificate([slip]).lines).toMatchObject({ '24a': 255_61, '24b': 150_00, '24c': 74_81 })
    expect(line('8020')!.amount).toBe(slip.sv.lines.filter((l) => l.part === 1 && ['kv', 'kvZusatz', 'pv'].includes(l.branch)).reduce((n, l) => n + l.gesamt, 0))
  })
  test('from private to compulsory insurance: the subsidy for the first days is one to a private insurance (line 24b, § 257 Abs. 2 SGB V)', async () => {
    const { p } = await changed({ salary: 5_500_00, contributionGroup: '0110', privateHealth: 600_00, privateCare: 90_00 }, { contributionGroup: '1111', privateHealth: 0, privateCare: 0 }, '2026-06-16')
    const { line } = p.lock('2026-06')
    expect([line('9010')?.amount, line('9010')?.lstb, line('9020')]).toEqual([150_00, '24b', undefined])
  })
  test('ten days of private insurance: half of 10/30 of the premium, on joining as after a change (§ 257 Abs. 2 Satz 2 SGB V, § 61 Abs. 2 SGB XI)', async () => {
    const premiums = { contributionGroup: '0110', privateHealth: 600_00, privateCare: 90_00 }
    const joined = person(w.db, { record: { salary: 8_250_00, ...premiums, start: '2026-06-21' } }).lock('2026-06').slip
    const { p } = await changed({ salary: 8_250_00, contributionGroup: '9111' }, premiums, '2026-06-21')
    const split = p.lock('2026-06').slip
    // 7 of 22 working days: 2,625.00. Half of the contribution would be 8.75 % of 1,937.50 = 169.53.
    expect([joined.gross, joined.days.sv, joined.subsidy.kv, joined.subsidy.pv]).toEqual([2_625_00, 10, 100_00, 15_00])
    expect(split.lines.filter((l) => /^901/.test(l.nr)).map((l) => l.amount)).toEqual([100_00, 15_00])
    // The tax takes premium and subsidy as amounts of a month (PKPV and PKPVAGZ in the flow chart of the Ministry of Finance): a third of the tax on three times the pay, but for cents of the table for days.
    const month = person(w.db, { record: { salary: 7_875_00, ...premiums } }).lock('2026-06').slip
    expect(month.subsidy).toMatchObject({ kv: 300_00, pv: 45_00 })
    expect(Math.abs(3 * joined.tax.regular.wage - month.tax.regular.wage)).toBeLessThan(40)
  })
  test('a member who pays the insurer himself and then lets the firm pay: both subsidies are booked', async () => {
    const { p } = await changed({ salary: 8_000_00, contributionGroup: '0110', voluntary: { selfPays: true, subsidy: 'pay', reducedFrom: null } }, { contributionGroup: '9111', voluntary: null }, '2026-06-16')
    const { slip } = p.lock('2026-06')
    // 8.795 % of 2,906.25 with the pay, 1.8 % for care.
    expect(slip.lines.filter((l) => l.nr === '9020').map((l) => l.amount).toSorted()).toEqual([255_60, 307_92])
    expect(slip.subsidy).toEqual({ kv: 255_60, pv: 52_31, fund: 0 })
  })
  test('from a Minijob to a normal job: flat contributions and 2 percent tax for the first days, tax features for the rest', async () => {
    const mini = { kind: 'minijob' as const, salary: 500_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2' as const }
    const { p } = await changed(mini, { kind: 'employee', salary: 4_000_00, personGroup: '101', contributionGroup: '1111', taxMode: 'elstam' })
    const { slip } = p.lock('2026-07')
    // 500 × 11/23 = 239.13; 4,000 × 12/23 = 2,086.96.
    expect(parts(slip).map((x) => x[3])).toEqual([239_13, 2_086_96])
    expect(slip.taxable.regular).toBe(2_086_96)
    const groups = contributions(list(slip))
    expect(groups.get('98000006')).toMatchObject({ '6000': 31_09, '0500': 35_87, St: 4_78 })
    expect(groups.get('67450665')!['1000']).toBe(304_70)
    expect([slip.sv.midijob, slip.sv.flatTax]).toEqual([false, 4_78])
  })
  test('one-time pay belongs to the last period, and the year goes on with the days of both', async () => {
    const { p } = await changed({}, { insurer: '15027365' })
    const { slip } = p.lock('2026-07', [{ nr: '2000', amount: 1_000_00 }])
    expect(svParts(slip).map((x) => x.once.total)).toEqual([0, 1_000_00])
    expect(contributions(list(slip)).get('15027365')!['0100']).toBe(574_18) // 2 × 9.3 % of 3,086.96
  })
  test('a change on the last day leaves each period at least one day; February has thirty as well', async () => {
    const days = async (validFrom: string) => svParts((await changed({}, { insurer: '15027365' }, validFrom)).p.lock(validFrom.slice(0, 7)).slip).map((x) => x.days)
    expect([await days('2026-07-31'), await days('2026-07-02'), await days('2026-02-15'), await days('2026-06-16')]).toEqual([[29, 1], [1, 29], [14, 16], [15, 15]])
  })
  // The month has 30 days, its longest period gives up the one too many: a 360th of the yearly limit counts for every calendar day of a short one (§ 1 Abs. 1 BVV, § 223 Abs. 3 SGB V).
  test('a change on the 29th or 30th of a long month: pay below the ceiling is charged in full', async () => {
    const at = async (validFrom: string, record: Partial<RecordInput> = {}, patch: Partial<RecordInput> = { insurer: '15027365' }) => (await changed({ parent: true, ...record }, patch, validFrom)).p.lock('2026-07').slip
    const figures = (slip: Slip) => svParts(slip).map((x) => [x.days, x.regular, x.counted.kv, x.counted.rvAlv])
    // 2 and 3 of the 23 working days; 5,812.50 × 2/30 = 387.50 and × 3/30 = 581.25.
    expect(figures(await at('2026-07-30'))).toEqual([[28, 3_652_17, 3_652_17, 3_652_17], [2, 347_83, 347_83, 347_83]])
    expect(figures(await at('2026-07-29'))).toEqual([[27, 3_478_26, 3_478_26, 3_478_26], [3, 521_74, 521_74, 521_74]])
    // Two short periods beside a long one.
    const { db, p } = await changed({}, { insurer: '15027365' }, '2026-07-03')
    changeEmployee(db, p.client.id, p.employeeId, { insurer: '67450665' }, { validFrom: '2026-07-30' })
    expect(svParts(p.lock('2026-07').slip).map((x) => x.days)).toEqual([2, 26, 2])
    // A trainee with 1,200 becomes an employee: 21/23 of 1,200 and 2/23 of 4,000.
    const trainee = await at('2026-07-30', { kind: 'trainee', salary: 1_200_00, personGroup: '102' }, { kind: 'employee', salary: 4_000_00, personGroup: '101' })
    expect(figures(trainee)[1]).toEqual([2, 347_83, 347_83, 347_83])
    // 7.3, 1.495, 9.3, 1.3 and 1.8 percent of 1,095.65: 79.98 + 16.38 + 101.90 + 14.24 + 19.72; of 347.83: 25.39 + 5.20 + 32.35 + 4.52 + 6.26.
    expect(trainee.sv.employee).toBe(232_22 + 73_72)
    // 1,500 a month: 130.43 in 2 days are 1,956.45 a month, below 2,000 (§ 20 Abs. 2 SGB IV).
    expect(svParts(await at('2026-07-30', { salary: 1_500_00 })).map((x) => x.midijob)).toEqual([true, true])
  })
  // § 23a Abs. 1 Satz 3 and Abs. 2 SGB IV; circular on the insolvency levy of 3 November 2010, 3.3.3: it follows the part of the job it is paid for.
  test('one-time pay in the month in which the job becomes a short-term one belongs to the insured period', async () => {
    const short = { kind: 'shortterm' as const, salary: 2_000_00, personGroup: '110', contributionGroup: '0000', taxMode: 'flat25' as const }
    const { p } = await changed({ parent: true }, short)
    const { slip } = p.lock('2026-07', [{ nr: '2000', amount: 2_000_00 }])
    const of = (branch: string) => slip.sv.lines.filter((l) => l.branch === branch && l.basis).map((l) => [l.part, l.basis, l.arbeitnehmer])
    // 1,913.04 + 2,000.00 up to 15 July: 9.3 percent and 1.3 percent. The year began in July: 5,812.50 × 15/30 = 2,906.25 leave 993.21 in the health insurance, 8,450 × 15/30 = 4,225 are enough.
    expect(svParts(slip).map((x) => x.once.total)).toEqual([2_000_00, 0])
    expect([of('rv'), of('alv'), of('insolvenzgeld').map((x) => x.slice(0, 2))]).toEqual([[[0, 3_913_04, 363_91]], [[0, 3_913_04, 50_87]], [[0, 3_913_04], [1, 1_043_48]]])
    expect(of('kv')).toEqual([[0, 2_906_25, 212_16]])
  })
  test('pay beside sick pay: the base is that of a month without the change (§ 23c Abs. 1 SGB IV)', async () => {
    const [split, whole] = await Promise.all([{ insurer: '15027365' }, null].map(async (patch) => {
      const { db } = w
      const p = person(db)
      setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-05-01', end: '2026-07-20' })
      if (patch) changeEmployee(db, p.client.id, p.employeeId, patch, { validFrom: '2026-07-11' })
      return p.lock('2026-07', [{ nr: '6030', amount: 1_500_00 }, { nr: '6032', quantity: 1, rate: 90_00 }]).slip
    }))
    // 4,000 × 9/23 = 1,565.22 for the work from the 21st, and 1,500.00 for the 20 days of sick pay, ten in each period.
    expect([whole!.replacement!.charged, whole!.sv.counted.kv, split!.sv.counted.kv]).toEqual([1_500_00, 3_065_22, 3_065_22])
    expect(parts(split!)).toEqual([['2026-07-01', '2026-07-10', 10, 750_00], ['2026-07-11', '2026-07-31', 20, 2_315_22]])
  })
  test('a raise alone makes no second period', async () => {
    const { p } = await changed({}, { salary: 5_000_00 })
    expect(p.lock('2026-07').slip.sv.parts).toBeUndefined()
  })
})

test('back in the month in which the insurance ended: 9 days of unpaid leave and 7 days of work stand apart (§ 7 Abs. 3 Satz 1 SGB IV)', async () => {
  const { db } = w
  const p = person(db)
  setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-07-10', end: '2026-08-24' })
  p.lock('2026-07')
  const { slip } = p.lock('2026-08')
  // 25 to 31 August: 5 of 21 working days.
  expect(parts(slip)).toEqual([['2026-08-01', '2026-08-09', 9, 0], ['2026-08-25', '2026-08-31', 7, 952_38]])
})
