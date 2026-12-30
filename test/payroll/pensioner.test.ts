/** Work beside an old-age pension: § 5 Abs. 4 SGB VI (freedom from pension insurance and its waiver), § 35 and § 235 SGB VI (Regelaltersgrenze), § 50 Abs. 1 SGB V, § 28 Abs. 1 SGB III. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { pensionerProblems, regularAge } from '../../src/core/payroll/pensioner.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const who = (r: Partial<RecordInput>) => zRecord.parse({ firstName: 'Kim', lastName: 'Muster', start: '2015-01-01', birthDate: '1958-03-15', personGroup: '119', contributionGroup: '3321', ...r })
const found = (r: Partial<RecordInput>, day = '2026-06-01') => pensionerProblems(who(r), day).map((p) => p.field)
const pension = { kind: 'full', start: '2024-04-01', waiver: false } as const
const early = { birthDate: '1962-05-02', personGroup: '120', contributionGroup: '3111' }

describe('pension beside the job', () => {
  test('the age: born March 1958 it is 66 years, after Anpassungsgeld of the mines 65', () => {
    expect(regularAge(who({}))).toBe('2024-04-01')
    expect(regularAge(who({ oldAge: { ...pension, miner: true } }))).toBe('2023-04-01')
    // On the first of a month the age is completed the day before.
    expect(regularAge(who({ birthDate: '1960-06-01', oldAge: { ...pension, miner: true } }))).toBe('2025-06-01')
  })
  test('what fits together is left alone', () => {
    expect(found({ oldAge: pension })).toEqual([])
    expect(found({ personGroup: '120', contributionGroup: '3121', oldAge: { ...pension, waiver: true, received: '2024-04-10', from: '2024-05-01' } })).toEqual([])
    // A full pension before the Regelaltersgrenze: 66 years and 8 months for 1962.
    expect(found({ ...early, oldAge: { kind: 'full', start: '2025-06-01', waiver: false } })).toEqual([])
    expect(found({ ...early, personGroup: '101', contributionGroup: '1111', oldAge: { kind: 'part', start: '2025-06-01' } })).toEqual([])
    expect(found({ personGroup: '101', contributionGroup: '1111' })).toEqual([])
    // Not drawn yet.
    expect(found({ ...early, personGroup: '101', contributionGroup: '1111', oldAge: { kind: 'full', start: '2026-09-01' } })).toEqual([])
  })
  test('the pension has to be named, and the waiver answered', () => {
    expect(found({})).toEqual(['oldAge'])
    expect(found({ oldAge: { kind: 'full', start: '2024-04-01' } })).toEqual(['oldAge'])
    expect(found({ personGroup: '101', contributionGroup: '1121', oldAge: { kind: 'part', start: '2025-01-01', waiver: true } })).toEqual(['oldAge'])
  })
  test('a waiver holds from the day after it came in, and not before the free time', () => {
    const waived = (more: object) => found({ personGroup: '120', contributionGroup: '3121', oldAge: { ...pension, waiver: true, ...more } })
    expect(waived({})).toContain('oldAge')
    expect(waived({ received: '2024-05-01', from: '2024-05-01' })).toEqual(['oldAge'])
    expect(waived({ received: '2024-02-01', from: '2024-03-01' })).toEqual(['oldAge'])
    expect(waived({ start: '2024-08-01', received: '2024-05-01', from: '2024-06-01' })).toEqual(['oldAge'])
    // A provision begins on its first day, a waiver only after it.
    expect(waived({ kind: 'provision', received: '2024-03-01', from: '2024-04-01' })).toEqual(['oldAge'])
    expect(waived({ kind: 'provision', received: '2024-03-01', from: '2024-04-02' })).toEqual([])
  })
  test('person group and contribution group follow the pension', () => {
    expect(found({ contributionGroup: '3121', oldAge: pension })).toEqual(['contributionGroup'])
    expect(found({ personGroup: '120', contributionGroup: '3321', oldAge: { ...pension, waiver: true, received: '2024-04-10', from: '2024-05-01' } })).toEqual(['contributionGroup'])
    // Free since April 2024 without a waiver; with one from July 2026 on the group changes in July.
    expect(found({ personGroup: '120', contributionGroup: '3121', oldAge: pension })).toEqual(['personGroup'])
    const later = { ...pension, waiver: true, received: '2026-06-10', from: '2026-07-01' }
    expect([found({ oldAge: later }), found({ oldAge: later }, '2026-07-01')]).toEqual([[], ['personGroup']])
    expect(found({ ...early, personGroup: '119', contributionGroup: '3311', oldAge: { kind: 'full', start: '2025-06-01', waiver: false } })).toEqual(['personGroup'])
    expect(found({ personGroup: '109', contributionGroup: '6100', oldAge: pension })).toEqual(['contributionGroup'])
    expect(found({ personGroup: '119', contributionGroup: '3321', oldAge: { kind: 'abroad', start: '2024-04-01' } })).toEqual(['personGroup'])
  })
  test('no sick pay beside a full pension, no unemployment insurance beside a full disability pension', () => {
    expect(found({ contributionGroup: '1321', oldAge: pension })).toEqual(['contributionGroup'])
    expect(found({ ...early, personGroup: '101', contributionGroup: '3101', oldAge: { kind: 'disability', start: '2025-06-01' } })).toEqual([])
    expect(found({ ...early, personGroup: '101', contributionGroup: '1111', oldAge: { kind: 'disability', start: '2025-06-01' } })).toEqual(['contributionGroup', 'contributionGroup'])
  })
})

let w: World
beforeAll(async () => void (w = await world()))
test('no run and no notice as long as it does not fit', async () => {
  const p = person(w.db, { record: { birthDate: '1958-03-15', kind: 'pensioner', personGroup: '119', contributionGroup: '3321', iban: 'DE89370400440532013000', street: 'Weg 1', zip: '70173', city: 'Stuttgart', taxIdNumber: '40817264309', insurer: '67450665', start: '2026-01-01' }, settings: { companyNumber: '12345671', since: '2026-01' } })
  const notices = await w.call('payroll.notices', { clientId: p.client.id })
  expect(notices.find((n: { reason: string }) => n.reason === '10').gaps).toContainEqual(expect.stringContaining('welche Rente'))
  await expect(w.call('payroll.approve', { clientId: p.client.id, month: '2026-01' })).rejects.toThrow('welche Rente')
  await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-01-01', patch: { oldAge: { kind: 'full', start: '2024-04-01', waiver: false } } })
  const after = await w.call('payroll.notices', { clientId: p.client.id })
  expect(after.find((n: { reason: string }) => n.reason === '10').gaps.join()).not.toContain('Rente')
})
