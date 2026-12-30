/** Altersteilzeit with the examples of the joint circular of 02.11.2010 (3.1.3, 3.8), H 3.28 LStH 2026 and the BMF letter on provisions of 28.03.2007. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { creditState, creditSteps, extraPensionBase, provision, topUpParts } from '../../src/core/payroll/partialRetirement.ts'
import { newPartialRetirement, type PartialRetirement, pensionStart } from '../../src/core/payroll/partialRetirementKinds.ts'
import { leaveOf } from '../../src/core/hr/vacation.ts'
import { weekHours } from '../../src/core/payroll/kinds.ts'
import { retirementFindings } from '../../src/core/payroll/partialRetirementChecks.ts'
import { withRetirement } from '../../src/core/payroll/partialRetirementHistory.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { accidentPay } from '../../src/core/payroll/accident.ts'
import { periodPay } from '../../src/core/payroll/deuev.ts'
import { type RetirementPay, svParts } from '../../src/core/payroll/slip.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

describe('rules', () => {
  test('extra pension base, examples 1 and 2 of 3.1.3.1 (ceiling 5,500 in 2010)', () => {
    expect(extraPensionBase(1_500_00, 5_500_00, 80)).toBe(1_200_00)
    expect(extraPensionBase(2_950_00, 5_500_00, 80)).toBe(2_000_00)
    // More by agreement goes up to the ceiling itself, 87 % is the circular's own figure.
    expect(extraPensionBase(1_500_00, 5_500_00, 87)).toBe(1_305_00)
    expect(extraPensionBase(3_200_00, 5_500_00, 100)).toBe(2_300_00)
  })
  test('H 3.28 example 1: free of tax only up to the net pay without partial retirement', () => {
    expect(topUpParts(875_00 + 3_000_00, 5_000_00, 2_650_00)).toEqual({ free: 2_350_00, taxed: 1_525_00 })
    expect(topUpParts(875_00, 5_000_00, 2_650_00)).toEqual({ free: 875_00, taxed: 0 })
  })

  const month = (m: string, p: Partial<RetirementPay>): { month: string; pay: RetirementPay } => ({ month: m, pay: { phase: 'work', full: 3_000_00, half: 1_500_00, regular: 1_500_00, extraBase: 1_200_00, topUp: 300_00, taxed: 0, netFull: 0, netHalf: 0, credit: 1_500_00, share: 0, paidOut: 0, room: { health: 3_750_00 - 1_500_00, unemployment: 5_500_00 - 1_500_00, pension: 300_00 }, ...p } })
  const months = (from: number, count: number) => Array.from({ length: count }, (_, i) => `${2010 + Math.floor((from + i - 1) / 12)}-${String(((from + i - 1) % 12) + 1).padStart(2, '0')}`)
  const working = months(7, 12).map((m) => month(m, {}))
  const free = months(13 + 6, 6).map((m) => month(m, { phase: 'leave', credit: -1_500_00, room: { health: 0, unemployment: 0, pension: 300_00 } }))

  test('3.8.2.1 example 1: room for contributions and credit when it ends on 31.12.2011', () => {
    expect(creditState(working.slice(0, 6))).toMatchObject({ credit: 9_000_00, health: 13_500_00, unemployment: 24_000_00, pension: 1_800_00 })
    const end = creditState([...working, ...free])
    expect(end).toMatchObject({ credit: 9_000_00, health: 27_000_00, unemployment: 48_000_00, pension: 5_400_00 })
    expect([end.credit, end.pension].map((n) => Math.min(n, end.credit))).toEqual([9_000_00, 5_400_00])
  })
  test('3.8.2.1 example 2: one-time pay uses up room, below zero counts as zero for the year', () => {
    const paid = [...working.slice(0, 4), month('2010-11', { room: { health: 3_750_00 - 4_000_00, unemployment: 5_500_00 - 4_000_00, pension: 300_00 - 2_500_00 } })]
    expect(creditState(paid)).toMatchObject({ health: 8_750_00, unemployment: 17_500_00, pension: 0 })
  })
  test('3.8.2.2: a raise after the work phase leaves a gap at the end, which is filled with the last month', () => {
    const list = [...months(7, 12).map((m, i) => month(m, { credit: i < 2 ? 1_500_00 : 1_545_00 })), ...months(19, 12).map((m) => month(m, { phase: 'leave', credit: -1_545_00 }))]
    const steps = creditSteps(list, { ...newPartialRetirement('2010-07-01', '2011-07-01', '2012-06-30', 40) })
    expect(steps.find((s) => s.month === '2011-06')!.balance).toBe(18_450_00)
    expect(steps.find((s) => s.month === '2012-05')!.balance).toBe(1_455_00)
    expect(steps.at(-1)).toMatchObject({ month: '2012-06', added: 90_00, used: 1_545_00, balance: 0 })
  })
  test('BMF 28.03.2007, Rz. 14: 24 months of 500 after setting off the refunds, factors of table 1', () => {
    const p = newPartialRetirement('2007-01-01', '2009-01-01', '2010-12-31', 40)
    expect(provision(p, 500_00, '2007-12-31')).toMatchObject({ earned: 6_000_00, factor: 81, tax: 4_860_00 })
    expect(provision(p, 500_00, '2008-12-31')).toMatchObject({ earned: 12_000_00, factor: 93, tax: 11_160_00 })
    expect(provision(p, 500_00, '2009-12-31')).toMatchObject({ earned: 6_000_00, factor: 96, tax: 5_760_00 })
    expect(provision(p, 500_00, '2010-12-31').tax).toBe(0)
  })
})

describe('months', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  const atz = (own: Partial<PartialRetirement> = {}, record: Partial<RecordInput> = {}) => person(w.db, { record: { birthDate: '1964-03-10', parent: true, partialRetirement: { ...newPartialRetirement('2026-01-01', '2027-07-01', '2028-12-31', 40), ...own }, ...record } })
  const rv = (slip: ReturnType<ReturnType<typeof person>['lock']>['slip']) => slip.sv.lines.filter((l) => l.branch === 'rv')

  test('work phase: half the pay, 20 % on top free of tax and contributions, pension contributions on 80 % by the employer', () => {
    const { slip, line } = atz().lock('2026-07')
    expect(line('1095')!.amount).toBe(2_000_00)
    expect(line('6050')).toMatchObject({ amount: 400_00, tax: 'frei', sv: 'frei', lstb: '15' })
    expect(slip.taxable.regular).toBe(2_000_00)
    expect(slip.gross).toBe(2_400_00)
    // 9.3 % each from 2,000; twice 9.3 % from 1,600.
    expect(rv(slip).map((l) => [l.basis, l.arbeitnehmer, l.arbeitgeber])).toEqual([[2_000_00, 186_00, 186_00], [1_600_00, 0, 297_60]])
    expect(slip.partialRetirement).toMatchObject({ phase: 'work', full: 4_000_00, credit: 2_000_00 })
    // The accident insurance counts the whole pay when it is earned (Entstehungsprinzip, §§ 22, 23 SGB IV).
    expect(accidentPay(slip)).toBe(4_000_00)
    const c = certificate([slip])
    expect(c.lines).toMatchObject({ '3': 2_000_00, '15': 400_00, '22a': 186_00, '23a': 186_00 })
  })
  test('Übergangsbereich for the halved pay, whatever it was before (BSG 15.08.2018, B 12 R 4/18 R); not for the extra pension base and the top-up', () => {
    const p = atz({}, { salary: 3_800_00 })
    const { slip, line } = p.lock('2026-07')
    expect(slip.sv.midijob).toBe(true)
    // § 20 Abs. 2a SGB IV with F = 0.6619: 1,900 become 1,885.41, 1,856.84 for the employee. The extra base is 80 percent of 1,900.
    expect(rv(slip).map((l) => [l.basis, l.basisArbeitnehmer, l.arbeitnehmer, l.arbeitgeber])).toEqual([[1_885_41, 1_856_84, 172_69, 177_99], [1_520_00, 0, 0, 282_72]])
    expect(line('6050')!.amount).toBe(380_00)
    // The pension is worked out from the real pay and the extra base.
    expect(periodPay(svParts(slip)[0]!, '2026-07')).toMatchObject({ regular: 3_405_41, pension: 3_420_00 })
  })
  test('leave phase: reduced health rate, no levy U1, credit used up', () => {
    const { slip } = atz({ start: '2024-07-01', leave: '2026-01-01', end: '2027-06-30' }).lock('2026-07')
    const by = (g: string) => slip.sv.lines.find((l) => l.gruppe === g)
    expect(by('3000')!.gesamt).toBe(280_00)
    expect(by('U1')).toBeUndefined()
    expect(by('U2')!.gesamt).toBe(8_80)
    expect(slip.partialRetirement).toMatchObject({ phase: 'leave', credit: -2_000_00 })
    expect(slip.warnings).toEqual([])
  })
  test('net guarantee: pay and top-up reach the agreed share of the net pay without partial retirement', () => {
    const { slip } = atz({ net: 85 }).lock('2026-07')
    const full = person(w.db, { record: { birthDate: '1964-03-10', parent: true } }).lock('2026-07').slip.net
    expect(slip.partialRetirement!.netFull).toBe(full)
    expect(slip.net).toBe(Math.ceil(full * 0.85))
  })
  test('above the full net pay the top-up is taxed and contributable', () => {
    const { slip, line } = atz({ topUp: 90 }).lock('2026-07')
    const { netFull, netHalf } = slip.partialRetirement!
    expect(line('6050')!.amount).toBe(netFull - netHalf)
    expect(line('6051')!.amount).toBe(1_800_00 - (netFull - netHalf))
    expect(slip.taxable.regular).toBe(2_000_00 + line('6051')!.amount)
  })
  test('overtime counts after the extra pension base (circular 3.1.3.2)', () => {
    const { slip } = atz().lock('2026-07', [{ nr: '1100', amount: 500_00 }])
    expect(rv(slip).reduce((n, l) => n + l.basis, 0)).toBe(2_000_00 + 1_600_00 + 500_00)
    expect(slip.sv.counted.kv).toBe(2_500_00)
    expect(slip.partialRetirement!.topUp).toBe(400_00)
  })
  test('paid by the hour: the same pay every month from the agreed hours', () => {
    // 40 h × 13 / 3 × 20.00 = 3,466.67, half of it.
    const { line } = atz({}, { payKind: 'hourly', salary: 20_00 }).lock('2026-07')
    expect(line('1095')).toMatchObject({ amount: 1_733_34, quantity: null })
  })
  test('early end: the credit is paid out, contributions up to the room of each branch, reason 55', () => {
    const p = atz()
    const slips = ['2026-01', '2026-02'].map((m) => p.lock(m).slip)
    const { slip } = p.lock('2026-03', [{ nr: '6052', amount: 6_000_00 }])
    const credit = slip.sv.lines.filter((l) => l.credit)
    const base = (branch: string) => credit.find((l) => l.branch === branch)?.basis
    // Pension: twice 2,000 less 3,600 with contributions = 400 a month.
    expect(slips.length).toBe(2)
    expect({ kv: base('kv'), alv: base('alv'), rv: base('rv'), inso: base('insolvenzgeld'), u1: base('u1') }).toEqual({ kv: 6_000_00, alv: 6_000_00, rv: 1_200_00, inso: 1_200_00, u1: undefined })
    expect(credit.find((l) => l.branch === 'kv')!.gesamt).toBe(876_00)
    expect(slip.taxable.once).toBe(6_000_00)
    const notice = w.db.one<{ data: string }>("SELECT data FROM payNotices WHERE employeeId = ? AND reason = '55'", [p.employeeId])
    expect(JSON.parse(notice!.data)).toMatchObject({ pay: 1_200, start: '2026-03-01', end: '2026-03-31', personGroup: '103' })
  })
})

describe('master data that follow from the agreement', () => {
  const start = { id: 1, validFrom: '2010-01-01', note: null, patch: zRecord.parse({ firstName: 'Ute', lastName: 'Test', start: '2010-01-01', kind: 'employee', salary: 4_000_00, personGroup: '101', contributionGroup: '1111', week: [8, 8, 8, 8, 8, 0, 0] }) }
  const agreed = newPartialRetirement('2026-01-01', '2027-07-01', '2028-12-31', 40)
  const facts = (list: ReturnType<typeof withRetirement<typeof start>>): unknown[][] => list.map((c) => [c.validFrom, c.derived ?? false, c.patch.personGroup, c.patch.contributionGroup, c.patch.week && weekHours({ week: c.patch.week }), c.patch.end])

  test('block model: group 103 with the start, reduced rate and no work with the leave phase, end with the agreement', () => {
    expect(facts(withRetirement([start, { ...start, id: 2, validFrom: '2025-11-01', patch: { partialRetirement: agreed } }] as (typeof start)[]))).toEqual([
      ['2010-01-01', false, '101', '1111', 40, null], ['2025-11-01', false, undefined, undefined, undefined, undefined], ['2026-01-01', true, '103', undefined, undefined, '2028-12-31'], ['2027-07-01', true, undefined, '3111', 0, undefined],
    ])
  })
  test('no leave without work (BAG 9 AZR 481/18): half of the days in the year the leave phase begins in July', () => {
    const sections = withRetirement([{ ...start, patch: { ...start.patch, partialRetirement: agreed } }]).filter((c) => c.patch.week).map((c) => ({ from: c.validFrom, days: c.patch.vacationDays!, daysPerWeek: c.patch.week!.filter(Boolean).length }))
    const leave = (year: number) => leaveOf({ year, start: '2010-01-01', end: '2028-12-31', sections })
    // 181 of 365 days: 30 agreed days and 20 by law.
    expect([leave(2026).total, leave(2027).agreed, leave(2028).total]).toEqual([30, 15, 0])
  })
  test('another job afterwards keeps the general rate; half the hours in the continuous model', () => {
    const on = (p: Partial<PartialRetirement>) => facts(withRetirement([{ ...start, patch: { ...start.patch, partialRetirement: { ...agreed, ...p } } }]))
    expect(on({ further: true }).at(-1)).toEqual(['2027-07-01', true, undefined, undefined, 0, undefined])
    expect(on({ model: 'continuous', leave: null })).toEqual([['2010-01-01', false, '101', '1111', 40, null], ['2026-01-01', true, '103', undefined, 20, '2028-12-31']])
  })
  test('an agreement taken back gives the old values again, an end typed in stays', () => {
    const list = [start, { ...start, id: 2, validFrom: '2026-01-01', patch: { partialRetirement: agreed } }, { ...start, id: 3, validFrom: '2026-05-01', patch: { partialRetirement: null } }] as (typeof start)[]
    expect(facts(withRetirement(list)).at(-1)).toEqual(['2026-05-01', false, '101', undefined, undefined, null])
    const left = [start, { ...start, id: 2, validFrom: '2026-01-01', patch: { partialRetirement: agreed } }, { ...start, id: 3, validFrom: '2026-05-01', patch: { end: '2026-05-31' } }] as (typeof start)[]
    expect(facts(withRetirement(left)).map((x) => x.at(-1))).toEqual([null, undefined, '2026-05-31'])
  })
})

describe('checks', () => {
  test('Regelaltersgrenze, § 235 Abs. 2 SGB VI', () => {
    // Born 1961: 66 years and 6 months; from 1964 on 67 years. Born on the first: completed the day before.
    expect(pensionStart('1961-05-10')).toBe('2027-12-01')
    expect(pensionStart('1964-03-10')).toBe('2031-04-01')
    expect(pensionStart('1964-03-01')).toBe('2031-03-01')
  })
  const record = (p: Partial<PartialRetirement> = {}, r: Partial<RecordInput> = {}) => zRecord.parse({ firstName: 'Ute', lastName: 'Test', start: '2010-01-01', birthDate: '1964-03-10', kind: 'employee', salary: 4_000_00, personGroup: '103', partialRetirement: { ...newPartialRetirement('2026-01-01', '2027-07-01', '2028-12-31', 40), security: 'Bankbürgschaft', shown: '2026-06-30', ...p }, ...r })
  const texts = (e: ReturnType<typeof record>, month = '2026-07') => retirementFindings(e, month).map((f) => `${f.level} ${f.text}`).join('\n')
  test('an agreement as the law asks for has no findings', () => expect(texts(record())).toBe(''))
  test('what the law asks for', () => {
    expect(texts(record({ topUp: 15 }))).toContain('stop Altersteilzeit: Die Aufstockung liegt unter 20 %')
    expect(texts(record({}, { birthDate: '1972-03-10' }))).toContain('erst ab 55 Jahren')
    expect(texts(record({ end: '2031-12-31' }))).toContain('Ab dem 01.04.2031 ist die Regelaltersgrenze erreicht')
    expect(texts(record({ leave: '2028-01-01', end: '2029-12-31' }))).toContain('mehr als drei Jahre')
    expect(texts(record({}, { salary: 1_200_00 }))).toContain('nicht über der Minijob-Grenze')

    expect(texts(record({ security: null }))).toContain('nicht gegen Insolvenz gesichert')
    expect(texts(record({ shown: '2025-12-31' }))).toContain('Nachweis')

  })
})
