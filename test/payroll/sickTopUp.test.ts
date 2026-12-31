/** Krankengeldzuschuss of the public service (§ 22 TVöD, § 22 TV-L, § 23 TV-Ärzte/VKA). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { topUpDays } from '../../src/core/payroll/sickTopUp.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pensionFund, person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const week = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
const sick = (id: number, start: string, end: string) => ({ id, kind: 'sick' as const, start, end })
const days = (start: string, month: string, absences: ReturnType<typeof sick>[], rule: 'years' | 'doctors' | 'training' = 'years') => topUpDays({ start, end: null, week }, month, absences, rule)

describe('days with a top-up', () => {
  const long = [sick(1, '2026-03-02', '2026-12-31')]
  test('six weeks of pay, then up to the end of week 13 after one year and week 39 after three', () => {
    // 2 March + 42 days = 13 April, + 13 weeks = 1 June, + 39 weeks = 30 November
    expect(days('2024-06-01', '2026-04', long)).toMatchObject({ from: '2026-04-13', to: '2026-04-30', days: 18 })
    expect(days('2024-06-01', '2026-05', long)).toMatchObject({ days: 31, until: '2026-05-31' })
    expect(days('2024-06-01', '2026-06', long)).toMatchObject({ days: 0 })
    expect(days('2020-01-01', '2026-11', long)).toMatchObject({ from: '2026-11-01', to: '2026-11-29', days: 29 })
  })
  test('years completed during the illness count (§ 22 Abs. 3 Satz 2)', () => {
    expect(days('2025-08-01', '2026-05', [sick(1, '2026-03-02', '2026-08-31')])).toMatchObject({ days: 31 })
    expect(days('2026-01-01', '2026-05', [sick(1, '2026-03-02', '2026-08-31')])).toMatchObject({ days: 0 })
    expect(days('2023-08-01', '2026-07', [sick(1, '2026-03-02', '2026-08-31')])).toMatchObject({ days: 31 })
  })
  test('within a calendar year pay and top-up end together after 13 or 39 weeks, not for doctors', () => {
    // 60 days in spring: 42 of pay and 18 of top-up. 31 days of 91 are left for the next illness, all within the six weeks of pay.
    const two = [sick(1, '2026-01-05', '2026-03-05'), sick(2, '2026-08-03', '2026-12-31')]
    expect(days('2024-06-01', '2026-10', two)).toMatchObject({ days: 0 })
    expect(days('2024-06-01', '2026-10', two, 'doctors')).toMatchObject({ from: '2026-10-01', days: 31 })
  })
  test('trainees: only after an accident at work, up to week 26', () => {
    expect(days('2025-09-01', '2026-08', long, 'training')).toMatchObject({ days: 30, until: '2026-08-30' })
  })
})

describe('in the payroll', () => {
  const pay = (own: Partial<PayrollSettings['publicPay']> = {}): Partial<PayrollSettings> => ({ publicPay: { ...payrollSettings(testClient(w.db)).publicPay, ...own } })
  const clerk = (record: Partial<RecordInput> = {}, own: Partial<PayrollSettings['publicPay']> = {}) => {
    const p = person(w.db, { record: { week, salary: 0, start: '2024-06-01', tariff: newPlace('tvoed-vka', 'E8', 3, '2024-06-01'), ...record }, settings: pay(own) })
    return { ...p, ill: () => (setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-08-31' }), p) }
  }
  const entry = [{ nr: '6031', rate: 70_00 }]
  test('net pay less 30 days of Krankengeld for a whole month, by days for a part', () => {
    const may = clerk().lock('2026-05').slip
    expect(clerk().ill().lock('2026-05', entry).line('6030')).toMatchObject({ amount: may.net - 30 * 70_00, tax: 'laufend', sv: 'frei' })
    const april = clerk().lock('2026-04').slip
    expect(clerk().ill().lock('2026-04', entry).line('6030')!.amount).toBe(Math.round((april.net * 18) / 30) - 18 * 70_00)
    expect(clerk().ill().lock('2026-06', entry).line('6030')).toBeUndefined()
  })
  test('the Krankengeld changes within a month: each rate for its days, a whole month still has 30', () => {
    const net = clerk().lock('2026-05').slip.net
    const p = clerk().ill()
    const rate = (amount: number, start: string, end: string | null) => w.db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr: '6031', rate: amount, start, end })
    rate(70_00, '2026-03-01', '2026-05-14')
    rate(74_00, '2026-05-15', null)
    const line = p.lock('2026-05').line('6030')!
    expect(line.amount).toBe(net - 14 * 70_00 - 16 * 74_00)
    // Entitled from 13 April: two days before the change of the 15th, sixteen after it.
    const april = clerk().ill()
    const own = (amount: number, start: string, end: string | null) => w.db.insert('payRecurring', { employeeId: april.employeeId, clientId: april.client.id, nr: '6031', rate: amount, start, end })
    own(70_00, '2026-03-01', '2026-04-14')
    own(74_00, '2026-04-15', null)
    const normal = clerk().lock('2026-04').slip.net
    expect(april.lock('2026-04').line('6030')!.amount).toBe(Math.round((normal * 18) / 30) - 2 * 70_00 - 16 * 74_00)
  })
  test('the pension fund gets the levy on the pay of the days, even when the Krankengeld is higher (Anlage 3 Satz 3 ATV)', () => {
    const own = { funds: [pensionFund()] }
    const normal = clerk({}, own).lock('2026-05').line('5141')!.amount
    const p = clerk({}, own).ill().lock('2026-05', [{ nr: '6031', rate: 120_00 }])
    expect(p.line('6030')!.amount).toBe(0)
    expect(p.line('5141')!.amount).toBe(normal)
  })
})
