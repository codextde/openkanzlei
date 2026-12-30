import { describe, expect, setSystemTime, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { contributionRows, contributions } from '../../src/core/payroll/reports.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { noticeRows, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const make = async (record: Partial<RecordInput>) => {
  const { db } = await world()
  return { db, p: person(db, { record: { parent: true, ...record } }) }
}
const mini = { kind: 'minijob' as const, personGroup: '109', contributionGroup: '6100', taxMode: 'flat2' as const, salary: 100_00 }
const pension = (s: Slip) => s.sv.lines.filter((l) => l.branch === 'rv').map((l) => [l.basis, l.arbeitnehmer, l.arbeitgeber])
const of = (s: Slip, branch: string) => s.sv.lines.filter((l) => l.branch === branch).map((l) => [l.basis, l.arbeitnehmer, l.arbeitgeber])

describe('minimum base of 175 euros in a Minijob (§ 163 Abs. 8 SGB VI)', () => {
  const job = (pay: number, contributionGroup: string) => ({ employer: 'Laden', start: '2025-01-01', end: null, pay, contributionGroup })
  test('two Minijobs share it: 100 and 50 make 150, here count 175 × 100/150', async () => {
    const { p } = await make({ ...mini, otherJobs: true, jobs: [job(50_00, '6100')] })
    // 116.67 × 18.6 % = 21.70, the employer has 15 % of 100.
    expect(pension(p.lock('2026-07').slip)).toEqual([[116_67, 6_70, 15_00]])
  })
  test('above 175 together, or beside an insured job, the real pay counts', async () => {
    const many = await make({ ...mini, otherJobs: true, jobs: [job(80_00, '6100')] })
    expect(pension(many.p.lock('2026-07').slip)).toEqual([[100_00, 3_60, 15_00]])
    const main = await make({ ...mini, otherJobs: true, jobs: [job(2_500_00, '1111')] })
    expect(pension(main.p.lock('2026-07').slip)).toEqual([[100_00, 3_60, 15_00]])
  })
  test('another job without its pay leaves the minimum base', async () => {
    const { p } = await make({ ...mini, otherJobs: true })
    expect(pension(p.lock('2026-07').slip)).toEqual([[175_00, 17_55, 15_00]])
  })
  test('it is cut to the days up to the end of the sick pay, not for unpaid leave', async () => {
    const ill = await make(mini)
    setAbsence(ill.db, ill.p.client.id, { employeeId: ill.p.employeeId, kind: 'sick', start: '2026-06-01', end: '2026-09-30' })
    // Paid until 12 July: 8 of 23 working days, 34.78; insured for a month more; 175 × 12/30 = 70.
    expect(pension(ill.p.lock('2026-07').slip)).toEqual([[70_00, 7_80, 5_22]])
    const away = await make(mini)
    setAbsence(away.db, away.p.client.id, { employeeId: away.p.employeeId, kind: 'unpaid', start: '2026-07-13', end: '2026-07-31' })
    expect(pension(away.p.lock('2026-07').slip)[0]![0]).toBe(175_00)
  })
})

describe('Übergangsbereich (§ 20 Abs. 2a SGB IV)', () => {
  test('another job without its pay: ordinary contributions', async () => {
    const { p } = await make({ salary: 1_200_00, otherJobs: true })
    const { slip } = p.lock('2026-07')
    expect([slip.sv.midijob, of(slip, 'rv')]).toEqual([false, [[1_200_00, 111_60, 111_60]]])
  })
  test('one-time pay in a month of Krankengeld follows the formulas when the usual pay does', async () => {
    const { db, p } = await make({ salary: 1_500_00 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-01', end: '2026-08-31' })
    for (const m of ['2026-04', '2026-05']) p.lock(m)
    const { slip } = p.lock('2026-06', [{ nr: '2030', amount: 300_00 }])
    // 300 is below the Minijob limit: F × 300, borne by the employer alone (§ 20 Abs. 2a Satz 6 SGB IV).
    expect(slip.sv.midijob).toBe(true)
    expect([slip.sv.employee, of(slip, 'rv')[0]![1]]).toEqual([0, 0])
    expect(of(slip, 'rv')[0]![0]).toBeLessThan(300_00)
  })
})

describe('voluntary service and training', () => {
  const service = { kind: 'volunteer' as const, personGroup: '123', contributionGroup: '1111', salary: 450_00 }
  test('volunteers: the employer bears all, U2 but no U1 (§ 20 Abs. 3 Nr. 2 SGB IV)', async () => {
    const { p } = await make(service)
    const { slip } = p.lock('2026-07')
    expect(slip.sv.employee).toBe(0)
    expect([of(slip, 'u1'), of(slip, 'u2').length, of(slip, 'alv')]).toEqual([[], 1, [[450_00, 0, 11_70]]])
  })
  test('right after an insured job the unemployment insurance counts the Bezugsgröße: 2 × 1.3 % of 3,955 (§ 344 Abs. 2 SGB III)', async () => {
    const { p } = await make({ ...service, serviceAfterJob: true })
    expect(of(p.lock('2026-07').slip, 'alv')).toEqual([[3_955_00, 0, 102_84]])
  })
  test('pensioners in the service are charged the same way', async () => {
    const { p } = await make({ ...service, personGroup: '119', contributionGroup: '3321', birthDate: '1955-04-02' })
    const { slip } = p.lock('2026-07')
    expect([slip.sv.employee, of(slip, 'u1')]).toEqual([0, []])
  })
  test('training outside a firm: no levies when the Agentur für Arbeit pays for it (§ 11 Abs. 2 Nr. 3 AAG)', async () => {
    const trainee = { kind: 'trainee' as const, personGroup: '122', contributionGroup: '1111', salary: 700_00 }
    const paid = (await make({ ...trainee, fundedTraining: true })).p.lock('2026-07').slip
    expect([of(paid, 'u1'), of(paid, 'u2'), of(paid, 'rv')]).toEqual([[], [], [[700_00, 65_10, 65_10]]])
    const own = (await make(trainee)).p.lock('2026-07').slip
    expect([of(own, 'u1').length, of(own, 'u2').length]).toEqual([1, 1])
    const small = (await make({ ...trainee, salary: 300_00 })).p.lock('2026-07').slip
    expect(small.sv.employee).toBe(0)
  })
  test('prescribed internship without pay: 1 % of the Bezugsgröße counts, the firm bears it (§ 162 Nr. 1 SGB VI, § 344 Abs. 2 SGB III)', async () => {
    const { p } = await make({ kind: 'intern', personGroup: '105', contributionGroup: '0110', salary: 0 })
    const { slip } = p.lock('2026-07')
    // 39.55 × 9.3 % = 3.68 and × 1.3 % = 0.51, doubled.
    expect(slip.sv.lines.map((l) => [l.branch, l.basis, l.arbeitnehmer, l.arbeitgeber])).toEqual([['rv', 39_55, 0, 7_36], ['alv', 39_55, 0, 1_02]])
    expect([slip.gross, slip.payout, slip.sv.levies]).toEqual([0, 0, 0])
  })
})

describe('what the levies count (§ 7 Abs. 2 AAG, § 358 Abs. 2 SGB III)', () => {
  const short = { kind: 'shortterm', personGroup: '110', contributionGroup: '0000', insurer: null, taxMode: 'elstam', start: '2026-01-05', salary: 17_00, payKind: 'hourly', week: [6, 6, 6, 6, 6, 0, 0], healthCover: 'statutory' } satisfies Partial<RecordInput>
  const levies = (s: Slip) => ['u1', 'u2', 'insolvenzgeld'].map((b) => of(s, b)[0]?.[0])
  test('a short-term job: free of contributions, but not of the levies; U1 only when it lasts longer than four weeks', async () => {
    const long = (await make({ ...short, limitedUntil: '2026-03-13' })).p.lock('2026-02').slip
    // 20 days of 6 hours at 17.
    expect([long.gross, long.sv.employee, ...levies(long)]).toEqual([2_040_00, 0, 2_040_00, 2_040_00, 2_040_00])
    const brief = (await make({ ...short, start: '2026-02-02', end: '2026-02-27', limitedUntil: '2026-02-27' })).p.lock('2026-02').slip
    expect(levies(brief)).toEqual([undefined, 2_040_00, 2_040_00])
  })
  test('a managing director is no employee in labour law: U2, but no U1 (Hinweise zum AAG of 19.11.2019)', async () => {
    const { p } = await make({ kind: 'director', shareholder: false })
    const { slip } = p.lock('2026-06')
    expect([of(slip, 'u1'), of(slip, 'u2').length]).toEqual([[], 1])
  })
  test('a gift taxed at 30 percent is one-time pay: contributions, but no U1 and U2; one of every month is regular', async () => {
    const once = (await make({ salary: 2_500_00 })).p.lock('2026-07', [{ nr: '3070', amount: 2_400_00 }]).slip
    expect([of(once, 'rv')[0]![0], ...levies(once)]).toEqual([4_900_00, 2_500_00, 2_500_00, 4_900_00])
    const monthly = (await make({ salary: 2_500_00 })).p.lock('2026-07', [{ nr: '3071', amount: 60_00 }]).slip
    expect(levies(monthly)).toEqual([2_560_00, 2_560_00, 2_560_00])
  })
})

test('a second Minijob beside a main job with voluntary health insurance: 13 percent to the Minijob-Zentrale, pension contributions to the insurer (§ 249b SGB V, § 8 Abs. 2 SGB IV)', async () => {
  const { db, p } = await make({ ...mini, salary: 300_00, taxMode: 'elstam', taxClass: 6, start: '2026-05-01', insurer: '15027365' })
  p.lock('2026-05')
  changeEmployee(db, p.client.id, p.employeeId, { kind: 'employee', personGroup: '101', contributionGroup: '6100' }, { validFrom: '2026-06-01', note: '', userId: 1 })
  const { slip } = p.lock('2026-06')
  // 300 × 13 %, and half of 18.6 % for each.
  expect([of(slip, 'kv'), of(slip, 'rv'), of(slip, 'alv'), of(slip, 'pv')]).toEqual([[[300_00, 0, 39_00]], [[300_00, 27_90, 27_90]], [], []])
  expect([...contributions([{ slip, before: null }])].map(([insurer, groups]) => [insurer, groups['6000'] ?? 0, groups['0100'] ?? 0]).sort()).toEqual([['15027365', 0, 55_80], ['98000006', 39_00, 0]])
  expect(contributionRows([{ slip, before: null }]).map((r) => [r.insurer, r.group, r.days, r.pay])).toEqual([['15027365', '6100', 30, 300_00], ['98000006', '6000', 30, 300_00]])
  // With a main job above the ceiling of the health insurance the flat rate still follows the pay.
  const second = await make({ ...mini, kind: 'employee', personGroup: '101', contributionGroup: '6100', salary: 300_00, taxMode: 'elstam', taxClass: 6, insurer: '15027365', otherJobs: true, jobs: [{ employer: 'Laden', start: '2025-01-01', end: null, pay: 6_000_00, contributionGroup: '9111' }] })
  expect(of(second.p.lock('2026-06').slip, 'kv')).toEqual([[300_00, 0, 39_00]])
  setSystemTime(new Date('2026-07-10T08:00:00Z'))
  refreshNotices(db, p.client)
  const list = noticeRows(db, p.client).map(({ draft: d }) => [d.reason, d.start, d.personGroup, d.contributionGroup, d.insurer]).filter(([, start]) => start === '2026-06-01' || start === '2026-05-01')
  setSystemTime()
  expect(list).toEqual(expect.arrayContaining([['32', '2026-05-01', '109', '6100', '98000006'], ['12', '2026-06-01', '101', '6000', '98000006'], ['12', '2026-06-01', '101', '0100', '15027365']]))
})
