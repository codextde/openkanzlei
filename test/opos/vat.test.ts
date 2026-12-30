import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, deleteEntry, post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const ist = (overrides = {}) => testClient(db, { vatMethod: 'ist', ...overrides })
const invoice = (doc1: string, amount: number, contra = '8400', date = '2026-03-02'): EntryInput => ({ date, amount, side: 'S', account: '10001', contra, doc1 })
const payment = (doc1: string | null, amount: number, date: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount, side: 'S', account: '1200', contra: '10001', doc1, ...more })
const balance = (id: number, account: string, to = '2026-12-31') => balances(db, id, fiscalYearAt(db, id, '2026-06-01')!, { to }).get(account)?.balance ?? 0
/** What the advance return of a month reads: base and tax per code. */
const due = (id: number, month: string) =>
  db.all("SELECT vatCode AS code, SUM(vatBase) AS base, SUM(CASE WHEN vatRole = 'out' THEN credit - debit ELSE 0 END) AS tax FROM postings WHERE clientId = ? AND substr(date, 1, 7) = ? AND vatCode IS NOT NULL GROUP BY vatCode HAVING base <> 0 OR tax <> 0 ORDER BY vatCode", [id, month])

test('§ 13 Abs. 1 Nr. 1b UStG: the tax becomes due with the payment, in proportion', () => {
  const c = ist()
  post(db, c.id, [invoice('1', 11900)])
  expect(due(c.id, '2026-03')).toEqual([])
  post(db, c.id, [payment('1', 5950, '2026-04-10')])
  expect(due(c.id, '2026-04')).toEqual([{ code: 'UST19', base: 5000, tax: 950 }])
  expect(balance(c.id, '1766')).toBe(-950)
  post(db, c.id, [payment('1', 5950, '2026-05-10')])
  expect(due(c.id, '2026-05')).toEqual([{ code: 'UST19', base: 5000, tax: 950 }])
  expect(balance(c.id, '1766')).toBe(0)
  expect(balance(c.id, '1776')).toBe(-1900)
})

test('the last payment takes the rounding, no cent stays pending', () => {
  const c = ist()
  post(db, c.id, [invoice('1', 10000), payment('1', 3333, '2026-04-01'), payment('1', 3333, '2026-04-02'), payment('1', 3334, '2026-04-03')])
  expect(balance(c.id, '1766')).toBe(0)
  expect(due(c.id, '2026-04')).toEqual([{ code: 'UST19', base: 8403, tax: 1597 }])
})

test('two rates and one payment', () => {
  const d = ist({ chart: 'skr04' })
  post(db, d.id, [{ ...invoice('101', 11900), contra: '4400' }, { ...invoice('102', 10700), contra: '4300' }, { ...payment(null, 22600, '2026-04-01', { text: 'Rechnung 101 und 102' }), account: '1800' }])
  expect(due(d.id, '2026-04')).toEqual([{ code: 'UST19', base: 10000, tax: 1900 }, { code: 'UST7', base: 10000, tax: 700 }])
  expect(balance(d.id, '3816')).toBe(0)
  expect(balance(d.id, '3811')).toBe(0)
})

test('§ 17 UStG: discount and credit note lower the tax that becomes due', () => {
  const c = ist()
  post(db, c.id, [invoice('1', 11900), payment('1', 11662, '2026-04-10', { discount: 238, taxKey: '3' })])
  expect(due(c.id, '2026-04')).toEqual([{ code: 'UST19', base: 9800, tax: 1862 }])
  expect(balance(c.id, '1766')).toBe(0)
  post(db, c.id, [invoice('2', 11900), { date: '2026-05-01', amount: 2380, side: 'H', account: '10001', contra: '8400', doc1: '2' }, payment('2', 9520, '2026-05-10')])
  expect(due(c.id, '2026-05')).toEqual([{ code: 'UST19', base: 8000, tax: 1520 }])
  expect(balance(c.id, '1766')).toBe(0)
})

test('money received before the invoice counts on the day it came', () => {
  const c = ist()
  post(db, c.id, [payment('1', 11900, '2026-02-10'), invoice('1', 11900)])
  expect(due(c.id, '2026-02')).toEqual([{ code: 'UST19', base: 10000, tax: 1900 }])
  expect(due(c.id, '2026-03')).toEqual([])
})

test('deleting the payment takes the tax back; when the month is locked it is corrected with a counter entry', () => {
  const c = ist()
  const [, pay] = post(db, c.id, [invoice('1', 11900), payment('1', 11900, '2026-04-10')])
  deleteEntry(db, c.id, pay!)
  expect(due(c.id, '2026-04')).toEqual([])
  expect(balance(c.id, '1766')).toBe(-1900)
  const [again] = post(db, c.id, [payment('1', 11900, '2026-04-10')])
  commitBatch(db, c.id, db.value<number>("SELECT id FROM batches WHERE clientId = ? AND origin = 'vat'", [c.id])!)
  deleteEntry(db, c.id, again!)
  expect(due(c.id, '2026-04')).toEqual([])
  expect(balance(c.id, '1776')).toBe(0)
})

test('a payment cancelled later corrects the later month', () => {
  const c = ist()
  const [, pay] = post(db, c.id, [invoice('1', 11900), payment('1', 11900, '2026-04-10')])
  const undo = reverseEntry(db, c.id, pay!, { date: '2026-06-03' })
  expect(due(c.id, '2026-04')).toEqual([{ code: 'UST19', base: 10000, tax: 1900 }])
  expect(due(c.id, '2026-06')).toEqual([{ code: 'UST19', base: -10000, tax: -1900 }])
  expect(balance(c.id, '1766')).toBe(-1900)
  deleteEntry(db, c.id, undo)
  expect(due(c.id, '2026-06')).toEqual([])
  expect(balance(c.id, '1766')).toBe(0)
})

test('the transfer cannot be deleted on its own', () => {
  const c = ist()
  post(db, c.id, [invoice('1', 11900), payment('1', 11900, '2026-04-10')])
  const id = db.value<number>("SELECT id FROM entries WHERE clientId = ? AND origin LIKE 'opos:vat:%'", [c.id])!
  expect(() => deleteEntry(db, c.id, id)).toThrow('Offene Posten')
  expect(() => reverseEntry(db, c.id, id)).toThrow('Offene Posten')
})

test('card payments in transit: the tax is due when the money arrives, oldest first', () => {
  const c = ist()
  post(db, c.id, [{ date: '2026-03-30', amount: 11900, side: 'S', account: '1360', contra: '8400' }, { date: '2026-04-02', amount: 11800, side: 'S', account: '1200', contra: '1360' }, { date: '2026-04-02', amount: 100, side: 'S', account: '4970', contra: '1360' }])
  expect(due(c.id, '2026-03')).toEqual([])
  expect(due(c.id, '2026-04')).toEqual([{ code: 'UST19', base: 10000, tax: 1900 }])
})
