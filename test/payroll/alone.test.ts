/** Contributions the employer bears alone for pay nobody earned (§ 249 Abs. 2 SGB V, § 168 Abs. 1 SGB VI), and those in the Übergangsbereich in which the employee has no share (§ 20 Abs. 2a SGB IV): two different things. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { contributionDetail } from '../../src/core/payroll/contributionList.ts'
import { periodPay } from '../../src/core/payroll/deuev.ts'
import { type SlipContext, slipValues } from '../../src/core/payroll/eubpWages.ts'
import type { AbsenceKind } from '../../src/core/payroll/kinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { certificate, contributionRows, wageAccount } from '../../src/core/payroll/reports.ts'
import { type Slip, svParts, yearState } from '../../src/core/payroll/slip.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput>, away: [AbsenceKind, string, string][] = []) => {
  const p = person(w.db, { record })
  for (const [kind, start, end] of away) setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end })
  return p
}
const marks = (slip: Slip) => contributionRows([{ slip, before: null }]).flatMap((r) => contributionDetail(r).marks)
const context = { payMonth: '2026-07', calculatedAt: '', rates: () => ({ insurer: '', extra: null, u1: null }), leave: { taken: 0, unpaid: 0, rest: null, last: null }, away: { sick: 0, leave: 0 }, absences: [] } as unknown as SlipContext
/** A slip as versions before the mark stored it. */
const old = (slip: Slip): Slip => JSON.parse(JSON.stringify(slip, (k, v) => (k === 'alone' ? undefined : v)))
const midi: Partial<RecordInput> = { payKind: 'hourly', salary: 15_00, week: [4, 4, 4, 4, 4, 0, 0] }

describe('a month in the Übergangsbereich with up to 603 euros: the employee pays nothing, and still it is pay', () => {
  test('the notice reports the pay for the pension insurance once (§ 28a SGB IV, § 70 Abs. 1a SGB VI)', () => {
    const { slip } = make(midi).lock('2026-08', [{ nr: '1010', quantity: 33 }])
    expect(slip.sv.lines.find((l) => l.branch === 'rv')).toMatchObject({ arbeitnehmer: 0, basisArbeitnehmer: 0 })
    for (const s of [slip, old(slip)]) {
      // 33 hours of 15.00.
      expect([slip.sv.midijob, periodPay(svParts(s)[0]!, '2026-08').pension]).toEqual([true, 495_00])
      expect(marks(s)).toEqual(['Übergangsbereich'])
      expect(yearState([s]).counted.rvAlv).toBe(495_00)
      // Certified like any other share of the employer (line 22a): 18.6 % of 0.6619 × 495.00.
      expect(certificate([s]).lines['22a']).toBe(60_94)
    }
  })
  test('the wage file for the audit has its contributions', () => {
    // 1 to 9 July: 7 of 23 working days, 1,300 × 7/23 = 395.65; the insurance goes on.
    const { slip } = make({ salary: 1_300_00, parent: true }, [['unpaid', '2026-07-10', '2026-07-31']]).lock('2026-07')
    const firm = (branch: string) => slip.sv.lines.filter((l) => l.branch === branch).reduce((n, l) => n + l.arbeitgeber, 0)
    expect([slip.gross, slip.sv.employee, firm('rv') > 0]).toEqual([395_65, 0, true])
    for (const s of [slip, old(slip)]) expect(slipValues(s, context)[0]).toMatchObject({ kvbyag: firm('kv'), kvbyagzusatz: firm('kvZusatz'), rvbyag: firm('rv'), pvbyag: firm('pv'), avbyag: firm('alv') })
  })
  test('the insurer refunds the employer’s contributions during a ban on work (§ 1 Abs. 2 Nr. 3 AAG)', () => {
    const p = make({ salary: 1_000_00, sex: 'w', week: [4, 4, 4, 4, 4, 0, 0] }, [['ban', '2026-08-03', '2026-08-14'], ['unpaid', '2026-08-15', '2026-09-12']])
    const { slip } = p.lock('2026-08')
    // 1,000 × 10/21 = 476.19, all of it for days of the ban; base 0.6619 × 476.19 = 315.19, of which 42.39 % are due.
    expect(slip.gross).toBe(476_19)
    expect(slip.sv.lines.find((l) => l.branch === 'rv')!.basis).toBe(315_19)
    expect(levyClaims(w.db, p.client, 2026)).toMatchObject([{ kind: 'U2', pay: 476_19, shares: 133_60 }])
  })
})

describe('short-time work beside it', () => {
  test('the contributions for the lost pay are marked and stand apart (§ 249 Abs. 2 SGB V)', () => {
    const { slip } = make({ salary: 1_000_00, week: [8, 8, 8, 8, 8, 0, 0] }).lock('2026-07', [{ nr: '6000', quantity: 92 }])
    // Half of 184 hours: 500 of pay, 80 % of 500 lost.
    expect(slip.sv.lines.filter((l) => l.branch === 'rv').map((l) => [l.basis < 400_00, l.alone ?? false])).toEqual([[true, false], [false, true]])
    for (const s of [slip, old(slip)]) {
      expect(marks(s)).toEqual(['Übergangsbereich', 'Betrieb allein: aus 400,00 €'])
      expect(periodPay(svParts(s)[0]!, '2026-07').pension).toBe(900_00)
      expect(slipValues(s, context)[0]!.dbkg).toMatchObject([{ fiktivaegrv: 400_00 }])
      expect(wageAccount(new Map([['2026-07', s]]), 2026).find((r) => r.key === 'alone')!.total).toBe(400_00)
      expect(yearState([s]).counted.rvAlv).toBe(900_00)
    }
  })
})
