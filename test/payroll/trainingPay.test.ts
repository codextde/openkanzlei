import { expect, test } from 'bun:test'
import { checkRecord } from '../../src/core/payroll/checks.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { minimumTraining } from '../../src/core/payroll/trainingPay.ts'

const hint = (record: Partial<RecordInput>, month: string, fullWeek = 40) =>
  checkRecord(zRecord.parse({ firstName: 'Kim', lastName: 'Muster', start: '2026-09-01', kind: 'trainee', salary: 320_00, ...record }), month, fullWeek).find((f) => f.text.includes('§ 17 BBiG'))?.text ?? null

// Bekanntmachungen zu § 17 Abs. 2 BBiG for 2024 to 2027; before that § 17 Abs. 2 Satz 1 Nr. 1 to 4 itself.
test('minimum training pay by the year of the beginning and the year of training', () => {
  const of = (from: string, month: string) => minimumTraining(from, month)?.cents
  expect([of('2026-09-01', '2026-09'), of('2026-09-01', '2027-08'), of('2026-09-01', '2027-09'), of('2026-09-01', '2028-09'), of('2026-09-01', '2029-09')]).toEqual([724_00, 724_00, 854_00, 977_00, 1_014_00])
  expect([of('2024-08-01', '2026-12'), of('2025-08-01', '2026-12'), of('2027-08-01', '2027-12')]).toEqual([876_00, 805_00, 764_00])
  // 620 plus 35 percent
  expect(of('2023-08-01', '2026-01')).toBe(837_00)
  // The second year begins on 15 September: August and September still have the pay of the first.
  expect([of('2026-09-15', '2027-09'), of('2026-09-15', '2027-10')]).toEqual([724_00, 854_00])
  expect(of('2028-08-01', '2028-09')).toBeUndefined()
})

test('a hint for less, none for enough, for a pay table or for a training begun earlier', () => {
  expect(hint({}, '2026-10')).toContain('724,00')
  expect(hint({ salary: 724_00 }, '2026-10')).toBeNull()
  expect(hint({ salary: 700_00, trainingFrom: '2023-09-01' }, '2026-08')).toContain('837,00')
  expect(hint({ kind: 'employee' }, '2026-10')).toBeNull()
  // § 17 Abs. 5: 30 of 40 hours, 724 × 0.75 = 543
  expect(hint({ salary: 542_99, week: [6, 6, 6, 6, 6, 0, 0] }, '2026-10')).toContain('543,00')
  expect(hint({ salary: 543_00, week: [6, 6, 6, 6, 6, 0, 0] }, '2026-10')).toBeNull()
})

test('part-time is measured by the full week of the firm (§ 17 Abs. 5 BBiG)', () => {
  const part = { start: '2027-08-01', week: [6, 6, 6, 6, 6, 0, 0] }
  // 764 × 30 / 38 = 603.16
  expect(hint({ ...part, salary: 603_15 }, '2027-10', 38)).toContain('603,16')
  expect(hint({ ...part, salary: 603_15 }, '2027-10', 38)).toContain('Teilzeit mit 30 von 38 Stunden')
  expect(hint({ ...part, salary: 603_16 }, '2027-10', 38)).toBeNull()
  // 36 hours are the full week of this firm: nothing is cut.
  expect(hint({ ...part, week: [7.2, 7.2, 7.2, 7.2, 7.2, 0, 0], salary: 763_99 }, '2027-10', 36)).toContain('764,00')
})

test('part-time from the third year on: the longer time needs no further increase', () => {
  const part = { start: '2024-08-01', salary: 500_00, week: [6, 6, 6, 6, 6, 0, 0] }
  expect(hint(part, '2026-07')).not.toContain('verlängerte')
  expect(hint(part, '2026-08')).toContain('verlängerte')
  expect(hint({ ...part, week: [8, 8, 8, 8, 8, 0, 0] }, '2026-08')).not.toContain('verlängerte')
})
