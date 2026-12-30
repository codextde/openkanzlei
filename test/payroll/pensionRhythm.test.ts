/** Company pensions paid every quarter, half-year or year: law and tax look at each month they are for (§ 226 Abs. 2 SGB V, § 39b Abs. 2 EStG). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { pensionContributions, pensionTax } from '../../src/core/payroll/pension.ts'
import { newPensionAnswer, newPensionPart, type PensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { type MonthShare, monthShares, paidIn, pensionRest } from '../../src/core/payroll/pensionRhythm.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { certificate, contributionRows } from '../../src/core/payroll/reports.ts'
import { computeRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const quarter = { months: 3, pays: 3, advance: false } as const
const ahead = { months: 3, pays: 1, advance: true } as const
const part = (p: Partial<PensionPart>): PensionPart => ({ ...newPensionPart('2024-01-01', 'BR-1'), amount: 300_00, firstMonth: 300_00, answer: newPensionAnswer(), ...p })
const who = (p: Partial<PensionPart>, end: string | null = null) => ({ start: '2024-01-01', end, pension: { cover: 'compulsory' as const, list: [part(p)] } })

describe('the months a payment is for', () => {
  const paid = (p: Partial<PensionPart>, months: string[]) => months.map((m) => paidIn(part(p), who(p), m))
  test('in arrears and in advance', () => {
    expect(paid({ rhythm: quarter }, ['2026-01', '2026-03', '2026-04', '2026-12'])).toEqual(['2026-03', '2026-03', '2026-06', '2026-12'])
    expect(paid({ rhythm: ahead }, ['2026-01', '2026-03', '2026-04', '2026-12'])).toEqual(['2026-01', '2026-01', '2026-04', '2026-10'])
    // Paid in February, May, August and November for the three months before.
    expect(paid({ rhythm: { ...quarter, pays: 2 } }, ['2026-02', '2026-03', '2026-12'])).toEqual(['2026-02', '2026-05', '2027-02'])
    expect(paid({ rhythm: { months: 12, pays: 12, advance: false } }, ['2026-01', '2026-12'])).toEqual(['2026-12', '2026-12'])
  })
  test('one that begins or ends in between is paid then, by calendar days', () => {
    const begins = who({ rhythm: ahead, start: '2026-02-01' })
    expect(monthShares('BR-1', begins, '2026-02')).toEqual([{ month: '2026-02', amount: 300_00, days: 30 }, { month: '2026-03', amount: 300_00, days: 30 }])
    // 300.00 × 15 / 31 = 145.16.
    expect(monthShares('BR-1', who({ rhythm: quarter, end: '2026-05-15' }), '2026-05')).toEqual([{ month: '2026-04', amount: 300_00, days: 30 }, { month: '2026-05', amount: 145_16, days: 15 }])
    expect(monthShares('BR-1', who({ rhythm: quarter, end: '2026-05-15' }), '2026-06')).toEqual([])
  })
  test('every month is paid once when the way of payment changes', () => {
    const old = who({}).pension
    const now = who({ rhythm: quarter }).pension
    const at = (m: string) => (m < '2026-05' ? old : now)
    const months = Array.from({ length: 12 }, (_, n) => `2026-${String(n + 1).padStart(2, '0')}`)
    expect(months.flatMap((m) => monthShares('BR-1', who({}), m, at).map((s) => s.month))).toEqual(months)
    expect(months.map((m) => monthShares('BR-1', who({}), m, at).length)).toEqual([1, 1, 1, 1, 0, 2, 0, 0, 3, 0, 0, 3])
    expect(pensionRest(who({}), '2026-06', at)).toBe(6 * 300_00)
  })
})

const months = (amount: number, n = 3): MonthShare[] => ['2026-01', '2026-02', '2026-03'].slice(3 - n).map((month) => ({ month, amount, days: 30 }))
describe('contributions and wage tax', () => {
  const given = { insurer: '67450665', cover: 'compulsory' as const, childless: false, children: 0, days: 30, month: '2026-03' }
  const quarterly = (ref: string, amount: number) => ({ ref, amount: 3 * amount, answer: newPensionAnswer(), shares: months(amount) })
  test('§ 226 Abs. 2 SGB V: 450.00 for a quarter are 150.00 a month and stay below 197.75', () => {
    expect(pensionContributions({ ...given, parts: [quarterly('1', 150_00)] })).toMatchObject({ lines: [], counted: { kv: 0, pv: 0 } })
  })
  test('the allowance counts for each month: three times 102.25 and 300.00', () => {
    const r = pensionContributions({ ...given, parts: [quarterly('1', 300_00)] })
    expect(r.counted).toEqual({ kv: 306_75, pv: 900_00 })
    // 14.6 % of 102.25 = 14.93; 2.99 % (AOK Baden-Württemberg) = 3.06; 3.6 % of 300.00 = 10.80; each three times.
    expect(Object.fromEntries(r.lines.map((l) => [l.branch, l.arbeitnehmer]))).toEqual({ kv: 44_79, kvZusatz: 9_18, pv: 32_40 })
  })
  test('beside a monthly pension the months before only add what the quarterly one changes', () => {
    // A month with both: the first uses the one allowance of 197.75, 102.25 + 400.00. The monthly one alone: 102.25.
    const r = pensionContributions({ ...given, parts: [{ ref: 'A', amount: 300_00, answer: newPensionAnswer() }, quarterly('B', 400_00)] })
    expect(r.counted).toEqual({ kv: 502_25 + 2 * 400_00, pv: 700_00 + 2 * 400_00 })
  })
  test('one-time pay belongs to the month of the payment', () => {
    // January and February: 102.25 each; March: 300.00 + 500.00 − 197.75.
    expect(pensionContributions({ ...given, parts: [{ ...quarterly('1', 300_00), amount: 900_00 + 500_00 }] }).counted).toEqual({ kv: 2 * 102_25 + 602_25, pv: 1_400_00 })
  })
  test('three times the tax of a month: 249.16 for 2,500.00 (BMF calculator 2026)', () => {
    const employee = { taxClass: 1, factor: null, childAllowance: 0, church: null, spouseChurch: null, allowance: 0, addition: 0, birthDate: null }
    const insurance = { pension: false, unemployment: false, health: 'statutory' as const, supplement: 2.99, childless: false, discounts: 0 as const, premium: 0, subsidy: 0 }
    const pay = { ref: '1', year: 2026, base: 30_000_00, firstMonth: 2_500_00, extras: 0, amount: 7_500_00, once: 0, single: 0, shares: months(2_500_00) }
    const pension = { regular: 7_500_00, once: 0, single: 0, yearly: 7_500_00, months: 3, year: 2026, firstMonth: 2_500_00, extras: 0 }
    const tax = pensionTax({ year: 2026, days: null, regular: 7_500_00, once: 0, yearly: 7_500_00, employee, state: 'BW', insurance, pension }, [pay], '2026-03')
    expect(tax.regular).toEqual({ wage: 3 * 249_16, soli: 0, church: 0 })
  })
})

describe('from the record to the correction', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  const recipient = (p: Partial<PensionPart>, record: Partial<RecordInput> = {}) =>
    person(w.db, { record: { kind: 'companyPension', personGroup: '', contributionGroup: '0000', birthDate: '1958-04-02', parent: true, salary: 0, start: '2024-01-01', church: 'ev', pension: who({ amount: 1_900_00, firstMonth: 1_900_00, ...p }).pension, ...record } })

  test('a quarter costs the same as three months, and nothing is paid in between', () => {
    const [monthly, quarterly] = [recipient({}), recipient({ rhythm: quarter })]
    const single = ['2026-04', '2026-05', '2026-06'].map((m) => monthly.lock(m).slip)
    const all = ['2026-04', '2026-05', '2026-06'].map((m) => quarterly.lock(m).slip)
    expect(all.map((s) => s.gross)).toEqual([0, 0, 5_700_00])
    expect(all[2]!.payout).toBe(single.reduce((n, s) => n + s.payout, 0))
    expect(all[2]!.lines[0]).toMatchObject({ nr: '1600', text: 'April 2026 bis Juni 2026', shares: [{ amount: 1_900_00 }, { amount: 1_900_00 }, { amount: 1_900_00 }] })
    expect(all[2]!.warnings).toEqual([])
    expect(certificate(all).pensions).toEqual(certificate(single).pensions)
  })
  test('paid in July for three months, ended in August: the rest comes back with the next run', async () => {
    const p = recipient({ rhythm: ahead })
    p.lock('2026-07')
    p.lock('2026-08')
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-08-01', patch: { pension: who({ amount: 1_900_00, firstMonth: 1_900_00, rhythm: ahead, end: '2026-08-31' }).pension } })
    const run = computeRun(w.db, p.client, '2026-09', false)
    expect(run.find((r) => r.month === '2026-07')).toMatchObject({ slip: { gross: 3_800_00 }, before: { gross: 5_700_00 } })
    // Entered by mistake: without the change the payment stays as it was.
    const change = w.db.value<number>('SELECT MAX(id) FROM employeeChanges WHERE employeeId = ?', [p.employeeId])!
    w.db.run('DELETE FROM payRecalc')
    await w.call('payroll.removeChange', { clientId: p.client.id, id: p.employeeId, changeId: change })
    expect(w.db.value<string>('SELECT month FROM payRecalc WHERE employeeId = ?', [p.employeeId])).toBe('2026-07')
  })
  test('a month paid in full although the recipient died in it: figures of a whole month (R 39b.5 Abs. 2 LStR)', () => {
    const died = { end: '2026-06-27', endReason: 'death' as const }
    const pension = who({ amount: 1_900_00, firstMonth: 1_900_00 }).pension
    const [whole, days, full] = [{}, died, { ...died, pension: { ...pension, fullEnd: true } }].map((r) => recipient({}, r).lock('2026-06').slip)
    expect(days!.gross).toBe(1_710_00)
    expect([full!.gross, full!.sv.employee, full!.tax]).toEqual([whole!.gross, whole!.sv.employee, whole!.tax])
    expect(monthShares('BR-1', { ...who({ rhythm: quarter }, '2026-05-15'), pension: { ...who({ rhythm: quarter }).pension, fullEnd: true } }, '2026-05')).toEqual([{ month: '2026-04', amount: 300_00, days: 30 }, { month: '2026-05', amount: 300_00, days: 30 }])
  })
  test('the list of contributions names recipients without contributions too', () => {
    const rows = (record: Partial<RecordInput>, p: Partial<PensionPart> = {}) => contributionRows([{ slip: recipient(p, record).lock('2026-04').slip, before: null }]).map((r) => [r.insurer, r.pay, r.total])
    expect(rows({}, { amount: 150_00 })).toEqual([['67450665Z', 150_00, 0]])
    expect(rows({}, { answer: { ...newPensionAnswer(), duty: 'none' } })).toEqual([['67450665Z', 1_900_00, 0]])
  })
  test('a new file number in the middle of a quarter: the months of the old one are paid too', () => {
    const p = recipient({ rhythm: quarter })
    changeEmployee(w.db, p.client.id, p.employeeId, { pension: who({ ref: 'NEU', amount: 1_900_00, firstMonth: 1_900_00, rhythm: quarter }).pension }, { validFrom: '2026-06-01' })
    const { slip } = p.lock('2026-06')
    expect(slip.lines.filter((l) => l.nr === '1600').map((l) => [l.pension, l.amount])).toEqual([['NEU', 1_900_00], ['BR-1', 3_800_00]])
    expect(slip.sv.counted).toEqual(recipient({ rhythm: quarter }).lock('2026-06').slip.sv.counted)
  })
  test('the part from own contributions or Riester savings is paid on top, without contributions and wage tax (§ 229 Abs. 1 Satz 1 Nr. 5 SGB V, § 22 Nr. 5 EStG)', () => {
    const [plain, more] = [recipient({}), recipient({ ownPart: true, freePart: 80_00 })].map((p) => p.lock('2026-04').slip)
    expect(more!.lines.find((l) => l.nr === '1660')).toMatchObject({ amount: 80_00, tax: 'frei', sv: 'frei' })
    expect(more!.payout - plain!.payout).toBe(80_00)
    expect([more!.sv.employee, more!.tax, more!.taxable]).toEqual([plain!.sv.employee, plain!.tax, plain!.taxable])
  })
  test('a pension of a profession bears contributions but no wage tax (§ 22 Nr. 1 EStG)', () => {
    const { slip } = recipient({ origin: 'profession' }).lock('2026-04')
    expect(slip.taxable).toMatchObject({ regular: 0, once: 0 })
    expect(slip.sv.counted.kv).toBe(1_900_00)
    expect(certificate([slip]).lines['3'] ?? 0).toBe(0)
  })
  test('a rise in the middle of a quarter counts from its month', () => {
    const p = recipient({ rhythm: quarter })
    changeEmployee(w.db, p.client.id, p.employeeId, { pension: who({ amount: 2_000_00, firstMonth: 1_900_00, rhythm: quarter }).pension }, { validFrom: '2026-02-01' })
    expect(p.lock('2026-03').slip.gross).toBe(1_900_00 + 2 * 2_000_00)
  })
})
