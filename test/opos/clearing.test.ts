import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import type { Client } from '../../src/server/module.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { reconcile } from '../../src/server/modules/opos/accounts.ts'
import { addOpening, clear, net, nettingPairs, unclear } from '../../src/server/modules/opos/clearing.ts'
import { items } from '../../src/server/modules/opos/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
const end = '2026-12-31'
const invoice = (doc1: string, amount: number, more: Partial<EntryInput> = {}): EntryInput => ({ date: '2026-03-02', amount, side: 'S', account: '10001', contra: '8400', doc1, ...more })
const payment = (doc1: string | null, amount: number, more: Partial<EntryInput> = {}): EntryInput => ({ date: '2026-03-20', amount, side: 'S', account: '1200', contra: '10001', doc1, ...more })
const balance = (c: Client, account: string) => balances(db, c.id, fiscalYearAt(db, c.id, end)!).get(account)?.balance ?? 0
const all = (c: Client, account = '10001') => items(db, c.id, { account, asOf: end })
const agrees = (c: Client) => (['customer', 'supplier'] as const).every((kind) => reconcile(db, c, kind, end).differences.length === 0)

test('a difference taken as cash discount corrects the VAT at the rate of the invoice (§ 17 Abs. 1 UStG)', () => {
  const c = testClient(db)
  post(db, c.id, [invoice('1', 11900), payment('1', 11662)])
  const [rest] = all(c)
  const { clearingId } = clear(db, c, { account: '10001', ids: [rest!.id], date: '2026-03-20', difference: 'discount' }, null)
  expect(all(c)).toEqual([])
  expect([balance(c, '8736'), balance(c, '1776')]).toEqual([200, -1862])
  expect(agrees(c)).toBe(true)
  // Taking it back removes the booking too, and the automatic leaves the items alone afterwards.
  const match = db.value<number>('SELECT id FROM opMatches WHERE clearingId = ?', [clearingId])!
  unclear(db, c, match, null)
  expect(all(c).map((i) => i.open)).toEqual([238])
  expect(balance(c, '8736')).toBe(0)
})

test('§ 17 Abs. 2 Nr. 1 UStG: an uncollectible claim gives the VAT back, also after the booking was locked and reversed', () => {
  const c = testClient(db, { chart: 'skr04' })
  const [id] = post(db, c.id, [invoice('1', 11900, { contra: '4400' })])
  const { entryIds } = clear(db, c, { account: '10001', ids: [all(c)[0]!.id], date: '2026-10-01', difference: 'giveUp' }, null)
  expect([balance(c, '6936'), balance(c, '3806'), balance(c, '10001')]).toEqual([10000, 0, 0])
  commitBatch(db, c.id, db.value<number>('SELECT batchId FROM entries WHERE id = ?', [entryIds[0]!])!)
  unclear(db, c, db.value<number>('SELECT id FROM opMatches WHERE debitId = (SELECT id FROM opItems WHERE entryId = ?)', [id!])!, null)
  expect(all(c).map((i) => i.open)).toEqual([11900])
  expect([balance(c, '6936'), balance(c, '3806')]).toEqual([0, -1900])
  expect(agrees(c)).toBe(true)
})

test('§ 17 Abs. 2 Nr. 1 Satz 2 UStG: money for a claim that was given up is taxed again', async () => {
  const c = testClient(db, { chart: 'skr04' })
  post(db, c.id, [invoice('1', 11900, { contra: '4400' }), invoice('2', 5000, { contra: '4400' })])
  clear(db, c, { account: '10001', ids: [all(c)[0]!.id], date: '2026-10-01', difference: 'giveUp' }, null)
  post(db, c.id, [payment('1', 4760, { date: '2026-11-20', account: '1800' })])
  const detail = await call('opos.account', { clientId: c.id, account: '10001', asOf: end })
  const late = detail.items.find((i: { amount: number }) => i.amount === -4760)
  expect(late).toMatchObject({ open: -4760, recovered: '1' })
  expect(detail.items.filter((i: { recovered: string | null }) => i.recovered)).toHaveLength(1)
  clear(db, c, { account: '10001', ids: [late.id], date: '2026-11-20', difference: 'giveUp' }, null)
  // 19 % on the first claim given up and on the second still open.
  expect([balance(c, '4925'), balance(c, '4836'), balance(c, '3806')]).toEqual([-4000, 0, -760 - 798])
  expect(all(c).map((i) => i.open)).toEqual([5000])
  expect(agrees(c)).toBe(true)
})

test('two rates share a difference by their amounts', () => {
  const c = testClient(db)
  post(db, c.id, [invoice('1', 11900), invoice('2', 11900, { contra: '8300' })])
  clear(db, c, { account: '10001', ids: all(c).map((i) => i.id), date: end, difference: 'giveUp' }, null)
  expect([balance(c, '2406'), balance(c, '2401'), balance(c, '10001')]).toEqual([10000, 11121, 0])
})

test('Ist-Versteuerung: writing off takes back tax that was never due', () => {
  const c = testClient(db, { vatMethod: 'ist' })
  post(db, c.id, [invoice('1', 11900), payment('1', 5950)])
  clear(db, c, { account: '10001', ids: [all(c)[0]!.id], date: end, difference: 'giveUp' }, null)
  expect([balance(c, '1766'), balance(c, '1776'), balance(c, '2406')]).toEqual([0, -950, 5000])
})

test('overpayment: interest is free of VAT, money kept is part of the price', () => {
  const c = testClient(db)
  post(db, c.id, [invoice('1', 11900), payment('1', 12000)])
  clear(db, c, { account: '10001', ids: [all(c)[0]!.id], date: end, difference: 'interest' }, null)
  expect([balance(c, '2650'), balance(c, '1776')]).toEqual([-100, -1900])
  const d = testClient(db)
  post(db, d.id, [invoice('1', 11900), payment(null, 12019)])
  clear(db, d, { account: '10001', ids: all(d).map((i) => i.id), date: end, difference: 'giveUp' }, null)
  expect([balance(d, '8640'), balance(d, '1776'), all(d).length]).toEqual([-100, -1919, 0])
})

test('suppliers: a discount taken later corrects the input tax', () => {
  const c = testClient(db)
  post(db, c.id, [{ date: '2026-03-02', amount: 11900, side: 'H', account: '70001', contra: '3400', doc1: 'F1' }, { date: '2026-03-10', amount: 11662, side: 'H', account: '1200', contra: '70001', doc1: 'F1' }])
  clear(db, c, { account: '70001', ids: [all(c, '70001')[0]!.id], date: '2026-03-10', difference: 'discount' }, null)
  expect([balance(c, '3736'), balance(c, '1576'), balance(c, '70001')]).toEqual([-200, 1862, 0])
})

test('clearing by hand pairs the chosen items and refuses what does not fit', () => {
  const c = testClient(db)
  post(db, c.id, [invoice('A1', 5000), invoice('A2', 5000), payment(null, 5000), payment(null, 1000)])
  const [a1, a2, p1, p2] = all(c)
  expect(() => clear(db, c, { account: '10001', ids: [a1!.id, a2!.id], date: end, difference: 'open' }, null)).toThrow('Zahlung')
  expect(() => clear(db, c, { account: '10001', ids: [a1!.id, 99999], date: end, difference: 'open' }, null)).toThrow('gibt es nicht')
  clear(db, c, { account: '10001', ids: [a2!.id, p1!.id, p2!.id], date: end, difference: 'open' }, null)
  expect(all(c).map((i) => [i.doc1, i.open])).toEqual([['A1', 5000], [null, -1000]])
})

test('§ 387 BGB: customer and supplier are set off, oldest first, and can be parted again', () => {
  const c = testClient(db)
  savePartner(db, c, { kind: 'customer', account: '10001', name: 'Muster GmbH', vatId: 'DE111111125' })
  savePartner(db, c, { kind: 'supplier', account: '70001', name: 'Muster Gesellschaft mbH', vatId: 'DE111111125' })
  post(db, c.id, [invoice('1', 3000), invoice('2', 9000, { date: '2026-04-01' }), { date: '2026-04-02', amount: 5000, side: 'H', account: '70001', contra: '3400', doc1: 'F1' }])
  expect(nettingPairs(db, c.id)).toEqual([{ customer: { account: '10001', name: 'Muster GmbH', open: 12000 }, supplier: { account: '70001', name: 'Muster Gesellschaft mbH', open: 5000 }, reason: 'gleiche USt-IdNr.' }])
  expect(() => net(db, c, { customer: '10001', supplier: '70001', amount: 5001, date: end }, null)).toThrow('höchstens')
  net(db, c, { customer: '10001', supplier: '70001', amount: 5000, date: end }, null)
  expect(all(c).map((i) => [i.doc1, i.open])).toEqual([['2', 7000]])
  expect(all(c, '70001')).toEqual([])
  unclear(db, c, db.value<number>('SELECT id FROM opMatches WHERE clientId = ? LIMIT 1', [c.id])!, null)
  expect([all(c).length, all(c, '70001').length]).toEqual([2, 1])
  expect(agrees(c)).toBe(true)
})

test('open items from before the first year: with their own dates, and their tax for cash accounting', () => {
  const c = testClient(db, { vatMethod: 'ist' })
  addOpening(db, c, '2026-01-01', { account: '10001', doc1: 'ALT-9', date: '2025-11-20', dueDate: '2025-12-20', amount: 11900, credit: false, taxCode: 'UST19' }, null)
  expect(all(c)[0]).toMatchObject({ doc1: 'ALT-9', date: '2025-11-20', dueDate: '2025-12-20', open: 11900 })
  post(db, c.id, [payment('ALT-9', 11900)])
  expect(all(c)).toEqual([])
  expect(balance(c, '1776')).toBe(-1900)
  expect(() => addOpening(db, c, '2026-01-01', { account: '10001', doc1: 'X', date: '2026-02-01', dueDate: null, amount: 1, credit: false, taxCode: null }, null)).toThrow('oder früher')
})

test('items of another client are refused', async () => {
  const [mine, other] = [testClient(db), testClient(db)]
  post(db, other.id, [invoice('1', 11900)])
  const foreign = all(other)[0]!
  const base = { clientId: mine.id, account: '10001', ids: [foreign.id], date: end, difference: 'giveUp' }
  await expect(call('opos.clear', base)).rejects.toThrow('gibt es nicht')
  await expect(call('opos.saveItem', { clientId: mine.id, id: foreign.id, note: 'x' })).rejects.toThrow('gibt es nicht')
  await expect(call('opos.matches', { clientId: mine.id, itemId: foreign.id })).rejects.toThrow('gibt es nicht')
  await expect(call('opos.handover', { clientId: mine.id, ids: [foreign.id], date: end })).rejects.toThrow('gibt es nicht')
})
