import { expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { dailyNet } from '../../src/core/payroll/maternity.ts'
import { type AbsenceKind, changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const w = await world()
const w3500 = { salary: 3_500_00, taxClass: 1, sex: 'w' } as const
type Person = ReturnType<typeof person>
type Entered = Parameters<Person['lock']>[1]
const away = (p: Person, kind: AbsenceKind, start: string, end: string) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end })
const change = (p: Person, validFrom: string, patch: Parameters<typeof changeEmployee>[3]) => changeEmployee(w.db, p.client.id, p.employeeId, patch, { validFrom })
/** August to October are locked, the protection begins on 10 November: 21 days. */
function november(record: Partial<RecordInput> = {}, { before, entered = {}, until = '2027-02-16' }: { before?: (p: Person) => void; entered?: Record<string, Entered>; until?: string } = {}) {
  const p = person(w.db, { record: { ...w3500, ...record } })
  before?.(p)
  away(p, 'maternity', '2026-11-10', until)
  const net = ['2026-08', '2026-09', '2026-10'].reduce((n, month) => n + p.lock(month, entered[month]).slip.net, 0)
  const { slip, line } = p.lock('2026-11', entered['2026-11'])
  return { p, net, slip, subsidy: line('6020')?.amount ?? 0, how: line('6020')?.how ?? [], warnings: slip.warnings.filter((x) => /Zuschuss zum Mutterschaftsgeld/.test(x)) }
}

// Joint circular of the insurers on benefits at pregnancy and maternity, version of 2.12.2026, section 9.2.4.7: its worked examples.
test('net pay of a calendar day, by the examples of the circular', () => {
  const month = (net: number, more: object = {}) => ({ net, days: 30, total: 30, off: 0, hours: 0, missed: 0, overtime: 0, ...more })
  // 34 and 48: every month has 30 days, a job that began in the period counts with its own.
  expect(dailyNet('monthly', 40, [month(360_00), month(360_00), month(360_00)])).toBe(12_00)
  expect(dailyNet('monthly', 40, [month(1_500_00)])).toBe(50_00)
  expect(dailyNet('monthly', 40, [month(920_00, { days: 23 })])).toBe(40_00)
  // 35 and 43: pay by results counts the real days, without those excused and unpaid.
  const spring = (march: number, april: number, off = 0) => [month(336_00, { days: 28, total: 28 }), month(march, { days: 31, total: 31, off }), month(april)]
  expect(dailyNet('varying', 40, spring(341_00, 345_00))).toBe(11_48)
  expect(dailyNet('varying', 40, spring(297_00, 390_00, 4))).toBe(12_04)
  // 36, 41, 46 and 50: pay by the hour.
  const hourly = (...list: [number, number, number?][]) => list.map(([hours, net, missed = 0]) => month(net, { hours, missed }))
  expect(dailyNet('hourly', 28, hourly([119, 1_309_00], [112, 1_232_00], [105, 1_155_00]))).toBe(44_00)
  expect(dailyNet('hourly', 28, hourly([119, 1_309_00], [105, 1_155_00, 7], [97, 1_067_00, 8]))).toBe(42_04)
  expect(dailyNet('hourly', 28, hourly([119, 1_309_00], [112, 1_232_00], [77, 847_00]))).toBe(44_00)
  expect(dailyNet('hourly', 30, hourly([78, 780_00], [132, 1_320_00]))).toBe(42_86)
  // Formula 5: overtime counts with its average in 13 weeks.
  expect(dailyNet('hourly', 28, [month(1_309_00, { hours: 119, overtime: 13 })])).toBe(Math.round((1_309_00 * 29) / (119 * 7)))
})

test('ordinary months', () => {
  const { subsidy, warnings, how } = november()
  expect([subsidy, warnings]).toEqual([1_359_54, []])
  expect(how[0]).toContain('77,74 €')
})

test('days without pay that nobody is to blame for do not lower it (§ 21 Abs. 1 and 2 Nr. 2 MuSchG)', () => {
  // Six weeks of pay are over on 11 September.
  expect(november({}, { before: (p) => away(p, 'sick', '2026-08-01', '2026-09-30') }).subsidy).toBe(1_359_54)
  expect(november({}, { before: (p) => away(p, 'unpaid', '2026-09-28', '2026-10-31') }).subsidy).toBe(1_359_54)
  expect(november({}, { entered: { '2026-09': [{ nr: '6000', quantity: 88 }] } }).subsidy).toBe(1_359_54)
  // Unexcused days count against her (example 40).
  const missed = november({}, { before: (p) => away(p, 'unexcused', '2026-10-05', '2026-10-09') })
  expect(missed.subsidy).toBeLessThan(1_300_00)
})

test('a lasting change counts for all three months, a later one from its day on (§ 21 Abs. 4 MuSchG)', () => {
  const always = november({ salary: 4_000_00 }).subsidy
  expect(always).toBe(1_550_01)
  expect(november({}, { before: (p) => change(p, '2026-10-01', { salary: 4_000_00 }) }).subsidy).toBe(always)
  // More hours instead of more pay, and an allowance without an end.
  expect(november({ salary: 1_750_00, week: [4, 4, 4, 4, 4, 0, 0] }, { before: (p) => change(p, '2026-10-01', { salary: 3_500_00, week: [8, 8, 8, 8, 8, 0, 0] }) }).subsidy).toBe(1_359_54)
  expect(november({}, { before: (p) => void w.db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr: '1310', amount: 500_00, start: '2026-10-01' }) }).subsidy).toBe(always)
  const late = november({}, { before: (p) => change(p, '2026-11-21', { salary: 4_000_00 }) })
  expect(late.subsidy).toBe(Math.round((1_359_54 * 11) / 21 + (always * 10) / 21))
  expect(late.how.join()).toContain('ab 21.11.2026')
})

test('one-time pay is left out with its own tax and contributions (§ 21 Abs. 2 Nr. 1 MuSchG)', () => {
  expect(november({}, { entered: { '2026-10': [{ nr: '2030', amount: 3_500_00 }] } }).subsidy).toBe(1_359_54)
})

test('what counts as pay and as deductions (§ 2 Abs. 5 MuSchG, § 23c Abs. 1 SGB IV)', () => {
  // Surcharges free of tax and contributions are no pay in the sense of the law.
  expect(november({}, { entered: { '2026-09': [{ nr: '1200', quantity: 40, rate: 20_00 }] } }).subsidy).toBe(1_359_54)
  expect(november({}, { entered: { '2026-09': [{ nr: '1100', quantity: 10, rate: 20_00 }] } }).subsidy).toBeGreaterThan(1_359_54)
  // Contributions a voluntary member pays from the net pay lower it as they do for everybody else.
  const high = { salary: 7_000_00, contributionGroup: '1111' }
  expect(november({ ...high, contributionGroup: '9111' }).subsidy).toBe(november(high).subsidy)
})

test('months without any pay do not count: the ones before do (examples 13 and 14)', () => {
  const p = person(w.db, { record: w3500 })
  away(p, 'unpaid', '2026-08-01', '2026-10-31')
  away(p, 'maternity', '2026-11-10', '2027-02-16')
  for (const month of ['2026-05', '2026-06', '2026-07']) p.lock(month, [{ nr: '1400', amount: 300_00 }])
  for (const month of ['2026-08', '2026-09', '2026-10']) p.lock(month)
  const with300 = november({ salary: 3_800_00 })
  const { line } = p.lock('2026-11')
  expect(line('6020')!.amount).toBe(with300.subsidy)
})

test('pay by the hour: the hours of the month do not matter', () => {
  // August has 21 working days, September and October 22 each: 65 days of 8 hours.
  const { subsidy, net } = november({ payKind: 'hourly', salary: 20_00 })
  expect(subsidy).toBe((Math.round((net * 40) / (65 * 8 * 7)) - 13_00) * 21)
})

test('a minijob above 13 euros a day has it as well, below there is none', () => {
  const mini = { kind: 'minijob', personGroup: '109', contributionGroup: '6500', taxMode: 'flat2' } as const
  expect(november({ ...mini, salary: 603_00 }).subsidy).toBe(7_10 * 21)
  expect(november({ ...mini, salary: 380_00 }).subsidy).toBe(0)
})

test('several employers share the 13 euros by their net pay (§ 20 Abs. 2 MuSchG)', () => {
  const other = { employer: 'Andere GmbH', start: '2024-01-01' }
  const alone = november().slip.lines.find((l) => l.nr === '6020')!.amount / 21 + 13_00
  const daily = (net: number) => Math.round(((alone + net - 13_00) * alone) / (alone + net))
  // A Minijob of 390 without pension insurance is 13 euros net a day.
  const mini = november({ otherJobs: true, jobs: [{ ...other, pay: 390_00, contributionGroup: '6500' }] })
  expect([mini.subsidy, mini.warnings]).toEqual([21 * daily(13_00), []])
  // 900 net in a month are 30 a day.
  const second = november({ otherJobs: true, jobs: [{ ...other, pay: 1_200_00, net: 900_00 }], taxClass: 1 })
  expect(second.warnings).toEqual([])
  expect(second.how.join()).toContain('30,00')
})
test('what the program cannot know is said', () => {
  const p = person(w.db, { record: w3500 })
  away(p, 'maternity', '2026-11-10', '2027-02-16')
  // Nothing locked before: the agreed pay counts (example 49), and the user is told.
  const { slip, line } = p.lock('2026-11')
  expect(line('6020')!.amount).toBe(1_359_54)
  expect(slip.warnings.join()).toContain('vereinbarten Entgelt')
  // Several employers share the 13 euros (§ 20 Abs. 2 MuSchG).
  expect(november({ otherJobs: true, jobs: [{ employer: 'Andere GmbH', pay: 1_000_00, start: '2024-01-01' }] }).warnings.join()).toContain('§ 20 Abs. 2 MuSchG')
  // Less pay than before may be part-time work in the parental leave (§ 21 Abs. 2 Nr. 3 MuSchG).
  expect(november({}, { before: (x) => change(x, '2026-10-01', { salary: 2_000_00 }) }).warnings.join()).toContain('Elternzeit')
})

// § 11 Abs. 1 BUrlG, § 4 Abs. 1a EFZG: the program goes on with the agreed pay; commission and surcharges of the months before are not known to it.
test('leave and sickness after months with commission: the user is told to enter the average', () => {
  const p = person(w.db)
  away(p, 'vacation', '2026-08-03', '2026-08-07')
  p.lock('2026-07', [{ nr: '1400', amount: 800_00 }])
  expect(p.lock('2026-08').slip.warnings.join()).toContain('§ 11 BUrlG')
  away(p, 'sick', '2026-09-07', '2026-09-11')
  expect(p.lock('2026-09', [{ nr: '1080', quantity: 0, amount: 180_00 }]).slip.warnings.join()).not.toContain('EFZG')
  const q = person(w.db)
  away(q, 'vacation', '2026-08-03', '2026-08-07')
  q.lock('2026-07', [{ nr: '1100', quantity: 5 }])
  expect(q.lock('2026-08').slip.warnings.join()).not.toContain('BUrlG')
})
