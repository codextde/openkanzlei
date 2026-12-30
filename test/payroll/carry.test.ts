import { expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// § 39b Abs. 3 EStG: one-time pay is taxed with the expected pay of the whole year, § 23a Abs. 3 SGB IV: against the ceilings of the months so far.
test('one-time pay in the first year here: a hint as long as the earlier months are missing', async () => {
  const w = await world()
  const warned = (p: ReturnType<typeof person>, month: string, bonus = 1_000_00) => p.lock(month, bonus ? [{ nr: '2000', amount: bonus }] : []).slip.warnings.some((t) => t.includes('sind hier nicht abgerechnet'))
  const record = { salary: 4_000_00, start: '2020-01-01', parent: true }
  expect(warned(person(w.db, { record }), '2026-11')).toBe(true)
  expect(warned(person(w.db, { record }), '2026-11', 0)).toBe(false)
  expect(warned(person(w.db, { record }), '2026-01')).toBe(false)
  expect(warned(person(w.db, { record: { ...record, start: '2026-11-16' } }), '2026-11')).toBe(false)
  const carried = person(w.db, { record })
  w.db.insert('payCarry', { employeeId: carried.employeeId, clientId: carried.client.id, year: 2026, data: JSON.stringify({ svDays: 300, counted: { kv: 40_000_00, pv: 40_000_00, rvAlv: 40_000_00 }, taxRegular: 40_000_00, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {} }) })
  expect(warned(carried, '2026-11')).toBe(false)
})
