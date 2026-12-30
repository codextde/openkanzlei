import { expect, test } from 'bun:test'
import { yearFor } from '../../src/web/context.tsx'

const calendar = [{ id: 1, start: '2025-01-01', end: '2025-12-31' }, { id: 7, start: '2026-01-01', end: '2026-12-31' }]
const summer = [{ id: 3, start: '2025-07-01', end: '2026-06-30' }, { id: 4, start: '2026-07-01', end: '2027-06-30' }]
test('the year in view: chosen, carried over from another client, or the current one', () => {
  expect(yearFor(calendar, { yearId: 1 }, '2026-12-29').id).toBe(1)
  expect(yearFor(calendar, {}, '2026-12-29').id).toBe(7)
  // Same year or month at a client whose years start in July.
  expect(yearFor(summer, { start: '2025-01-01', month: '2025-11' }, '2026-12-29').id).toBe(3)
  expect(yearFor(summer, { start: '2026-01-01', month: '2026-11' }, '2026-12-29').id).toBe(4)
  expect(yearFor(calendar, { start: '2025-01-01', month: null }, '2026-12-29').id).toBe(1)
  // A client who came later has no such year.
  expect(yearFor([calendar[1]!], { start: '2025-01-01', month: '2025-03' }, '2026-12-29').id).toBe(7)
  expect(yearFor(calendar, {}, '2030-01-01').id).toBe(1)
})
