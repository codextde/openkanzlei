/** Funds beside SOKA-BAU: refund of training pay, holiday accounts of scaffolders and painters, funds with rates by letter. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { type HolidayMonth, holidayAccount, holidayRest, minimumPay, refundPercent, splitHolidayPay } from '../../src/core/payroll/constructionHoliday.ts'
import { painterAccount, painterRest } from '../../src/core/payroll/constructionPainter.ts'
import { type ConstructionSettings, fundRates, newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import { trainingRefund, trainingScheme } from '../../src/core/payroll/constructionTraining.ts'
import type { Db } from '../../src/server/db.ts'
import { holidayAccounts, saveHolidayCarry } from '../../src/server/modules/payroll/construction.ts'
import { trainingRefunds } from '../../src/server/modules/payroll/constructionTraining.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let db: Db
beforeAll(async () => void (db = (await world()).db))
const fund = (name: ConstructionSettings['fund'], own: Partial<ConstructionSettings> = {}): ConstructionSettings => ({ ...noConstruction, fund: name, ...own })
const none = { days: 0, pay: 0 }
const month = (m: Partial<HolidayMonth> = {}): HolidayMonth => ({ severe: false, gross: 3_000_00, days: 30, rate: 20_00, lost: { sick: 0, short: 0, season: 0 }, vacation: { days: 0, pay: 0, fromLast: 0, payFromLast: 0 }, ...m })
const run = (from: string, list: [string, number][]) => list.map(([m, pay]) => ({ month: m, pay, agreed: pay }))

describe('refund of training pay outside SOKA-BAU', () => {
  test('Berlin: at most the tariff pay, 20 percent on top, nothing below 80 percent of the tariff', () => {
    const berlin = trainingScheme('bau', 'berlinWest')!
    const of = (pay: number) => trainingRefund(berlin, '2026-08-01', false, run('', [['2026-08', pay]]))[0]!
    expect(of(1_200_00)).toMatchObject({ year: 1, tariff: 1_122_00, refund: 1_346_40 })
    expect([of(1_000_00).refund, of(897_60).refund, of(890_00).refund, of(890_00).low]).toEqual([1_200_00, 1_077_12, 0, true])
    // Third year: one month; the tariff of the time before April 2026 is not published there.
    expect(trainingRefund(berlin, '2024-08-01', false, run('', [['2026-03', 1_300_00], ['2026-08', 1_610_00], ['2026-09', 1_610_00]])).map((m) => [m.year, m.tariff, m.refund])).toEqual([[2, null, 0], [3, 1_610_00, 1_932_00], [3, 1_610_00, 0]])
  })
  test('scaffolders: half of the pay from the fourth month for 21 months (§ 12 TV Berufsbildung)', () => {
    const list = trainingRefund(trainingScheme('geruest', 'west')!, '2025-08-01', false, run('', [['2025-10', 1_050_00], ['2025-11', 1_000_00], ['2025-12', 1_200_00], ['2027-07', 1_300_00], ['2027-08', 1_550_00]]))
    expect(list.map((m) => m.refund)).toEqual([0, 500_00, 562_50, 650_00, 0])
  })
  test('roofers: after a full year of training at most 7, 5 and 2 monthly tariff pays', () => {
    const roof = trainingScheme('dach', 'west')!
    const year = (pay: number) => Array.from({ length: 12 }, (_, n): [string, number] => [`${n < 5 ? 2025 : 2026}-${String(((n + 7) % 12) + 1).padStart(2, '0')}`, pay])
    const full = trainingRefund(roof, '2025-08-01', false, run('', year(1_000_00)))
    expect(full.map((m) => m.refund)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6_650_00]) // 7 × 950.00
    expect(trainingRefund(roof, '2025-08-01', false, run('', year(1_000_00).slice(6))).at(-1)!.partial).toBe(true)
  })
  test('painters, gardeners and stonemasons: no refund is published', () => {
    expect([trainingScheme('maler', 'west'), trainingScheme('galabau', 'west'), trainingScheme('steinmetz', 'west')]).toEqual([null, null, null])
  })
  test('from the payroll of a scaffolder', () => {
    const p = person(db, { settings: { construction: fund('geruest') }, record: { kind: 'trainee', birthDate: '2007-04-02', salary: 1_125_00, start: '2025-08-01', construction: newConstruction() } })
    p.lock('2026-02')
    const r = trainingRefunds(db, p.client, 2026)
    expect(r.rows[0]).toMatchObject({ refund: 562_50, open: false })
    expect(r.scheme?.law).toContain('TV Berufsbildung')
  })
})

describe('holiday account of scaffolders (§ 8 RTV)', () => {
  test('30 days, 36 for severely disabled people; 14.82 and 17.81 percent', () => {
    const twelve = Array.from({ length: 12 }, () => month())
    expect(holidayAccount(2026, twelve, null, none, false, 'geruest').earned).toEqual({ exact: 30, days: 30, pay: 5_335_20 })
    const severe = holidayAccount(2026, twelve.map((m) => ({ ...m, severe: true })), null, none, true, 'geruest')
    expect([severe.earned.days, holidayRest(severe).days, severe.earned.pay]).toEqual([36, 36, 6_411_60])
  })
  test('hours of sickness and short-time work, 30 percent on top, refund with social costs', () => {
    expect(minimumPay(month({ lost: { sick: 20, short: 0, season: 0 } }), 'geruest')).toBe(59_28)
    expect(splitHolidayPay(889_20, 'geruest')).toEqual({ base: 684_00, extra: 205_20 })
    expect([refundPercent('geruest', '2026-04'), refundPercent('geruest', '2026-05'), refundPercent('bau', '2026-05'), refundPercent('maler', '2026-05')]).toEqual([35, 32, 0, 0])
  })
  test('from the payroll: pay from the account, the fund pays it back with 32 percent', () => {
    const p = person(db, { year: 2026, settings: { construction: fund('geruest') }, record: { payKind: 'hourly', salary: 20_00, construction: newConstruction(), start: '2024-01-01' } })
    saveHolidayCarry(db, p.client, p.employeeId, 2026, { lastDays: 0, lastPay: 0, days: 60, gross: 6_000_00, minimum: 0, takenDays: 0, takenPay: 0 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-06-01', end: '2026-06-05' })
    const slip = p.lock('2026-06').slip
    const of = (nr: string) => slip.lines.find((l) => l.nr === nr)!.amount
    const paid = of('1500') + of('1501')
    expect(of('1501')).toBe(paid - Math.round(paid / 1.3))
    expect(paid).toBe(Math.round((889_20 * slip.construction!.vacation.days) / 5))
    expect(of('5240')).toBe(-(paid + Math.round(paid * 0.32)))
    expect(holidayAccounts(db, p.client, 2026)[0]!.account.taken.days).toBe(slip.construction!.vacation.days)
  })
})

describe('holiday account of painters (Malerkasse)', () => {
  const day = 120_00
  const now = { severe: false, entitled: 25 as const, day }
  test('example of the fund: 10.60 percent of 3,000.00; severely disabled 1.90 percent more', () => {
    expect(painterAccount(2026, [month({ entitled: 28 })], null, none, { ...now, entitled: 28 }).earned.pay).toBe(318_00)
    expect(painterAccount(2026, [month({ entitled: 30, severe: true })], null, none, { ...now, entitled: 30, severe: true }).earned.pay).toBe(399_00)
  })
  test('days follow from the money, rounded', () => {
    const a = painterAccount(2026, [month({ gross: 12_000_00, entitled: 25 })], null, { days: 0, pay: 500_00 }, now)
    expect([a.earned.pay, a.open.pay, a.lastOpen.pay, a.open.days + a.lastOpen.days]).toEqual([1_140_00, 1_140_00, 500_00, 14]) // 1,640 ÷ 120 = 13.67
  })
  test('38.35 for every full week without pay, at most 26 weeks of sickness and 36 with maternity', () => {
    const sick = (n: number, maternity = 0) => month({ gross: 0, entitled: 25, away: { sick: n, maternity } })
    const minimum = (months: HolidayMonth[]) => painterAccount(2026, months, null, none, now).minimum
    expect(minimum([sick(12), sick(8)])).toBe(153_40) // 20 days in a row: 4 weeks
    expect(minimum([sick(4), month({ entitled: 25 }), sick(4)])).toBe(0)
    expect(minimum(Array.from({ length: 12 }, () => sick(21)))).toBe(997_10) // 26 weeks
    expect(minimum([...Array.from({ length: 7 }, () => sick(21)), ...Array.from({ length: 4 }, () => sick(0, 20))])).toBe(1_380_60) // 26 + 14, at most 36
  })
  test('example of the fund: a rest of 2023 can be taken until the end of 2025', () => {
    const y2023 = painterAccount(2023, [], { lastDays: 0, lastPay: 0, days: 0, gross: 0, minimum: 700_00, takenDays: 0, takenPay: 0 }, none, now)
    const y2024 = painterAccount(2024, [], null, painterRest(y2023), now)
    const y2025 = painterAccount(2025, [], null, painterRest(y2024), now)
    expect([y2024.lastOpen.pay, y2025.lastOpen.pay, painterRest(y2025).pay]).toEqual([700_00, 700_00, 0])
  })
  test('from the payroll: the day as it is earned and 15 percent on top, all of it refunded', () => {
    const p = person(db, { year: 2026, settings: { construction: fund('maler') }, record: { payKind: 'hourly', salary: 15_00, construction: { ...newConstruction(), holidayDays: 25 }, start: '2024-01-01' } })
    saveHolidayCarry(db, p.client, p.employeeId, 2026, { lastDays: 0, lastPay: 500_00, days: 120, gross: 12_000_00, minimum: 0, takenDays: 0, takenPay: 0 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-07-01', end: '2026-07-17' }) // 13 working days
    const slip = p.lock('2026-07').slip
    const of = (nr: string) => slip.lines.find((l) => l.nr === nr)?.amount
    expect([of('1500'), of('1501'), of('5240')]).toEqual([1_560_00, 234_00, -1_794_00])
    expect(slip.construction!.vacation).toMatchObject({ days: 13, pay: 1_560_00, payFromLast: 500_00 })
  })
})

describe('funds with rates by letter', () => {
  test('stonemasons and the training levy of gardeners: only what was typed, and a warning without it', () => {
    expect(fundRates(fund('steinmetz'), '2026-06')!.worker).toEqual([])
    expect(fundRates(fund('steinmetz', { rates: [{ from: '2026-01', part: '5202', percent: 1.5 }] }), '2026-06')!.worker).toEqual([{ nr: '5202', percent: 1.5, own: true }])
    const record = { payKind: 'hourly' as const, salary: 20_00, construction: newConstruction(), start: '2024-01-01' }
    expect(person(db, { settings: { construction: fund('steinmetz') }, record }).lock('2026-06').slip.warnings.join()).toContain('Für die ZVK Steinmetz fehlt der Beitragssatz')
    expect(person(db, { settings: { construction: fund('bau') }, record }).lock('2026-06').slip.warnings.join()).not.toContain('Beitragssatz')
  })
})
