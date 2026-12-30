/** Hypothetical tax during work abroad: the tax as if the person had stayed at home (BMF 12.12.2023, Rn. 317 to 322). */
import { beforeAll, expect, test } from 'bun:test'
import { newAbroad, newStay } from '../../src/core/payroll/abroadKinds.ts'
import type { Db } from '../../src/server/db.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let db: Db
beforeAll(async () => void (db = (await world()).db))
const received = { received: true, office: 'Finanzamt Ulm', issued: '2026-01-20', from: null, until: null }
const hire = (hypoTax: boolean, start = '2026-02-01', end = '2026-03-31') =>
  person(db, { record: { salary: 6_000_00, parent: true, abroad: newAbroad([{ ...newStay(start, end), country: 'ES', bears: 'host', establishment: 'no', proof: true, tax: 'treaty', certificate: received, hypoTax }]) } })

test('a whole month abroad: the employer keeps the tax of a month at home, the exempt pay falls by it', () => {
  const home = person(db, { record: { salary: 6_000_00, parent: true } }).lock('2026-02').slip
  const tax = home.tax.regular.wage + home.tax.regular.soli
  expect(tax).toBeGreaterThan(700_00)
  const { slip, line } = hire(true).lock('2026-02')
  expect(line('8017')!.amount).toBe(tax)
  expect(slip.tax.regular.wage).toBe(0)
  // No pay flows for it, so it is neither taxed here nor exempt.
  expect(slip.abroad!.treaty.regular).toBe(6_000_00 - tax)
  expect([slip.payout, slip.cost]).toEqual([home.payout, home.cost - tax])
  // Contributions stay as they are.
  expect(slip.sv.employee).toBe(home.sv.employee)
})
test('part of a month: the tax at home and the hypothetical tax together are the tax of the whole pay', () => {
  const home = person(db, { record: { salary: 6_000_00, parent: true } }).lock('2026-02').slip
  const { slip, line } = hire(true, '2026-02-16').lock('2026-02')
  expect(slip.tax.regular.wage).toBeGreaterThan(0)
  expect(slip.tax.regular.wage + line('8017')!.amount).toBe(home.tax.regular.wage)
})
test('without the agreement and at home nothing is kept', () => {
  expect(hire(false).lock('2026-02').line('8017')).toBeUndefined()
  expect(hire(true, '2026-05-01', '2026-05-31').lock('2026-02').line('8017')).toBeUndefined()
})
