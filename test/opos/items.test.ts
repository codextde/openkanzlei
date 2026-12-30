import { expect, test } from 'bun:test'
import { docKey, references } from '../../src/core/opos/match.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { commitBatch, deleteEntry, getEntry, post, reverseEntry, savePartner, updateEntry } from '../../src/server/modules/ledger/service.ts'
import { rebuild } from '../../src/server/modules/opos/engine.ts'
import { openItems } from '../../src/server/modules/opos/service.ts'
import type { Client } from '../../src/server/module.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const invoice = (doc1: string, amount: number, date = '2026-03-02', account = '10001'): EntryInput => ({ date, amount, side: 'S', account, contra: '8400', doc1 })
const payment = (doc1: string | null, amount: number, date = '2026-03-20', more: Partial<EntryInput> = {}): EntryInput => ({ date, amount, side: 'S', account: '1200', contra: '10001', doc1, ...more })
const book = (c: Client, ...entries: EntryInput[]) => post(db, c.id, entries)
const open = (c: Client, asOf = '2026-12-31', account?: string) => openItems(db, c.id, { asOf, account }).map((i) => [i.doc1, i.open])

test('numbers are read the way people write them', () => {
  expect(docKey('RE-2026/012')).toBe('2026012')
  expect(docKey('re 2026-012')).toBe('2026012')
  expect(docKey('000815')).toBe('815')
  expect(docKey('Rent-A')).toBe('RENTA')
  expect(docKey(' ')).toBeNull()
  expect([...references('RE 2026-012, 2026-015 und 2026-020')]).toEqual(expect.arrayContaining(['2026012', '2026015', '2026020']))
  expect([...references('Rechnung 7 und 12 vom 05.03.')]).toEqual(['7', '12', '503'])
  expect([...references('3 Stühle')]).toEqual([])
  expect([...references('Rg. 2026-012/015')]).toEqual(expect.arrayContaining(['2026012', '2026015']))
})

test('an invoice opens an item, a payment with its number settles it, also when written differently', () => {
  const c = testClient(db)
  book(c, invoice('RE-2026-012', 11900), invoice('RE-2026-013', 5000), payment('2026012', 11900))
  expect(open(c)).toEqual([['RE-2026-013', 5000]])
  expect(open(c, '2026-03-19')).toEqual([['RE-2026-012', 11900], ['RE-2026-013', 5000]])
  expect(open(c, '2026-03-01')).toEqual([])
})

test('partial payments leave the rest, overpayments and payments on account stay as negative items', () => {
  const c = testClient(db)
  book(c, invoice('1001', 10000), payment('1001', 4000), payment('1001', 3000, '2026-04-20'))
  expect(openItems(db, c.id, { asOf: '2026-12-31' })[0]).toMatchObject({ amount: 10000, paid: 7000, open: 3000 })
  book(c, payment('1001', 5000, '2026-05-02'))
  expect(open(c)).toEqual([['1001', -2000]])
  const d = testClient(db)
  book(d, payment(null, 7777, '2026-02-01', { text: 'Akonto' }), invoice('7', 5000))
  expect(open(d)).toEqual([[null, -7777], ['7', 5000]])
})

test('one payment settles several invoices named in its text', () => {
  const c = testClient(db)
  book(c, invoice('2026-101', 10000), invoice('2026-102', 20000), invoice('2026-103', 30000), payment(null, 40000, '2026-03-20', { text: 'RE 2026-101, 2026-103 Danke' }))
  expect(open(c)).toEqual([['2026-102', 20000]])
})

test('a payment that comes before the invoice waits for it', () => {
  const c = testClient(db)
  book(c, payment('500', 11900, '2026-01-10'), invoice('500', 11900, '2026-02-10'))
  expect(open(c)).toEqual([])
  expect(open(c, '2026-01-31')).toEqual([['500', -11900]])
})

test('without a number only an amount that fits exactly one invoice is matched', () => {
  const c = testClient(db)
  book(c, invoice('1', 10000), invoice('2', 10000), invoice('3', 12000), payment(null, 12000), payment(null, 10000))
  expect(open(c)).toEqual([['1', 10000], ['2', 10000], [null, -10000]])
})

test('credit notes and cash discount', () => {
  const c = testClient(db)
  book(c, invoice('77', 11900), { date: '2026-03-05', amount: 1900, side: 'H', account: '10001', contra: '8400', doc1: 'GS-5', text: 'Gutschrift zu Rechnung 77' }, payment('77', 9800, '2026-03-10', { discount: 200, taxKey: '3' }))
  expect(open(c)).toEqual([])
})

test('suppliers are positive when we owe them', () => {
  const c = testClient(db)
  savePartner(db, c, { kind: 'supplier', account: '70001', name: 'Lieferant', termDays: 30, discountDays: 10, discountPercent: 2 })
  book(c, { date: '2026-03-02', amount: 10000, side: 'H', account: '70001', contra: '3400', doc1: 'F1' })
  expect(openItems(db, c.id, { kind: 'supplier', asOf: '2026-03-12' })[0]).toMatchObject({ amount: 10000, open: 10000, dueDate: '2026-04-01', discountUntil: '2026-03-12', discount: 200 })
  expect(openItems(db, c.id, { asOf: '2026-03-13' })[0]!.discount).toBe(0)
  expect(openItems(db, c.id, { kind: 'customer', asOf: '2026-03-13' })).toEqual([])
  book(c, { date: '2026-03-12', amount: 9800, side: 'H', account: '1200', contra: '70001', doc1: 'F1', discount: 200, taxKey: '9' })
  expect(open(c)).toEqual([])
})

test('changing or deleting an entry undoes what it settled', () => {
  const c = testClient(db)
  const [, pay] = book(c, invoice('9', 11900), payment('9', 11900))
  updateEntry(db, c.id, pay!, payment('9', 10000))
  expect(open(c)).toEqual([['9', 1900]])
  updateEntry(db, c.id, pay!, payment('9', 11900, '2026-03-20', { contra: '10002' }))
  expect(open(c)).toEqual([['9', 11900], ['9', -11900]])
  deleteEntry(db, c.id, pay!)
  expect(open(c)).toEqual([['9', 11900]])
})

test('a cancellation closes with its original and opens again what that had settled, from its day on', () => {
  const c = testClient(db)
  const [inv, pay] = book(c, invoice('9', 11900), payment('9', 11900))
  const undo = reverseEntry(db, c.id, pay!, { date: '2026-05-04' })
  expect(open(c)).toEqual([['9', 11900]])
  expect(open(c, '2026-05-03')).toEqual([])
  deleteEntry(db, c.id, undo)
  expect(open(c)).toEqual([])
  reverseEntry(db, c.id, inv!, { date: '2026-06-01' })
  expect(open(c)).toEqual([['9', -11900]])
})

test('a returned direct debit opens the invoice again', () => {
  const c = testClient(db)
  book(c, invoice('9', 11900), payment('9', 11900), { date: '2026-04-02', amount: 11900, side: 'S', account: '10001', contra: '1200', doc1: '9', text: 'Rücklastschrift' })
  expect(openItems(db, c.id, { asOf: '2026-04-02' })).toMatchObject([{ doc1: '9', open: 11900, date: '2026-03-02' }])
  book(c, payment('9', 11900, '2026-04-20'))
  expect(open(c)).toEqual([])
})

test('opening balances count in the first year only', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  const opening = (date: string, amount: number, doc1?: string, account = '10001'): EntryInput => ({ date, amount, side: 'S', account, contra: '9008', phase: 'open', doc1, dueDate: doc1 && '2024-12-20' })
  post(db, c.id, [opening('2025-01-01', 5000, '24-1'), opening('2025-01-01', 7000, '24-2')], { origin: 'opening' })
  book(c, payment('24-1', 5000, '2025-02-01'), invoice('25-1', 9000, '2025-11-01'))
  post(db, c.id, [opening('2026-01-01', 16000)], { origin: 'opening' })
  expect(open(c)).toEqual([['24-2', 7000], ['25-1', 9000]])
  book(c, payment('25-1', 9000, '2026-01-15'))
  expect(open(c)).toEqual([['24-2', 7000]])
  // Starts with 2026, the year before arrives later.
  const d = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, d.id, '2026-01-01')
  post(db, d.id, [opening('2026-01-01', 9000, '25-1')], { origin: 'opening' })
  book(d, payment('25-1', 9000, '2026-01-15'))
  expect(open(d)).toEqual([])
  const [old] = book(d, invoice('25-1', 9000, '2025-11-01'))
  expect(open(d, '2025-12-31')).toEqual([['25-1', 9000]])
  expect(open(d)).toEqual([])
  deleteEntry(db, d.id, old!)
  expect(open(d)).toEqual([])
  expect(open(d, '2026-01-02')).toEqual([['25-1', 9000]])
})

test('locked entries keep their items, rebuilding finds the same state', () => {
  const c = testClient(db)
  const [id] = book(c, invoice('1', 11900), payment('1', 5000), invoice('2', 300, '2026-04-01'))
  commitBatch(db, c.id, getEntry(db, c.id, id!).batchId)
  const before = open(c)
  db.run('DELETE FROM opItems WHERE clientId = ?', [c.id])
  expect(open(c)).toEqual([])
  expect(rebuild(db, c)).toEqual({ added: 3, matched: 0 })
  expect(open(c)).toEqual(before)
  expect(rebuild(db, c)).toEqual({ added: 0, matched: 0 })
})
