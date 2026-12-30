import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { confirmationState } from '../../src/core/opos/confirmation.ts'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { answerConfirmation, confirmations, createConfirmations, remindConfirmations } from '../../src/server/modules/opos/confirmations.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const invoice = (doc1: string, amount: number, date: string, account = '10001'): EntryInput => ({ date, amount, side: 'S', account, contra: '8400', doc1 })
const asOf = '2026-10-31'
function books(): Client {
  const c = testClient(db)
  savePartner(db, c, { kind: 'customer', account: '10001', name: 'Alpha GmbH', termDays: 14 })
  savePartner(db, c, { kind: 'customer', account: '10002', name: 'Beta GmbH', termDays: 14 })
  savePartner(db, c, { kind: 'supplier', account: '70001', name: 'Holz AG', termDays: 14 })
  post(db, c.id, [
    invoice('1', 100_000, '2026-10-05'), invoice('2', 25_000, '2026-10-20'), invoice('3', 40_000, '2026-10-20', '10002'),
    { date: '2026-10-12', amount: 60_000, side: 'H', account: '70001', contra: '3400', doc1: 'H-7' },
    { date: '2026-11-03', amount: 40_000, side: 'S', account: '1200', contra: '10002', doc1: '3' },
  ])
  return c
}

test('what an answer means', () => {
  const row = { balance: 1000, now: 1000, theirBalance: null, answeredAt: null, resolved: false, replyBy: '2026-11-14' }
  expect(confirmationState(row, '2026-11-14')).toBe('open')
  expect(confirmationState(row, '2026-11-15')).toBe('late')
  expect(confirmationState({ ...row, answeredAt: '2026-11-10', theirBalance: 1000 }, '2026-12-01')).toBe('agreed')
  expect(confirmationState({ ...row, answeredAt: '2026-11-10', theirBalance: 900 }, '2026-12-01')).toBe('differs')
  // Settled by a booking of ours, or explained by hand.
  expect(confirmationState({ ...row, answeredAt: '2026-11-10', theirBalance: 900, now: 900 }, '2026-12-01')).toBe('resolved')
  expect(confirmationState({ ...row, answeredAt: '2026-11-10', theirBalance: 900, resolved: true }, '2026-12-01')).toBe('resolved')
})

test('letters go on a list; answers show the difference and where it may come from', async () => {
  const c = books()
  expect(await createConfirmations(db, c, { kind: 'customer', accounts: [], asOf, replyBy: '2026-11-14' }, null)).toMatchObject({ skipped: 0 })
  await createConfirmations(db, c, { kind: 'supplier', accounts: ['70001'], asOf, replyBy: '2026-11-14' }, null)
  // Nobody gets the same letter twice.
  expect(await createConfirmations(db, c, { kind: 'customer', accounts: ['10001'], asOf, replyBy: '2026-11-20' }, null)).toEqual({ ids: [], skipped: 1 })
  const list = () => confirmations(db, c.id, '2026-11-20')
  expect(list().map((r) => [r.account, r.balance, r.state, r.documentId !== null])).toEqual([['10001', 125_000, 'late', true], ['10002', 40_000, 'late', true], ['70001', 60_000, 'late', true]])
  const [alpha, beta, wood] = list()
  answerConfirmation(db, c.id, alpha!.id, { answeredAt: '2026-11-12', theirBalance: 100_000, note: null, resolved: false })
  answerConfirmation(db, c.id, beta!.id, { answeredAt: '2026-11-12', theirBalance: 0, note: null, resolved: false })
  answerConfirmation(db, c.id, wood!.id, { answeredAt: '2026-11-12', theirBalance: 60_000, note: null, resolved: false })
  expect(list().map((r) => [r.state, r.difference, r.clues.map((k) => [k.kind, k.doc1])])).toEqual([['differs', 25_000, [['missing', '2']]], ['differs', 40_000, [['missing', '3'], ['transit', '3']]], ['agreed', 0, []]])
  // The customer was right: the credit note belongs to October.
  post(db, c.id, [{ date: '2026-10-31', amount: 25_000, side: 'H', account: '10001', contra: '8400', doc1: 'G-2' }])
  expect(list()[0]).toMatchObject({ state: 'resolved', balance: 125_000, now: 100_000 })
  expect(() => answerConfirmation(db, c.id, beta!.id, { answeredAt: '2026-11-12', theirBalance: 0, note: null, resolved: true })).toThrow('Bitte notieren')
})

test('a reminder gives a new date and a new letter; other clients stay out', async () => {
  const c = books()
  const other = testClient(db)
  const { ids } = await call('opos.createConfirmations', { clientId: c.id, kind: 'customer', accounts: [], asOf, replyBy: '2026-11-14' })
  const before = confirmations(db, c.id, '2026-11-20')[0]!
  expect(await remindConfirmations(db, c, { ids, replyBy: '2026-11-30' }, null, '2026-11-20')).toBe(2)
  expect(confirmations(db, c.id, '2026-11-20')[0]).toMatchObject({ reminders: 1, remindedAt: '2026-11-20', replyBy: '2026-11-30', state: 'open' })
  expect(confirmations(db, c.id, '2026-11-20')[0]!.documentId).not.toBe(before.documentId)
  answerConfirmation(db, c.id, ids[0], { answeredAt: '2026-11-22', theirBalance: 125_000, note: null, resolved: false })
  await expect(remindConfirmations(db, c, { ids: [ids[0]], replyBy: '2026-12-10' }, null, '2026-12-01')).rejects.toThrow('schon geantwortet')
  for (const [name, input] of [['answerConfirmation', { id: ids[0], answeredAt: '2026-11-12', theirBalance: 0, note: null, resolved: false }], ['remindConfirmations', { ids, replyBy: '2026-12-10' }], ['removeConfirmation', { id: ids[1] }]] as const) await expect(call(`opos.${name}`, { clientId: other.id, ...input })).rejects.toThrow('gibt es nicht')
  for (const path of [`confirmation-letters.pdf?ids=${ids.join(',')}`, `confirmation-list.pdf?asOf=${asOf}`, `confirmation-list.xlsx?asOf=${asOf}`]) expect((await fetch(`opos/${c.id}/${path}`)).status).toBe(200)
  expect((await fetch(`opos/${other.id}/confirmation-letters.pdf?ids=${ids[0]}`)).status).toBe(404)
  const form = new FormData()
  form.append('file', new File(['%PDF-1.4'], 'Antwort.pdf', { type: 'application/pdf' }))
  expect((await fetch(`opos/${c.id}/confirmations/${ids[0]}/answer`, { method: 'POST', body: form })).status).toBe(200)
  expect(confirmations(db, c.id, '2026-11-20')[0]!.answerId).not.toBeNull()
  await call('opos.removeConfirmation', { clientId: c.id, id: ids[1] })
  expect(confirmations(db, c.id, '2026-11-20')).toHaveLength(1)
  await expect(call('opos.removeConfirmation', { clientId: c.id, id: ids[0] })).rejects.toThrow('schon geantwortet')
})
