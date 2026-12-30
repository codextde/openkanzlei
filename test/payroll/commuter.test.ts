import { expect, test } from 'bun:test'
import { type Commuter, commuterCheck, newCommuter } from '../../src/core/payroll/commuter.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const papers = { received: true, office: 'Finanzamt Lörrach', issued: '2025-12-10', from: '2026-01-01', until: '2026-12-31' }
const from = (country: Commuter['country'], more: Partial<Commuter> = {}): Commuter => ({ ...newCommuter(country), certificate: papers, ...more })
const away = (days: number, work: number | null = null) => ({ years: [{ year: 2026, away: days, work }] })

// Art. 15a DBA-Schweiz, Art. 3 of its law of 1992 and § 13 KonsVerCHEV: at most 4.5 percent of the taxable pay; § 5 SolzG: the relief goes to the solidarity surcharge first.
test('Switzerland: 4.5 percent at most, on flat-rate tax as well', async () => {
  const w = await world()
  const slip = person(w.db, { record: { salary: 8_000_00, commuter: from('CH') } }).lock('2026-07', [{ nr: '3021', amount: 40_00 }]).slip
  expect(slip.tax.regular).toEqual({ wage: 360_00, soli: 0, church: 0 })
  expect(slip.tax.flat.map((f) => [f.rate, f.wage, f.soli, f.church])).toEqual([[4.5, 1_80, 0, 0]])
  const small = { salary: 1_500_00 }
  const plain = person(w.db, { record: small }).lock('2026-07').slip
  expect(plain.tax.regular.wage).toBeLessThan(67_50)
  expect(person(w.db, { record: { ...small, commuter: from('CH') } }).lock('2026-07').slip.tax.regular).toEqual(plain.tax.regular)
  // The contributions stay: German law applies to work in Germany.
  expect(slip.sv.employee).toBeGreaterThan(1_300_00)
  const once = person(w.db, { record: { salary: 8_000_00, commuter: from('CH') } }).lock('2026-07', [{ nr: '2030', amount: 1_000_00 }]).slip
  expect(once.tax.regular.wage + once.tax.once.wage).toBe(405_00)
})

test('without the paper, or after more than 60 days away, the full tax', async () => {
  const w = await world()
  const full = person(w.db, { record: { salary: 8_000_00 } }).lock('2026-07').slip.tax.regular
  const of = (commuter: Commuter) => person(w.db, { record: { salary: 8_000_00, commuter } }).lock('2026-07').slip
  expect(of(from('CH', { certificate: { ...papers, received: false } })).tax.regular).toEqual(full)
  expect(of(from('CH', away(61))).tax.regular).toEqual(full)
  expect(of(from('CH', away(60))).tax.regular.wage).toBe(360_00)
})

test('France and Austria: no German wage tax, exempt pay in line 16a', async () => {
  const w = await world()
  for (const land of ['FR', 'AT'] as const) {
    const { slip } = person(w.db, { record: { salary: 5_000_00, commuter: from(land) } }).lock('2026-07', [{ nr: '2030', amount: 500_00 }])
    expect([slip.tax.regular.wage, slip.tax.once.wage, slip.taxable.regular]).toEqual([0, 0, 0])
    expect(slip.net).toBe(5_500_00 - slip.sv.employee)
    const lines = certificate([slip]).lines
    expect([lines['3'] ?? 0, lines['16a'], lines['23a'] ?? 0]).toEqual([0, 5_500_00, 0])
  }
})

test('days away: § 7 KonsVerFRAV; agreement with Austria of 20.12.2023, Rn. 23 to 27 and 34; § 9 KonsVerCHEV', () => {
  const job = (more: object = {}) => ({ start: '2020-01-01', end: null, week: [8, 8, 8, 8, 8, 0, 0], ...more })
  const limit = (c: Commuter, e = job()) => commuterCheck(c, e, 2026).limit
  expect([limit(from('FR')), limit(from('CH')), limit(from('AT', away(35, 230)))]).toEqual([45, 60, 45])
  // Two days a week: 90 working days allow 18, 80 allow 16 (example 6).
  const two = job({ week: [8, 8, 0, 0, 0, 0, 0] })
  expect([90, 80].map((days) => commuterCheck(from('AT', away(17, days)), two, 2026)).map((c) => [c.limit, c.applies])).toEqual([[18, true], [16, false]])
  // Part of the year: 130 days allow 26.
  expect(limit(from('FR', away(10, 130)), job({ start: '2026-05-12' }))).toBe(26)
  expect(limit(from('CH'), two)).toBe(24)
})
