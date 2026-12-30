/** Civil servants through the whole payroll: wage tax without insurance, special payments, levy, certificate, ledger. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { municipalAccounts } from '../../src/core/payroll/municipal.ts'
import { insurerRates } from '../../src/core/payroll/params.ts'
import { pap } from '../../src/core/payroll/pap2027.ts'
import type { Official } from '../../src/core/payroll/official.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { states } from '../../src/core/public/state.ts'
import { plannedPayments } from '../../src/server/modules/payroll/payments.ts'
import { changeEmployee, employee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const IBAN = 'DE02120300000000202051'
const hours: Record<string, number> = { nw: 41, he: 41, bw: 41, by: 40, ni: 40, bb: 40, sn: 40 }
const week = (n: number) => [n / 5, n / 5, n / 5, n / 5, n / 5, 0, 0]
const base: Partial<RecordInput> = { kind: 'official', personGroup: '', contributionGroup: '0000', insurer: null, start: '2024-01-01', salary: 0 }
const official = (state: string, group: string, step: number, own: Partial<Official> = {}, record: Partial<RecordInput> = {}, settings?: Partial<PayrollSettings>, year = 2026) =>
  person(w.db, { year, ...(settings ? { settings } : {}), record: { ...base, week: week(hours[state]!), workState: state.toUpperCase(), tariff: newPlace(`beamte-${state}`, group, step, '2024-01-01'), official: { career: 'g', ...own }, ...record } })
const levy = (percent: number): Partial<PayrollSettings> => ({ officials: { fundName: 'Versorgungskasse Musterland', fundMember: '4711', fundIban: IBAN, rates: [{ from: '2025-01', percent }] } })
const amounts = (s: Slip) => Object.fromEntries(s.lines.map((l) => [l.nr, l.amount]))

describe('wage tax', () => {
  const typed = (own: Partial<RecordInput>, o: Partial<Official> = {}) => person(w.db, { record: { ...base, salary: 5_000_00, official: o, ...own } }).lock('2026-07').slip
  test('special wage tax table of the PAP 2026: 60,000 € a year, premiums of 300 € (class I) and 500 € (class III)', () => {
    const one = typed({ taxClass: 1, privateHealth: 250_00, privateCare: 50_00 })
    expect(one.tax.regular.wage).toBe(12_396_00 / 12)
    expect(typed({ taxClass: 3, privateHealth: 500_00 }).tax.regular.wage).toBe(Math.floor(6_430_00 / 12))
    expect([one.sv.employee, one.sv.employer + one.sv.levies + one.sv.flatTax, one.sv.lines.length, one.cost]).toEqual([0, 0, 0, 5_000_00])
    expect(one.payout).toBe(5_000_00 - one.tax.regular.wage - one.tax.regular.soli)
  })
  test('voluntary member of a statutory insurer: typical share without pension and unemployment insurance (BMF 14.08.2025, Rn. 11, 14, 22)', () => {
    const slip = typed({ taxClass: 1, insurer: '67450665', parent: true }, { health: 'voluntary', aid: 390_00 })
    const plan = pap(2026, { LZZ: 2, STKL: 1, RE4: 5_000_00, KRV: 1, ALV: 1, PKV: 0, KVZ: insurerRates('67450665', '2026-07-01')!.supplement })
    expect(slip.tax.regular.wage).toBe(plan.LSTLZZ)
    // Flat Beihilfe is free of tax: line 24 a of the certificate.
    expect(slip.lines.find((l) => l.nr === '9035')).toMatchObject({ amount: 390_00, lstb: '24a', tax: 'frei' })
    expect(slip.payout).toBe(5_390_00 - slip.tax.regular.wage - slip.tax.regular.soli)
    expect(slip.cost).toBe(5_390_00)
  })
  test('private insurance with flat Beihilfe: only the rest of the premium counts (Rn. 20, 21), line 24 b', () => {
    const slip = typed({ taxClass: 1, privateHealth: 600_00 }, { aid: 300_00 })
    expect(slip.tax.regular.wage).toBe(12_396_00 / 12)
    expect(slip.lines.find((l) => l.nr === '9035')!.lstb).toBe('24b')
  })
})

describe('pay of a month', () => {
  test('Hesse: 5 % special payment every month, the fixed amount in July (§§ 5 to 7 HSZG), limited capacity', () => {
    const p = official('he', 'A 10', 8, { partner: 'full', children: 1, capacity: { years: 24 } }, { week: week(28.7) }, undefined, 2025)
    const { slip } = p.lock('2025-02')
    // HMdI, July 2025: 4,285.69; 5 % of it and 2.13 for the child.
    expect(slip.gross).toBe(4_285_69 + 214_28 + 2_13)
    const low = official('he', 'A 7', 5, { career: 'm', structural: false }, { week: week(20.5) }).lock('2026-07').slip
    const half = Math.round(amounts(low)['1036']!)
    expect(amounts(low)['1474']).toBe(Math.round(half * 0.05) + 83_09)
  })
  test('Saxony: 4.1 % of basic pay and post supplement (§ 64a SächsBesG)', () => {
    const a = amounts(official('sn', 'A 9', 6, { career: 'm', post: 'A9-1', partner: 'full' }).lock('2026-05').slip)
    expect(a['1474']).toBe(Math.round((a['1036']! + 376_91) * 0.041))
  })
  test('Lower Saxony: 500 € in December, 250 € for the first two children, 500 € from the third (§ 63 NBesG)', () => {
    const p = official('ni', 'A 11', 6, { children: 3, partner: 'half', uncut: true }, { week: week(20) })
    expect(p.lock('2026-11').line('1479')).toBeUndefined()
    expect(p.lock('2026-12').line('1479')).toMatchObject({ amount: 250_00 + 1_000_00, tax: 'sonstig' })
  })
  test('Bavaria: a twelfth of every month, with the table for months from before the payroll', () => {
    const p = official('by', 'A 9', 5, { region: 6 }, { tariff: { ...newPlace('beamte-by', 'A 9', 5, '2024-01-01'), stopped: true } })
    const { slip } = p.lock('2026-12')
    // 9 months at 3,656.39 + 111.85, 3 at 3,759.50 + 115.00; 70 %.
    expect(slip.lines.find((l) => l.nr === '1479')!.amount).toBe(Math.round((9 * 3_768_24 + 3 * 3_874_50) * 0.7 / 12))
    expect(slip.warnings.join(' ')).toContain('Januar 2026, Februar 2026')
    const gone = official('by', 'A 9', 5, { region: 6 }, { tariff: { ...newPlace('beamte-by', 'A 9', 5, '2024-01-01'), stopped: true }, start: '2026-05-01', end: '2026-06-30', endReason: 'employee' }).lock('2026-06').slip
    expect(gone.lines.find((l) => l.nr === '1479')!.amount).toBe(Math.round((2 * 3_768_24 * 0.7) / 12))
    // § 8 Abs. 2 SGB VI
    expect(gone.warnings.join(' ')).toContain('nachzuversichern')
  })
  test('illness beyond six weeks and the protection period are paid in full; a child counts for the whole month of its birth', () => {
    const p = official('nw', 'A 10', 6, { partner: 'full', region: 3 })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-01-10', end: '2026-05-10' })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'maternity', start: '2026-05-11', end: '2026-08-20' })
    changeEmployee(w.db, p.client.id, p.employeeId, { official: { ...employee(w.db, p.client.id, p.employeeId, '2026-06-01').official!, children: 1 } }, { validFrom: '2026-06-20' })
    expect(amounts(p.lock('2026-05').slip)).toEqual({ 1036: 4_181_64, 1470: 173_50, 1472: 117_25 })
    expect(amounts(p.lock('2026-06').slip)).toEqual({ 1036: 4_181_64, 1470: 173_50, 1471: 200_31, 1472: 117_25 })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'parental', start: '2026-08-21', end: '2027-03-31' })
    p.lock('2026-07')
    // 20 of 31 days (§ 3 Abs. 4 LBesG NRW: calendar days).
    expect(amounts(p.lock('2026-08').slip)['1036']).toBe(Math.round((4_181_64 * 20) / 31))
    expect(p.lock('2026-09').slip.lines).toEqual([])
  })
  test('candidates; the new structure of 2027 is paid under reserve and moves the part for the spouse', () => {
    const c = official('nw', 'Anwärter A 9 bis A 11', 1, { partner: 'full' }).lock('2026-04').slip
    expect(amounts(c)).toEqual({ 1037: 1_615_68, 1470: 175_62 })
    const stay = { tariff: { ...newPlace('beamte-nw', 'A 10', 6, '2024-01-01'), stopped: true } }
    expect(official('nw', 'A 10', 6, { partner: 'full', region: 3 }, stay).lock('2026-12').slip.warnings).toEqual([])
    const { slip } = official('nw', 'A 10', 6, { partner: 'full', region: 3 }, stay, undefined, 2027).lock('2027-01')
    expect(amounts(slip)).toEqual({ 1036: 4_251_89, 1472: 117_25 })
    expect(slip.warnings.join(' ')).toMatch(/unter Vorbehalt[^]*Lohnart 1477/)
  })
  test('Brandenburg asks for 41 hours from March 2027: 40 are then part-time, with a hint', () => {
    const p = official('bb', 'A 11', 6, {}, { tariff: { ...newPlace('beamte-bb', 'A 11', 6, '2024-01-01'), stopped: true } }, undefined, 2027)
    const before = p.lock('2027-02').slip
    const after = p.lock('2027-03').slip
    expect(amounts(after)['1036']).toBe(Math.round((amounts(before)['1036']! * 40) / 41))
    expect(after.warnings.join(' ')).toContain('41 Wochenstunden')
  })
})

describe('levy to the pension association', () => {
  test('percentage of the pay without the part for children: cost of the employer, a debt of its own, one payment', () => {
    const p = official('nw', 'A 10', 6, { partner: 'full', children: 1, region: 3 }, {}, levy(43))
    const { slip, on } = p.lock('2026-07')
    const due = Math.round((4_181_64 + 173_50 + 117_25) * 0.43)
    expect(amounts(slip)['5160']).toBe(due)
    expect([slip.cost - slip.gross, on.claims]).toEqual([due, due])
    expect(slip.taxable.regular).toBe(slip.gross)
    const run = w.db.value<number>("SELECT id FROM payRuns WHERE clientId = ? AND status = 'locked'", [p.client.id])!
    expect(plannedPayments(w.db, p.client, run).find((x) => x.name === 'Versorgungskasse Musterland')).toMatchObject({ amount: due, iban: IBAN, text: '4711 Versorgungsumlage Juli 2026', problem: null })
  })
  test('officials are paid in advance: the last bank day before the month, or at once', () => {
    const p = official('nw', 'A 10', 6)
    p.lock('2026-07')
    const run = w.db.one<{ id: number; lockedAt: string }>("SELECT id, lockedAt FROM payRuns WHERE clientId = ?", [p.client.id])!
    const net = (lockedAt: string) => (w.db.update('payRuns', run.id, { lockedAt }), plannedPayments(w.db, p.client, run.id).find((x) => x.group === 'net')!)
    expect([net('2026-06-22T08:00:00Z').date, net('2026-07-06T08:00:00Z').date, net('2026-08-20T08:00:00Z').date]).toEqual(['2026-06-30', '2026-07-06', '2026-07-31'])
    expect(net('2026-06-22T08:00:00Z').text).toBe('Bezüge Juli 2026')
  })
  test('the amount of the association for one person goes first', () => {
    expect(amounts(official('nw', 'A 10', 6, { levy: 1_999_00 }, {}, levy(43)).lock('2026-07').slip)['5160']).toBe(1_999_00)
  })
})

test('every municipal chart has accounts for the pay, the pension association and the Beihilfe of officials', () => {
  for (const [key, profile] of Object.entries(states)) {
    const frame = new Map(profile.frame.map((a) => [a.nr, a]))
    const a = municipalAccounts(profile)
    expect([key, ...[a.officialPay, a.officialPension, a.officialAid].map((nr) => frame.get(nr)?.kind)]).toEqual([key, 'expense', 'expense', 'expense'])
    expect([key, frame.get(a.officialPay)!.name, frame.get(a.officialPension)!.name, frame.get(a.officialAid)!.name]).toEqual([key, expect.stringMatching(/Beamt|Dienst-, Amtsbezüge/), expect.stringMatching(/Versorgungskassen.*Beamt|Pensions- und Unterstützungskassen/), expect.stringMatching(/Beihilfen/)])
  }
})
