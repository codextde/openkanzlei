import { describe, expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { yearParams } from '../../src/core/payroll/params.ts'
import { contributionRows } from '../../src/core/payroll/reports.ts'
import { yearState } from '../../src/core/payroll/slip.ts'
import { getClient } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import { openYears, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { statements } from '../../src/server/modules/payroll/authorities.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { socialPayments } from '../../src/server/modules/payroll/payments.ts'
import { changeEmployee, recalcFrom } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { certificates } from '../../src/server/modules/payroll/yearEnd.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

// § 23a Abs. 4 SGB IV. Ceilings a year: 2025 KV 66,150, RV 96,600; 2026 KV 69,750, RV 101,400.
const salary = { salary: 5_400_00, start: '2024-01-01', parent: true }
const bonus = [{ nr: '2000', amount: 10_000_00 }]
type P = ReturnType<typeof person>
const enter = (db: Db, p: P, year: number, kv: number, rvAlv: number, more: object = {}) =>
  void db.insert('payCarry', { employeeId: p.employeeId, clientId: p.client.id, year, data: JSON.stringify({ svDays: 360, counted: { kv, pv: kv, rvAlv }, taxRegular: rvAlv, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {}, ...more }) })
const march = (p: P, paid = bonus) => {
  p.lock('2026-01')
  p.lock('2026-02')
  return p.lock('2026-03', paid).slip
}
const missing = (s: { warnings: string[] }) => s.warnings.filter((t) => t.includes('§ 23a Abs. 4'))

test('one-time pay by the end of March beyond the ceiling: a plain warning as long as the year before is missing', async () => {
  const { db } = await world()
  const s = march(person(db, { record: salary }))
  // 69,750 × 90 / 360 - 3 × 5,400 = 1,237.50
  expect([s.sv.marchRule, s.sv.once.kv]).toEqual([false, 1_237_50])
  expect(missing(s)).toHaveLength(1)
  expect(missing(s)[0]).toContain('Die Werte von 2025 fehlen')

  const known = person(db, { record: salary })
  enter(db, known, 2025, 64_800_00, 64_800_00)
  const right = march(known)
  // 66,150 - 64,800 = 1,350; 96,600 - 64,800 leaves room for all.
  expect([right.sv.marchRule, right.sv.once.kv, right.sv.once.rvAlv]).toEqual([true, 1_350_00, 10_000_00])
  expect(missing(right)).toEqual([])
})

test('sums of the year before alone make no certificate for it', async () => {
  const { db } = await world()
  const p = person(db, { record: salary })
  enter(db, p, 2025, 64_800_00, 64_800_00)
  expect(certificates(db, p.client, 2025)).toEqual([])
})

test('no warning without employment in the year before, below the ceiling and from April on', async () => {
  const { db } = await world()
  expect(missing(march(person(db, { record: { ...salary, start: '2026-01-01' } })))).toEqual([])
  expect(missing(march(person(db, { record: salary }), [{ nr: '2000', amount: 1_237_50 }]))).toEqual([])
  const p = person(db, { record: salary })
  march(p, [])
  expect(missing(p.lock('2026-04', bonus).slip)).toEqual([])
})

test('without compulsory health insurance the pension ceiling decides', async () => {
  const { db } = await world()
  // 101,400 × 90 / 360 - 3 × 7,000 = 4,350
  const record = { ...salary, salary: 7_000_00, contributionGroup: '0110', privateHealth: 500_00 }
  expect(missing(march(person(db, { record }), [{ nr: '2000', amount: 4_350_00 }]))).toEqual([])
  expect(missing(march(person(db, { record }), [{ nr: '2000', amount: 4_350_01 }]))).toHaveLength(1)
})

test('contribution group of December: private health insurance in the year before means no health contributions', async () => {
  const { db } = await world()
  const p = person(db, { record: { ...salary, contributionGroup: '0110', privateHealth: 500_00 } })
  changeEmployee(db, p.client.id, p.employeeId, { contributionGroup: '1111', privateHealth: 0 }, { validFrom: '2026-01-01' })
  enter(db, p, 2025, 0, 64_800_00)
  const s = march(p)
  expect(s.sv.marchRule).toBe(true)
  expect(s.sv.lines.filter((l) => l.year === 2025 && l.basis).map((l) => [l.branch, l.basis])).toEqual([['rv', 10_000_00], ['alv', 10_000_00], ['insolvenzgeld', 10_000_00]])
})

test('a second payment finds the room the first one has left', async () => {
  const { db } = await world()
  const p = person(db, { record: salary })
  enter(db, p, 2025, 64_800_00, 64_800_00)
  p.lock('2026-01')
  expect(p.lock('2026-02', [{ nr: '2000', amount: 1_000_00 }]).slip.sv).toMatchObject({ marchRule: true, once: { kv: 1_000_00 } })
  // Only 350 of the 1,350 are left.
  expect(p.lock('2026-03', bonus).slip.sv).toMatchObject({ marchRule: true, once: { kv: 350_00, rvAlv: 10_000_00 } })
})

test('ceilings of the times insured in a branch: six months of a Minijob give no room in health insurance', async () => {
  const { db } = await world()
  const p = person(db, { record: { kind: 'minijob', personGroup: '109', contributionGroup: '6100', salary: 500_00, start: '2026-01-01', taxMode: 'flat2', parent: true } })
  changeEmployee(db, p.client.id, p.employeeId, { kind: 'employee', salary: 5_000_00, taxMode: 'elstam', personGroup: '101', contributionGroup: '1111' }, { validFrom: '2026-07-01' })
  const slips = Array.from({ length: 11 }, (_, n) => p.lock(`2026-${String(n + 1).padStart(2, '0')}`).slip)
  expect(yearState(slips)).toMatchObject({ svDays: 330, insured: { days: { kv: 150, rvAlv: 330, alv: 150 }, pay: { kv: 25_000_00, rvAlv: 28_000_00, alv: 25_000_00 } } })
  // 69,750 × 180 / 360 - 6 × 5,000 = 4,875
  expect(p.lock('2026-12', [{ nr: '2000', amount: 5_000_00 }]).slip.sv.once).toMatchObject({ kv: 4_875_00, rvAlv: 5_000_00 })
})

// Pension insurance goes on in a Minijob without exemption (group 6100), unemployment insurance does not.
test('pension and unemployment insurance each have the days insured in them', async () => {
  const { db } = await world()
  const mini = { kind: 'minijob', personGroup: '109', contributionGroup: '6100', salary: 500_00, start: '2026-01-01', taxMode: 'flat2', parent: true } as const
  const p = person(db, { record: mini })
  changeEmployee(db, p.client.id, p.employeeId, { kind: 'employee', salary: 8_000_00, taxMode: 'elstam', personGroup: '101', contributionGroup: '1111' }, { validFrom: '2026-07-01' })
  for (let m = 1; m <= 11; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
  const { slip } = p.lock('2026-12', [{ nr: '2000', amount: 12_000_00 }])
  // Pension: 101,400 - 6 × 500 - 6 × 8,000 = 50,400, so all of it. Unemployment: 101,400 × 180 / 360 - 48,000 = 2,700. Health: 34,875 - 6 × 5,812.50 = 0.
  expect(slip.sv.once).toEqual({ kv: 0, pv: 0, rvAlv: 12_000_00, alv: 2_700_00, total: 12_000_00 })
  const own = (branch: string) => slip.sv.lines.filter((l) => l.branch === branch).map((l) => [l.basis, l.arbeitnehmer])
  // 8,000 + 12,000 at 9.3 %; 8,000 + 2,700 at 1.3 %
  expect([own('rv'), own('alv')]).toEqual([[[20_000_00, 1_860_00]], [[10_700_00, 139_10]]])
  expect(slip.how.once!.join(' ')).toContain('ALV')
})

test('the other way round: exempt from the pension insurance only', async () => {
  const { db } = await world()
  // Until June a professional scheme takes the place of the pension insurance (group 1010), then 1111.
  const p = person(db, { record: { salary: 8_000_00, start: '2026-01-01', parent: true, contributionGroup: '1010', pensionFund: 1_488_00 } })
  changeEmployee(db, p.client.id, p.employeeId, { contributionGroup: '1111', pensionFund: 0 }, { validFrom: '2026-07-01' })
  for (let m = 1; m <= 11; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
  // Pension: 50,700 - 48,000 = 2,700. Unemployment: 101,400 - 96,000 = 5,400.
  expect(p.lock('2026-12', [{ nr: '2000', amount: 6_000_00 }]).slip.sv.once).toMatchObject({ rvAlv: 2_700_00, alv: 5_400_00 })
})

test('private health insurance: the subsidy still looks at the whole year', async () => {
  const { db } = await world()
  const p = person(db, { record: { salary: 5_000_00, start: '2026-01-01', parent: true, contributionGroup: '0110', privateHealth: 2_000_00 } })
  p.lock('2026-01')
  const { slip } = p.lock('2026-02', [{ nr: '2000', amount: 1_600_00 }])
  // 69,750 × 60 / 360 - 2 × 5,000 = 1,625: all of it counts. 6,600 × (7.3 % + half of the average rate).
  expect(slip.sv.once.kv).toBe(1_600_00)
  expect(slip.subsidy.kv).toBe(Math.round(6_600_00 * (7.3 + yearParams(2026).sv.kv.zusatzbeitragDurchschnitt / 2) / 100))
})

// GemRS Meldeverfahren 1.1.13: a second payment for the same December withdraws the notice and reports the sum.
test('two payments for the December before are one 54 with the sum', async () => {
  const { db } = await world()
  const p = person(db, { record: salary, settings: { since: '2026-01', companyNumber: '99000100' } })
  enter(db, p, 2025, 64_800_00, 64_800_00)
  const list = () => (refreshNotices(db, p.client), listNotices(db, p.client).filter((n) => n.reason === '54').sort((a, b) => a.id - b.id).map((n) => [n.cancels !== null, n.state, Object.fromEntries(n.fields)['Beitragspflichtiges Bruttoentgelt']]))
  // Up to January the health insurance ends at 5,812.50, up to February at 11,625.00: neither payment finds room beside 5,400.00 a month.
  p.lock('2026-01', [{ nr: '2000', amount: 3_000_00 }])
  expect(list()).toEqual([[false, 'open', '3000 EUR']])
  db.run("UPDATE payNotices SET state = 'submitted', submittedAt = '2026-02-02' WHERE clientId = ? AND reason = '54'", [p.client.id])
  p.lock('2026-02', [{ nr: '2000', amount: 2_500_00 }])
  expect(list()).toEqual([[false, 'replaced', '3000 EUR'], [true, 'open', '3000 EUR'], [false, 'open', '5500 EUR']])
})

// § 28i Satz 1 SGB IV: the insurer that carries out the health insurance in the period the pay belongs to.
describe('another health insurer since January', () => {
  const [AOK, TK] = ['67450665', '15027365']
  const changed = async () => {
    const { db } = await world()
    const p = person(db, { record: { ...salary, insurer: AOK }, settings: { since: '2026-01', companyNumber: '99000100' } })
    changeEmployee(db, p.client.id, p.employeeId, { insurer: TK }, { validFrom: '2026-01-01' })
    enter(db, p, 2025, 64_800_00, 64_800_00)
    return { db, p }
  }

  test('its statement of the paying month has the contributions of December, the new one only the month', async () => {
    const { db, p } = await changed()
    const s = march(p)
    // At the rates of 2025: 1,350 × 14.6 %, AOK Baden-Württemberg 2.6 %, care 3.6 %; 10,000 × 18.6 %, 2.6 % and 0.15 %.
    expect(s.sv.lines.filter((l) => l.insurer).every((l) => l.insurer === AOK && l.year === 2025)).toBe(true)
    const of = (insurer: string, month = '2026-03') => Object.fromEntries((statements(db, p.client, month).find((x) => x.insurer === insurer)?.groups ?? []).map((g) => [g.code, g.amount]))
    expect(of(AOK)).toEqual({ '1000': 197_10, ZBP: 35_10, '0100': 1_860_00, '0010': 260_00, '0001': 48_60, '0050': 15_00 })
    expect(of(TK)).toEqual(of(TK, '2026-02'))
    expect(of(AOK, '2026-02')).toEqual({})
    // One payment for each of them, and both on the statement of contributions.
    expect(socialPayments(db, p.client, '2026-03').map((x) => x.amount).sort((a, b) => a - b)[0]).toBe(2_415_80)
    const rows = contributionRows([{ slip: s, before: null }])
    expect(rows.map((r) => [r.insurer, r.group, r.days, r.pay, r.total])).toEqual([[TK, '1111', 30, 5_400_00, expect.any(Number)], [AOK, '1111', 0, 10_000_00, 2_415_80]])
    expect(rows[0]!.total + rows[1]!.total).toBe(s.sv.lines.reduce((n, l) => n + l.gesamt, 0))
  })

  test('reason 54 goes to it as well', async () => {
    const { db, p } = await changed()
    march(p)
    refreshNotices(db, p.client)
    const special = listNotices(db, p.client).filter((n) => n.reason === '54')
    expect(special).toHaveLength(1)
    const field = Object.fromEntries(special[0]!.fields)
    expect([field.Einzugsstelle, field.Zeitraum, field['Beitragspflichtiges Bruttoentgelt']]).toEqual([expect.stringContaining(AOK), '01.12.2025 bis 31.12.2025', '10000 EUR'])
  })

  test('an estimate from the month before does not repeat them', async () => {
    const { db, p } = await changed()
    march(p)
    const { id } = p.client
    saveClientSetting(db, id, 'payroll', { ...payrollSettings(getClient(db, id)), contributions: 'previous' })
    const april = statements(db, getClient(db, id), '2026-04')
    expect(april.map((s) => [s.insurer, s.estimated])).toEqual([[TK, true]])
    // 5,400 a month: pension 18.6 %, unemployment 2.6 %, insolvency 0.15 %.
    expect(april[0]!.groups.filter((g) => ['0100', '0010', '0050'].includes(g.code)).map((g) => [g.code, g.amount])).toEqual([['0100', 1_004_40], ['0010', 140_40], ['0050', 8_10]])
  })

  test('a later correction of the payment comes back from it too', async () => {
    const { db, p } = await changed()
    march(p)
    const bonusId = db.value<number>("SELECT id FROM payMovements WHERE employeeId = ? AND nr = '2000'", [p.employeeId])!
    db.run('UPDATE payMovements SET amount = 11000_00 WHERE id = ?', [bonusId])
    recalcFrom(db, p.client.id, p.employeeId, '2026-03-01', 'Test')
    p.lock('2026-04')
    // 1,000 more: pension 186, unemployment 26, insolvency 1.50; health is at its ceiling.
    expect(Object.fromEntries(statements(db, p.client, '2026-04').find((x) => x.insurer === AOK)!.groups.map((g) => [g.code, g.amount]))).toEqual({ '0100': 186_00, '0010': 26_00, '0050': 1_50 })
  })

  test('the insurer is on the list for bank details', async () => {
    const w = await world()
    const p = person(w.db, { record: { ...salary, insurer: AOK } })
    changeEmployee(w.db, p.client.id, p.employeeId, { insurer: TK }, { validFrom: `${today().slice(0, 4)}-01-01` })
    const { insurers } = await w.call<{ insurers: { id: string }[] }>('payroll.settings', { clientId: p.client.id })
    expect(insurers.map((x) => x.id).sort()).toEqual([TK, AOK])
  })
})

test('the subsidy to a professional scheme follows one-time pay that goes to the year before (§ 172a SGB VI)', async () => {
  const { db } = await world()
  const p = person(db, { record: { salary: 4_300_00, start: '2025-10-01', parent: true, contributionGroup: '1011', pensionFund: 800_00 }, year: 2025 })
  for (const m of ['2025-10', '2025-11', '2025-12']) p.lock(m)
  changeEmployee(db, p.client.id, p.employeeId, { pensionFund: 2_850_00 }, { validFrom: '2026-01-01' })
  openYears(db, '2026-01-02')
  p.lock('2026-01')
  // October to December: 3 x 8,050 less 3 x 4,300 = 11,250; all of the 11,000 fits. 9.3 percent of 4,300 and of 11,000.
  const { slip } = p.lock('2026-02', [{ nr: '2030', amount: 11_000_00 }])
  expect([slip.sv.marchRule, slip.sv.once.rvAlv, slip.subsidy.fund]).toEqual([true, 11_000_00, 399_90 + 1_023_00])
})

test('voluntary members: the March clause moves the pension and unemployment part only, in health and care insurance the ceiling of the month is all (§ 240 Abs. 1 SGB V)', async () => {
  const { db } = await world()
  const p = person(db, { record: { salary: 6_000_00, contributionGroup: '9111', parent: true, start: '2024-01-01' } })
  // Months with sick pay in 2025 have left room below the ceiling.
  enter(db, p, 2025, 60_000_00, 74_440_00, { open: { kv: 6_150_00, pv: 6_150_00 } })
  const { slip } = p.lock('2026-01', [{ nr: '2030', amount: 2_500_00 }])
  const of = (branch: string) => slip.sv.lines.filter((l) => l.branch === branch && l.gesamt).map((l) => [l.year, l.basis])
  // 6,000 + 2,500 are 50.00 above 8,450.
  expect([slip.sv.marchRule, of('rv'), of('alv')]).toEqual([true, [[2026, 6_000_00], [2025, 2_500_00]], [[2026, 6_000_00], [2025, 2_500_00]]])
  expect([of('kv'), of('kvZusatz'), of('pv'), slip.sv.once.kv]).toEqual([[[2026, 5_812_50]], [[2026, 5_812_50]], [[2026, 5_812_50]], 0])
})

// The group of December decides about the contributions, the one of the month only about which ceiling is asked first (§ 23a Abs. 4 and 5 SGB IV).
test('voluntary since 1 January, compulsorily insured in December: the December has health and care contributions', async () => {
  const { db } = await world()
  const p = person(db, { record: { ...salary, salary: 7_000_00 } })
  changeEmployee(db, p.client.id, p.employeeId, { contributionGroup: '9111' }, { validFrom: '2026-01-01' })
  enter(db, p, 2025, 64_800_00, 64_800_00)
  const { slip } = p.lock('2026-01', bonus)
  const then = slip.sv.lines.filter((l) => l.year === 2025 && l.basis).map((l) => [l.branch, l.basis, l.gesamt])
  // 66,150 - 64,800 = 1,350 at the rates of 2025: 14.6 %, AOK Baden-Württemberg 2.6 %, care 3.6 %.
  expect(then).toEqual([['kv', 1_350_00, 197_10], ['kvZusatz', 1_350_00, 35_10], ['rv', 10_000_00, 1_860_00], ['alv', 10_000_00, 260_00], ['pv', 1_350_00, 48_60], ['insolvenzgeld', 10_000_00, 15_00]])
  // January itself stays at the ceiling of the month.
  expect(slip.sv.lines.filter((l) => l.year === 2026 && ['kv', 'pv'].includes(l.branch)).map((l) => [l.gruppe, l.basis])).toEqual([['9000', 5_812_50], ['PVF', 5_812_50]])
})
test('voluntary in December, compulsorily insured since 1 January: nothing for health and care', async () => {
  const { db } = await world()
  const p = person(db, { record: { ...salary, contributionGroup: '9111' } })
  changeEmployee(db, p.client.id, p.employeeId, { contributionGroup: '1111' }, { validFrom: '2026-01-01' })
  enter(db, p, 2025, 64_800_00, 64_800_00)
  const { slip } = p.lock('2026-01', bonus)
  expect(slip.sv.lines.filter((l) => l.year === 2025 && l.basis).map((l) => [l.branch, l.basis])).toEqual([['rv', 10_000_00], ['alv', 10_000_00], ['insolvenzgeld', 10_000_00]])
})
