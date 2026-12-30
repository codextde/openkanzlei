/**
 * Complete pay slips through the database. Independent figures:
 * - wage tax, Soli and the base of the church tax: bmf-steuerrechner.de, interface 2026, queried on 28 and 29 December 2026
 * - contributions: by hand from the rates of 2026 (KV 14.6, RV 18.6, ALV 2.6, PV 3.6 + 0.6 without children) with half rates rounded one by one (§ 2 BVV)
 * - Übergangsbereich: base by the formula of § 20 Abs. 2a SGB IV, F = 0.6619, limit 603 EUR
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { kug, kugRate } from '../../src/core/payroll/kug.ts'
import { type RecordInput, kindKeys } from '../../src/core/payroll/record.ts'
import { type Slip, slipTax, taxOf } from '../../src/core/payroll/slip.ts'
import type { Client } from '../../src/server/module.ts'
import { computeRun } from '../../src/server/modules/payroll/run.ts'
import { addMovement, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const AOK = '67450665' // 2.99
const TK = '15027365' // 2.69
const base: RecordInput = { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2024-01-01', salary: 3_500_00, taxClass: 1, insurer: AOK, sex: 'x' }
type Setup = (client: Client, id: number) => void
function slip(record: Partial<RecordInput>, month = '2026-07', o: { state?: string; setup?: Setup } = {}): Slip {
  const client = testClient(w.db, { state: o.state ?? 'BW' })
  const kind = record.kind ?? 'employee'
  const id = createEmployee(w.db, client.id, { ...base, ...kindKeys[kind], ...record })
  o.setup?.(client, id)
  return computeRun(w.db, client, month, false).at(-1)!.slip
}
const carry = (year: number, data: object): Setup => (client, id) => void w.db.insert('payCarry', { employeeId: id, clientId: client.id, year, data: JSON.stringify({ svDays: 0, counted: { kv: 0, pv: 0, rvAlv: 0 }, taxRegular: 0, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {}, ...data }) })
const own = (s: Slip) => Object.fromEntries(['kv', 'kvZusatz', 'pv', 'rv', 'alv'].map((b) => [b, s.sv.lines.filter((l) => l.branch === b).reduce((n, l) => n + l.arbeitnehmer, 0)]))
const result = (s: Slip) => ({ gross: s.gross, ...taxOf(s), sv: s.sv.employee, net: s.net })

describe('pay slips of 2026', () => {
  test('1 single, class I, church in Baden-Württemberg', () => {
    const s = slip({ church: 'rk' })
    expect(result(s)).toEqual({ gross: 3_500_00, wage: 405_00, soli: 0, church: 32_40, sv: 762_83, net: 2_299_77 })
    expect(own(s)).toEqual({ kv: 255_50, kvZusatz: 52_33, pv: 84_00, rv: 325_50, alv: 45_50 })
    // Employer: the same without the surcharge for childless people; U1 2.8, U2 0.44, Insolvenzgeld 0.15 %.
    expect([s.sv.employer, s.sv.levies, s.cost]).toEqual([741_83, 98_00 + 15_40 + 5_25, 3_500_00 + 741_83 + 118_65])
  })
  test('2 family, class III, two children', () => {
    const s = slip({ salary: 5_200_00, taxClass: 3, childAllowance: 2, church: 'ev', insurer: TK, parent: true, children: [{ name: 'A', birthDate: '2015-03-01' }, { name: 'B', birthDate: '2018-03-01' }] })
    expect(result(s)).toEqual({ gross: 5_200_00, wage: 456_50, soli: 0, church: 5_36, sv: 1_081_34, net: 3_656_80 })
  })
  test('3 class V, parent of grown-up children', () => {
    expect(result(slip({ salary: 2_900_00, taxClass: 5, insurer: TK, parent: true }))).toEqual({ gross: 2_900_00, wage: 603_83, soli: 0, church: 0, sv: 610_31, net: 1_685_86 })
  })
  test('4 class IV with factor', () => {
    expect(result(slip({ salary: 3_800_00, taxClass: 4, factor: 0.923, childAllowance: 0.5, church: 'rk', insurer: TK, parent: true }))).toEqual({ gross: 3_800_00, wage: 446_83, soli: 0, church: 31_29, sv: 799_71, net: 2_522_17 })
  })
  test('5 Midijob: reduced contributions', () => {
    const s = slip({ salary: 1_200_00 })
    expect(s.sv.midijob).toBe(true)
    expect(result(s)).toEqual({ gross: 1_200_00, wage: 0, soli: 0, church: 0, sv: 187_65, net: 1_012_35 })
    // Shares on 854.69; the surcharge for childless people runs on the whole base of 1,083.25 (joint circular of 20.12.2022, example 8).
    expect(own(s)).toEqual({ kv: 62_39, kvZusatz: 12_78, pv: 15_38 + 6_50, rv: 79_49, alv: 11_11 })
    expect(result(slip({ salary: 1_200_00, taxClass: 5 }))).toEqual({ gross: 1_200_00, wage: 117_08, soli: 0, church: 0, sv: 187_65, net: 895_27 })
  })
  test('6 Minijob with and without pension insurance', () => {
    const free = slip({ kind: 'minijob', salary: 450_00, contributionGroup: '6500', taxMode: 'flat2', taxClass: null })
    // 13 % KV, 15 % RV, 2 % tax, U1 0.8, U2 0.22, Insolvenzgeld 0.15 %.
    expect([free.net, free.cost]).toEqual([450_00, 450_00 + 58_50 + 67_50 + 9_00 + 3_60 + 99 + 68])
    expect(slip({ kind: 'minijob', salary: 450_00, contributionGroup: '6100', taxMode: 'flat2', taxClass: null }).net).toBe(433_80)
    // Below 175 EUR the pension contribution runs on 175 EUR: 32.55 in all, 15.00 from the employer.
    expect(slip({ kind: 'minijob', salary: 100_00, contributionGroup: '6100', taxMode: 'flat2', taxClass: null }).net).toBe(82_45)
  })
  test('7 working student: pension insurance only', () => {
    const s = slip({ kind: 'student', salary: 1_800_00, insurer: TK, birthDate: '2001-04-02' })
    expect(result(s)).toEqual({ gross: 1_800_00, wage: 52_83, soli: 0, church: 0, sv: 159_37, net: 1_587_80 })
  })
  test('8 managing director without social security', () => {
    const s = slip({ kind: 'owner', salary: 7_500_00, taxClass: 3, insurer: null, privateHealth: 690_00, privateCare: 60_00 })
    expect(result(s)).toEqual({ gross: 7_500_00, wage: 1_194_50, soli: 0, church: 0, sv: 0, net: 6_305_50 })
    expect(s.cost).toBe(7_500_00)
  })
  test('9 private health insurance with subsidy', () => {
    const s = slip({ salary: 8_200_00, church: 'ev', contributionGroup: '0110', privateHealth: 600_00, privateCare: 90_00 })
    expect(result(s)).toEqual({ gross: 8_200_00, wage: 2_006_50, soli: 36_96, church: 160_52, sv: 869_20, net: 5_126_82 })
    expect([s.subsidy.kv, s.subsidy.pv, s.payout]).toEqual([300_00, 45_00, 5_471_82])
  })
  test('10 bonus of a monthly pay', () => {
    const s = slip({ church: 'rk' }, '2026-06', { setup: (c, id) => {
      carry(2026, { svDays: 150, counted: { kv: 17_500_00, pv: 17_500_00, rvAlv: 17_500_00 }, taxRegular: 17_500_00 })(c, id)
      addMovement(w.db, c.id, { employeeId: id, month: '2026-06', nr: '2030', amount: 3_500_00 })
    } })
    expect([s.tax.regular.wage, s.tax.once.wage, s.tax.regular.church, s.tax.once.church]).toEqual([405_00, 823_00, 32_40, 65_84])
    expect(own(s)).toEqual({ kv: 511_00, kvZusatz: 104_65, pv: 168_00, rv: 651_00, alv: 91_00 })
    expect(s.net).toBe(7_000_00 - 1_326_24 - 1_525_65)
  })
  test('11 start in the middle of the month', () => {
    // From 16 September: 11 of 22 working days, 15 tax days and SV days.
    const s = slip({ salary: 3_600_00, start: '2026-09-16' }, '2026-09')
    expect([s.days.tax, s.days.sv]).toEqual([15, 15])
    expect(result(s)).toEqual({ gross: 1_800_00, wage: 214_05, soli: 0, church: 0, sv: 392_31, net: 1_193_64 })
  })
  test('12 company car', () => {
    // 1 % of 45,900 + 0.03 % for 20 km = 734.40 benefit in kind.
    const s = slip({ salary: 4_000_00, church: 'rk', parent: true, car: { listPrice: 45_990_00, km: 20 } })
    expect(result(s)).toEqual({ gross: 4_734_40, wage: 720_00, soli: 0, church: 57_60, sv: 1_003_46, net: 2_953_34 })
    expect(s.payout).toBe(2_953_34 - 734_40)
  })
  test('13 deferred compensation', () => {
    const s = slip({ salary: 3_400_00 }, '2026-07', { setup: (c, id) => void w.db.insert('payPlans', { employeeId: id, clientId: c.id, kind: 'insurance', provider: 'Test', employee: 200_00, employer: 30_00, start: '2024-01-01' }) })
    expect(result(s)).toEqual({ gross: 3_400_00, wage: 336_83, soli: 0, church: 0, sv: 697_44, net: 2_365_73 })
    expect(s.payout).toBe(2_365_73 - 200_00)
  })
  test('14 Sunday work: free of tax up to 50 EUR, of contributions up to 25 EUR an hour', () => {
    const s = slip({ salary: 4_500_00 }, '2026-07', { setup: (c, id) => void addMovement(w.db, c.id, { employeeId: id, month: '2026-07', nr: '1210', quantity: 10, rate: 30_00 }) })
    expect(result(s)).toEqual({ gross: 4_650_00, wage: 649_50, soli: 0, church: 0, sv: 986_24, net: 3_014_26 })
  })
  test('15 pensioner with Aktivrente and without', () => {
    const old = { kind: 'pensioner', birthDate: '1958-02-02', insurer: TK, parent: true } as const
    expect(result(slip({ ...old, salary: 3_000_00, activePension: true }))).toEqual({ gross: 3_000_00, wage: 0, soli: 0, church: 0, sv: 304_35, net: 2_695_65 })
    expect(result(slip({ ...old, salary: 2_500_00 }))).toEqual({ gross: 2_500_00, wage: 238_08, soli: 0, church: 0, sv: 253_63, net: 2_008_29 })
  })
  test('16 one-time pay in March belongs to the year before', () => {
    const s = slip({ salary: 4_500_00, insurer: TK }, '2026-03', { setup: (c, id) => {
      carry(2025, { svDays: 360, counted: { kv: 54_000_00, pv: 54_000_00, rvAlv: 54_000_00 }, taxRegular: 54_000_00 })(c, id)
      carry(2026, { svDays: 60, counted: { kv: 9_000_00, pv: 9_000_00, rvAlv: 9_000_00 }, taxRegular: 9_000_00 })(c, id)
      addMovement(w.db, c.id, { employeeId: id, month: '2026-03', nr: '2030', amount: 4_000_00 })
    } })
    expect(s.sv.marchRule).toBe(true)
    expect([s.tax.regular.wage, s.tax.once.wage]).toEqual([651_66, 1_051_00])
    // 4,500 at the rates of 2026, 4,000 at those of 2025 (additional rate 2.45).
    expect([s.sv.employee, s.net]).toEqual([974_03 + 861_00, 4_962_31])
  })
  test('17 Saxony: higher share of the care insurance, church tax 9 %', () => {
    expect(result(slip({ salary: 3_300_00, taxClass: 2, childAllowance: 0.5, church: 'ev', insurer: '05174740', parent: true }, '2026-07', { state: 'SN' }))).toEqual({ gross: 3_300_00, wage: 261_83, soli: 0, church: 14_05, sv: 717_75, net: 2_306_37 })
  })
})

describe('replacement benefits', () => {
  test('Kurzarbeitergeld, example of the Bundesagentur 2026: 2,500 instead of 1,250 EUR, class III, one child', () => {
    // Rechnerischer Leistungssatz 1,340.00 and 675.36 in the official table.
    expect([kugRate(2_500_00, 2026, 3, true), kugRate(1_250_00, 2026, 3, true)]).toEqual([1_340_00, 675_36])
    expect(kug(2_500_00, 1_250_00, 2026, 3, true).amount).toBe(664_64)
  })
  test('sick pay ends after 42 days', () => {
    const s = slip({ salary: 3_000_00 }, '2026-06', { setup: (c, id) => void w.db.insert('payAbsences', { employeeId: id, clientId: c.id, kind: 'sick', start: '2026-05-04', end: '2026-06-30', createdAt: '' }) })
    // The 42nd day is 14 June: 10 of 22 working days are paid, the contributions run for 14 days.
    expect([s.gross, s.days.sv]).toEqual([1_363_64, 14])
  })
})

test('minimum wage and Minijob limit are checked', () => {
  expect(slip({ payKind: 'hourly', salary: 12_00 }).warnings.some((t) => t.includes('Mindestlohn'))).toBe(true)
  expect(slip({ salary: 3_000_00 }).warnings).toEqual([])
})

test('tax of the slip is what the employee pays', () => {
  const s = slip({ church: 'rk' })
  expect(s.gross - slipTax(s) - s.sv.employee).toBe(s.net)
})
