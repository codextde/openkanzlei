import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { eur } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const cents = (n: number) => Math.round(n * 100)
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: cents(amount), side: 'S', account, contra, ...extra })
const line = (e: ReturnType<typeof eur>, kz: string) => (e.lines.find((l) => l.kz === kz)?.amount ?? 0) / 100
const sole = { legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist', fiscalYearStart: '2025-01-01' } as const
const two = () => {
  const c = testClient(db, sole)
  addFiscalYear(db, c.id, '2026-01-01')
  return c
}
const year = (id: number, day: string) => eur(db, id, fiscalYearAt(db, id, day)!)

test('§ 4 Abs. 3 EStG: VAT received is income, input tax and VAT payments are expenses', () => {
  const c = two()
  post(db, c.id, [
    at('2026-02-01', '1200', '8400', 11_900),
    at('2026-02-02', '3400', '1200', 2_380),
    at('2026-02-03', '4210', '1200', 1_190, { taxKey: '9' }),
    at('2026-04-10', '1780', '1200', 1_330),
    at('2026-05-10', '1200', '1780', 100),
    at('2026-03-01', '0410', '1200', 1_190, { taxKey: '9' }),
    at('2026-12-31', '4830', '0410', 200),
    at('2026-06-01', '1800', '1200', 3_000),
    at('2026-06-02', '1200', '0650', 5_000),
    at('2026-06-03', '2120', '1200', 50),
  ])
  const e = year(c.id, '2026-06-01')
  expect([line(e, '112'), line(e, '140'), line(e, '141')]).toEqual([10_000, 1_900, 100])
  expect([line(e, '100'), line(e, '150'), line(e, '185'), line(e, '186'), line(e, '130'), line(e, '234')]).toEqual([2_000, 1_000, 760, 1_330, 200, 50])
  expect(line(e, '122')).toBe(3_000)
  // The machine and the loan are no expense and no income.
  expect(e.income).toBe(cents(12_000))
  expect(e.expenses).toBe(cents(5_340))
  expect(e.profit).toBe(cents(6_660))
  expect(e.lines.find((l) => l.kz === '100')?.line).toBe(29)
})

test('§ 4 Abs. 5 Nr. 2 EStG: 30 % of entertainment is not deductible, booked or not', () => {
  const c = two()
  post(db, c.id, [at('2026-02-01', '4650', '1200', 119, { taxKey: '9' })])
  const automatic = year(c.id, '2026-06-01')
  expect([line(automatic, '175'), line(automatic, '165'), line(automatic, '185')]).toEqual([70, 30, 19])
  expect(automatic.expenses).toBe(cents(89))
  expect(automatic.notDeductible).toBe(cents(30))
  post(db, c.id, [at('2026-12-31', '4654', '4650', 30)])
  const booked = year(c.id, '2026-06-01')
  expect([line(booked, '175'), line(booked, '165')]).toEqual([70, 30])
})

test('closing the VAT accounts at year end changes nothing', () => {
  const c = two()
  post(db, c.id, [at('2026-02-01', '1200', '8400', 1_190)])
  const before = year(c.id, '2026-06-01').profit
  post(db, c.id, [at('2026-12-31', '1776', '1789', 190)])
  expect(year(c.id, '2026-06-01').profit).toBe(before)
})

test('§ 11 EStG: an unpaid invoice counts in the year of payment', () => {
  const c = testClient(db, { ...sole, vatMethod: 'soll' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [
    at('2025-11-20', '10001', '8400', 1_190, { doc1: 'R1' }),
    at('2025-12-05', '10001', '8400', 2_380, { doc1: 'R2' }),
    at('2025-12-20', '1200', '10001', 1_190, { doc1: 'R1' }),
    at('2025-12-28', '3400', '70001', 595, { doc1: 'E1' }),
    at('2026-01-20', '1200', '10001', 1_190, { doc1: 'R2' }),
    at('2026-01-25', '70001', '1200', 595, { doc1: 'E1' }),
  ])
  const old = year(c.id, '2025-06-01')
  expect([line(old, '112'), line(old, '140'), line(old, '100'), line(old, '185')]).toEqual([1_000, 190, 0, 0])
  expect(old.unpaid.count).toBe(2)
  const now = year(c.id, '2026-06-01')
  // Half of R2 was paid in 2026.
  expect([line(now, '112'), line(now, '140'), line(now, '100'), line(now, '185')]).toEqual([1_000, 190, 500, 95])
  expect(now.paidFromBefore.count).toBe(2)
})

test('§ 19 UStG: a small business has its own line', () => {
  const c = testClient(db, { ...sole, vatMethod: 'none' })
  post(db, c.id, [at('2025-02-01', '1200', '8400', 119)])
  const e = year(c.id, '2025-06-01')
  expect([line(e, '111'), line(e, '112'), e.profit]).toEqual([119, 0, cents(119)])
})

test('§ 11 Abs. 2 Satz 2 EStG: a VAT prepayment of January can be moved to the old year', async () => {
  const c = two()
  const [id] = post(db, c.id, [at('2026-01-08', '1780', '1200', 500)])
  post(db, c.id, [at('2026-01-15', '1780', '1200', 70)])
  const e = year(c.id, '2026-06-01')
  expect(e.tenDays.map((t) => [t.date, t.other.name])).toEqual([['2026-01-08', '2025']])
  expect(line(e, '186')).toBe(570)
  db.insert('reportShifts', { clientId: c.id, entryId: id!, fiscalYearId: fiscalYearAt(db, c.id, '2025-06-01')!.id })
  expect(line(year(c.id, '2026-06-01'), '186')).toBe(70)
  expect(line(year(c.id, '2025-06-01'), '186')).toBe(500)
})
