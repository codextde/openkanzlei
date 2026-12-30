import { describe, expect, test } from 'bun:test'
import { careDuty, careFeatures, type ChildReport, childDifference, childHistoryRange, withReport } from '../../src/core/payroll/childCount.ts'
import { type EmployeeRecord, type RecordInput, zRecord } from '../../src/core/payroll/record.ts'

const person = (more: Partial<RecordInput> = {}): EmployeeRecord => zRecord.parse({ firstName: 'Jana', lastName: 'Probe', birthDate: '1985-04-12', start: '2024-05-01', salary: 3_000_00, taxClass: 1, insurer: '67450665', ...more } as RecordInput)
const report = (from: string, parentFrom: string | null, counts: [string, number][], to: string | null = null): ChildReport => ({ from, to, parentFrom, counts: counts.map(([day, count]) => ({ from: day, count })) })
const features = (reports: ChildReport[], month: string, more: Partial<RecordInput> = {}) => careFeatures(person({ childCount: reports, ...more }), month)

// Cases of the public Verfahrensbeschreibung DaBPV 01.00.00, chapter 5.
describe('the number of children from the Bundeszentralamt (§ 55a SGB XI)', () => {
  test('a child counts for whole months, up to the one in which it turns 25 (§ 55 Abs. 3 SGB XI)', () => {
    const one = [report('2025-05-28', '2025-05-28', [['2025-05-28', 1], ['2040-09-01', 0]])]
    expect(features(one, '2025-05')).toEqual({ kinderlos: false, kinder: 1 })
    expect(features(one, '2040-08')).toEqual({ kinderlos: false, kinder: 1 })
    expect(features(one, '2040-09')).toEqual({ kinderlos: false, kinder: 0 })
    // Before the report begins only the own proofs count.
    expect(features(one, '2025-04')).toEqual({ kinderlos: true, kinder: 0 })
    expect(features(one, '2025-04', { parent: true })).toEqual({ kinderlos: false, kinder: 0 })
  })

  test('an adoption that became known late replaces what was reported before', () => {
    const first = report('2025-05-28', '2025-05-28', [['2025-05-28', 1], ['2040-09-01', 0]])
    const second = report('2025-05-28', '2025-05-28', [['2025-05-28', 1], ['2025-07-01', 2], ['2040-09-01', 1], ['2049-03-01', 0]])
    const both = withReport([first], second)
    expect(both).toEqual([second])
    expect(['2025-06', '2025-07', '2040-08', '2040-09', '2049-02', '2049-03'].map((m) => features(both, m).kinder)).toEqual([1, 2, 2, 1, 1, 0])
  })

  test('grown-up children leave the parenthood, no children at all bring the surcharge', () => {
    expect(features([report('2025-05-01', '2025-05-01', [['2025-05-01', 0]])], '2025-05')).toEqual({ kinderlos: false, kinder: 0 })
    expect(features([report('2025-05-01', null, [])], '2025-05')).toEqual({ kinderlos: true, kinder: 0 })
    // Who is under 23 or born before 1940 pays none either way (§ 55 Abs. 3 SGB XI).
    expect(features([report('2025-05-01', null, [])], '2025-05', { birthDate: '2004-01-10' }).kinderlos).toBe(false)
    expect(features([report('2025-05-01', null, [])], '2025-05', { birthDate: '1939-12-31' }).kinderlos).toBe(false)
  })

  test('a first child is there from the month of its birth', () => {
    const born = [report('2024-05-01', '2024-11-01', [['2024-11-01', 1]])]
    expect(features(born, '2024-10')).toEqual({ kinderlos: true, kinder: 0 })
    expect(features(born, '2024-11')).toEqual({ kinderlos: false, kinder: 1 })
  })

  test('the answer about a past period holds for its months only', () => {
    const past = [report('2023-07-01', '2023-07-01', [['2023-07-01', 1], ['2023-08-01', 2]], '2026-05-28')]
    expect(['2023-06', '2023-07', '2023-08', '2026-05', '2026-06'].map((m) => features(past, m).kinder)).toEqual([0, 1, 2, 2, 0])
    // With a running subscription beside it the later answer wins where both speak.
    const both = withReport(past, report('2026-01-01', '2026-01-01', [['2026-01-01', 3]]))
    expect(['2025-12', '2026-01', '2026-06'].map((m) => features(both, m).kinder)).toEqual([2, 3, 3])
  })

  test('more than five children count as five (§ 55 Abs. 3 SGB XI)', () => {
    expect(features([report('2025-05-01', '2025-05-01', [['2025-05-01', 7]])], '2025-05').kinder).toBe(5)
  })
})

describe('compared with the own proofs', () => {
  const own = { parent: true, children: [{ birthDate: '2015-08-15' }] } as Partial<RecordInput>
  test('the same children with their days of birth are no difference', () => {
    expect(childDifference(person(own), report('2025-05-28', '2025-05-28', [['2025-05-28', 1], ['2040-09-01', 0]]))).toBeNull()
    // Born before the period asked for and grown up: parent stays parent.
    expect(childDifference(person({ parent: true }), report('2025-05-01', '2025-05-01', [['2025-05-01', 0]]))).toBeNull()
    expect(childDifference(person(), report('2025-05-01', null, []))).toBeNull()
  })
  test('a difference names its first month and what holds on both sides', () => {
    expect(childDifference(person(own), report('2025-05-28', '2025-05-28', [['2025-05-28', 1], ['2025-07-01', 2], ['2040-09-01', 1], ['2049-03-01', 0]]))).toEqual({ month: '2025-07', here: { kinderlos: false, kinder: 1 }, there: { kinderlos: false, kinder: 2 } })
    expect(childDifference(person(own), report('2025-05-01', null, []))).toEqual({ month: '2025-05', here: { kinderlos: false, kinder: 1 }, there: { kinderlos: true, kinder: 0 } })
    // A past period is compared up to its end.
    expect(childDifference(person(own), report('2024-01-01', '2024-01-01', [['2024-01-01', 1]], '2024-12-31'))).toBeNull()
  })
  test('a report that was taken over is the state here', () => {
    const taken = report('2025-05-01', null, [])
    expect(childDifference(person({ ...own, childCount: [taken] }), taken)).toBeNull()
  })
})

test('asked for whoever pays into the care insurance here, at least in principle (§ 55a Abs. 3 and 6 SGB XI)', () => {
  expect(careDuty(person(), '2024-05-01')).toBe(true)
  expect(careDuty(person(), '2024-04-30')).toBe(false)
  expect(careDuty(person({ end: '2025-03-31' }), '2025-04-01')).toBe(false)
  expect(careDuty(person({ personGroup: '109', contributionGroup: '6500' }), '2025-01-01')).toBe(false)
  expect(careDuty(person({ contributionGroup: '0110' }), '2025-01-01')).toBe(false)
  // Half the contribution for civil servants with a job: the children count too.
  expect(careDuty(person({ contributionGroup: '1112' }), '2025-01-01')).toBe(true)
  const pension = (duty: 'none' | 'both' | 'health' | 'aid' | null) => person({ kind: 'companyPension', personGroup: '', contributionGroup: '0000', pension: { list: [{ ref: 'A1', start: '2024-05-01', amount: 400_00, answer: duty && { duty } }] } } as Partial<RecordInput>)
  expect([null, 'none', 'health', 'both', 'aid'].map((d) => careDuty(pension(d as 'both'), '2025-01-01'))).toEqual([false, false, false, true, true])
})

test('a past period may be asked for from July 2023, for four calendar years and up to today (Grundsätze DaBPV 2.6)', () => {
  expect(childHistoryRange('2026-06-15')).toEqual({ from: '2023-07-01', to: '2026-06-15' })
  expect(childHistoryRange('2029-02-01')).toEqual({ from: '2025-01-01', to: '2029-02-01' })
})
