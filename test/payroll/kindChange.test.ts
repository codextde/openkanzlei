import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { slipValues } from '../../src/core/payroll/eubpWages.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { slipPostings } from '../../src/core/payroll/posting.ts'
import { type Slip, svParts } from '../../src/core/payroll/slip.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { slipContent } from '../../src/server/modules/payroll/slipPdf.ts'
import { certificates } from '../../src/server/modules/payroll/yearEnd.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

type Entered = Parameters<ReturnType<typeof person>['lock']>[1]
/** July 2026 after half a year with 4,000 a month. It has 23 working days: 11 up to the 15th and 12 from the 16th. */
async function july(record: Partial<RecordInput>, patch: Partial<RecordInput> | null, entered: Entered = [], settings?: Partial<PayrollSettings>) {
  const { db } = w
  const p = person(db, { record, ...(settings ? { settings } : {}) })
  db.insert('payCarry', { employeeId: p.employeeId, clientId: p.client.id, year: 2026, data: JSON.stringify({ svDays: 180, counted: { kv: 24_000_00, pv: 24_000_00, rvAlv: 24_000_00 }, taxRegular: 24_000_00, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {} }) })
  if (patch) changeEmployee(db, p.client.id, p.employeeId, patch as object, { validFrom: '2026-07-16' })
  return p.lock('2026-07', entered).slip
}
const leaver = (entered?: Entered) => july({ end: '2026-07-15', endReason: 'employee' }, null, entered)
const mini = { kind: 'minijob', payKind: 'salary', salary: 500_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', week: [2, 2, 2, 2, 2, 0, 0] } as const
const employed = { kind: 'employee', salary: 4_000_00, personGroup: '101', contributionGroup: '1111', taxMode: 'elstam', week: [8, 8, 8, 8, 8, 0, 0] } as const
const pay = (s: Slip) => s.lines.filter((l) => /^10/.test(l.nr)).map((l) => [l.nr, l.amount])
const flat = (s: Slip) => s.tax.flat.map((f) => [f.rate, f.base])

describe('a change of the kind of employment inside a month makes one line of pay for each kind', () => {
  test('to a Minijob with 2 percent: the days before are taxed like those of somebody who leaves (§ 39b EStG, § 40a Abs. 2 EStG)', async () => {
    const s = await july({}, { ...mini, week: [...mini.week] })
    // 4,000 × 11/23 and 500 × 12/23.
    expect(pay(s)).toEqual([['1000', 1_913_04], ['1050', 260_87]])
    expect(s.taxable).toEqual({ regular: 1_913_04, once: 0, free: 0 })
    const left = await leaver()
    expect([left.gross, left.tax.regular.wage]).toEqual([1_913_04, 240_75])
    expect([s.tax.regular.wage, s.days.tax]).toEqual([240_75, 15])
    // 2 % of 260.87.
    expect([s.sv.flatTax, svParts(s).map((x) => x.regular)]).toEqual([5_22, [1_913_04, 260_87]])
    // Line 22a: 9.3 % of 1,913.04, nothing of the Minijob; line 25: 7.3 % and 1.495 %.
    expect(certificate([s]).lines).toMatchObject({ '3': 1_913_04, '22a': 177_91, '25': 139_65 + 28_60 })
    expect(s.warnings.filter((w) => w.includes('Minijob-Grenze') || w.includes('Mindestlohn'))).toEqual([])
  })
  test('each kind has its own accounts, for the pay and for the contributions of the employer', async () => {
    const s = await july({}, { ...mini, week: [...mini.week] })
    const costs = (nr: string) => slipPostings(s, 'skr03').filter((i) => i.debit === nr).reduce((n, i) => n + i.amount, 0)
    // Minijob: 13 % and 15 % of 260.87, levies of 0.8 %, 0.22 % and 0.15 %.
    expect([costs('4120'), costs('4195'), costs('4144')]).toEqual([1_913_04, 260_87, 33_91 + 39_13 + 2_09 + 57 + 39])
  })
  test('one-time pay is taxed by the tax features, not with the 2 percent of the Minijob', async () => {
    const s = await july({}, { ...mini, week: [...mini.week] }, [{ nr: '2000', amount: 2_000_00 }])
    expect(s.taxable).toEqual({ regular: 1_913_04, once: 2_000_00, free: 0 })
    expect(s.tax.once.wage).toBeGreaterThan(300_00)
    expect(s.tax.once).toEqual((await leaver([{ nr: '2000', amount: 2_000_00 }])).tax.once)
    expect(s.sv.flatTax).toBe(5_22)
  })
  test('to a Minijob with 20 percent: only its pay has the flat tax', async () => {
    const s = await july({}, { ...mini, taxMode: 'flat20', week: [...mini.week] })
    expect([flat(s), s.taxable.regular]).toEqual([[[20, 260_87]], 1_913_04])
  })
  test('from a Minijob to a normal job', async () => {
    const s = await july({ ...mini, week: [...mini.week] }, { ...employed, week: [...employed.week] })
    // 500 × 11/23 and 4,000 × 12/23.
    expect(pay(s)).toEqual([['1000', 2_086_96], ['1050', 239_13]])
    expect([s.taxable.regular, s.days.tax, s.sv.flatTax]).toEqual([2_086_96, 16, 4_78])
  })
  test('to a manager who owns the firm: contributions for the pay up to the day before (§§ 22, 23 SGB IV)', async () => {
    const s = await july({ salary: 6_000_00 }, { kind: 'owner', personGroup: '', contributionGroup: '0000' })
    // 6,000 × 11/23 and × 12/23; pension 9.3 % of the first.
    expect(pay(s)).toEqual([['1000', 2_869_57], ['1035', 3_130_43]])
    expect(s.sv.lines.filter((l) => l.branch === 'rv').map((l) => [l.basis, l.arbeitnehmer])).toEqual([[2_869_57, 266_87]])
    expect(s.taxable.regular).toBe(6_000_00)
  })
  test('to a short-term job with 25 percent: contributions and tax features for the days before (§ 40a Abs. 1 EStG)', async () => {
    const s = await july({}, { kind: 'shortterm', salary: 2_500_00, personGroup: '110', contributionGroup: '0000', taxMode: 'flat25', healthCover: 'statutory' })
    // 4,000 × 11/23 and 2,500 × 12/23.
    expect(pay(s)).toEqual([['1000', 1_913_04], ['1060', 1_304_35]])
    expect([flat(s), s.taxable.regular, s.tax.regular.wage]).toEqual([[[25, 1_304_35]], 1_913_04, 240_75])
    expect(s.sv.lines.filter((l) => l.branch === 'rv' || l.branch === 'u2').map((l) => [l.part, l.branch, l.basis])).toEqual([[0, 'rv', 1_913_04], [0, 'u2', 1_913_04], [1, 'u2', 1_304_35]])
  })
  test('to pay by the hour: the hours count from that day on', async () => {
    const s = await july({}, { payKind: 'hourly', salary: 20_00 })
    // 12 days of 8 hours.
    expect(pay(s)).toEqual([['1000', 1_913_04], ['1010', 1_920_00]])
  })
  test('hours entered for one kind belong to its period', async () => {
    const s = await july({ payKind: 'hourly', salary: 20_00 }, { ...mini, week: [...mini.week] }, [{ nr: '1010', quantity: 80 }])
    expect(pay(s)).toEqual([['1010', 1_600_00], ['1050', 260_87]])
    expect(svParts(s).map((x) => x.regular)).toEqual([1_600_00, 260_87])
  })
  test('with thirtieths both periods together have thirty of them', async () => {
    const s = await july({ salary: 6_000_00 }, { kind: 'owner', personGroup: '', contributionGroup: '0000' }, [], { partial: 'thirty' })
    expect(pay(s)).toEqual([['1000', 3_000_00], ['1035', 3_000_00]])
  })
})

// § 41b Abs. 6 EStG. Letter of the Ministry of Finance on the certificates, part on the pension insurance: contributions for a Minijob only "wenn die Lohnsteuer nicht pauschal erhoben wurde".
describe('pension contributions of a Minijob taxed with 20 percent do not go into the certificate', () => {
  const flat20 = { ...mini, contributionGroup: '6100', taxMode: 'flat20' as const, week: [...mini.week] }
  const pension = (lines: Record<string, number>) => [lines['3'], lines['22a'], lines['23a']]

  test('half a year of it, then a normal job; the closed months need no new calculation', async () => {
    const p = person(w.db, { record: { ...flat20, start: '2026-01-01' } })
    changeEmployee(w.db, p.client.id, p.employeeId, { ...employed, week: [...employed.week] }, { validFrom: '2026-07-01' })
    for (let m = 1; m <= 7; m++) p.lock(`2026-0${m}`)
    // July alone: 9.3 percent of 4,000.
    expect(pension(certificates(w.db, p.client, 2026)[0]!.lines)).toEqual([4_000_00, 372_00, 372_00])
    expect((await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people).toEqual([])
  })
  test('a change inside the month, to it and from it', async () => {
    // 9.3 percent of 1,913.04 and of 2,086.96.
    expect(pension(certificate([await july({}, flat20)]).lines)).toEqual([1_913_04, 177_91, 177_91])
    expect(pension(certificate([await july(flat20, { ...employed, week: [...employed.week] })]).lines)).toEqual([2_086_96, 194_09, 194_09])
  })
  test('taxed by the tax features they do: 15 and 3.6 percent', async () => {
    expect(pension(certificate([await july({ ...flat20, taxMode: 'elstam' }, null)]).lines)).toEqual([500_00, 75_00, 18_00])
  })
})

describe('a month that ends with a flat tax and began with the tax features', () => {
  const ends = { ...mini, week: [...mini.week] }
  test('has a certificate for the days before, also when it is the only one of the year', async () => {
    const p = person(w.db, { record: { start: '2026-07-01' } })
    changeEmployee(w.db, p.client.id, p.employeeId, ends, { validFrom: '2026-07-16' })
    p.lock('2026-07')
    expect(certificates(w.db, p.client, 2026).map((c) => c.lines['3'])).toEqual([1_913_04])
  })
  test('nothing but flat-taxed pay has none', () => {
    const p = person(w.db, { record: ends })
    p.lock('2026-07')
    expect(certificates(w.db, p.client, 2026)).toEqual([])
  })
  test('shows the wage tax on the pay slip (§ 108 GewO)', async () => {
    const slip = await july({}, ends)
    const text = JSON.stringify(slipContent({ name: 'Muster GmbH' } as never, { slip, before: null, number: 1, corrections: [], year: [] }))
    expect([text.includes('"Lohnsteuer"'), text.includes('240,75')]).toEqual([true, true])
  })
  test('gives the audit each line with its own tax', async () => {
    const context = { payMonth: '2026-07', correction: false, calculatedAt: '2026-07-31T08:00:00', rates: () => ({ insurer: null, extra: null, u1: null }), saxony: false, absences: [], unpaidDays: 0, away: { sick: 0, leave: 0 }, leave: { taken: 0, unpaid: null, rest: null, last: null }, allowance: 0, credit: 0 }
    for (const slip of [await july({}, ends), await july(ends, { ...employed, week: [...employed.week] })]) {
      const lines = slipValues(slip, context as never).flatMap((v) => (v.anla ?? []) as Record<string, unknown>[])
      expect(lines.filter((l) => /^10/.test(String(l.la))).map((l) => [l.la, l.kennzstpfl, l.kennzpauschsteuer, l.labtrgst])).toEqual([['1000', '1', '', slip.taxable.regular], ['1050', '2', '4', 0]])
      expect(lines.reduce((n, l) => n + Number(l.labtrgst ?? 0), 0)).toBe(slip.taxable.regular)
    }
  })
})
