import { expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// § 1, § 22 MiLoG: 13.90 an hour in 2026. 1,000 for 40 hours a week are far below.
test('the minimum wage is asked of employees only', async () => {
  const { db } = await world()
  const warning = (record: Partial<RecordInput>) => person(db, { record: { salary: 1_000_00, ...record } }).lock('2026-07').slip.warnings.find((t) => t.startsWith('Mindestlohn')) ?? null
  expect(warning({})).toContain('13,90')
  expect(warning({ kind: 'student', personGroup: '106', contributionGroup: '0100' })).toContain('§ 22 MiLoG')
  expect(warning({ kind: 'director', salary: 8_000_00 })).toBeNull()
  expect(warning({ kind: 'owner', personGroup: '', contributionGroup: '0000', salary: 8_000_00 })).toBeNull()
  expect(warning({ kind: 'trainee', personGroup: '102' })).toBeNull()
  expect(warning({ kind: 'intern', personGroup: '190', contributionGroup: '0000' })).toBeNull()
  // Volunteers are no employees (§ 22 Abs. 3 MiLoG).
  expect(warning({ kind: 'volunteer', personGroup: '123', salary: 450_00 })).toBeNull()
  expect(warning({ personGroup: '123', salary: 450_00 })).toBeNull()
  expect(warning({ birthDate: '2009-01-10' })).toContain('nur mit abgeschlossener Berufsausbildung')
})
