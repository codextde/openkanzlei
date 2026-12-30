import { beforeAll, describe, expect, test } from 'bun:test'
import { yearParams } from '../../src/core/payroll/params.ts'
import type { Job, RecordInput } from '../../src/core/payroll/record.ts'
import type { SvBranch } from '../../src/core/payroll/sv.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

/** Übergangsbereich (§ 20 Abs. 2a SGB IV): joint circular of the insurers of 20 December 2022, chapter 4.3; its examples with the limits of 2026. */
let w: World
beforeAll(async () => void (w = await world()))

const [G, O, F] = [603, 2000, yearParams(2026).midijob.faktorF]
/** Both bases in euros, not rounded: for the contributions of all, and for the part of the employee. */
const whole = (ae: number) => (ae <= G ? F * ae : F * G + (O / (O - G) - (G / (O - G)) * F) * (ae - G))
const own = (ae: number) => (ae <= G ? 0 : (O / (O - G)) * (ae - G))
const cents = (euros: number) => Math.round(euros * 100)
const job = (pay: number, o: Partial<Job> = {}): Job => ({ employer: 'Andere GmbH', pay: pay * 100, start: '2024-01-01', end: null, contributionGroup: '1101', ...o })
const make = (salary: number, record: Partial<RecordInput> = {}) => person(w.db, { record: { salary: salary * 100, ...record }, settings: { partial: 'calendar' } })
type Lock = ReturnType<ReturnType<typeof person>['lock']>
/** Base of all, and of the employee. */
const base = ({ slip }: Lock, branch: SvBranch) => {
  const l = slip.sv.lines.find((x) => x.branch === branch)!
  return [l.basis, l.basisArbeitnehmer]
}
const both = (ae: number, part = 1) => [cents(cents(whole(ae)) / 100 * part), cents(cents(own(ae)) / 100 * part)]

describe('a second Minijob is not added in the unemployment insurance (§ 27 Abs. 2 SGB III)', () => {
  test('example 13: 1,700 and 360 are above 2,000 together, for the unemployment insurance 1,700 stay in the zone', () => {
    const s = make(1700, { jobs: [job(360)] }).lock('2026-07')
    expect([base(s, 'kv'), base(s, 'rv'), base(s, 'alv')]).toEqual([[1_700_00, 1_700_00], [1_700_00, 1_700_00], both(1700)])
  })
  test('1,400 and 300 together in the zone: a part of 1,700 in the others, the formula on 1,400 alone there', () => {
    const s = make(1400, { jobs: [job(300)] }).lock('2026-07')
    expect([base(s, 'rv'), base(s, 'alv')]).toEqual([both(1700, 1400 / 1700), both(1400)])
  })
})

describe('a second job that begins within the month', () => {
  test('example 16b: what it pays in the month counts, not its monthly pay', () => {
    const s = make(700, { jobs: [job(300, { start: '2026-06-16' })] }).lock('2026-06')
    expect([base(s, 'kv'), base(s, 'alv')]).toEqual([both(850, 700 / 850), both(700)])
  })
  test('example 16c: this job since the 5th, the other since the 16th: 26 days for both', () => {
    const s = make(900, { start: '2026-06-05', jobs: [job(300, { start: '2026-06-16' })] }).lock('2026-06')
    // 780 + 150 = 930 in 26 days.
    expect([base(s, 'kv'), base(s, 'alv')]).toEqual([both(1073.08, (26 / 30) * (780 / 930)), both(900, 26 / 30)])
  })
})

describe('one-time pay in a month without regular pay (chapter 4.3.5)', () => {
  const bonus = (euros: number) => [{ nr: '2030', amount: euros * 100 }]
  const sick = (salary: number) => {
    const p = make(salary)
    p.lock('2026-06')
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-07-01', end: '2026-07-31', paidUntil: '2026-06-30' })
    return p
  }
  test('example 19: 1,300 lost and 850 paid are above 2,000: contributions from 850', () => {
    expect(base(sick(1300).lock('2026-07', bonus(850)), 'rv')).toEqual([850_00, 850_00])
  })
  test('1,300 lost and 500 paid: the factor on 500, borne by the firm alone', () => {
    expect(base(sick(1300).lock('2026-07', bonus(500)), 'rv')).toEqual([cents(F * 500), 0])
  })
  test('example 20: after the end it is added to the pay of the last month', () => {
    const p = make(700, { end: '2026-06-30' })
    p.lock('2026-06')
    const [all, mine] = [both(900), both(700)]
    expect(base(p.lock('2026-07', bonus(200)), 'rv')).toEqual([all[0]! - mine[0]!, all[1]! - mine[1]!])
  })
})

test('U1 and U2 with several jobs: the part of the regular pay only (§ 7 Abs. 2 Satz 2 AAG)', () => {
  const p = person(w.db, { record: { salary: 220_00, contributionGroup: '1101', jobs: [job(1400, { contributionGroup: '1111' })] }, settings: { partial: 'calendar', u1Refund: { '67450665': 70 } } })
  const s = p.lock('2026-07', [{ nr: '2030', amount: 50_00 }])
  expect(base(s, 'rv')).toEqual(both(1670, 270 / 1670))
  expect([base(s, 'u1')[0], base(s, 'u2')[0]]).toEqual([both(1620, 220 / 1620)[0]!, both(1620, 220 / 1620)[0]!])
})
