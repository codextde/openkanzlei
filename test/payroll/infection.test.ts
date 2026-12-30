import { afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { payGaps } from '../../src/core/payroll/gaps.ts'
import { insurerRates } from '../../src/core/payroll/params.ts'
import { type Slip, svParts } from '../../src/core/payroll/slip.ts'
import type { Db } from '../../src/server/db.ts'
import { noticeRows, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { person } from './locked.ts'
import { world } from '../helpers.ts'

let db: Db
beforeAll(async () => {
  db = (await world()).db
})
afterEach(() => void setSystemTime())
type Setup = Parameters<typeof person>[1]
type Kind = 'quarantine' | 'workBan'
/** Ten days off in June 2026, from Monday the 8th to Wednesday the 17th. */
const make = (kind: Kind, setup: Setup = {}, [start, end] = ['2026-06-08', '2026-06-17']) => {
  const p = person(db, { ...setup, settings: { partial: 'calendar', ...setup.settings } })
  setAbsence(db, p.client.id, { employeeId: p.employeeId, kind, start, end, ref: null, userId: 1 })
  return p
}
const until = (p: ReturnType<typeof person>, month: number) => Array.from({ length: month }, (_, n) => p.lock(`2026-0${n + 1}`)).at(-1)!
/** What the employer bears alone for the state, by branch. */
const borne = (s: Slip) => Object.fromEntries(s.sv.lines.filter((l) => l.borne).map((l) => [l.branch, [l.basis, l.gesamt]]))

describe('quarantine (§§ 56, 57 IfSG)', () => {
  test('ten of thirty days: the net pay goes on, and the employer bears all contributions on the lost pay', () => {
    const p = make('quarantine')
    const may = until(p, 5).slip
    const { slip, line } = p.lock('2026-06')
    // 4,000.00 × 20 / 30.
    expect(slip.gross).toBe(2_666_67)
    expect(slip.days.sv).toBe(30)
    expect(line('6040')!.amount).toBe(may.net - slip.net)
    expect(slip.payout).toBe(may.payout)
    const lost = 1_333_33
    const extra = insurerRates('67450665', '2026-06-01')!.supplement
    const twice = (rate: number) => 2 * Math.round((lost * rate) / 200)
    // Both halves of 14.6, 18.6, 2.6 and 3.6 percent, and the levies.
    expect(borne(slip)).toMatchObject({ kv: [lost, twice(14.6)], kvZusatz: [lost, twice(extra)], rv: [lost, 248_00], alv: [lost, 34_66], insolvenzgeld: [lost, 2_00], u2: [lost, expect.any(Number)] })
    expect(slip.sv.lines.filter((l) => l.borne).every((l) => l.arbeitnehmer === 0)).toBe(true)
    // The state refunds the net pay and the contributions (§ 57 Abs. 1 Satz 4, Abs. 2 Satz 2 IfSG).
    const all = slip.sv.lines.filter((l) => l.borne).reduce((n, l) => n + l.gesamt, 0)
    expect(line('5250')!.amount).toBe(-all)
    expect(slip.cost).toBe(slip.gross + slip.sv.lines.filter((l) => !l.borne).reduce((n, l) => n + l.arbeitgeber, 0))
    expect(line('6040')!.lstb).toBe('15')
    expect(slip.days.gapU).toBe(0)
  })
  test('without a child the surcharge of the care insurance is part of what the state bears', () => {
    const p = make('quarantine', { record: { parent: false } })
    // 3.6 percent in two halves of 24.00, and 0.6 percent.
    expect(borne(p.lock('2026-06').slip).pv).toEqual([1_333_33, 56_00])
  })
  test('above the ceiling only the room below it counts', () => {
    const p = make('quarantine', { record: { salary: 9_000_00 } })
    // Paid 6,000.00: nothing is left below 5,812.50, and 2,450.00 below 8,450.00.
    const slip = p.lock('2026-06').slip
    expect(borne(slip).kv).toBeUndefined()
    expect(borne(slip).rv?.[0]).toBe(2_450_00)
    expect(slip.sv.lines.filter((l) => l.branch === 'rv').reduce((n, l) => n + l.basis, 0)).toBe(8_450_00)
  })
  test('a Minijob: 13 and 18.6 percent from the employer alone, no Pauschsteuer', () => {
    const p = make('quarantine', { record: { kind: 'minijob', personGroup: '109', contributionGroup: '6100', taxMode: 'flat2', salary: 600_00, week: [4, 4, 0, 4, 0, 0, 0] } })
    const { slip, line } = p.lock('2026-06')
    expect(slip.gross).toBe(400_00)
    expect(borne(slip)).toMatchObject({ kv: [200_00, 26_00], rv: [200_00, 37_20] })
    expect(line('6040')!.amount).toBe(200_00 - 7_20)
  })
  test('a private insurance gets no subsidy for the compensation', () => {
    const p = make('quarantine', { record: { salary: 6_000_00, contributionGroup: '0110', privateHealth: 1_200_00, privateCare: 200_00 } })
    const may = until(p, 5).slip
    const { slip } = p.lock('2026-06')
    expect(slip.subsidy.kv).toBeLessThan(may.subsidy.kv)
    expect(borne(slip)).not.toHaveProperty('kv')
    expect(borne(slip).alv).toEqual([2_000_00, 52_00])
  })
  test('one-time pay finds the ceiling lower by what the state bore contributions for', () => {
    const p = make('quarantine', { record: { salary: 8_000_00 } }, ['2026-01-02', '2026-01-31'])
    p.lock('2026-01')
    const { slip } = p.lock('2026-02', [{ nr: '2010', quantity: null, amount: 5_000_00, rate: null }])
    // 2 × 8,450.00 − 2 × 8,000.00.
    expect(slip.sv.once.rvAlv).toBe(900_00)
  })
  test('the authority pays from the seventh week: the insurance ends (§ 56 Abs. 5, § 57 Abs. 1 IfSG)', () => {
    const p = make('quarantine', {}, ['2026-06-01', '2026-07-31'])
    until(p, 5)
    expect(p.lock('2026-06').slip.days.sv).toBe(30)
    const july = p.lock('2026-07')
    expect(july.slip.days.sv).toBe(12)
    expect(july.slip.sv.lines.find((l) => l.branch === 'rv' && l.borne)!.basis).toBe(Math.round((4_000_00 * 12) / 31))
    const e = { start: '2024-01-01', week: [8, 8, 8, 8, 8, 0, 0], kind: 'employee' as const, personGroup: '101', contributionGroup: '1111', privateHealth: 0, privateSickPay: true }
    expect(payGaps(() => e, [{ id: 1, kind: 'quarantine', start: '2026-06-01', end: '2026-07-31' }])).toMatchObject([{ kind: 'ended', from: '2026-07-13', insuredUntil: '2026-07-12' }])
  })
  test('the authority reckons with another pay or amount: what is entered counts', () => {
    const p = make('quarantine')
    const { slip, line } = p.lock('2026-06', [{ nr: '6041', quantity: null, amount: 1_500_00, rate: null }, { nr: '6040', quantity: null, amount: 900_00, rate: null }])
    expect(line('6040')!.amount).toBe(900_00)
    expect(borne(slip).rv![0]).toBe(1_500_00)
  })
})

test('a compensation typed without the days behind it stops the approval: its contributions would be missing', () => {
  const p = person(db)
  expect(() => p.lock('2026-06', [{ nr: '6040', quantity: null, amount: 900_00, rate: null }])).toThrow('Abwesenheiten')
})

describe('ban on work (§ 31 IfSG)', () => {
  test('only the pension insurance goes on for these days (§ 57 Abs. 1 IfSG), and they are reported with group 0100', () => {
    const p = make('workBan')
    const may = until(p, 5).slip
    const { slip, line } = p.lock('2026-06')
    expect(svParts(slip).map((x) => [x.from, x.to, x.contributionGroup, x.days, x.regular])).toEqual([
      ['2026-06-01', '2026-06-07', '1111', 7, 933_33],
      ['2026-06-08', '2026-06-17', '0100', 10, 0],
      ['2026-06-18', '2026-06-30', '1111', 13, 1_733_34],
    ])
    expect(borne(slip)).toEqual({ rv: [1_333_33, 248_00] })
    expect(line('6040')!.amount).toBe(may.net - slip.net)
    expect(line('5250')!.amount).toBe(-248_00)
    setSystemTime(new Date('2026-07-10T08:00:00Z'))
    refreshNotices(db, p.client)
    const list = noticeRows(db, p.client).map((n) => n.draft)
    expect(list.map((n) => [n.reason, n.start, n.end, n.contributionGroup, n.pay])).toEqual(expect.arrayContaining([
      ['32', '2026-01-01', '2026-06-07', '1111', 20_933],
      ['12', '2026-06-08', null, '0100', null],
      ['32', '2026-06-08', '2026-06-17', '0100', 1_333],
      ['12', '2026-06-18', null, '1111', null],
    ]))
  })
})
