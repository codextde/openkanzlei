import { expect, test } from 'bun:test'
import { dueBy } from '../../src/core/payroll/due.ts'
import { contributionNoticeDue, socialSecurityDue } from '../../src/core/practice/plan.ts'
import { statements, wageTaxReturnOf } from '../../src/server/modules/payroll/authorities.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { getClient } from '../../src/server/access.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// § 108 Abs. 3 AO, § 26 Abs. 3 SGB X, § 193 BGB.
test('a last day on a weekend or holiday moves to the next working day', () => {
  expect(dueBy('2027-02-28', 'BW')).toEqual({ due: '2027-03-01', moved: '2027-02-28' }) // certificates of 2026, a Sunday
  expect(dueBy('2027-02-16', 'BW')).toEqual({ due: '2027-02-16', moved: null })
  // 2028-04-30 is a Sunday, the day after a holiday.
  expect(dueBy('2028-04-30', 'BW').due).toBe('2028-05-02')
  // Only where the day is a holiday: Allerheiligen.
  expect([dueBy('2027-11-01', 'BW').due, dueBy('2027-11-01', 'HE').due]).toEqual(['2027-11-02', '2027-11-01'])
})

test('notices: the yearly one for 2025 was due on Monday 16 February 2026', async () => {
  const { db } = await world()
  const p = person(db, { year: 2025, record: { start: '2025-11-01' }, settings: { since: '2025-11', instantReport: true } })
  p.lock('2025-11')
  p.lock('2025-12')
  refreshNotices(db, p.client)
  const of = (reason: string) => listNotices(db, p.client).filter((n) => n.reason === reason).map((n) => [n.due, n.moved])
  expect(of('50')).toEqual([['2026-02-16', '2026-02-15']])
  expect(of('92')).toEqual([['2026-02-16', null]])
  // 1 November 2025 is a Saturday: six weeks later as well; the Sofortmeldung does not wait.
  expect(of('10')).toEqual([['2025-12-15', '2025-12-13']])
  expect(of('20')).toEqual([['2025-11-01', null]])
  // A notice stored with the day of the law gets the right one.
  db.run("UPDATE payNotices SET due = '2026-02-15' WHERE reason = '50'")
  refreshNotices(db, p.client)
  expect(of('50')).toEqual([['2026-02-16', '2026-02-15']])
})

test('the wage tax return moves, contributions keep their bank days', async () => {
  const { db } = await world()
  // 10 October 2026 is a Saturday.
  expect(wageTaxReturnOf(db, person(db).client, '2026-09')).toMatchObject({ due: '2026-10-12', moved: '2026-10-10' })
  // Third-last bank day of February 2027; the statement is there at the start of the second one before.
  expect([socialSecurityDue('2027-02'), contributionNoticeDue('2027-02')]).toEqual(['2027-02-24', { arrives: '2027-02-22', due: '2027-02-19' }])
})

test('the amounts of the month before only for an insurer that had any (§ 23 Abs. 1 Satz 3 SGB IV)', async () => {
  const { db } = await world()
  const p = person(db, { settings: { contributions: 'previous', since: '2026-05' } })
  const other = createEmployee(db, p.client.id, { firstName: 'Robin', lastName: 'Beispiel', birthDate: '1990-03-03', start: '2024-01-01', salary: 3_000_00, taxClass: 1, insurer: '67450665', sex: 'x', nationality: 'DE' })
  p.lock('2026-05', [{ nr: '1100', quantity: null, rate: null, amount: 1_000_00 }])
  const pension = () => statements(db, getClient(db, p.client.id), '2026-06').map((s) => [s.insurer, s.groups.find((g) => g.code === '0100')?.amount])
  // 18.6 % of 8,000 with the overtime of May.
  expect(pension()).toEqual([['67450665', 1_488_00]])
  // One of the two goes to another insurer in June, which gets what June will bring: 18.6 % of 4,000.
  changeEmployee(db, p.client.id, p.employeeId, { insurer: '15027365' }, { validFrom: '2026-06-01' })
  expect(pension()).toEqual([['67450665', 1_488_00], ['15027365', 744_00]])
  // With the other one gone too, nobody is left there.
  changeEmployee(db, p.client.id, other, { end: '2026-05-31', endReason: 'other' }, { validFrom: '2026-05-01' })
  expect(pension()).toEqual([['15027365', 744_00]])
})
