/** Wertguthaben: examples of the circular of the insurers of 31.03.2009 (4.6.2.5.4 and 4.6.2.5.11) and pay with the ceilings of 2026 (KV 5,812.50, RV 8,450 a month). */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { TimeCreditPay } from '../../src/core/payroll/slip.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { creditFindings, creditRows, timeCreditState } from '../../src/core/payroll/timeCredit.ts'
import { agencyPay } from '../../src/core/payroll/agencyPay.ts'
import { accidentPay, workedHours } from '../../src/core/payroll/accident.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import { addMovement } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const month = (saved: number, used: number, rooms: [number, number] = [0, 0], paidOut = 0): TimeCreditPay => ({ saved, used, paidOut, share: 20, room: { health: rooms[0], unemployment: rooms[1], pension: rooms[1] } })
const carried = (credit: number, health: number, rv: number) => ({ credit, health, unemployment: rv, pension: rv })

describe('credit and room (SV-Luft)', () => {
  test('a leave takes from the room only what the rest no longer covers', () => {
    const after = (c: ReturnType<typeof carried>) => timeCreditState([{ month: '2026-01', pay: month(0, 1_500_00) }], c)
    expect(after(carried(5_000_00, 3_000_00, 4_000_00))).toEqual(carried(3_500_00, 3_000_00, 3_500_00))
    expect(after(carried(5_000_00, 4_500_00, 7_500_00))).toEqual(carried(3_500_00, 3_500_00, 6_000_00))
  })
  test('saving and leave in one month: more saved counts as work, more used as leave', () => {
    expect(timeCreditState([{ month: '2026-01', pay: month(600_00, 500_00, [0, 3_500_00]) }], carried(6_000_00, 0, 5_100_00))).toMatchObject({ credit: 6_100_00, pension: 8_600_00 })
    expect(timeCreditState([{ month: '2026-01', pay: month(1_000_00, 2_000_00) }], carried(5_000_00, 0, 4_500_00))).toMatchObject({ credit: 4_000_00, pension: 4_000_00 })
  })
  test('a year above the ceiling does not eat the room of another one', () => {
    expect(timeCreditState([{ month: '2025-12', pay: month(100_00, 0, [500_00, 900_00]) }, { month: '2026-01', pay: month(100_00, 0, [-800_00, -100_00]) }])).toEqual(carried(200_00, 500_00, 900_00))
  })
  test('account with the share of the employer', () => {
    expect(creditRows([{ month: '2026-01', pay: month(1_000_00, 0) }, { month: '2026-02', pay: month(0, 400_00) }], null).map((r) => [r.balance, r.employer])).toEqual([[1_000_00, 200_00], [600_00, 120_00]])
  })
})

let w: World
beforeAll(async () => void (w = await world()))
const settings = { companyNumber: '12345671', since: '2026-01' }

describe('pay', () => {
  test('saving lowers tax and contributions now; the accident insurance counts all that is earned', () => {
    const { lock } = person(w.db, { record: { salary: 7_000_00, timeCredit: { start: '2026-01-01', saving: 2_000_00 } }, settings })
    const { slip } = lock('2026-01')
    expect([slip.gross, slip.sv.regular, slip.taxable.regular]).toEqual([5_000_00, 5_000_00, 5_000_00])
    expect(slip.timeCredit).toMatchObject({ saved: 2_000_00, used: 0, paidOut: 0, room: { health: 812_50, unemployment: 3_450_00, pension: 3_450_00 } })
    expect(accidentPay(slip)).toBe(7_000_00)
    // Arbeitsbescheinigung: the pay without the agreement (§ 151 Abs. 3 Nr. 2 SGB III).
    expect(agencyPay(slip)).toEqual({ regular: 5_000_00, once: 0, other: { amount: 7_000_00, reason: 5 } })
  })
  test('a credit that is paid out: each branch up to its room', async () => {
    const p = person(w.db, { record: { salary: 7_000_00, timeCredit: { start: '2026-01-01', saving: 2_000_00 } }, settings })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    const { slip } = p.lock('2026-04', [{ nr: '6063', amount: 6_000_00 }])
    const paid = Object.fromEntries(slip.sv.lines.filter((l) => l.credit).map((l) => [l.branch, [l.basis, l.arbeitnehmer]]))
    // Four months with 812.50 below the health ceiling; the pension ceiling leaves 13,800.
    expect(paid.kv![0]).toBe(3_250_00)
    expect([paid.rv, paid.alv]).toEqual([[6_000_00, 558_00], [6_000_00, 78_00]])
    expect(slip.taxable.once).toBe(6_000_00)
    expect(accidentPay(slip)).toBe(7_000_00)
    const notice = w.db.one<{ data: string }>("SELECT data FROM payNotices WHERE employeeId = ? AND reason = '55'", [p.employeeId])
    expect(JSON.parse(notice!.data)).toMatchObject({ start: '2026-04-01', end: '2026-04-30', pay: 6_000 })
    // Block DBWG of the audit file: model 0, nothing left, room of the month in cents.
    const { wagesFiles } = await import('../../src/server/modules/payroll/eubp.ts')
    const { files } = wagesFiles(w.db, p.client, '2026-01', '2026-04')
    const blocks = files.map((f) => f.text).join('').split('DBWG').slice(1)
    expect(blocks.map((b) => b.slice(0, 12))).toEqual(['0+0000200000', '0+0000400000', '0+0000600000', '0+0000200000'])
    expect(files.flatMap((f) => f.findings).filter((x) => /DBWG/.test(JSON.stringify(x)))).toEqual([])
  })
  test('a credit without room is paid out without contributions and reported all the same, with 0', () => {
    const p = person(w.db, { record: { salary: 10_000_00, contributionGroup: '9111', timeCredit: { start: '2026-01-01', saving: 500_00 } }, settings })
    p.lock('2026-01')
    const { slip } = p.lock('2026-02', [{ nr: '6063', amount: 500_00 }])
    expect(slip.sv.lines.filter((l) => l.credit)).toEqual([])
    const notice = w.db.one<{ data: string }>("SELECT data FROM payNotices WHERE employeeId = ? AND reason = '55'", [p.employeeId])
    expect(JSON.parse(notice!.data)).toMatchObject({ start: '2026-02-01', end: '2026-02-28', pay: 0 })
    // Subsidies to the voluntary insurance are no part of the credit: 9.3 and 1.3 percent (§ 7d Abs. 1 SGB IV).
    expect(slip.timeCredit!.share).toBeCloseTo(10.6)
  })
  test('no refund for an illness while the leave is paid from the credit', async () => {
    const timeCredit = { start: '2026-01-01', saving: 2_000_00, leave: '2026-02-01', end: '2026-03-31', pay: 1_000_00 }
    const p = person(w.db, { record: { salary: 7_000_00, timeCredit }, settings })
    for (const m of ['01', '02']) await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: `2026-${m}-12`, end: `2026-${m}-16` })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    expect(levyClaims(w.db, p.client, 2026).map((c) => c.month)).toEqual(['2026-01'])
  })
  test('hint to the reduced health rate, when no work follows the leave (§ 243 SGB V)', () => {
    const asks = (own: Partial<RecordInput>, credit: object = {}) => creditFindings(zRecord.parse({ firstName: 'Ina', lastName: 'Vogt', start: '2020-01-01', salary: 5_000_00, contributionGroup: '1111', timeCredit: { start: '2024-01-01', saving: 0, leave: '2026-01-01', pay: 4_000_00, ...credit }, ...own }), '2026-03', 603_00).map((f) => f.field)
    expect(asks({})).toEqual(['contributionGroup'])
    expect(asks({ contributionGroup: '3111' })).toEqual([])
    expect(asks({}, { end: '2026-06-30' })).toEqual([])
    expect(asks({ end: '2026-06-30' }, { end: '2026-06-30' })).toEqual(['contributionGroup'])
    expect(asks({ contributionGroup: '9111', privateSickPay: true })).toEqual(['privateSickPay'])
    expect(asks({ contributionGroup: '0110', privateHealth: 700_00, privateSickPay: true })).toEqual(['privateSickPay'])
  })
  test('leave: paid from the credit, no hours, no U1, and a warning when it runs out', () => {
    const timeCredit = { start: '2026-01-01', saving: 2_000_00, leave: '2026-04-01', end: '2026-05-31', pay: 5_000_00 }
    const p = person(w.db, { record: { salary: 7_000_00, timeCredit }, settings })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    const { slip } = p.lock('2026-04')
    expect(slip.lines.filter((l) => l.kind === 'earning').map((l) => [l.nr, l.amount])).toEqual([['6062', 5_000_00]])
    expect([accidentPay(slip), workedHours(slip), slip.sv.lines.some((l) => l.branch === 'u1')]).toEqual([0, 0, false])
    // Nobody works in the leave: no hour the minimum wage could be owed for (§ 1 MiLoG).
    expect(slip.warnings.filter((x) => /Wertguthaben|Freistellung|Mindestlohn/.test(x))).toEqual([])
    expect(p.lock('2026-05').slip.warnings).toContain('Das Wertguthaben reicht nicht: Es stehen 1.000,00 € darin, gebraucht werden 5.000,00 €.')
    // Afterwards work goes on, and so does the saving.
    expect(p.lock('2026-06').slip.timeCredit).toMatchObject({ saved: 2_000_00, used: 0 })
  })
  test('a second payout leaves the first one in its paid month', async () => {
    const p = person(w.db, { record: { salary: 7_000_00, timeCredit: { start: '2026-01-01', saving: 2_000_00 } }, settings })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    const of = { clientId: p.client.id, employeeId: p.employeeId }
    const pay = (month: string, amount: number) => w.call('payroll.payCredit', { ...of, month, amount })
    // Entered twice before the month is paid: the second amount counts.
    await pay('2026-04', 2_000_00)
    await pay('2026-04', 3_000_00)
    const april = p.lock('2026-04').slip
    expect(april.timeCredit!.paidOut).toBe(3_000_00)
    p.lock('2026-05')
    // Five months saved, 3,000 paid out; what waits for June counts for July as well.
    await pay('2026-06', 1_000_00)
    await expect(pay('2026-07', 8_500_00)).rejects.toThrow('So viel Guthaben ist nicht da')
    addMovement(w.db, p.client.id, { employeeId: p.employeeId, month: '2026-03', nr: '1310', amount: 100_00 })
    p.lock('2026-06')
    const slips = w.db.all<{ month: string; data: string }>('SELECT s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE r.clientId = ? ORDER BY r.month, s.month', [p.client.id]).map((x) => ({ month: x.month, slip: JSON.parse(x.data) }))
    const now = slips.filter((x) => x.month === '2026-04').at(-1)!.slip
    expect([now.gross, now.timeCredit.paidOut]).toEqual([april.gross, 3_000_00])
    // 6 × 2,000 less 4,000.
    expect((await w.call('payroll.credits', { ...of, month: '2026-06' }))[0].credit).toBe(8_000_00)
  })
  test('pay of the leave outside 70 to 130 percent', () => {
    const p = person(w.db, { record: { salary: 5_000_00, timeCredit: { start: '2026-01-01', saving: 1_000_00, leave: '2026-02-01', end: '2026-02-28', pay: 2_500_00 } }, settings })
    p.lock('2026-01')
    expect(p.lock('2026-02').slip.warnings.filter((x) => x.includes('70 und 130 %'))).toHaveLength(1)
  })
})
