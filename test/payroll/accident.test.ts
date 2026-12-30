import { describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { accidentProofs } from '../../src/server/modules/payroll/accidentProof.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, createEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { accidentCap, type PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const months = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `2026-${String(from + i).padStart(2, '0')}`)
const bg: PayrollSettings['bg'] = { name: 'BG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 1 }, { nr: '200', name: 'Montage', rate: 5 }], caps: [{ year: 2020, amount: 90_000_00 }] }
async function make(record: Partial<RecordInput> = {}) {
  const w = await world()
  const p = person(w.db, { record: { hazardClass: '100', ...record }, settings: { since: '2026-01', bg } })
  addFiscalYear(w.db, p.client.id, '2027-01-01')
  const yearly = () => {
    refreshNotices(w.db, p.client)
    return listNotices(w.db, p.client).filter((n) => n.reason === '92').map((n) => {
      const d = JSON.parse(w.db.value<string>('SELECT data FROM payNotices WHERE id = ?', [n.id])!)
      return { who: n.employeeId, pay: d.pay, insurer: d.insurer, classes: d.accident.map((a: { nr: string; pay: number }) => [a.nr, a.pay]) }
    })
  }
  const proof = () => accidentProofs(w.db, p.client, 2026)[0]!
  return { w, db: w.db, p, yearly, proof, rows: () => proof().rows.map((r) => [r.nr, r.people, r.pay / 100]) }
}

describe('pay for the accident insurance (§ 153 SGB VII, § 14 SGB IV)', () => {
  test('short-term workers count with what they really earn', async () => {
    const { p, yearly, rows, proof } = await make({ kind: 'shortterm', taxMode: 'flat25', personGroup: '110', contributionGroup: '0000', start: '2026-06-01', end: '2026-07-31', salary: 2_000_00 })
    p.lock('2026-06')
    p.lock('2026-07')
    expect(yearly()).toEqual([{ who: p.employeeId, pay: 4_000, insurer: '98000006', classes: [['100', 4_000]] }])
    expect(rows()).toEqual([['100', 1, 4_000], ['200', 0, 0]])
    expect(proof().others).toEqual([])
  })
  test('tax-free supplements for night work count, although no contributions are due (§ 1 Abs. 2 SvEV)', async () => {
    const { p, yearly } = await make()
    // 20 hours at 25 percent of 40 euros: 200 free of tax, of these 125 free of contributions (up to 25 euros an hour).
    const s = p.lock('2026-01', [{ nr: '1200', quantity: 20, rate: 40_00 }]).slip
    expect(s.gross - s.sv.regular).toBe(125_00)
    months(2, 12).forEach((m) => p.lock(m))
    expect(yearly()[0]!.pay).toBe(48_200)
  })
  test('the yearly limit comes from the list of the DGUV, what somebody enters counts for the carriers it does not name', () => {
    expect([accidentCap({ bg }, 2026, '52742028'), accidentCap({ bg }, 2026, '15250094'), accidentCap({ bg }, 2026, '99999999')]).toEqual([99_000_00, 120_000_00, 90_000_00])
    expect(accidentCap({ bg: { ...bg, caps: [] } }, 2026, '99999999')).toBeNull()
  })
  test('the mark of a wage type wins over the law', async () => {
    const { w, p, yearly } = await make()
    const type = (await w.call('payroll.wageTypes', { clientId: p.client.id })).find((t: { nr: string }) => t.nr === '2030')
    await w.call('payroll.saveWageType', { clientId: p.client.id, nr: type.nr, name: type.name, kind: type.kind, tax: type.tax, sv: type.sv, mindestlohn: type.mindestlohn, pfaendbar: type.pfaendbar, lstb: type.lstb, account: type.account, unit: type.unit, percent: type.percent, rate: type.rate, accident: false })
    months(1, 12).forEach((m) => p.lock(m, m === '2026-05' ? [{ nr: '2030', amount: 1_000_00 }] : []))
    expect(yearly()[0]!.pay).toBe(48_000)
  })
  test('released from work for good: no accident insurance for these days', async () => {
    const { db, p, yearly } = await make({ end: '2026-06-30' })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'released', start: '2026-05-01', end: '2026-06-30' })
    months(1, 6).forEach((m) => p.lock(m))
    expect(yearly()[0]!.pay).toBe(16_000)
  })
})

describe('Gefahrtarifstellen', () => {
  test('a new one splits the year at its day, in the report and in the Lohnnachweis', async () => {
    const { db, p, yearly, rows } = await make()
    changeEmployee(db, p.client.id, p.employeeId, { hazardClass: '200' }, { validFrom: '2026-07-01' })
    months(1, 12).forEach((m) => p.lock(m))
    expect(yearly()[0]!.classes).toEqual([['100', 24_000], ['200', 24_000]])
    expect(rows()).toEqual([['100', 1, 24_000], ['200', 1, 24_000]])
  })
  test('two at the same time share the pay; the yearly limit holds once', async () => {
    const { p, yearly, rows, proof } = await make({ salary: 10_000_00, hazardShares: [{ nr: '200', percent: 40 }] })
    months(1, 12).forEach((m) => p.lock(m))
    // 90,000 of 120,000 count: 60 and 40 percent.
    expect(yearly()[0]).toMatchObject({ pay: 90_000, classes: [['100', 54_000], ['200', 36_000]] })
    expect(rows()).toEqual([['100', 1, 54_000], ['200', 1, 36_000]])
    expect(proof().people).toHaveLength(1)
  })
})

test('hired again in the same year: one report and one person (§ 28a Abs. 2a SGB IV)', async () => {
  const { db, p, yearly, rows } = await make({ end: '2026-03-31', svNumber: '15070685C108' })
  const second = createEmployee(db, p.client.id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2026-08-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', svNumber: '15070685C108', hazardClass: '200' })
  createEmployee(db, p.client.id, { firstName: 'Toni', lastName: 'Anders', birthDate: '1990-01-01', start: '2026-01-01', salary: 0, contributionGroup: '0000', personGroup: '' })
  months(1, 12).forEach((m) => p.lock(m))
  expect(yearly()).toEqual([{ who: second, pay: 32_000, insurer: '67450665', classes: [['100', 12_000], ['200', 20_000]] }])
  expect(rows()).toEqual([['100', 1, 12_000], ['200', 1, 20_000]])
})

test('the report goes to the insurer of the day it is sent (GemRS 1.2.3)', async () => {
  const { db, p, yearly } = await make()
  months(1, 12).forEach((m) => p.lock(m))
  expect(yearly()[0]!.insurer).toBe('67450665')
  changeEmployee(db, p.client.id, p.employeeId, { insurer: '15027365' }, { validFrom: '2026-12-30' })
  expect(yearly()[0]!.insurer).toBe('15027365')
})
