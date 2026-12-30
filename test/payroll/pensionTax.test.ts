/** Wage tax on pensions against the calculator of the Federal Ministry of Finance (bmf-steuerrechner.de, 2026Version1, read on 29.12.2026), and whole months from the record to the posting. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPension, type PensionPart } from '../../src/core/payroll/pensionKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { type PensionForTax, wageTax, type WageTaxInput, yearlyTax } from '../../src/core/payroll/tax.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const employee: WageTaxInput['employee'] = { taxClass: 1, factor: null, childAllowance: 0, church: null, spouseChurch: null, allowance: 0, addition: 0, birthDate: null }
const insurance: WageTaxInput['insurance'] = { pension: false, unemployment: false, health: 'statutory', supplement: 2.99, childless: false, discounts: 0, premium: 0, subsidy: 0 }
const pension = (p: Partial<PensionForTax>): PensionForTax => ({ regular: 0, once: 0, single: 0, yearly: 0, months: 1, year: 2026, firstMonth: 0, extras: 0, ...p })

describe('wage tax, values of the BMF calculator', () => {
  const input = { year: 2026, days: null, regular: 0, once: 0, yearly: 0, employee, state: 'BW', insurance }
  test('2,500 a month, start in 2026', () => {
    expect(wageTax({ ...input, regular: 2_500_00, pension: pension({ regular: 2_500_00, firstMonth: 2_500_00 }) }).regular.wage).toBe(249_16)
  })
  test('2,500 a month, start in 2015 with 2,400 and 500 extra pay, Altersentlastungsbetrag of 2015', () => {
    const old = { ...employee, birthDate: '1950-06-01' }
    expect(wageTax({ ...input, employee: old, regular: 2_500_00, pension: pension({ regular: 2_500_00, year: 2015, firstMonth: 2_400_00, extras: 500_00 }) }).regular.wage).toBe(225_08)
  })
  test('lump sum of 30,000 on top of 10,000 in the year', () => {
    const tax = wageTax({ ...input, once: 30_000_00, yearly: 10_000_00, insurance: { ...insurance, childless: true }, pension: pension({ once: 30_000_00, single: 30_000_00, yearly: 10_000_00, firstMonth: 1_000_00 }) })
    expect(tax.once.wage).toBe(5_448_00)
  })
  test('yearly settlement: 25,000 in ten months', () => {
    expect(yearlyTax({ year: 2026, employee, state: 'BW', insurance, yearlyWage: 25_000_00, pension: pension({ yearly: 25_000_00, months: 10, firstMonth: 2_500_00 }) }).wage).toBe(1_882_00)
  })
})

describe('a month of a pensioner', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  const recipient = (part: Partial<PensionPart>, record: Partial<RecordInput> = {}, chart?: 'skr04') => {
    const start = part.start ?? '2024-05-01'
    const given = { ref: 'BR-1', amount: 1_000_00, firstMonth: 1_000_00, ...part }
    return person(w.db, { chart, record: { kind: 'companyPension', personGroup: '', contributionGroup: '0000', birthDate: '1958-04-02', parent: true, salary: 0, start, pension: { ...newPension(start), list: [{ ...newPension(start).list[0]!, ...given }] }, ...record } })
  }
  const balance = (clientId: number, account: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [clientId, account])!

  test('paid without working days, contributions borne alone, posted as pension cost and not as wages', () => {
    for (const [chart, cost, wages] of [[undefined, '4165', '4120'], ['skr04', '6140', '6020']] as const) {
      const { client, lock } = recipient({}, {}, chart)
      const { slip } = lock('2026-07')
      expect(slip.gross).toBe(1_000_00)
      expect(slip.days.workdays).toBe(0)
      // 14.6 % and 2.99 % from 802.25, 3.6 % from 1,000.00.
      expect(slip.sv).toMatchObject({ employee: 117_13 + 23_99 + 36_00, employer: 0, levies: 0 })
      expect(slip.cost).toBe(1_000_00)
      expect(slip.payout).toBe(1_000_00 - 177_12)
      expect(slip.warnings).toEqual([])
      expect(balance(client.id, cost)).toBe(1_000_00)
      expect(balance(client.id, wages)).toBe(0)
    }
  })
  test('certificate: lines 8 and 29 to 32, contributions in 25 and 26 (BMF letter on the certificate 2026)', () => {
    const { lock } = recipient({ start: '2024-05-01', amount: 1_020_00, firstMonth: 1_000_00, extras: 300_00 })
    const slips = [lock('2026-07').slip, lock('2026-08', [{ nr: '1620', amount: 300_00 }]).slip, lock('2026-09', [{ nr: '1630', amount: 2_000_00 }]).slip]
    const c = certificate(slips)
    expect(c.lines['3']).toBe(3 * 1_020_00 + 2_300_00)
    expect(c.pensions).toEqual([{ year: 2024, amount: 3 * 1_020_00 + 2_300_00, base: 12_300_00, months: '07 - 09', single: 2_000_00 }])
    expect(c.lines['25']).toBe(slips.reduce((n, s) => n + s.sv.lines.filter((l) => l.branch !== 'pv').reduce((m, l) => m + l.arbeitnehmer, 0), 0))
    expect(c.lines['22a']).toBeUndefined()
  })
  test('pensions with different first years stand apart, those of the same year together', () => {
    const start = '2020-01-01'
    const part = (ref: string, taxYear: number, amount: number): PensionPart => ({ ...newPension(start).list[0]!, ref, taxYear, amount, firstMonth: amount })
    const { lock } = recipient({}, { start, pension: { cover: 'private', list: [part('A', 2020, 500_00), part('B', 2014, 200_00), part('C', 2020, 100_00)] } })
    const { slip } = lock('2026-07')
    expect(slip.sv.lines).toEqual([])
    expect(certificate([slip]).pensions).toEqual([
      { year: 2014, amount: 200_00, base: 2_400_00, months: '07 - 07', single: 0 },
      { year: 2020, amount: 600_00, base: 7_200_00, months: '07 - 07', single: 0 },
    ])
  })
})
