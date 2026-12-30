/** Work abroad from the record to slip, yearly correction, certificate and notices. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newAbroad, newStay, type Stay } from '../../src/core/payroll/abroadKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { computeRun, storedRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, changes, employee, removeChange } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const received = { received: true, office: 'Finanzamt Ulm', issued: '2026-01-20', from: null, until: null }
const stay = (start: string, end: string, more: Partial<Stay> = {}): Stay => ({ ...newStay(start, end), country: 'ES', bears: 'home', establishment: 'yes', proof: true, tax: 'treaty', certificate: received, ...more })
const months = (from: number, to: number, year = 2026) => Array.from({ length: to - from + 1 }, (_, i) => `${year}-${String(from + i).padStart(2, '0')}`)
const hire = (stays: Stay[], record: Partial<RecordInput> = {}, more = {}) => person(w.db, { record: { salary: 5_000_00, parent: true, abroad: { ...newAbroad(stays), ...more }, ...record }, settings: { yearSettlement: 'always' } })
const inRun = (clientId: number, month: string) => storedRun(w.db, w.db.one<any>('SELECT * FROM payRuns WHERE clientId = ? AND month = ? ORDER BY no DESC', [clientId, month])!)

describe('Entsendung mit steuerfreiem Lohn', () => {
  test('Monate nach ihren Tagen, im Dezember alle nach den Tagen des Jahres (BMF 08.10.2024, Rn. 6, 17)', async () => {
    const p = hire([stay('2026-02-02', '2026-03-31')])
    const jan = p.lock('2026-01').slip
    expect(jan).toMatchObject({ taxable: { regular: 5_000_00 }, days: { tax: 30 } })
    expect(jan.abroad).toBeUndefined()
    const feb = p.lock('2026-02').slip
    expect(feb).toMatchObject({ taxable: { regular: 0, once: 0 }, days: { tax: 0, sv: 30 }, tax: { regular: { wage: 0, soli: 0, church: 0 } }, abroad: { treaty: { regular: 5_000_00, once: 0 }, foreign: 0 } })
    // Pay exempt under a treaty stays contributable (§ 14 SGB IV, § 1 SvEV).
    expect(feb.sv.employee).toBe(jan.sv.employee)
    expect(feb.net).toBe(5_000_00 - jan.sv.employee)
    for (const m of months(3, 5)) p.lock(m)
    // One-time pay is split by the expected days of the year, less thirty days of leave: 252 without the holidays of Baden-Württemberg.
    const june = p.lock('2026-06', [{ nr: '2010', amount: 1_000_00 }]).slip
    expect(june.taxable).toMatchObject({ regular: 5_000_00, once: 1_000_00 - june.abroad!.treaty.once })
    expect(june.abroad).toMatchObject({ treaty: { once: Math.round((1_000_00 * 42) / (252 - 30)) } })
    expect(june.days.tax).toBe(30)
    for (const m of months(7, 12)) p.lock(m)

    const last = inRun(p.client.id, '2026-12')
    expect(last.map((r) => r.month)).toEqual(months(1, 12))
    const [first, december] = [last[0]!.slip, last[11]!.slip]
    // Nobody took leave: 42 of 252 working days, tax days 30 × 210 / 252 = 25.
    expect(first).toMatchObject({ taxable: { regular: 4_166_67 }, abroad: { treaty: { regular: 833_33 }, days: { abroad: 42, total: 252, basis: 'final' } }, days: { tax: 25 } })
    expect(december.taxable.regular).toBe(4_166_67)
    expect(first.tax.regular.wage % 25).toBe(0)
    expect(december.tax.settled).toEqual({ wage: 0, soli: 0, church: 0 })

    const { certificates: [c] } = await w.call('payroll.year', { clientId: p.client.id, year: 2026 })
    expect(c.lines['3'] + c.lines['16a']).toBe(61_000_00)
    expect(c.lines['16a']).toBe(12 * 833_33 + 166_67)
    // Only the share of the contributions that belongs to taxed pay (BMF on the certificate, lines 22 to 27).
    const own = last.reduce((n, r) => n + r.slip.sv.lines.filter((l) => l.branch === 'rv').reduce((x, l) => x + l.arbeitnehmer, 0), 0)
    expect(c.lines['23a']).toBe(Math.round((own * c.lines['3']) / 61_000_00))
    for (const path of [`draft?month=2026-12&employee=${p.employeeId}`, 'account?year=2026', 'slips?month=2026-12']) expect((await w.fetch(`payroll/${p.client.id}/${path}`)).status).toBeLessThan(500)
  })

  test('die Bescheinigung kommt später: ihre Monate werden nachgerechnet, frühere nicht', () => {
    const open = { ...received, received: false }
    const p = hire([stay('2026-02-02', '2026-03-31', { certificate: open })])
    p.lock('2026-01')
    const feb = p.lock('2026-02').slip
    expect(feb.taxable.regular).toBe(5_000_00)
    expect(feb.warnings.join()).toContain('Freistellungsbescheinigung')
    p.lock('2026-03')
    changeEmployee(w.db, p.client.id, p.employeeId, { salary: 5_100_00, abroad: newAbroad([stay('2026-02-02', '2026-03-31')]) }, { validFrom: '2026-04-01' })
    // The stays hold for the whole history, the pay from April on.
    expect(employee(w.db, p.client.id, p.employeeId, '2026-02-10')).toMatchObject({ salary: 5_000_00, abroad: { stays: [{ certificate: { received: true } }] } })
    p.lock('2026-04')
    expect(inRun(p.client.id, '2026-04').map((r) => [r.month, r.slip.taxable.regular])).toEqual([['2026-02', 0], ['2026-03', 0], ['2026-04', 5_100_00]])
    expect(changes(w.db, p.employeeId)).toHaveLength(2)
    expect(() => removeChange(w.db, p.client.id, p.employeeId, 0)).toThrow()
  })

  test('Austritt im Jahr: die letzte Abrechnung prüft alle Monate (Rn. 17)', () => {
    const p = hire([stay('2026-02-02', '2026-03-31')], { end: '2026-04-30' })
    for (const m of months(1, 4)) p.lock(m)
    const last = inRun(p.client.id, '2026-04')
    expect(last.map((r) => r.month)).toEqual(months(1, 4))
    // 21, 20, 22 and 20 weekdays less the holidays in January (Baden-Württemberg has two).
    expect(last[0]!.slip.abroad!.days).toEqual({ abroad: 42, total: 82, basis: 'final' })
  })

  test('nach dem Jahresende bleibt die Steuer des Vorjahres, wie sie war (§ 41c Abs. 3 EStG)', () => {
    const p = hire([])
    for (const m of months(11, 12)) p.lock(m)
    changeEmployee(w.db, p.client.id, p.employeeId, { abroad: newAbroad([stay('2026-11-02', '2026-11-30')]) }, { validFrom: '2027-01-01' })
    expect(computeRun(w.db, p.client, '2027-01', false).map((r) => [r.month, r.slip.taxable])).toEqual([['2027-01', { regular: 5_000_00, once: 0, free: 0 }]])
  })
})

describe('Sozialversicherung im Ausland', () => {
  test('keine Beiträge, Abmeldung mit Grund 30 und Anmeldung zur Rückkehr', async () => {
    const p = hire([stay('2026-03-16', '2026-05-31', { sv: 'foreign', tax: 'home', proof: false })])
    const clientId = p.client.id
    const [jan, , march, april, , june] = months(1, 6).map((m) => p.lock(m).slip)
    // Ten of 22 working days until the 13th, fifteen days of insurance.
    expect(march).toMatchObject({ days: { sv: 15 }, sv: { regular: 2_272_73 }, taxable: { regular: 5_000_00 } })
    expect(april).toMatchObject({ days: { sv: 0 }, sv: { employee: 0, employer: 0, levies: 0, lines: [] }, taxable: { regular: 5_000_00 }, abroad: { foreign: 1 } })
    expect(june!.sv.employee).toBe(jan!.sv.employee)
    // Without contributions to a German insurer there is no allowance for them (BMF 14.08.2025, Rn. 14), the pension part stays (Rn. 13).
    expect(april!.tax.regular.wage).toBeGreaterThan(jan!.tax.regular.wage)
    const notices = (await w.call('payroll.notices', { clientId })).filter((n: any) => ['10', '30'].includes(n.reason))
    expect(notices.map((n: any) => [n.reason, n.start]).sort()).toEqual([['10', '2026-06-01'], ['30', '2026-01-01']])
    const off = Object.fromEntries(notices.find((n: any) => n.reason === '30').fields)
    expect(off).toMatchObject({ Zeitraum: '01.01.2026 bis 15.03.2026', 'Beitragspflichtiges Bruttoentgelt': '12273 EUR' })
    const { list } = await w.call('payroll.statements', { clientId, month: '2026-04' })
    expect(list.filter((s: any) => s.total !== 0)).toEqual([])
  })
})
