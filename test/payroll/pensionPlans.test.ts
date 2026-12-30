import { beforeAll, describe, expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { keptTax } from '../../src/core/payroll/slip.ts'
import { person } from './locked.ts'

let w: Awaited<ReturnType<typeof world>>
beforeAll(async () => void (w = await world()))
const plan = (p: ReturnType<typeof person>, row: Record<string, unknown>) => w.call('payroll.savePlan', { clientId: p.client.id, row: { employeeId: p.employeeId, provider: 'Alte Leben', start: '2026-01-01', ...row } })
const bases = (s: ReturnType<ReturnType<typeof person>['lock']>['slip']) => ({ regular: s.sv.regular, once: s.sv.once.rvAlv, tax: { regular: s.taxable.regular, once: s.taxable.once }, flat: s.tax.flat.map((f) => [f.nr, f.base, f.wage]) })

describe('Direktversicherung from before 2005 (§ 40b EStG a. F., § 1 Abs. 1 Satz 1 Nr. 4 SvEV)', () => {
  test('converted from one-time pay: free of contributions up to 1,752 a year, in a month without one nothing is kept back', async () => {
    const p = person(w.db, { record: { salary: 4_500_00 } })
    await plan(p, { kind: 'old', employee: 2_000_00, fromOnce: true })
    await plan(p, { kind: 'insurance', employee: 320_00 })
    expect(bases(p.lock('2026-01').slip)).toEqual({ regular: 4_180_00, once: 0, tax: { regular: 4_180_00, once: 0 }, flat: [] })
    // 2,000 of bonus: 1,752 flat at 20 percent, 248 stay one-time pay.
    const s = p.lock('2026-02', [{ nr: '2030', amount: 2_000_00 }]).slip
    expect(bases(s)).toEqual({ regular: 4_180_00, once: 248_00, tax: { regular: 4_180_00, once: 248_00 }, flat: [['5102', 1_752_00, 350_40]] })
    expect(s.lines.filter((l) => l.payee?.name === 'Alte Leben').reduce((n, l) => n + l.amount, 0)).toBe(2_320_00)
    // 4,428 x 9.3 percent
    expect(s.sv.lines.find((l) => l.branch === 'rv')!.arbeitnehmer).toBe(411_80)
  })
  test('from the monthly pay it stays contributable', async () => {
    const p = person(w.db)
    await plan(p, { kind: 'old', employee: 100_00 })
    expect(bases(p.lock('2026-01').slip)).toEqual({ regular: 4_000_00, once: 0, tax: { regular: 3_900_00, once: 0 }, flat: [['5102', 100_00, 20_00]] })
  })
  test('paid by the firm on top: free of contributions until the 1,752 are used up, and it uses up the 8 percent of § 3 Nr. 63 EStG', async () => {
    const p = person(w.db)
    await plan(p, { kind: 'old', employer: 1_000_00 })
    expect(bases(p.lock('2026-01').slip)).toEqual({ regular: 4_000_00, once: 0, tax: { regular: 4_000_00, once: 0 }, flat: [['5130', 1_000_00, 200_00]] })
    // 752 are left, 248 are ordinary pay.
    expect(bases(p.lock('2026-02').slip)).toEqual({ regular: 4_248_00, once: 0, tax: { regular: 4_248_00, once: 0 }, flat: [['5130', 752_00, 150_40]] })
    // 8,112 less 1,752: 6,360 of 7,000 are free of tax, 4,056 free of contributions.
    await plan(p, { kind: 'insurance', employer: 7_000_00, start: '2026-03-01', end: '2026-03-31' })
    expect(bases(p.lock('2026-03').slip)).toEqual({ regular: 4_000_00 + 1_000_00 + 2_944_00, once: 0, tax: { regular: 4_000_00 + 1_000_00 + 640_00, once: 0 }, flat: [] })
  })
})

test('a conversion under § 3 Nr. 63 EStG out of the bonus lowers the bonus, not the monthly pay', async () => {
  const p = person(w.db)
  await plan(p, { kind: 'insurance', employee: 1_500_00, fromOnce: true })
  const { slip } = p.lock('2026-01', [{ nr: '2030', amount: 1_000_00 }])
  expect(bases(slip)).toEqual({ regular: 4_000_00, once: 0, tax: { regular: 4_000_00, once: 0 }, flat: [] })
  expect(slip.warnings.join()).toContain('reicht nur für 1.000,00 € statt 1.500,00 €')
})

test('Unterstützungskasse: converted pay is free of contributions up to 4 percent of the ceiling (§ 14 Abs. 1 Satz 2 SGB IV)', async () => {
  const p = person(w.db)
  await plan(p, { kind: 'support', employee: 2_100_00 })
  expect(bases(p.lock('2026-01').slip)).toMatchObject({ regular: 1_900_00, tax: { regular: 1_900_00 } })
  // 4,056 a year: 1,956 are left.
  expect(bases(p.lock('2026-02').slip)).toMatchObject({ regular: 2_044_00, tax: { regular: 1_900_00 } })
})

describe('only the first job has pension contributions free of tax (§ 3 Nr. 63 Satz 1, § 40b Abs. 2 Satz 1 EStG a. F.)', () => {
  for (const [name, record] of [['tax class VI', { taxClass: 6 as const }], ['a second job', { mainJob: false }]] as const) test(`${name}: taxed and charged in full`, async () => {
    const p = person(w.db, { record: { salary: 3_500_00, ...record } })
    await plan(p, { kind: 'insurance', employee: 100_00, employer: 100_00 })
    expect(bases(p.lock('2026-01').slip)).toEqual({ regular: 3_600_00, once: 0, tax: { regular: 3_600_00, once: 0 }, flat: [] })
    const old = person(w.db, { record: { salary: 3_500_00, ...record } })
    await plan(old, { kind: 'old', employee: 100_00 })
    expect(bases(old.lock('2026-01').slip)).toEqual({ regular: 3_500_00, once: 0, tax: { regular: 3_500_00, once: 0 }, flat: [] })
  })
})

test('Direktzusage: converted pay is no wage for tax, free of contributions up to 4 percent of the ceiling, and nobody is paid (§ 14 Abs. 1 Satz 2 SGB IV)', async () => {
  const p = person(w.db)
  await plan(p, { kind: 'promise', provider: 'Zusage 2026', employee: 2_100_00 })
  p.lock('2026-01')
  const { slip } = p.lock('2026-02')
  expect(bases(slip)).toMatchObject({ regular: 2_044_00, tax: { regular: 1_900_00 } })
  expect(slip.lines.filter((l) => l.nr === '5103').map((l) => [l.amount, l.sv, l.text, l.payee])).toEqual([[1_956_00, 'frei', 'Zusage 2026', undefined], [144_00, 'laufend', 'Zusage 2026', undefined]])
  await expect(plan(p, { kind: 'promise', provider: 'Zusage 2026', employee: 100_00, employer: 50_00 })).rejects.toThrow('zahlt die Firma nichts ein')
})

test('Riester: who gives up the tax-free amount pays tax and contributions on the converted pay (§ 3 Nr. 63 Satz 2 EStG)', async () => {
  const p = person(w.db)
  await plan(p, { kind: 'insurance', employee: 200_00, employer: 30_00, taxed: true })
  expect(bases(p.lock('2026-01').slip)).toEqual({ regular: 4_000_00, once: 0, tax: { regular: 4_000_00, once: 0 }, flat: [] })
})

test('a promise from before 2005 does not fit somebody born in 1990 or later', async () => {
  const p = person(w.db, { record: { birthDate: '1995-03-01' } })
  await expect(plan(p, { kind: 'old', employee: 100_00 })).rejects.toThrow('vor 1990')
})

describe('support for low pay (§ 100 EStG)', () => {
  const paid = (s: ReturnType<ReturnType<typeof person>['lock']>['slip']) => ({ lines: s.lines.filter((l) => /^513/.test(l.nr)).map((l) => [l.nr, l.amount, l.tax, l.sv]), kept: keptTax(s).support })
  test('30 percent of what the firm pays, up to 960 a year; the rest is free by § 3 Nr. 63', () => {
    const p = person(w.db, { record: { salary: 2_500_00 } })
    expect(paid(p.lock('2026-01', [{ nr: '5131', amount: 500_00 }]).slip)).toEqual({ lines: [['5131', 500_00, 'frei', 'frei']], kept: 150_00 })
    expect(paid(p.lock('2026-02', [{ nr: '5131', amount: 500_00 }]).slip)).toEqual({ lines: [['5130', 40_00, 'frei', 'frei'], ['5131', 460_00, 'frei', 'frei']], kept: 138_00 })
  })
  test('not above 2,575 of monthly pay; one-time pay does not count, converted pay is taken off', async () => {
    const over = person(w.db, { record: { salary: 2_575_01 } }).lock('2026-01', [{ nr: '5131', amount: 80_00 }]).slip
    expect(paid(over)).toEqual({ lines: [['5130', 80_00, 'frei', 'frei']], kept: 0 })
    expect(over.warnings.join()).toContain('2.575,00 €')
    expect(paid(person(w.db, { record: { salary: 2_575_00 } }).lock('2026-01', [{ nr: '5131', amount: 80_00 }, { nr: '2030', amount: 1_000_00 }]).slip).kept).toBe(24_00)
    const p = person(w.db, { record: { salary: 2_600_00 } })
    await plan(p, { kind: 'insurance', employee: 100_00 })
    expect(paid(p.lock('2026-01', [{ nr: '5131', amount: 80_00 }]).slip).kept).toBe(24_00)
  })
  test('not in a second job: taxed and charged in full', () => {
    const { slip } = person(w.db, { record: { salary: 2_000_00, taxClass: 6 } }).lock('2026-01', [{ nr: '5131', amount: 80_00 }])
    expect(paid(slip)).toEqual({ lines: [['5130', 80_00, 'laufend', 'laufend']], kept: 0 })
    expect(bases(slip)).toMatchObject({ regular: 2_080_00, tax: { regular: 2_080_00 } })
  })
  test('less than 240 in a year: the support has to be given back, the last month of the year says so', () => {
    const p = person(w.db, { record: { salary: 2_500_00 } })
    expect(p.lock('2026-11', [{ nr: '5131', amount: 100_00 }]).slip.warnings.join()).not.toContain('240,00 €')
    expect(p.lock('2026-12', [{ nr: '5131', amount: 100_00 }]).slip.warnings.join()).toContain('240,00 €')
  })
})

test('15 percent on top of converted pay, but no more than the firm saves (§ 1a Abs. 1a BetrAVG)', async () => {
  const hint = async (salary: number, employer: number, months = ['2026-02']) => {
    const p = person(w.db, { record: { salary } })
    await plan(p, { kind: 'insurance', employee: 200_00, employer, start: '2026-02-01' })
    return months.map((m) => p.lock(m).slip.warnings.find((x) => x.includes('§ 1a Abs. 1a BetrAVG')) ?? null)
  }
  expect((await hint(4_000_00, 0))[0]).toContain('30,00 €')
  // Above the ceiling of the health insurance only 9.3 and 1.3 percent are saved: 21.20 of 200.
  expect((await hint(7_000_00, 0))[0]).toContain('21,20 €')
  expect(await hint(7_000_00, 21_20)).toEqual([null])
  expect(await hint(9_000_00, 0)).toEqual([null])
  // Once, not in every month.
  expect((await hint(4_000_00, 0, ['2026-02', '2026-03'])).map(Boolean)).toEqual([true, false])
})

test('what the program before has used up of the yearly amounts counts', async () => {
  const p = person(w.db, { record: { start: '2024-01-01' } })
  await w.call('payroll.saveCarry', { clientId: p.client.id, employeeId: p.employeeId, year: 2026, svDays: 120, counted: { kv: 16_000_00, pv: 16_000_00, rvAlv: 16_000_00 }, taxRegular: 16_000_00, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, oldInsurance: 1_700_00, support: 4_000_00 })
  await plan(p, { kind: 'old', employer: 100_00, start: '2026-05-01' })
  await plan(p, { kind: 'support', employee: 100_00, start: '2026-05-01' })
  // 1,752 - 1,700 = 52 flat, 48 with the pay; 4,056 - 4,000 = 56 free of contributions.
  expect(bases(p.lock('2026-05').slip)).toEqual({ regular: 4_000_00 + 48_00 - 56_00, once: 0, tax: { regular: 4_000_00 + 48_00 - 100_00, once: 0 }, flat: [['5130', 52_00, 10_40]] })
})
