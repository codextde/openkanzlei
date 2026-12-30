/** Lohnkonto: times of absence and what belongs to the accident insurance (§ 8 Abs. 1 Nr. 11a and 16 BVV). Sums by hand: 4,000 euros a month. */
import { expect, test } from 'bun:test'
import { wageAccount } from '../../src/core/payroll/reports.ts'
import { accountDetails } from '../../src/server/modules/payroll/accountDetails.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { accountPdf, accountSheet } from '../../src/server/modules/payroll/reportPdfs.ts'
import { insuredTimes } from '../../src/server/modules/payroll/insuredTimes.ts'
import { changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const months = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `2026-${String(from + i).padStart(2, '0')}`)

test('accident pay and hours by class and month, up to the yearly limit', async () => {
  const w = await world()
  const p = person(w.db, { record: { hazardClass: '100' }, settings: { since: '2026-01', bg: { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 1 }, { nr: '200', name: 'Montage', rate: 5 }], caps: [{ year: 2020, amount: 42_000_00 }] } } })
  addFiscalYear(w.db, p.client.id, '2027-01-01')
  changeEmployee(w.db, p.client.id, p.employeeId, { hazardClass: '200' }, { validFrom: '2026-03-01', note: '', userId: 1 })
  months(1, 12).forEach((m) => p.lock(m))
  const rows = accountDetails(w.db, p.client, 2026).get(p.employeeId)!.accident
  expect(rows.map((r) => [r.label, r.months.map((v) => v && v / 100), r.total / 100])).toEqual([
    ['Unfallversicherung VBG, Entgelt 100 Büro', [4000, 4000, ...Array(10).fill(null)], 8000],
    ['Arbeitsstunden 100 Büro', [expect.any(Number), expect.any(Number), ...Array(10).fill(null)], expect.any(Number)],
    // 42,000 are reached in November: 2,000 are left for that month.
    ['Unfallversicherung VBG, Entgelt 200 Montage', [null, null, ...Array(8).fill(4000), 2000, 0], 34_000],
    ['Arbeitsstunden 200 Montage', [null, null, ...Array(10).fill(expect.any(Number))], expect.any(Number)],
  ])
  // January 2026 in Baden-Württemberg: 22 days from Monday to Friday, less 1 and 6 January.
  expect(rows[1]!.months[0]).toBe(160_00)
  expect((await accountPdf(w.db, p.client, 2026, null)).length).toBeGreaterThan(1000)
  expect(accountSheet(w.db, p.client, 2026).length).toBeGreaterThan(1000)
})

test('every absence with its kind, first and last day, and the day the pay ended', async () => {
  const w = await world()
  const p = person(w.db, { settings: { since: '2026-01' } })
  const away = (kind: Parameters<typeof setAbsence>[2]['kind'], start: string, end: string, more = {}) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end, ...more })
  away('vacation', '2025-12-22', '2026-01-09')
  // Six weeks from 2 February end on 15 March (§ 3 Abs. 1 EFZG).
  away('sick', '2026-02-02', '2026-03-31')
  away('unpaid', '2026-04-13', '2026-04-17')
  away('sick', '2026-04-20', '2026-04-24', { cause: 'accident' })
  months(1, 4).forEach((m) => p.lock(m))
  expect(accountDetails(w.db, p.client, 2026).get(p.employeeId)!.away).toEqual([
    { label: 'Urlaub', from: '2025-12-22', to: '2026-01-09', unpaid: '' },
    { label: 'Krank', from: '2026-02-02', to: '2026-03-31', unpaid: 'ab 16.03.2026' },
    { label: 'Unbezahlt frei', from: '2026-04-13', to: '2026-04-17', unpaid: 'ab 13.04.2026' },
    { label: 'Krank, Arbeitsunfall', from: '2026-04-20', to: '2026-04-24', unpaid: '' },
  ])
})

test('insurer, groups and rates for each time they were the same, and both shares of every branch (§ 8 Abs. 1 BVV)', async () => {
  const w = await world()
  const p = person(w.db, { record: { parent: true }, settings: { since: '2026-01' } })
  changeEmployee(w.db, p.client.id, p.employeeId, { insurer: '15027365' }, { validFrom: '2026-02-16', note: '', userId: 1 })
  changeEmployee(w.db, p.client.id, p.employeeId, { salary: 1_500_00 }, { validFrom: '2026-04-01', note: '', userId: 1 })
  const slips = months(1, 4).map((m) => p.lock(m).slip)
  expect(insuredTimes(p.client, slips).map((t) => [t.from, t.to, t.insurer, t.personGroup, t.contributionGroup, t.supplement, t.children, t.marks])).toEqual([
    ['2026-01-01', '2026-02-15', 'AOK Baden-Württemberg', '101', '1111', 2.99, 'Elterneigenschaft', ''],
    ['2026-02-16', '2026-03-31', 'Techniker Krankenkasse', '101', '1111', 2.69, 'Elterneigenschaft', ''],
    ['2026-04-01', '2026-04-30', 'Techniker Krankenkasse', '101', '1111', 2.69, 'Elterneigenschaft', 'Übergangsbereich'],
  ])
  const rows = new Map(wageAccount(new Map(slips.map((s) => [s.month, s])), 2026).map((r) => [r.key, r.months[0]]))
  // Half of 14.6, 2.99, 18.6 and 2.6 percent of 4,000.
  expect(['kv', 'kvZusatz', 'rv', 'alv'].flatMap((k) => [rows.get(k), rows.get(`${k}Employer`)])).toEqual([292_00, 292_00, 59_80, 59_80, 372_00, 372_00, 52_00, 52_00])
  expect((await accountPdf(w.db, p.client, 2026, null)).length).toBeGreaterThan(1000)
  expect(accountSheet(w.db, p.client, 2026).length).toBeGreaterThan(1000)
})
