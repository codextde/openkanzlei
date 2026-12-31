import { beforeAll, describe, expect, test } from 'bun:test'
import { casualShares, joinJobs } from '../../src/core/payroll/casual.ts'
import { keyProblem } from '../../src/core/payroll/keys.ts'
import type { EmployeeRecord, RecordInput } from '../../src/core/payroll/record.ts'
import { contributions } from '../../src/core/payroll/reports.ts'
import { type Slip, svParts } from '../../src/core/payroll/slip.ts'
import { svParams } from '../../src/core/payroll/sv.ts'
import { wageTax } from '../../src/core/payroll/tax.ts'
import { getClient } from '../../src/server/access.ts'
import { saveCasualJob } from '../../src/server/modules/payroll/casual.ts'
import { computeRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { slipContent } from '../../src/server/modules/payroll/slipPdf.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const casual: Partial<RecordInput> = { kind: 'casual', personGroup: '118', contributionGroup: '3101', salary: 0, start: '2026-01-01', parent: true }
type Entered = [from: string, to: string, hours: number, pay: number | null]
/** Somebody who works by the job. `lock` enters jobs and locks the month. */
function worker(record: Partial<RecordInput> = {}, settings?: Partial<PayrollSettings>) {
  const p = person(w.db, { record: { ...casual, ...record }, ...(settings ? { settings } : {}) })
  const add = (from: string, to: string, hours: number, pay: number | null) => saveCasualJob(w.db, p.client.id, { employeeId: p.employeeId, from, to, hours, pay })
  return { ...p, add, lock: (month: string, ...jobs: Entered[]) => {
    for (const j of jobs) add(...j)
    return p.lock(month)
  } }
}
const line = (s: Slip, branch: string, part?: number) => s.sv.lines.filter((l) => l.branch === branch && (part === undefined || l.part === part)).map((l) => [l.basis, l.arbeitnehmer, l.arbeitgeber])

describe('unständig Beschäftigte: keys (Anlage 16 of the Gemeinsames Rundschreiben Meldeverfahren)', () => {
  test('by profession there is no unemployment insurance (§ 27 Abs. 3 Nr. 1 SGB III)', () => {
    const say = (personGroup: string, contributionGroup: string) => keyProblem({ personGroup, contributionGroup })?.text ?? null
    for (const group of ['3101', '1101', '0100', '3301', '0000']) expect(say('118', group)).toBeNull()
    for (const group of ['3111', '1111', '0110', '3121']) expect(say('117', group)).toBeNull()
    expect(say('118', '3111')).toContain('§ 27 Abs. 3 Nr. 1 SGB III')
    expect(say('118', '9101')).toContain('0')
    expect(say('117', '6500')).toContain('Minijobs')
  })
  test('the group needs the kind of employment, and this a group of its own', () => {
    expect(() => worker({ kind: 'employee' })).toThrow('unständig')
    expect(() => worker({ personGroup: '101', contributionGroup: '1111' })).toThrow('unständig')
  })
})

describe('contributions of a month: the ceiling of the whole month (§ 232 Abs. 1 SGB V, § 163 Abs. 1 SGB VI, § 57 Abs. 1 SGB XI)', () => {
  test('by profession: two days bear contributions on 2,400, although two days have a ceiling of 387.50', () => {
    const { slip } = worker().lock('2026-03', ['2026-03-03', '2026-03-04', 16, 2_400_00])
    // 14.0 % reduced rate without Krankengeld (§ 243 SGB V), 2.99 % of the insurer, 18.6 % and 3.6 %.
    expect(line(slip, 'kv')).toEqual([[2_400_00, 168_00, 168_00]])
    expect(line(slip, 'kvZusatz')).toEqual([[2_400_00, 35_88, 35_88]])
    expect(line(slip, 'rv')).toEqual([[2_400_00, 223_20, 223_20]])
    expect(line(slip, 'pv')).toEqual([[2_400_00, 43_20, 43_20]])
    expect(line(slip, 'alv')).toEqual([])
    // No claim to continued pay, so no U1; U2 and the Insolvenzgeldumlage as for everybody.
    expect(line(slip, 'u1')).toEqual([])
    expect(line(slip, 'u2')[0]![0]).toBe(2_400_00)
    expect(line(slip, 'insolvenzgeld')).toEqual([[2_400_00, 0, 3_60]])
    expect([slip.gross, slip.days.sv, slip.days.tax, slip.days.hours]).toEqual([2_400_00, 2, 2, 16])
  })
  test('not by profession: only the pension insurance has it, the others the ceiling of the days (§ 341 Abs. 4 SGB III, § 223 Abs. 3 SGB V)', () => {
    const { slip } = worker({ personGroup: '117', contributionGroup: '3111' }).lock('2026-03', ['2026-03-03', '2026-03-04', 16, 2_400_00])
    // 5,812.50 × 2/30 = 387.50 and 8,450 × 2/30 = 563.33.
    expect([line(slip, 'kv')[0]![0], line(slip, 'pv')[0]![0], line(slip, 'alv')[0]![0], line(slip, 'rv')[0]![0]]).toEqual([387_50, 387_50, 563_33, 2_400_00])
    expect(line(slip, 'alv')).toEqual([[563_33, 7_32, 7_32]])
    expect(line(slip, 'u2')[0]![0]).toBe(2_400_00)
  })
  test('several jobs above the ceiling count by their proportion, and no cent is lost (§ 163 Abs. 1 Satz 3 SGB VI, § 232 Abs. 3 SGB V)', () => {
    const { slip } = worker().lock('2026-03', ['2026-03-03', '2026-03-05', 30, 6_000_00], ['2026-03-17', '2026-03-17', 10, 9_000_00])
    // Each up to the ceiling: 6,000 and 8,450 of 8,450; 5,812.50 twice.
    expect(line(slip, 'rv').map(([b]) => b)).toEqual([3_508_65, 4_941_35])
    expect(line(slip, 'kv').map(([b]) => b)).toEqual([2_906_25, 2_906_25])
    expect(svParts(slip).map((p) => [p.from, p.to, p.days, p.regular])).toEqual([['2026-03-03', '2026-03-05', 3, 6_000_00], ['2026-03-17', '2026-03-17', 1, 9_000_00]])
  })
  test('the examples of the joint circular of 21 November 2018, with the ceilings of that year', () => {
    const p = { ...svParams(2026), bbgRvAlvJahr: 78_000_00, bbgKvJahr: 53_100_00, bbgPvJahr: 53_100_00 }
    const part = (from: string, to: string, employee: object = {}) => ({ employee: { personGroup: '118', contributionGroup: '3101', jobs: [], ...employee } as unknown as EmployeeRecord, span: { from, to }, svDays: 2 })
    const two = casualShares([part('2018-10-01', '2018-10-02'), part('2018-10-10', '2018-10-11')], [2_000_00, 5_000_00], '2018-10', p)
    expect(two.map((s) => s.base.rvAlv)).toEqual([1_857_14, 4_642_86])
    // Another employer pays 3,500 for the 16 days from the 15th: 6,500 × 16/30 = 3,466.67 count.
    const [other] = casualShares([part('2018-10-01', '2018-10-02', { jobs: [{ employer: 'Hafen', pay: 6_562_50, start: '2018-10-15', end: '2018-10-30', contributionGroup: '1111' }] })], [7_000_00], '2018-10', p)
    expect([other!.base.rvAlv, other!.elsewhere.rvAlv]).toEqual([4_239_13, 2_260_87])
  })
  test('the total the insurer has reported decides about the share (§ 26 Abs. 4 SGB IV)', () => {
    const p = worker()
    w.db.insert('payInsurerAnswers', { clientId: p.client.id, employeeId: p.employeeId, month: '2026-03', data: JSON.stringify({ totalKv: 11_625_00, totalRv: 16_900_00, onceKv: null, onceRv: null, otherOnce: 0 }) })
    const { slip } = p.lock('2026-03', ['2026-03-03', '2026-03-04', 16, 6_000_00])
    expect([line(slip, 'kv')[0]![0], line(slip, 'rv')[0]![0]]).toEqual([2_906_25, 3_000_00])
  })
  test('days in a row are one job; one over the end of a month is split by its days', () => {
    expect(joinJobs([{ from: '2026-03-05', to: '2026-03-05' }, { from: '2026-03-03', to: '2026-03-04' }, { from: '2026-03-09', to: '2026-03-09' }])).toEqual([{ from: '2026-03-03', to: '2026-03-05' }, { from: '2026-03-09', to: '2026-03-09' }])
    const p = worker()
    p.add('2026-03-30', '2026-04-02', 32, 4_000_00)
    expect([p.lock('2026-03').slip, p.lock('2026-04').slip].map((s) => [s.gross, s.days.sv, s.days.hours])).toEqual([[2_000_00, 2, 16], [2_000_00, 2, 16]])
  })
  test('hours times the hourly pay of the record, with the minimum wage of the month', () => {
    const { slip } = worker({ salary: 12_00 }).lock('2026-03', ['2026-03-03', '2026-03-05', 50, null])
    expect(slip.gross).toBe(600_00)
    expect(slip.warnings.some((t) => t.startsWith('Mindestlohn'))).toBe(true)
  })
  test('a private insurance: half of the premium by the proportion of the jobs, at most half of the reduced contribution (§ 257 Abs. 2 SGB V)', () => {
    const record = { contributionGroup: '0100', privateHealth: 600_00, privateCare: 60_00, privateSickPay: false }
    const { slip } = worker(record).lock('2026-03', ['2026-03-03', '2026-03-04', 16, 3_000_00], ['2026-03-17', '2026-03-17', 8, 1_000_00])
    expect([slip.subsidy.kv, slip.subsidy.pv]).toEqual([300_00, 30_00])
    // 1,000 × (7.0 % + 1.45 %) and 1.8 % are less than half of the premium.
    const small = worker(record).lock('2026-03', ['2026-03-03', '2026-03-04', 16, 2_100_00]).slip
    expect(small.subsidy.kv).toBe(177_45)
  })
  test('Übergangsbereich by profession: the pay of all jobs of the month goes into the formulas, each job bears its proportion (§ 20 Abs. 2a SGB IV)', () => {
    const { slip } = worker().lock('2026-03', ['2026-03-03', '2026-03-04', 16, 700_00], ['2026-03-17', '2026-03-17', 8, 500_00])
    const one = worker().lock('2026-03', ['2026-03-03', '2026-03-04', 24, 1_200_00]).slip
    expect(slip.sv.midijob).toBe(true)
    const whole = line(one, 'rv')[0]![0]!
    expect(whole).toBeLessThan(1_200_00)
    expect(line(slip, 'rv').map(([b]) => b)).toEqual([Math.round((whole * 7) / 12), Math.round((whole * 5) / 12)])
  })
  test('one-time pay has the ceilings of the months with a job, each once (§ 23a Abs. 3 SGB IV)', () => {
    const p = worker()
    p.lock('2026-04', ['2026-04-07', '2026-04-07', 8, 3_000_00], ['2026-04-21', '2026-04-21', 8, 1_000_00])
    p.add('2026-05-05', '2026-05-06', 16, 2_000_00)
    w.db.insert('payMovements', { clientId: p.client.id, employeeId: p.employeeId, month: '2026-05', nr: '2040', amount: 20_000_00, source: 'manual', createdAt: '2026-05-01' })
    const { slip } = p.lock('2026-05')
    // Two months: 2 × 8,450 − 6,000 and 2 × 5,812.50 − 6,000.
    expect([slip.sv.once.rvAlv, slip.sv.once.kv]).toEqual([10_900_00, 5_625_00])
  })
})

describe('wage tax of each job', () => {
  test('by the table for its calendar days, added up (§ 39b Abs. 2 EStG)', () => {
    const { slip } = worker().lock('2026-03', ['2026-03-03', '2026-03-05', 24, 1_500_00], ['2026-03-17', '2026-03-17', 8, 900_00])
    const of = (days: number, regular: number) => wageTax({ year: 2026, days, regular, once: 0, yearly: regular, state: 'BW', employee: { taxClass: 1, factor: null, childAllowance: 0, church: null, spouseChurch: null, allowance: 0, addition: 0, birthDate: '1988-04-02' }, insurance: { pension: true, unemployment: false, health: 'statutory', supplement: 2.99, childless: false, discounts: 0, premium: 0, subsidy: 0 } }).regular.wage
    expect(slip.tax.regular.wage).toBe(of(3, 1_500_00) + of(1, 900_00))
    expect([slip.days.tax, slip.taxable.regular]).toEqual([4, 2_400_00])
    expect(slip.how.wage!.some((t) => t.startsWith('03.03.2026 bis 05.03.2026'))).toBe(true)
  })
  test('no settlement of the year in December: every job is an employment of its own (§ 42b Abs. 1 Satz 1 EStG)', () => {
    const p = worker({ taxIdNumber: '47039488351' }, { yearSettlement: 'always' })
    const months = Array.from({ length: 12 }, (_, n) => `2026-${String(n + 1).padStart(2, '0')}`)
    const slips = months.map((m) => p.lock(m, [`${m}-03`, `${m}-04`, 16, 1_500_00]).slip)
    expect(slips.at(-1)!.tax.regular.wage).toBeGreaterThan(0)
    expect(slips.at(-1)!.payout).toBe(slips[10]!.payout)
  })
  test('25 % flat, with the limits of § 40a Abs. 1 and 4 EStG', () => {
    const { slip } = worker({ taxMode: 'flat25' }).lock('2026-03', ['2026-03-03', '2026-03-08', 48, 900_00])
    expect(slip.tax.flat).toMatchObject([{ nr: '1060', rate: 25, base: 900_00, wage: 225_00 }])
    expect(slip.tax.regular.wage).toBe(0)
    expect(() => worker({ taxMode: 'flat25' }).lock('2026-03', ['2026-03-03', '2026-03-04', 16, 900_00])).toThrow('§ 40a Abs. 4 Nr. 1 EStG')
    expect(worker({ taxMode: 'flat25' }).lock('2026-03', ['2026-03-03', '2026-03-04', 24, 450_00], ['2026-03-10', '2026-03-10', 12, 200_00]).slip.warnings.filter((t) => t.includes('150,00'))).toHaveLength(2)
  })
})

describe('what is no job of less than a week', () => {
  test('seven days in a row, also entered in pieces, a double day, a day outside the employment', () => {
    const p = worker({ end: '2026-06-30' })
    expect(() => p.add('2026-03-02', '2026-03-08', 40, 2_000_00)).toThrow('7 Tage')
    p.add('2026-03-02', '2026-03-05', 32, 2_000_00)
    expect(() => p.add('2026-03-06', '2026-03-08', 24, 800_00)).toThrow('7 Tage')
    expect(() => p.add('2026-03-05', '2026-03-05', 8, 800_00)).toThrow('schon ein Einsatz')
    expect(() => p.add('2026-07-01', '2026-07-01', 8, 800_00)).toThrow('30.06.2026')
    expect(() => p.add('2026-03-20', '2026-03-20', 8, null)).toThrow('Lohn')
  })
  test('pay up to the limit of a Minijob means short-term work (§ 8 Abs. 1 Nr. 2 SGB IV)', () => {
    const p = worker()
    const low = p.lock('2026-03', ['2026-03-03', '2026-03-03', 8, 600_00]).slip
    expect(low.warnings.some((t) => t.includes('Personengruppe 110'))).toBe(true)
    changeEmployee(w.db, p.client.id, p.employeeId, { personGroup: '110', contributionGroup: '0000' }, { validFrom: '2026-04-01' })
    const { slip } = p.lock('2026-04', ['2026-04-07', '2026-04-07', 8, 400_00])
    expect(slip.sv.lines.map((l) => l.branch).sort()).toEqual(['insolvenzgeld', 'u2'])
    expect(slip.sv.employee).toBe(0)
  })
  test('nobody turns from a job by the day into an employee inside one record', () => {
    const p = worker()
    expect(() => changeEmployee(w.db, p.client.id, p.employeeId, { kind: 'employee', personGroup: '101', contributionGroup: '1111' }, { validFrom: '2026-04-01' })).toThrow('getrennte Arbeitsverhältnisse')
  })
  test('a month without a job has no pay slip', () => {
    const p = worker()
    p.add('2026-05-05', '2026-05-05', 8, 900_00)
    const months = ['2026-04', '2026-05'].map((m) => computeRun(w.db, getClient(w.db, p.client.id), m, false).length)
    expect(months).toEqual([0, 1])
  })
})

test('the pay slip tells people by profession that they report to the insurer themselves (§ 199 Abs. 1 Satz 2 SGB V)', () => {
  const paper = (record: Partial<RecordInput>) => {
    const p = worker(record)
    return JSON.stringify(slipContent(getClient(w.db, p.client.id), { slip: p.lock('2026-03', ['2026-03-03', '2026-03-04', 16, 2_400_00]).slip, before: null, number: 1, corrections: [], year: [] }))
  }
  expect(paper({})).toContain('§ 199 Abs. 1 SGB V')
  expect(paper({ personGroup: '117', contributionGroup: '3111' })).not.toContain('§ 199')
})

test('the contribution statement has the reduced health rate, no U1 and nothing for the unemployment insurance', () => {
  const { slip } = worker().lock('2026-03', ['2026-03-03', '2026-03-04', 16, 2_400_00])
  const groups = contributions([{ slip, before: null }]).get('67450665')!
  expect(groups).toMatchObject({ '3000': 336_00, ZBP: 71_76, '0100': 446_40, '0001': 86_40, '0050': 3_60 })
  expect(Object.keys(groups).filter((g) => ['1000', '0010', 'U1'].includes(g) && groups[g as keyof typeof groups])).toEqual([])
})

describe('entry by the day', () => {
  const job = (employeeId: number, more: object = {}) => ({ employeeId, from: '2026-03-03', to: '2026-03-04', hours: 16, pay: 2_400_00, ...more })
  test('what is entered stands in the month, can be changed and taken away, and shows as such beside the other entries', async () => {
    const p = worker({ taxIdNumber: '40817264370', iban: 'DE89370400440532013000', nationality: 'DE' })
    const clientId = p.client.id
    const { id } = await w.call<{ id: number }>('payroll.saveCasualJob', { clientId, month: '2026-03', job: job(p.employeeId, { text: 'Messe' }) })
    const month = () => w.call<{ people: { id: number }[]; jobs: { id: number; from: string; to: string; hours: number; pay: number | null; text: string | null }[] }>('payroll.casualMonth', { clientId, month: '2026-03' })
    expect((await month()).people.map((x) => x.id)).toEqual([p.employeeId])
    expect((await month()).jobs).toMatchObject([{ id, from: '2026-03-03', to: '2026-03-04', hours: 16, pay: 2_400_00, text: 'Messe' }])
    const changed = await w.call<{ id: number }>('payroll.saveCasualJob', { clientId, month: '2026-03', id, job: job(p.employeeId, { to: '2026-03-05', hours: 24 }) })
    expect((await month()).jobs).toMatchObject([{ to: '2026-03-05', hours: 24 }])
    const grid = await w.call<{ movements: { source: string; nr: string }[] }>('payroll.grid', { clientId, month: '2026-03' })
    expect(grid.movements.map((m) => [m.nr, m.source])).toEqual([['1010', 'job']])
    // A cell of the table adds hours without days: that is said before the month is settled.
    await w.call('payroll.setCell', { clientId, month: '2026-03', employeeId: p.employeeId, nr: '1010', value: 3 })
    await expect(w.call('payroll.approve', { clientId, month: '2026-03' })).rejects.toThrow('Einsätze')
    await w.call('payroll.setCell', { clientId, month: '2026-03', employeeId: p.employeeId, nr: '1010', value: null })
    await w.call('payroll.removeMovement', { clientId, id: changed.id })
    expect((await month()).jobs).toEqual([])
  })
  test('whoever may only read the wages enters nothing, and a person of another client sees nothing', async () => {
    const [mine, other] = [worker(), worker()]
    const reader = await user(w, { email: 'reader@a.example', kind: 'client', role: 'client', clients: [{ clientId: mine.client.id, perms: { lohn: 'read' } }] })
    expect(await reader.call('payroll.casualMonth', { clientId: mine.client.id, month: '2026-03' })).toMatchObject({ jobs: [] })
    await expect(reader.call('payroll.saveCasualJob', { clientId: mine.client.id, month: '2026-03', job: job(mine.employeeId) })).rejects.toThrow()
    await expect(reader.call('payroll.casualMonth', { clientId: other.client.id, month: '2026-03' })).rejects.toThrow()
  })
  test('only the month on the page, and only people of this client', async () => {
    const [mine, other] = [worker(), worker()]
    const clientId = mine.client.id
    const save = (month: string, j: object, id?: number) => w.call('payroll.saveCasualJob', { clientId, month, ...(id ? { id } : {}), job: j })
    await expect(save('2026-04', job(mine.employeeId))).rejects.toThrow('April 2026')
    await expect(save('2026-03', job(other.employeeId))).rejects.toThrow('Diesen Mitarbeiter gibt es nicht')
    const theirs = other.add('2026-03-10', '2026-03-10', 8, 900_00)
    await expect(save('2026-03', job(mine.employeeId), theirs)).rejects.toThrow('Diesen Einsatz gibt es nicht')
    expect(w.db.value<string>('SELECT day FROM payMovements WHERE id = ?', [theirs])).toBe('2026-03-10')
    await w.call('payroll.removeMovement', { clientId, id: theirs })
    expect(w.db.value<string>('SELECT day FROM payMovements WHERE id = ?', [theirs])).toBe('2026-03-10')
    const employee = person(w.db).employeeId
    await expect(w.call('payroll.saveCasualJob', { clientId: w.db.value<number>('SELECT clientId FROM employees WHERE id = ?', [employee]), month: '2026-03', job: job(employee) })).rejects.toThrow('nicht als unständig')
  })
})
