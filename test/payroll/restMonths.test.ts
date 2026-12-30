import { describe, expect, test } from 'bun:test'
import { keyProblem } from '../../src/core/payroll/keys.ts'
import { type AbsenceKind, newCar } from '../../src/core/payroll/kinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { replacementPay } from '../../src/core/payroll/replacement.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { openYears } from '../../src/server/modules/clients/index.ts'
import { changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

async function make(record: Partial<RecordInput> = {}, away: [AbsenceKind, string, string][] = [], year = 2026) {
  const { db, call } = await world()
  const p = person(db, { record: { parent: true, ...record }, year })
  for (const [kind, start, end] of away) setAbsence(db, p.client.id, { employeeId: p.employeeId, kind, start, end })
  return { db, call, p, clientId: p.client.id }
}
const of = (s: Slip, branch: string) => s.sv.lines.filter((l) => l.branch === branch && l.gesamt).map((l) => [l.year, l.basis, l.gesamt])

describe('a month without a paid day', () => {
  test.each(['workdays', 'calendar', 'thirty'] as const)('has no salary, whatever the way of dividing it: %s', async (partial) => {
    const { db } = await world()
    const job = (record: Partial<RecordInput>, kind: AbsenceKind, start: string, end: string) => {
      const p = person(db, { record: { salary: 3_500_00, ...record }, settings: { partial } })
      setAbsence(db, p.client.id, { employeeId: p.employeeId, kind, start, end })
      return p
    }
    // February has 28 days: thirty less the 28 without pay would leave 2.
    expect(job({}, 'parental', '2026-01-10', '2026-09-09').lock('2026-02').slip.gross).toBe(0)
    expect(job({}, 'sick', '2025-12-01', '2026-03-31').lock('2026-02').slip.gross).toBe(0)
    expect(job({ kind: 'minijob', salary: 500_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2' }, 'unpaid', '2026-01-20', '2026-03-10').lock('2026-02').slip.gross).toBe(0)
  })
  test('a fixed payment for work falls away with the salary and does not stop the run; what somebody types for the month still does', async () => {
    const { db, p, clientId } = await make({}, [['parental', '2026-07-01', '2026-12-31']])
    const fixed = (nr: string, amount: number) => db.insert('payRecurring', { employeeId: p.employeeId, clientId, nr, amount, start: '2026-01-01' })
    fixed('1100', 200_00)
    fixed('4030', 20_00)
    expect(p.lock('2026-06').slip.gross).toBe(4_200_00)
    const { slip } = p.lock('2026-07')
    expect([slip.gross, slip.lines.map((l) => l.nr), slip.sv.employer]).toEqual([0, ['4030'], 0])
    expect(slip.warnings).toContainEqual(expect.stringContaining('„Überstundenvergütung“'))
    expect(() => p.lock('2026-08', [{ nr: '1100', amount: 100_00 }])).toThrow('im ganzen Monat besteht keine Versicherung')
  })
  test('with thirtieths a whole month has thirty, also when the pay changes inside it', async () => {
    const { db } = await world()
    const raise = (month: string, day: string, away?: [string, string]) => {
      const p = person(db, { record: { salary: 3_000_00 }, settings: { partial: 'thirty' } })
      changeEmployee(db, p.client.id, p.employeeId, { salary: 3_300_00 }, { validFrom: `${month}-${day}` })
      if (away) setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: away[0], end: away[1] })
      return p.lock(month).slip.gross
    }
    // 15 × 100 + 15 × 110; in February 14 × 100 + 16 × 110; with ten days of unpaid leave 15 × 100 + 5 × 110.
    expect([raise('2026-07', '16'), raise('2026-02', '15'), raise('2026-07', '16', ['2026-07-22', '2026-07-31'])]).toEqual([3_150_00, 3_160_00, 2_050_00])
  })
})

describe('pay in a month without insurance', () => {
  test('overtime after the end of the job is refused before the run', async () => {
    const { call, p, clientId } = await make({ end: '2026-06-30', endReason: 'employee', iban: 'DE02120300000000202051', taxIdNumber: '86095742719' })
    p.lock('2026-06')
    expect(() => p.lock('2026-07', [{ nr: '1100', amount: 300_00 }])).toThrow('das Arbeitsverhältnis ist schon zu Ende')
    const month = await call('payroll.month', { clientId, month: '2026-07' })
    expect(month.findings.filter((f: any) => f.level === 'stop').map((f: any) => f.text)).toEqual([expect.stringContaining('ist laufender Lohn')])
    await expect(call('payroll.approve', { clientId, month: '2026-07' })).rejects.toThrow('Bitte zuerst')
  })
  test('so is overtime in a month of parental leave', async () => {
    const { p } = await make({}, [['parental', '2026-05-01', '2026-12-31']])
    p.lock('2026-06')
    expect(() => p.lock('2026-07', [{ nr: '1100', amount: 300_00 }])).toThrow('im ganzen Monat besteht keine Versicherung')
  })
  test('during a lawful strike the membership of the health insurance goes on: its ceiling has all days (§ 192 Abs. 1 Nr. 1 SGB V)', async () => {
    for (const [kind, health] of [['strike', 150], ['unexcused', 99]] as const) {
      const { p } = await make({}, [[kind, '2026-02-10', '2026-04-30']])
      const before = ['2026-01', '2026-02', '2026-03', '2026-04'].map((m) => p.lock(m).slip.sv.regular).reduce((a, b) => a + b, 0) + 4_000_00
      const { once } = p.lock('2026-05', [{ nr: '2030', amount: 60_000_00 }]).slip.sv
      // The pension insurance lasts for one month: 30 + 30 + 9 + 0 + 30 days.
      expect([once.kv, once.rvAlv]).toEqual([(health * 5_812_50) / 30 - before, (99 * 8_450_00) / 30 - before])
    }
  })
  test('a time account paid out after the end counts like one-time pay, with U1 and U2 (circular of 31.03.2009)', async () => {
    const { p } = await make({ end: '2026-06-30', endReason: 'employee' })
    p.lock('2026-06')
    const { slip } = p.lock('2026-07', [{ nr: '1120', amount: 1_000_00 }])
    // 18.6 % of 1,000; room below the ceiling of June: 8,450 − 4,000.
    expect(of(slip, 'rv')).toEqual([[2026, 1_000_00, 186_00]])
    expect([of(slip, 'u1')[0]![1], of(slip, 'u2')[0]![1]]).toEqual([1_000_00, 1_000_00])
    expect(slip.sv.once.total).toBe(1_000_00)
  })
  test('also into the year before when the job ended then, in any month', async () => {
    const { db, p } = await make({ start: '2025-01-01', end: '2025-12-31', endReason: 'employee' }, [], 2025)
    p.lock('2025-12')
    openYears(db, '2026-01-02')
    const { slip } = p.lock('2026-01', [{ nr: '1120', amount: 1_000_00 }])
    expect(of(slip, 'rv')).toEqual([[2025, 1_000_00, 186_00]])
    expect(slip.sv.marchRule).toBe(true)
  })
  test('time off for more than three months: from then on the pay counts like one-time pay (§ 7 Abs. 1a Satz 2 SGB IV)', async () => {
    const { p } = await make({}, [['flex', '2026-03-01', '2026-07-31']])
    p.lock('2026-05')
    const { slip } = p.lock('2026-06')
    expect([slip.days.sv, slip.sv.regular, slip.sv.once.total, slip.problems]).toEqual([0, 0, 4_000_00, undefined])
    expect(of(slip, 'rv')).toEqual([[2026, 4_000_00, 744_00]])
    expect(of(slip, 'u2')[0]![1]).toBe(4_000_00)
  })
})

describe('payments of the employer beside a benefit (§ 23c Abs. 1 SGB IV)', () => {
  const base = { days: 30, inKind: 0, net: 2_400_00, sure: true }
  test('they are free up to the net pay, 50 euros more do no harm, above it all of the excess counts', () => {
    expect(replacementPay({ ...base, paid: 400_00, benefit: 2_050_00 }).pay.charged).toBe(0)
    expect(replacementPay({ ...base, paid: 400_01, benefit: 2_050_00 }).pay.charged).toBe(50_01)
    expect(replacementPay({ ...base, paid: 50_00, benefit: 2_400_00 }).pay.charged).toBe(0)
  })
  const ill: [AbsenceKind, string, string][] = [['sick', '2026-03-01', '2026-12-31']]
  test('a top-up typed as 6030 is checked against the Krankengeld', async () => {
    const { p } = await make({ salary: 3_500_00 }, ill)
    p.lock('2026-05')
    const { slip } = p.lock('2026-06', [{ nr: '6030', amount: 1_500_00 }, { nr: '6032', rate: 65_00 }])
    const { net, charged } = slip.replacement!
    expect(charged).toBe(1_500_00 + 30 * 65_00 - net)
    // Then the days count, and the contributions follow the excess.
    expect([slip.days.sv, slip.sv.regular, of(slip, 'rv')[0]![1]]).toEqual([30, charged, charged])
  })
  test('without the amount of the benefit the hint names the one that is paid', async () => {
    const hint = async (away: [AbsenceKind, string, string]) => (await make({ car: newCar(60_000_00) }, [away])).p.lock('2026-07').slip.warnings.find((x) => x.includes('6032'))
    expect(await hint(['parental', '2026-07-01', '2026-12-31'])).toContain('Bitte das Elterngeld am Tag')
    expect(await hint(['sick', '2026-04-01', '2026-12-31'])).toContain('Bitte das Krankengeld am Tag')
  })
  test('a net pay certified by the program before takes the place of the one worked out here', async () => {
    const { p } = await make({ salary: 3_500_00 }, ill)
    p.lock('2026-05')
    const { replacement } = p.lock('2026-06', [{ nr: '6030', amount: 1_500_00 }, { nr: '6032', rate: 65_00 }, { nr: '6033', amount: 2_300_00 }]).slip
    // 1,500 + 30 × 65 − 2,300.
    expect([replacement!.net, replacement!.charged]).toEqual([2_300_00, 1_150_00])
    // 8 to 31 July: 24 days of 30.
    const part = (await make({ salary: 3_500_00 }, [['sick', '2026-05-27', '2026-12-31']])).p.lock('2026-07', [{ nr: '6030', amount: 1_500_00 }, { nr: '6032', rate: 65_00 }, { nr: '6033', amount: 2_300_00 }]).slip
    expect(part.replacement!.net).toBe(1_840_00)
    expect(part.lines.some((l) => l.nr === '6033')).toBe(false)
  })
  test('a voluntary member pays from the ceiling for the days with pay only, beside the benefit from the excess', async () => {
    const { p } = await make({ salary: 7_000_00, contributionGroup: '9111', car: newCar(150_000_00) }, [['sick', '2026-05-05', '2026-12-31']])
    p.lock('2026-05')
    // Paid until 15 June: half of 5,812.50. The excess of the benefit in kind counts for the other 15 days.
    const [june, july] = ['2026-06', '2026-07'].map((m) => p.lock(m, [{ nr: '6032', rate: 135_00 }]).slip) as [Slip, Slip]
    expect(july.replacement!.charged).toBeGreaterThan(0)
    expect(of(june, 'kv')[0]![1]).toBe(2_906_25 + june.replacement!.charged)
    expect(of(july, 'kv')[0]![1]).toBe(july.replacement!.charged)
    // One-time pay fills what these months left open below the ceiling (§ 23a Abs. 3 SGB IV).
    const august = p.lock('2026-08', [{ nr: '6032', rate: 135_00 }, { nr: '2030', amount: 1_000_00 }]).slip
    expect(of(august, 'kv')[0]![1]).toBe(august.replacement!.charged + 1_000_00)
  })
  test('a benefit in kind that was lowered by hand belongs to the days with pay', async () => {
    const { db, p } = await make({ salary: 3_500_00 }, [['sick', '2026-05-05', '2026-12-31']])
    db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr: '3051', amount: 300_00, start: '2026-01-01' })
    p.lock('2026-05')
    // Paid until 15 June: 22 weekdays, 11 of them paid.
    expect(p.lock('2026-06', [{ nr: '3051', amount: -150_00 }]).slip.replacement).toBeUndefined()
    expect(p.lock('2026-07').slip.replacement!.inKind).toBe(300_00)
  })
  test('until the insurer has told its amount the payment stays free, with a hint', async () => {
    const { p } = await make({ salary: 3_500_00 }, ill)
    p.lock('2026-05')
    const { slip } = p.lock('2026-06', [{ nr: '6030', amount: 1_500_00 }])
    expect([slip.sv.regular, slip.warnings.some((x) => x.includes('Lohnart 6032'))]).toEqual([0, true])
  })
  test('without the amount of a private insurance contributions are due', async () => {
    const { p } = await make({ salary: 7_000_00, contributionGroup: '0110', privateHealth: 700_00, car: newCar(60_000_00) }, ill)
    p.lock('2026-05')
    const { slip } = p.lock('2026-06')
    expect([slip.replacement?.charged, slip.sv.regular, slip.days.sv]).toEqual([600_00, 600_00, 30])
  })
})

describe('top-up to the Kurzarbeitergeld (§ 1 Abs. 1 Nr. 8 SvEV)', () => {
  test('free up to 80 % of the lost pay together with the benefit, the rest is contributable', async () => {
    const { p } = await make({ salary: 4_000_00 })
    const m = p.lock('2026-07', [{ nr: '6000', quantity: 92 }, { nr: '6010', amount: 1_500_00 }])
    const benefit = m.line('6000')!.amount
    // 80 % of 2,000 = 1,600.
    expect([m.line('6010')!.amount, m.line('6011')!.amount]).toEqual([1_600_00 - benefit, 1_500_00 - 1_600_00 + benefit])
    expect(m.slip.sv.regular).toBe(2_000_00 + m.line('6011')!.amount)
  })
  test('pay from a job taken up meanwhile lowers the benefit, and the rate can be set for the month', async () => {
    const plain = (await make()).p.lock('2026-07', [{ nr: '6000', quantity: 92 }]).line('6000')!
    const side = (await make()).p.lock('2026-07', [{ nr: '6000', quantity: 92 }, { nr: '6003', amount: 500_00 }]).line('6000')!
    expect([plain.shortTime!.actual, side.shortTime!.actual]).toEqual([2_000_00, 2_500_00])
    const child = (await make()).p.lock('2026-07', [{ nr: '6000', quantity: 92 }, { nr: '6004', quantity: 67 }]).line('6000')!
    expect([plain.shortTime!.rate, child.shortTime!.rate]).toEqual([2, 1])
  })
  test('allowances that fall away with the lost hours belong to the pay without short-time work (§ 106 Abs. 1 SGB III)', async () => {
    const { slip, line } = (await make()).p.lock('2026-07', [{ nr: '6000', quantity: 92 }, { nr: '6005', amount: 100_00 }])
    expect(line('6000')!.shortTime!.target).toBe(4_100_00)
    // Pension on 2,000, and 80 % of 2,100 borne by the firm alone.
    expect(slip.sv.lines.filter((l) => l.branch === 'rv').map((l) => l.basis)).toEqual([2_000_00, 1_680_00])
    expect(line('6005')).toBeUndefined()
  })
  test('none without unemployment insurance, and 6002 only inside a period of short-time work', async () => {
    const old = await make({ kind: 'pensioner', personGroup: '119', contributionGroup: '3321', birthDate: '1955-04-02' })
    expect(() => old.p.lock('2026-07', [{ nr: '6000', quantity: 92 }])).toThrow('Arbeitslosenversicherung')
    const ill = await make({}, [['sick', '2026-06-20', '2026-07-31']])
    expect(() => ill.p.lock('2026-07', [{ nr: '6002', quantity: 92 }])).toThrow('Zeitraum mit Kurzarbeit')
  })
})

describe('keys', () => {
  test('what the program cannot settle is said in words', () => {
    const say = (personGroup: string, contributionGroup = '1111') => keyProblem({ personGroup, contributionGroup })?.text ?? null
    expect(say('101')).toBeNull()
    expect(say('', '0000')).toBeNull()
    expect(say('109', '6100')).toBeNull()
    expect(say('122')).toBeNull()
    expect(say('117')).toContain('(nicht berufsmäßig unständig Beschäftigte)')
    expect(say('118')).toContain('(berufsmäßig unständig Beschäftigte)')
    expect(say('101', '4111')).toContain('Landwirtschaft')
    expect(say('101', '6500')).toContain('Minijobs')
    expect(say('109', '1111')).toContain('6100')
    expect(say('999')).toContain('gibt es nicht')
  })
  test('they are refused in the form, and an old record stops the approval, not the whole month', async () => {
    const { db, call, p, clientId } = await make()
    await expect(call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-01-01', note: '', patch: { personGroup: '117' } })).rejects.toThrow('unständig')
    const patch = JSON.parse(db.value<string>('SELECT patch FROM employeeChanges WHERE employeeId = ?', [p.employeeId])!)
    db.run('UPDATE employeeChanges SET patch = ? WHERE employeeId = ?', [JSON.stringify({ ...patch, personGroup: '117' }), p.employeeId])
    const month = await call('payroll.month', { clientId, month: '2026-07' })
    expect(month.rows).toHaveLength(1)
    expect(month.findings.filter((f: any) => f.level === 'stop' && f.text.includes('117'))).toHaveLength(1)
  })
})
