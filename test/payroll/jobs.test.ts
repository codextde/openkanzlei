/**
 * Several insured jobs at once (§ 22 Abs. 2, § 20 Abs. 2a SGB IV).
 * Examples: joint principles of the insurers of 12 November 2014 on several jobs (numbers in the test names);
 * Mobil Krankenkasse and TK for 2026 (January 2026); Haufe HI15344235 for the Übergangsbereich 2026.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { jobFindings } from '../../src/core/payroll/jobChecks.ts'
import { shareOnce, shareRegular } from '../../src/core/payroll/jobs.ts'
import { type Job, type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { type JoinerForm, toRecord, zOffer } from '../../src/server/modules/hr/joiners.ts'
import { getClient } from '../../src/server/access.ts'
import { computeRun } from '../../src/server/modules/payroll/run.ts'
import { saveInsurerAnswer } from '../../src/server/modules/payroll/requests.ts'
import { addMovement, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const job = (pay: number, o: Partial<Job> = {}): Job => ({ employer: 'Andere GmbH', pay, start: '2024-01-01', end: null, contributionGroup: '1111', ...o })

describe('joint principles 2014', () => {
  const [kv, rv] = [4_125_00, 6_050_00]
  test('examples 1 to 3: each pay up to the ceiling, then by proportion', () => {
    expect(shareRegular(2_350_00, 1_900_00, kv).base).toBe(2_280_88)
    expect(shareRegular(1_900_00, 2_350_00, kv).base).toBe(1_844_12)
    expect(shareRegular(2_350_00, 1_900_00, rv)).toEqual({ base: 2_350_00, elsewhere: 1_900_00, total: 4_250_00 })
    expect(shareRegular(6_500_00, 1_000_00, rv).base).toBe(5_191_84)
    expect(shareRegular(1_000_00, 6_050_00, rv).base).toBe(858_16)
    expect(shareRegular(2_000_00, 4_125_00, kv).base).toBe(1_346_94)
    expect(shareRegular(4_300_00, 2_000_00, rv).base).toBe(4_129_37)
  })
  test('example 7: one-time pay of both in the same month shares the room of 1,000', () => {
    expect(shareOnce(2_200_00, 950_00, 1_000_00)).toBe(512_82)
    expect(shareOnce(950_00, 2_200_00, 1_000_00)).toBe(487_18)
    expect(shareOnce(3_000_00, 0, 9_000_00)).toBe(3_000_00)
  })
})

describe('in the pay run', () => {
  const bases = (salary: number, jobs: Job[], month = '2026-07') => {
    const { slip } = person(w.db, { record: { salary, jobs } }).lock(month)
    const base = (branch: string) => slip.sv.lines.find((l) => l.branch === branch)!.basis
    return { slip, kv: base('kv'), pv: base('pv'), rv: base('rv'), alv: base('alv'), u2: base('u2') }
  }
  test('5,000 here, 3,600 there, July 2026', () => {
    expect(bases(5_000_00, [job(3_600_00)])).toMatchObject({ kv: 3_379_36, pv: 3_379_36, rv: 4_912_79, alv: 4_912_79, u2: 4_912_79 })
    expect(bases(3_600_00, [job(5_000_00)])).toMatchObject({ kv: 2_433_14, rv: 3_537_21 })
  })
  test('8,500 here is cut to the ceilings before the proportion', () => {
    expect(bases(8_500_00, [job(1_300_00)])).toMatchObject({ kv: 4_750_11, rv: 7_323_33 })
  })
  test('a job that starts on the 26th counts with what it pays in the month; a Minijob and an ended job do not count', () => {
    // 5,000 + 3,600 × 5/30 = 5,600: below the ceiling of 5,812.50.
    expect(bases(5_000_00, [job(3_600_00, { start: '2026-07-26' })]).kv).toBe(5_000_00)
    expect(bases(5_000_00, [job(600_00, { contributionGroup: '6500' }), job(4_000_00, { end: '2026-06-30' })]).kv).toBe(5_000_00)
  })
  test('two small jobs together in the Übergangsbereich: 350 and 370', () => {
    const { slip, rv } = bases(350_00, [job(370_00)])
    expect(slip.sv.midijob).toBe(true)
    expect(rv).toBe(259_19)
    expect(slip.sv.lines.find((l) => l.branch === 'rv')!.basisArbeitnehmer).toBe(81_42)
    expect(bases(370_00, [job(350_00)]).rv).toBe(274_01)
    // Alone 1,500 is in the zone; with 1,000 elsewhere it is above 2,000.
    expect(bases(1_500_00, []).slip.sv.midijob).toBe(true)
    expect(bases(1_500_00, [job(1_000_00)]).slip.sv.midijob).toBe(false)
  })
  test('one-time pay: the pay elsewhere uses up the room as well (no. 3.1)', () => {
    // July alone: ceiling RV 8,450 − 4,000 − 4,000 = 450; KV: 8,000 is above 5,812.50, nothing left.
    const { slip } = person(w.db, { record: { jobs: [job(4_000_00)], start: '2026-07-01' } }).lock('2026-07', [{ nr: '2000', amount: 3_000_00 }])
    expect(slip.sv.once).toMatchObject({ kv: 0, pv: 0, rvAlv: 450_00 })
  })
  test('months before the one-time pay count with both jobs', () => {
    // June and July: 16,900 − 4 × 4,000 = 900.
    const { lock } = person(w.db, { record: { jobs: [job(4_000_00)], start: '2026-06-01' } })
    lock('2026-06')
    expect(lock('2026-07', [{ nr: '2000', amount: 3_000_00 }]).slip.sv.once.rvAlv).toBe(900_00)
  })
  test('subsidy for private health insurance is shared by both employers (§ 257 Abs. 2 Satz 5 SGB V)', () => {
    // Half of the premium of 700 is 350; 6,000 cut to 5,812.50 of 11,625 is one half.
    const { slip } = person(w.db, { record: { salary: 6_000_00, contributionGroup: '0110', privateHealth: 700_00, jobs: [job(6_000_00, { contributionGroup: '0110' })] } }).lock('2026-07')
    expect(slip.subsidy.kv).toBe(175_00)
  })
})

test('one-time pay of both jobs in the Übergangsbereich: the formula takes all of it, the levies only the regular pay (circular of 20.12.2022, 4.3.4.2)', () => {
  const p = person(w.db, { record: { salary: 220_00, parent: true, jobs: [job(1_700_00)] } })
  saveInsurerAnswer(w.db, p.client.id, p.employeeId, '2026-07', { totalKv: null, totalRv: null, onceKv: null, onceRv: null, otherOnce: 50_00 })
  const { slip } = p.lock('2026-07', [{ nr: '2030', amount: 30_00 }])
  const base = (branch: string) => slip.sv.lines.find((l) => l.branch === branch)!.basis
  // 220 + 1,700 + 30 + 50 = 2,000, where the base is the pay itself: 2,000 × 250 / 2,000. Levies: 1,908.33 from 1,920 × 220 / 1,920.
  expect([base('kv'), base('rv'), base('u2')]).toEqual([250_00, 250_00, 218_66])
})

describe('answer of the health insurer', () => {
  test('its totals replace the statement of the employee and are paid as a correction', async () => {
    const { client, employeeId, lock } = person(w.db, { record: { salary: 5_000_00, jobs: [job(2_000_00)] } })
    lock('2026-07')
    await w.call('payroll.saveInsurerAnswer', { clientId: client.id, employeeId, month: '2026-07', totalKv: 8_600_00, totalRv: 8_600_00, onceKv: null, onceRv: null, otherOnce: 0 })
    const next = lock('2026-08')
    const correction = w.db.one<{ data: string }>("SELECT data FROM payslips WHERE employeeId = ? AND month = '2026-07' AND payMonth = '2026-08'", [employeeId])!
    const line = (JSON.parse(correction.data) as typeof next.slip).sv.lines.find((l) => l.branch === 'kv')!
    expect(line.basis).toBe(3_379_36)
  })
  test('its SV days set the ceiling, when a job elsewhere lasted longer than the employee said', async () => {
    const { client, employeeId, lock } = person(w.db, { settings: { partial: 'calendar' }, record: { start: '2026-07-16', salary: 5_000_00, jobs: [job(6_000_00, { start: '2026-07-16' })] } })
    await w.call('payroll.saveInsurerAnswer', { clientId: client.id, employeeId, month: '2026-07', totalKv: 8_600_00, totalRv: 8_600_00, onceKv: null, onceRv: null, otherOnce: 0, days: 30 })
    // 5,000 × 16 / 31 = 2,580.65, of it 5,812.50 / 8,600.
    expect(lock('2026-07').slip.sv.lines.find((l) => l.branch === 'kv')!.basis).toBe(1_744_19)
  })
})

describe('hints', () => {
  const texts = (record: Partial<RecordInput>) => jobFindings(zRecord.parse({ firstName: 'Kim', lastName: 'Muster', start: '2024-01-01', ...record }), '2026-07').map((f) => f.text).join(' ')
  test('nothing to say without other jobs, and a reminder when only the switch is on', () => {
    expect(texts({ salary: 4_000_00 })).toBe('')
    expect(texts({ salary: 4_000_00, otherJobs: true })).toContain('fehlt das Entgelt')
  })
  test('several Minijobs are added up (§ 8 Abs. 2 SGB IV): limit of 603 in 2026', () => {
    const mini = { kind: 'minijob', personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', salary: 350_00, otherJobs: true } as const
    expect(texts({ ...mini, jobs: [job(253_00, { contributionGroup: '6500' })] })).toBe('')
    expect(texts({ ...mini, jobs: [job(253_01, { contributionGroup: '6500' })] })).toContain('603,01')
    expect(texts({ ...mini, jobs: [job(400_00, { contributionGroup: '6500', end: '2026-06-30' })] })).not.toContain('603')
  })
  test('compulsory health insurance ends above 77,400 a year from all insured jobs', () => {
    expect(texts({ salary: 4_000_00, otherJobs: true, jobs: [job(2_450_00)] })).toBe('')
    expect(texts({ salary: 4_000_00, otherJobs: true, jobs: [job(2_450_01)] })).toContain('77.400')
    expect(texts({ salary: 4_000_00, otherJobs: true, jobs: [job(4_000_00, { contributionGroup: '6100' })] })).not.toContain('77.400')
  })
  test('pension contributions of a Minijob above the ceiling of 8,450 come back only on request (no. 6)', () => {
    expect(texts({ salary: 8_200_00, contributionGroup: '9111', otherJobs: true, jobs: [job(300_00, { contributionGroup: '6100' })] })).toContain('Antrag')
    expect(texts({ salary: 8_000_00, contributionGroup: '9111', otherJobs: true, jobs: [job(300_00, { contributionGroup: '6100' })] })).toBe('')
  })
})

test('other jobs from the joiner form arrive with their pay and group', () => {
  const offer = zOffer.parse({ kind: 'employee', start: '2026-10-01', salary: 1_600_00 })
  const other = (employer: string, kind: string, pay: number) => ({ employer, kind, pay, since: '2025-04-01' })
  const form = { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', insurance: 'public', children: [], otherJobs: [other('A GmbH', 'main', 900_00), other('B GmbH', 'minijob', 300_00)] } as unknown as JoinerForm
  expect(zRecord.parse(toRecord(form, offer))).toMatchObject({ otherJobs: true, jobs: [{ employer: 'A GmbH', pay: 900_00, start: '2025-04-01', end: null, contributionGroup: '1111' }, { employer: 'B GmbH', pay: 300_00, contributionGroup: '6100' }] })
})

describe('one after the other at the same firm: the ceilings for one-time pay count all of them (§ 23a Abs. 3 Satz 2 SGB IV)', () => {
  const kim = { salary: 3_000_00, week: [8, 8, 8, 8, 8, 0, 0], parent: true }
  test('two in earlier months, and one in the same month that is not settled yet', () => {
    const p = person(w.db, { record: { ...kim, start: '2026-01-01', end: '2026-02-28' }, settings: { partial: 'calendar' } })
    const again = (record: Partial<RecordInput>) => createEmployee(w.db, p.client.id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', taxClass: 1, insurer: '67450665', ...kim, start: '2026-01-01', ...record })
    p.lock('2026-01')
    p.lock('2026-02')
    again({ start: '2026-07-01', end: '2026-07-10' })
    const third = again({ start: '2026-07-21', end: '2026-07-31' })
    addMovement(w.db, p.client.id, { employeeId: third, month: '2026-07', nr: '2030', amount: 14_000_00 })
    const { slip } = computeRun(w.db, getClient(w.db, p.client.id), '2026-07', false).find((r) => r.employeeId === third)!
    // 60 + 10 + 11 = 81 days: 69,750 x 81 / 360 = 15,693.75, less 6,000, 10/31 and 11/31 of 3,000.
    expect(slip.sv.once.kv).toBe(15_693_75 - 6_000_00 - 967_74 - 1_064_52)
  })
})
