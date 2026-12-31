import { beforeAll, describe, expect, test } from 'bun:test'
import { fundGross, isYouth } from '../../src/core/payroll/construction.ts'
import { type HolidayMonth, holidayAccount, holidayPay, holidayRest, minimumPay } from '../../src/core/payroll/constructionHoliday.ts'
import { type ConstructionSettings, fundRates, newConstruction, noConstruction, tradeMinimum } from '../../src/core/payroll/constructionRates.ts'
import { newPartialRetirement } from '../../src/core/payroll/partialRetirementKinds.ts'
import { line } from '../../src/core/payroll/slip.ts'
import { standardWageType } from '../../src/core/payroll/wagetypes.ts'
import type { Db } from '../../src/server/db.ts'
import { fundPayments, fundReport, holidayAccounts, saveHolidayCarry } from '../../src/server/modules/payroll/construction.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let db: Db
beforeAll(async () => void (db = (await world()).db))
const bau = (own: Partial<ConstructionSettings> = {}): ConstructionSettings => ({ ...noConstruction, fund: 'bau', ...own })
const total = (s: ConstructionSettings, month: string) => Math.round(fundRates(s, month)!.worker.reduce((n, r) => n + r.percent, 0) * 100) / 100

describe('published rates', () => {
  test('SOKA-BAU, blue-collar (soka-bau.de, Beiträge)', () => {
    expect([total(bau(), '2025-06'), total(bau(), '2026-06'), total(bau(), '2026-07'), total(bau(), '2027-01')]).toEqual([20.5, 20.2, 19.8, 19.8])
    expect([total(bau({ region: 'ost' }), '2026-06'), total(bau({ region: 'ost' }), '2026-07'), total(bau({ region: 'ost' }), '2027-01')]).toEqual([18.7, 18.3, 19.3])
    expect([total(bau({ region: 'berlinWest' }), '2026-07'), total(bau({ region: 'berlinOst' }), '2026-07'), total(bau({ region: 'berlinOst' }), '2027-01')]).toEqual([25.25, 23.75, 24.75])
  })
  test('SOKA-BAU, white-collar and trainees (§§ 16, 17 VTV)', () => {
    const clerk = (region: 'west' | 'ost', month: string) => fundRates(bau({ region }), month)!.clerk.reduce((n, r) => n + r.amount, 0)
    expect([clerk('west', '2026-12'), clerk('ost', '2026-12'), clerk('ost', '2027-01')]).toEqual([85_00, 60_50, 77_00])
    expect([fundRates(bau(), '2026-12')!.trainee, fundRates(bau(), '2027-01')!.trainee]).toEqual([20_00, 25_00])
  })
  test('roofers 12.40 %, painters 14.30 %, scaffolders 24.1 %', () => {
    expect([total(bau({ fund: 'dach' }), '2026-01'), total(bau({ fund: 'dach', region: 'ost' }), '2025-02'), total(bau({ fund: 'maler' }), '2026-01'), total(bau({ fund: 'geruest' }), '2026-01')]).toEqual([12.4, 12.05, 14.3, 24.1])
  })
  test('levy for winter work (§§ 3, 3a WinterbeschV)', () => {
    expect(fundRates(bau(), '2025-12')!.levy).toEqual({ employer: 1.2, employee: 0.8 })
    expect(fundRates(bau(), '2026-01')!.levy).toEqual({ employer: 0.6, employee: 0.4 })
    expect(fundRates(bau({ fund: 'geruest' }), '2026-01')!.levy).toEqual({ employer: 1.9, employee: 0 })
    expect(fundRates(bau({ levy: false }), '2026-01')!.levy).toEqual({ employer: 0, employee: 0 })
  })
  test('own rates replace the published ones from their month on', () => {
    const s = bau({ rates: [{ from: '2026-10', part: '5200', percent: 14 }] })
    expect([total(s, '2026-09'), total(s, '2026-10')]).toEqual([19.8, 19.1])
  })
  test('minimum wages by regulation (BMAS); none after a regulation has ended', () => {
    expect([tradeMinimum('dach', 'gelernt', '2026-12')?.cents, tradeMinimum('dach', 'gelernt', '2027-01')?.cents, tradeMinimum('maler', 'gelernt', '2026-06')?.cents, tradeMinimum('elektro', null, '2027-01')?.cents]).toEqual([1660, 1710, 1555, 1549])
    expect([tradeMinimum('reinigung', 'lg1', '2026-12')?.cents, tradeMinimum('reinigung', 'lg1', '2027-01'), tradeMinimum('maler', null, '2026-12'), tradeMinimum('', null, '2026-12')]).toEqual([1500, null, null, null])
  })
})

const month = (m: Partial<HolidayMonth> = {}): HolidayMonth => ({ severe: false, gross: 3_000_00, days: 30, rate: 20_00, lost: { sick: 0, short: 0, season: 0 }, vacation: { days: 0, pay: 0, fromLast: 0, payFromLast: 0 }, ...m })
const none = { days: 0, pay: 0 }

describe('holiday account (§ 8 BRTV)', () => {
  test('a full year gives 30 days, severely disabled people 35 (360 ÷ 10.3, rounded at the end of the year)', () => {
    const twelve = Array.from({ length: 12 }, () => month())
    expect(holidayAccount(2026, twelve, null, none, false).earned).toEqual({ exact: 30, days: 30, pay: 5_130_00 }) // 14.25 % of 36,000
    const severe = holidayAccount(2026, twelve.map((m) => ({ ...m, severe: true })), null, none, true)
    expect([severe.earned.days, holidayRest(severe).days, severe.earned.pay]).toEqual([34, 35, 5_986_80]) // 16.63 %
  })
  test('one day for 12 Beschäftigungstage, parts of a day are rounded into the next year', () => {
    const a = holidayAccount(2026, [month({ days: 17 }), month()], null, none, false) // 47 days
    expect([a.earned.days, a.earned.exact, holidayRest(a).days]).toEqual([3, 3.9167, 4])
  })
  test('the rest of the year before goes first; part of the leave gets its share of the pay (No. 3.2 and 4.3)', () => {
    const a = holidayAccount(2026, [month(), month()], null, { days: 2, pay: 400_00 }, false) // 5 days, 855.00
    const p = holidayPay(a, 5)
    expect([p.fromLast, p.payFromLast, p.pay, p.missing]).toEqual([2, 400_00, 400_00 + 513_00, 0]) // 855 ÷ 5 × 3
    const after = holidayAccount(2026, [month(), month(), month({ vacation: { days: p.days, pay: p.pay, fromLast: p.fromLast, payFromLast: p.payFromLast } })], null, { days: 2, pay: 400_00 }, false)
    expect([after.lastOpen, after.open]).toEqual([none, { days: 4, pay: 1_282_50 - 513_00 }])
    expect(holidayPay(a, 9).missing).toBe(2)
  })
  test('Mindesturlaubsvergütung: 12.5 % of the hourly pay for each lost hour, 14.6 % for severely disabled people (No. 5)', () => {
    expect(minimumPay(month({ lost: { sick: 10, short: 20, season: 10 } }))).toBe(100_00) // 40 × 20.00 × 12.5 %
    expect(minimumPay(month({ severe: true, lost: { sick: 0, short: 0, season: 50 } }))).toBe(146_00)
  })
  test('the fund pays 12.5 % when leave cannot be taken (No. 6.2)', () => {
    expect(holidayAccount(2026, [month()], null, none, false).settlement).toBe(375_00)
  })
  test('youth: under 18 on 1 January (No. 11.1)', () => {
    expect([isYouth({ birthDate: '2008-01-01' }, 2026), isYouth({ birthDate: '2008-01-02' }, 2026)]).toEqual([false, true])
  })
})

test('gross pay of the contribution: no Christmas bonus, no flat taxed benefits, no converted pay; minijobs count (§ 15 Abs. 4 VTV)', () => {
  const l = (nr: string, amount: number) => line(standardWageType(nr), amount)
  const list = [l('1010', 3_000_00), l('2000', 500_00), l('2010', 200_00), l('3004', 40_00), l('5100', 100_00), l('6000', 300_00), l('3000', 400_00), l('1200', 50_00)]
  expect(fundGross(list, ['2000', '2020', '2060', '2100'])).toBe(3_500_00)
  expect(fundGross(list, [], true)).toBe(4_100_00) // painters: with the bonus and the converted pay
  expect(fundGross([l('1050', 520_00)], [])).toBe(520_00)
})

const worker = { payKind: 'hourly' as const, salary: 20_00, construction: newConstruction() }

describe('a month of the payroll', () => {
  test('levy as in the leaflet of the Agentur (Merkblatt 8d): 2,500 € cost the employer 30 € and the employee 20 €', () => {
    const { lock } = person(db, { year: 2025, settings: { construction: bau() }, record: { salary: 2_500_00, construction: newConstruction() } })
    const { slip, line: get } = lock('2025-12')
    expect([get('5210')!.amount, get('5220')!.amount]).toEqual([30_00, 20_00])
    expect(slip.payout).toBe(slip.net - 20_00)
    expect(slip.sv.regular).toBe(2_500_00)
  })
  test('contributions, postings and the sheet for the fund', () => {
    const p = person(db, { settings: { construction: bau({ account: '4711' }) }, record: { ...worker } })
    const { slip, line: get } = p.lock('2026-07') // 23 days × 8 h × 20.00
    expect([get('5200')!.amount, get('5201')!.amount, get('5202')!.amount]).toEqual([540_96, 69_92, 117_76]) // 14.7, 1.9, 3.2 % of 3,680
    const owed = db.value<number>("SELECT SUM(credit - debit) FROM postings WHERE clientId = ? AND account = '1743'", [p.client.id])
    expect(owed).toBe(728_64 + 22_08 + 14_72)
    expect(slip.construction).toMatchObject({ staff: 'worker', gross: 3_680_00, hours: 184, days: 30, rate: 20_00 })
    const report = fundReport(db, p.client, '2026-07')!
    expect([report.due, report.payable, report.totals.contribution, report.totals.levy]).toEqual([{ due: '2026-08-17', moved: '2026-08-15' }, { due: '2026-08-28', moved: null }, 728_64, 36_80])
  })
  test('leave: the holiday pay replaces the wage, the fund pays it back and it is netted with the contributions', () => {
    const p = person(db, { settings: { construction: bau() }, record: { ...worker } })
    saveHolidayCarry(db, p.client, p.employeeId, 2026, { lastDays: 0, lastPay: 0, days: 180, gross: 20_000_00, minimum: 0, takenDays: 5, takenPay: 1_000_00 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-07-06', end: '2026-07-10' })
    const { slip, line: get } = p.lock('2026-07')
    // 14.25 % of 20,000 = 2,850; less 1,000 for 5 of 15 days = 1,850 for 10 days, half of it for 5.
    expect([get('1500')!.amount, get('1501')!.amount, get('5240')!.amount]).toEqual([740_00, 185_00, -925_00])
    expect(get('1010')!.quantity).toBe(144)
    expect(slip.sv.once.total).toBe(185_00)
    expect(slip.construction).toMatchObject({ gross: 2_880_00 + 925_00, hours: 144, vacation: { days: 5, pay: 925_00 } })
    expect(holidayAccounts(db, p.client, 2026)[0]!.account.open.days).toBe(7) // 210 days ÷ 12 = 17, less 10
    const [contribution] = fundPayments(db, p.client, { id: 1, month: '2026-07' }, [{ slip, before: null }])
    expect(contribution).toMatchObject({ amount: Math.round(3_805_00 * 0.147) + Math.round(3_805_00 * 0.019) + Math.round(3_805_00 * 0.032) - 925_00, other: 'Guthaben, die Kasse überweist es' })
  })
  test('without enough days on the account the clerk is told', () => {
    const p = person(db, { settings: { construction: bau() }, record: { ...worker } })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-07-06', end: '2026-07-10' })
    expect(p.lock('2026-07').slip.warnings.join()).toContain('Das Urlaubskonto reicht für 0 von 5 Urlaubstagen')
  })
  test('leave paid out at the start of partial retirement: 12.5 % instead of 14.25 %, refunded, no contributions (No. 6.2 and 12.1; § 12 Abs. 1, § 15 Abs. 4 VTV)', () => {
    const old = { ...worker, birthDate: '1968-05-10', partialRetirement: { ...newPartialRetirement('2026-07-01', '2027-07-01', '2028-06-30', 40), security: 'Bürgschaft', shown: '2026-07-01' } }
    const p = person(db, { settings: { construction: bau() }, record: old })
    // 15 days and 2,850.00 earned (14.25 % of 20,000), 5 days taken for 1,000.00; 2 days of the year before with 400.00.
    saveHolidayCarry(db, p.client, p.employeeId, 2026, { lastDays: 2, lastPay: 400_00, days: 180, gross: 20_000_00, minimum: 0, takenDays: 5, takenPay: 1_000_00 })
    const { slip, line: get } = p.lock('2026-07', [{ nr: '1502', quantity: 7 }])
    // 2 days of last year and 5 of 10 of this one: (400.00 + 925.00) × 12.5 ÷ 14.25.
    const paid = 350_88 + 811_40
    expect([get('1502')!.amount, get('1502')!.quantity, get('5240')!.amount, slip.sv.once.total]).toEqual([paid, 7, -paid, paid])
    expect(slip.construction).toMatchObject({ gross: slip.gross - paid - (get('6050')?.amount ?? 0), vacation: { days: 0, pay: 0 }, settled: { days: 7, pay: 1_325_00, fromLast: 2, payFromLast: 400_00, paid } })
    const { account } = holidayAccounts(db, p.client, 2026)[0]!
    expect([account.lastOpen, account.open.days]).toEqual([{ days: 0, pay: 0 }, 7]) // 210 days ÷ 12 = 17, less 5 and 5
    expect(fundReport(db, p.client, '2026-07')!.totals.refund).toBe(paid)
  })
  test('without partial retirement, or later than its first month, leave is not paid out', () => {
    const settings = { construction: bau() }
    const none = person(db, { settings, record: worker }).lock('2026-07', [{ nr: '1502', quantity: 3 }])
    expect([none.line('1502'), none.slip.warnings.join()]).toEqual([undefined, expect.stringContaining('nur zum Beginn einer Altersteilzeit')])
    const begun = { ...worker, birthDate: '1968-05-10', partialRetirement: newPartialRetirement('2026-06-01', '2027-06-01', '2028-05-31', 40) }
    expect(person(db, { settings, record: begun }).lock('2026-07', [{ nr: '1502', quantity: 3 }]).line('1502')).toBeUndefined()
    const next = person(db, { settings, record: { ...begun, partialRetirement: newPartialRetirement('2026-08-01', '2027-08-01', '2028-07-31', 40) } })
    saveHolidayCarry(db, next.client, next.employeeId, 2026, { lastDays: 0, lastPay: 0, days: 24, gross: 4_000_00, minimum: 0, takenDays: 0, takenPay: 0 })
    const july = next.lock('2026-07', [{ nr: '1502', quantity: 3 }])
    expect([july.line('1502')!.amount, july.slip.warnings.join()]).toEqual([500_00, expect.stringContaining('Das Urlaubskonto reicht für 2 von 3 Urlaubstagen')]) // 12.5 % of 4,000
  })
  test('white-collar: fixed amounts, a twentieth for each working day of a partial month; no levy (§ 16 Abs. 3 VTV)', () => {
    const clerk = { ...newConstruction(), staff: 'clerk' as const }
    const { line: get } = person(db, { settings: { construction: bau() }, record: { construction: clerk } }).lock('2026-07')
    expect([get('5201')!.amount, get('5202')!.amount, get('5210')]).toEqual([18_00, 67_00, undefined])
    const late = person(db, { settings: { construction: bau() }, record: { construction: clerk, start: '2026-07-20' } }).lock('2026-07') // 10 working days
    expect([late.line('5201')!.amount, late.line('5202')!.amount]).toEqual([9_00, 33_50])
  })
  test('trainees cost the employer nothing, the fund pays their pension part', () => {
    const { slip } = person(db, { settings: { construction: bau() }, record: { kind: 'trainee', personGroup: '102', salary: 1_080_00 } }).lock('2026-07')
    expect([slip.lines.some((l) => l.nr.startsWith('52')), slip.construction?.staff, slip.construction?.gross]).toEqual([false, 'trainee', 1_080_00])
  })
  test('the employer bears the levy of the employee: it is taxable pay', () => {
    const { slip, line: get } = person(db, { settings: { construction: bau({ levyByEmployer: true }) }, record: { ...worker } }).lock('2026-07')
    const share = Math.round((3_680_00 * 0.4) / 99.6)
    expect([get('1545')!.amount, get('5220')!.amount, slip.sv.regular]).toEqual([share, share, 3_680_00 + share])
  })
  test('painters: pension part only up to the ceiling of the pension insurance, 8,450 € in 2026', () => {
    const { line: get } = person(db, { settings: { construction: bau({ fund: 'maler' }) }, record: { salary: 9_000_00, construction: newConstruction() } }).lock('2026-07')
    expect([get('5200')!.amount, get('5202')!.amount, get('5210')]).toEqual([1_107_00, 169_00, undefined])
  })
  test('minimum wage of the trade, also in a month with leave paid by the fund', () => {
    const roof = { ...noConstruction, fund: 'dach' as const, trade: 'dach' }
    const warn = (salary: number, minWageGroup: string | null) => person(db, { settings: { construction: roof }, record: { ...worker, salary, minWageGroup } }).lock('2026-07').slip.warnings.join()
    expect(warn(16_00, 'gelernt')).toContain('16,00 € je Stunde liegen unter 16,60 €, Dachdecker, Gelernt')
    expect([warn(16_60, 'gelernt'), warn(15_00, null)]).toEqual(['', ''])
    const p = person(db, { settings: { construction: bau() }, record: { salary: 2_450_00, construction: newConstruction() } })
    saveHolidayCarry(db, p.client, p.employeeId, 2026, { lastDays: 10, lastPay: 1_500_00, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-07-06', end: '2026-07-10' })
    // The holiday bonus is one-time pay: without the months before, only that hint comes.
    expect(p.lock('2026-07').slip.warnings.filter((t) => !t.includes('Vortrag'))).toEqual([])
  })
})
