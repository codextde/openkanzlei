/** Refund of training pay (§ 19 BBTV) and what expires when in the holiday accounts (§ 8 Nr. 7 BRTV, Urlaubskasse Bayern). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { refundDue, trainingPlace, trainingRefund as refunds, trainingScheme } from '../../src/core/payroll/constructionTraining.ts'
import { type ConstructionSettings, newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import type { Db } from '../../src/server/db.ts'
import { holidayAccounts } from '../../src/server/modules/payroll/construction.ts'
import { trainingRefunds } from '../../src/server/modules/payroll/constructionTraining.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let db: Db
beforeAll(async () => void (db = (await world()).db))
const soka = trainingScheme('bau', 'west')!
const refund = (from: string, month: string, pay: number, office: boolean) => refunds(soka, from, office, [{ month, pay, agreed: pay }])[0]!.refund
const bau = (own: Partial<ConstructionSettings> = {}): ConstructionSettings => ({ ...noConstruction, fund: 'bau', ...own })

describe('refund of training pay', () => {
  test('example of SOKA-BAU: 10, 6 and 1 month with 20 percent on top', () => {
    const pay = [1_122_00, 1_351_00, 1_610_00]
    const years = [0, 0, 0]
    for (let n = 0; n < 36; n++) {
      const month = `${2023 + Math.floor((n + 7) / 12)}-${String(((n + 7) % 12) + 1).padStart(2, '0')}`
      const place = trainingPlace('2023-08-01', month)!
      years[place.year - 1]! += refund('2023-08-01', month, pay[place.year - 1]!, false)
    }
    expect(years).toEqual([13_464_00, 9_727_20, 1_932_00])
  })
  test('technical and commercial trainees: 10 and 4 months', () => {
    const at = (month: string) => refund('2025-09-01', month, 1_000_00, true)
    expect([at('2025-09'), at('2026-06'), at('2026-07'), at('2026-09'), at('2026-12'), at('2027-01'), at('2027-09')]).toEqual([1_200_00, 1_200_00, 0, 1_200_00, 1_200_00, 0, 0])
    expect(trainingPlace('2025-09-01', '2025-08')).toBeNull()
  })
  test('from the payroll: months of the year, and who still needs an entry', () => {
    const trainee = { kind: 'trainee' as const, birthDate: '2006-04-02', salary: 1_080_00, start: '2026-01-01' }
    const p = person(db, { settings: { construction: bau() }, record: { ...trainee, construction: { ...newConstruction(), trainingFrom: '2025-09-01' } } })
    p.lock('2026-06')
    p.lock('2026-07')
    const [row] = trainingRefunds(db, p.client, 2026).rows
    expect(row!.months.map((m) => [m.at, m.year, m.refund])).toEqual([['2026-06', 1, 1_296_00], ['2026-07', 1, 0]])
    const q = person(db, { settings: { construction: bau() }, record: trainee })
    q.lock('2026-06')
    expect(trainingRefunds(db, q.client, 2026).rows[0]).toMatchObject({ open: true, refund: 0 })
    expect(trainingRefunds(db, person(db, { settings: { construction: bau({ region: 'berlinWest' }) }, record: trainee }).client, 2026).scheme?.law).toContain('Berliner')
  })
})

describe('what expires when', () => {
  test('Bavaria: the refund of holiday pay is lost on 30 September, after leaving on the 15th of the second month', () => {
    expect(refundDue('2024-08', null)).toBe('2025-09-30')
    expect(refundDue('2024-08', '2024-08-31')).toBe('2024-10-15')
  })
  test('holiday pay for hours of sickness lives three months longer', () => {
    const p = person(db, { year: 2025, settings: { construction: bau() }, record: { payKind: 'hourly', salary: 20_00, construction: newConstruction(), start: '2024-01-01' } })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2025-09-01', end: '2025-11-30' })
    p.lock('2025-11')
    // 20 working days of 8 hours, 12.5 percent of 20.00 €
    expect(holidayAccounts(db, p.client, 2026)[0]!.sick).toEqual([{ year: 2025, pay: 400_00, until: '2027-03-31' }])
    expect(holidayAccounts(db, p.client, 2027)[0]!.sick).toEqual([{ year: 2025, pay: 400_00, until: '2027-03-31' }])
  })
})
