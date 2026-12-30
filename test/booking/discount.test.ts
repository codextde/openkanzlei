import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
const state = (id: number) => Object.fromEntries([...balances(db, id, fiscalYearAt(db, id, '2026-06-01')!)].flatMap(([k, v]) => (v.balance ? [[k, v.balance]] : [])))
const keyOf = (id: number) => db.value<string>('SELECT taxKey FROM entries WHERE id = ?', [id])
const sale: EntryInput = { date: '2026-03-02', amount: 11900, side: 'S', account: '10001', contra: '8400', doc1: 'RE-2026-001' }
const paid: EntryInput = { date: '2026-03-12', amount: 11662, side: 'S', account: '1200', contra: '10001', doc1: '2026-001', discount: 238 }
const missing = 'Umsatzsteuer bleibt unberichtigt'

// 238 of 11,900 at 19 %: 200 net, 38 VAT (§ 17 Abs. 1 UStG).
test('a discount without a key takes the one of the invoice it settles', () => {
  const c = testClient(db)
  const [, payment] = post(db, c.id, [sale, paid])
  expect(keyOf(payment!)).toBe('3')
  expect(state(c.id)).toEqual({ '1200': 11662, '8400': -10000, '8736': 200, '1776': -1862 })
})

test('purchases, 7 %, reverse charge and an invoice found by its amount alone', () => {
  const c = testClient(db)
  post(db, c.id, [
    { date: '2026-03-02', amount: 10700, side: 'H', account: '70001', contra: '3300', doc1: 'F-7' }, { date: '2026-03-10', amount: 10486, side: 'H', account: '1200', contra: '70001', discount: 214, doc1: 'F-7' },
    { date: '2026-03-02', amount: 100000, side: 'H', account: '70002', contra: '3425', doc1: 'F-8' }, { date: '2026-03-10', amount: 98000, side: 'H', account: '1200', contra: '70002', discount: 2000 },
  ])
  // 214 at 7 %: 200 + 14. The EU purchase owes and deducts 19 % on 98,000 instead of 100,000: 18,620.
  expect(state(c.id)).toEqual({ '1200': -108486, '3300': 10000, '1571': 686, '3731': -200, '3425': 100000, '3730': -2000, '1574': 18620, '1774': -18620 })
})

test('Ist-Versteuerung: only the tax on the money that came is due', () => {
  const c = testClient(db, { vatMethod: 'ist' })
  post(db, c.id, [sale, paid])
  expect(state(c.id)).toEqual({ '1200': 11662, '8400': -10000, '8736': 200, '1776': -1862 })
})

test('the entry line says which key it takes, or that the VAT stays wrong', async () => {
  const c = testClient(db)
  const notes = async (entry: EntryInput, id?: number) => (await call('booking.preview', { clientId: c.id, entry, id })).notes.join(' ')
  expect(await notes(paid)).toContain(missing)
  post(db, c.id, [sale])
  const line = await call('booking.preview', { clientId: c.id, entry: paid })
  expect(line.notes.join(' ')).toContain('Schlüssel 3')
  expect(line.postings.map((p: any) => [p.account, p.debit - p.credit])).toEqual([['1200', 11662], ['10001', -11900], ['8736', 200], ['1776', 38]])
  expect(await notes({ ...paid, taxKey: '3' })).toBe('')
  expect(await notes({ ...paid, taxKey: '40' })).not.toContain(missing)
  expect((await call('ledger.preview', { clientId: c.id, entry: paid })).map((p: any) => p.account)).toEqual(['1200', '10001', '8736', '1776'])

  // Changing the payment still finds the invoice, which it has settled itself.
  const [id] = post(db, c.id, [paid])
  expect(await notes({ ...paid, text: 'Zahlung' }, id)).toContain('Schlüssel 3')
  await call('ledger.update', { clientId: c.id, id, entry: { ...paid, text: 'Zahlung' } })
  expect(keyOf(id!)).toBe('3')
})

test('an invoice with two rates is not guessed, one without VAT needs no key', async () => {
  const c = testClient(db)
  post(db, c.id, [sale, { ...sale, amount: 10700, contra: '8300' }, { ...sale, account: '10002', contra: '2700', doc1: 'V-1' }])
  const both: EntryInput = { ...paid, amount: 22148, discount: 452 }
  expect((await call('booking.preview', { clientId: c.id, entry: both })).notes.join(' ')).toContain('mehrere Steuersätze')
  const plain: EntryInput = { ...paid, contra: '10002', doc1: 'V-1' }
  expect((await call('booking.preview', { clientId: c.id, entry: plain })).notes.join(' ')).not.toContain(missing)
  const [mixed, free] = post(db, c.id, [both, plain])
  expect([keyOf(mixed!), keyOf(free!)]).toEqual([null, null])
})

test('a cancellation mirrors its entry, also one from before that was booked without VAT', () => {
  const c = testClient(db)
  const [old] = post(db, c.id, [paid])
  expect(keyOf(old!)).toBeNull()
  post(db, c.id, [sale])
  reverseEntry(db, c.id, old!)
  expect(state(c.id)).toEqual({ '10001': 11900, '8400': -10000, '1776': -1900 })
})
