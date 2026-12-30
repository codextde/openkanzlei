/** Qualifizierungsgeld (§§ 82a to 82c SGB III), by the Fachliche Weisungen of the Bundesagentur für Arbeit of 21.10.2026, part 2. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { kugRate } from '../../src/core/payroll/kug.ts'
import { qualificationFindings } from '../../src/core/payroll/qualification.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const settings = { since: '2026-01' }
const qualification = { name: 'Mechatronik', start: '2026-07-01', end: '2026-12-31', customer: null, hours: 480, target: 4_000_00, actual: 2_000_00 }
/** 60 percent of the net difference in the month of reference, by the day. */
const daily = Math.round((kugRate(4_000_00, 2026, 1, false) - kugRate(2_000_00, 2026, 1, false)) / 30)
const alone = (slip: ReturnType<ReturnType<typeof person>['lock']>['slip']) => Object.fromEntries(slip.sv.lines.filter((l) => l.basisArbeitnehmer === 0 && l.arbeitnehmer === 0 && ['kv', 'kvZusatz', 'pv', 'rv', 'alv'].includes(l.branch)).map((l) => [l.branch, [l.basis, l.arbeitgeber]]))

describe('Qualifizierungsgeld', () => {
  test('fixed from the month of reference and paid by the day; the pay is cut by the hours of the month, the firm alone bears contributions from 80 percent of the difference', () => {
    const { slip, line, on } = person(w.db, { record: { qualification }, settings }).lock('2026-07')
    expect(line('6070')).toMatchObject({ amount: daily * 30, quantity: 30, text: 'Mechatronik', tax: 'frei', sv: 'frei' })
    // July has 184 working hours, 80 of them training: 4,000 x 104 / 184.
    expect(line('1000')!.amount).toBe(2_260_87)
    // 1,600: 2 x 7.3, 2 x 1.495, 2 x 1.8 and 2 x 9.3 percent, no unemployment insurance (§ 232a Abs. 2 SGB V, § 163 Abs. 6 SGB VI).
    expect(alone(slip)).toEqual({ kv: [1_600_00, 233_60], kvZusatz: [1_600_00, 47_84], pv: [1_600_00, 57_60], rv: [1_600_00, 297_60] })
    expect(slip.sv.lines.filter((l) => ['u1', 'u2', 'insolvenzgeld'].includes(l.branch)).map((l) => l.basis)).toEqual([2_260_87, 2_260_87, 2_260_87])
    expect(certificate([slip]).lines['15']).toBe(daily * 30)
    expect(certificate([slip]).lines['15a']).toBeUndefined()
    expect(on.claims).toBe(0)
  })
  test('leave on two days of the training: 28 days, and the lost pay falls with them (Weisung 6.1.6, example)', () => {
    const { slip, line } = person(w.db, { record: { qualification: { ...qualification, start: '2026-07-02' } }, settings }).lock('2026-07', [{ nr: '6073', quantity: 28 }])
    expect(line('6070')!.amount).toBe(daily * 28)
    expect(alone(slip).rv![0]).toBe(1_493_33)
  })
  test('a training that begins inside the month counts from its first day', () => {
    expect(person(w.db, { record: { qualification: { ...qualification, start: '2026-07-15' } }, settings }).lock('2026-07').line('6070')!.amount).toBe(daily * 17)
  })
  test('hours of the month can be entered; an extra payment of the firm is contributable and lowers the money only above the Soll-Entgelt', () => {
    const p = person(w.db, { record: { qualification }, settings })
    const small = p.lock('2026-07', [{ nr: '6072', quantity: 92 }, { nr: '6071', amount: 300_00 }])
    expect(small.line('1000')!.amount).toBe(2_000_00)
    expect(small.slip.sv.regular).toBe(2_300_00)
    expect(small.line('6070')!.amount).toBe(daily * 30)
    // Not added to the Ist-Entgelt: the lost pay stays (meeting of the insurers of 28.11.2024).
    expect(alone(small.slip).rv![0]).toBe(1_600_00)
    const over = 1_500_00 + daily * 30 - 2_000_00
    expect(p.lock('2026-08', [{ nr: '6071', amount: 1_500_00 }]).line('6070')!.amount).toBe(daily * 30 - over)
  })
  test('pay from another job taken up since counts above 165 euros', () => {
    expect(person(w.db, { record: { qualification }, settings }).lock('2026-07', [{ nr: '6074', amount: 265_00 }]).line('6070')!.amount).toBe(daily * 30 - 100_00)
  })
  test('ends with the training, and nothing is paid beside Krankengeld', async () => {
    const p = person(w.db, { record: { qualification: { ...qualification, end: '2026-08-31' } }, settings })
    await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-07-06', end: '2026-08-31' })
    // Six weeks until 16 August.
    for (const [month, days] of [['2026-07', 30], ['2026-08', 15], ['2026-09', 0]] as const) expect([month, p.lock(month).line('6070')?.quantity ?? 0]).toEqual([month, days])
  })
})

test('who has no claim is stopped before the run', () => {
  const asks = (own: Partial<RecordInput>, q: object = {}) => qualificationFindings(zRecord.parse({ firstName: 'Ina', lastName: 'Vogt', start: '2020-01-01', salary: 4_000_00, contributionGroup: '1111', qualification: { ...qualification, ...q }, ...own })).map((f) => f.level)
  expect(asks({})).toEqual([])
  expect(asks({ contributionGroup: '1101' })).toEqual(['stop'])
  expect(asks({ personGroup: '119', contributionGroup: '3321' })).toEqual(['stop', 'stop'])
  expect(asks({ end: '2026-10-31' })).toEqual(['stop'])
  expect(asks({}, { hours: 100 })).toEqual(['hint'])
  expect(asks({}, { actual: 4_000_00 })).toEqual(['stop'])
})
