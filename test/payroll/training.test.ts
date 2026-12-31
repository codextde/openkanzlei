/** Trainees and doctors of the public service: pay by year of training, yearly bonus, savings, pension fund. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { newPlace, regroup } from '../../src/core/payroll/tariff.ts'
import { shippedTariffs } from '../../src/core/payroll/tariffData.ts'
import { changeEmployee, employee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pensionFund, person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const full = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
const pay = (own: Partial<PayrollSettings['publicPay']> = {}): Partial<PayrollSettings> => ({ publicPay: { ...payrollSettings(testClient(w.db)).publicPay, ...own } })
const someone = (table: string, group: string, step: number, since: string, record: Partial<RecordInput> = {}, own: Partial<PayrollSettings['publicPay']> = {}, year = 2026) =>
  person(w.db, { year, record: { birthDate: '2006-03-10', week: full, salary: 0, start: since, kind: 'trainee', tariff: newPlace(table, group, step, since), ...record }, settings: pay(own) })

describe('trainees', () => {
  test('TVAöD, BBiG: the next year of training pays more, the bonus is 90 percent of November', () => {
    const p = (year = 2026) => someone('tvaoed', 'BBiG', 1, '2025-09-01', {}, {}, year)
    expect(p(2025).lock('2025-11').line('1450')!.amount).toBe(387_98) // 90 % of 1,293.26, four of twelve months
    expect(p().lock('2026-08').line('1020')!.amount).toBe(1_368_26)
    const november = p().lock('2026-11')
    expect(november.line('1020')!.amount).toBe(1_418_20)
    expect(november.line('1450')!.amount).toBe(1_276_38)
    expect(november.line('1450')!.how.join(' ')).toContain('Ausbildungsentgelt für November')
    expect(november.line('1020')!.how.join(' ')).toContain('BBiG, 2. Ausbildungsjahr')
  })
  test('TVAöD, care: 90 percent of the average of August to October', () => {
    // (1,490.69 + 2 × 1,552.07) ÷ 3 = 1,531.61
    expect(someone('tvaoed-pflege', 'Pflege', 1, '2025-09-01').lock('2026-11').line('1450')!.amount).toBe(1_378_45)
    // The first year: September and October only, four of twelve months. 1,415.69 × 90 % × 4/12
    expect(someone('tvaoed-pflege', 'Pflege', 1, '2025-09-01', {}, {}, 2025).lock('2025-11').line('1450')!.amount).toBe(424_71)
  })
  test('TVA-L: 95 percent, a twelfth less for each month without pay', () => {
    const p = () => someone('tval-a', 'BBiG', 2, '2025-09-01', { workState: 'BY', week: [8.02, 8.02, 8.02, 8.02, 8.02, 0, 0], birthDate: '2004-03-10' })
    expect(p().lock('2026-03').line('1020')!.amount).toBe(1_290_96)
    expect(p().lock('2026-04').line('1020')!.amount).toBe(1_350_96)
    const away = p()
    setAbsence(w.db, away.client.id, { employeeId: away.employeeId, kind: 'unpaid', start: '2026-06-01', end: '2026-06-30' })
    // Third year from September: 95 % of 1,400.61 = 1,330.58, eleven of twelve months
    expect(away.lock('2026-11').line('1450')!.amount).toBe(1_219_70)
  })
  test('the employer gives 13.29 to the savings; in the East of the TVA-L 6.65 until 2026', () => {
    const vwl = (table: string, state: string, month: string) => {
      const p = someone(table, 'BBiG', 1, '2025-09-01', { workState: state as 'SN', week: table === 'tvaoed' ? full : [8, 8, 8, 8, 8, 0, 0] }, {}, Number(month.slice(0, 4)))
      w.db.insert('payPlans', { employeeId: p.employeeId, clientId: p.client.id, kind: 'vwl', provider: 'Bausparkasse', employee: 40_00, employer: 0, start: '2025-09-01' })
      return p.lock(month).line('5000')!.amount
    }
    expect(vwl('tvaoed', 'SN', '2026-02')).toBe(13_29)
    expect(vwl('tval-a', 'SN', '2026-02')).toBe(6_65)
    expect(vwl('tval-a', 'SN', '2027-02')).toBe(13_29)
  })
  test('nobody is insured with the pension fund before the 17th birthday (§ 2 Abs. 1 ATV)', () => {
    const p = () => someone('tvaoed', 'BBiG', 1, '2025-09-01', { birthDate: '2009-05-20' }, { funds: [pensionFund()] })
    expect(p().lock('2026-04').line('5140')).toBeUndefined()
    expect(p().lock('2026-06').slip.lines.some((l) => l.nr === '5140')).toBe(true)
  })
  test('taken over after the training: a part of the bonus from each (§ 14 Abs. 4 TVAöD)', () => {
    const p = someone('tvaoed', 'BBiG', 3, '2025-09-01')
    changeEmployee(w.db, p.client.id, p.employeeId, { kind: 'employee', tariff: newPlace('tvoed-vka', 'E5', 2, '2026-07-01') }, { validFrom: '2026-07-01' })
    const salary = employee(w.db, p.client.id, p.employeeId, '2026-07-01').salary
    const { slip } = p.lock('2026-11')
    const line = slip.lines.find((l) => l.nr === '1450')!
    // 85 % of July to September for six months, 90 % of 1,464.02 for the six before
    expect(line.amount).toBe(Math.round((Math.round(salary * 0.85) * 6) / 12) + Math.round((1_317_62 * 6) / 12))
    expect(slip.warnings.join(' ')).toContain('aus der Ausbildung')
  })
})

describe('doctors at municipal hospitals', () => {
  test('pay by step, 40 hours, no yearly bonus and no notice about a missing rate', () => {
    const p = () => someone('tv-aerzte-vka', 'II', 1, '2023-07-01', { kind: 'employee', birthDate: '1988-01-01', week: [8, 8, 8, 8, 8, 0, 0] })
    expect(p().lock('2026-05').line('1000')!.amount).toBe(7_404_11)
    // Step 2 after three years as a specialist
    expect(p().lock('2026-07').line('1000')!.amount).toBe(8_185_40)
    const { slip } = p().lock('2026-11')
    expect(slip.lines.some((l) => l.nr === '1450')).toBe(false)
    expect(slip.warnings.filter((x) => x.includes('Jahressonderzahlung'))).toEqual([])
  })
  test('a higher group starts with its first step; the pay of II, step 6 is kept (§ 20 Abs. 4)', () => {
    const t = shippedTariffs.find((x) => x.id === 'tv-aerzte-vka')!
    expect(regroup(t, newPlace(t.id, 'II', 6, '2025-01-01'), 'III', '2026-07-01')).toMatchObject({ group: 'III', step: 1, since: '2026-07-01', guarantee: 9_698_91 - 9_459_56 })
    expect(regroup(t, newPlace(t.id, 'I', 6, '2025-01-01'), 'II', '2026-07-01')).toMatchObject({ group: 'II', step: 1, guarantee: 0 })
  })
})
