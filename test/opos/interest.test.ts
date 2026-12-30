import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { claimableSince } from '../../src/core/opos/interest.ts'
import type { Client } from '../../src/server/module.ts'
import { type Batch, balances, commitBatch, deleteEntry, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { preview } from '../../src/server/modules/opos/dunning.ts'
import { cancelInterest, createInterest, interestClaims, interestStatements } from '../../src/server/modules/opos/interest.ts'
import { items } from '../../src/server/modules/opos/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const invoice = (doc1: string, amount: number, date: string, account = '10001'): EntryInput => ({ date, amount, side: 'S', account, contra: '8400', doc1 })
const paid = (doc1: string, amount: number, date: string, account = '10001'): EntryInput => ({ date, amount, side: 'S', account: '1200', contra: account, doc1 })
const customer = (c: Client, account: string, name: string) => savePartner(db, c, { kind: 'customer', account, name, termDays: 14 })
const balance = (c: Client, nr: string) => balances(db, c.id, fiscalYearAt(db, c.id, '2026-12-31')!).get(nr)?.balance ?? 0

/** Invoice 1 was due on 16 March and paid on 16 July, invoice 2 was due on 15 June and is open. */
function late(): Client {
  const c = testClient(db, { iban: 'DE02120300000000202051' })
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02'), paid('1', 100_000, '2026-07-16'), invoice('2', 200_000, '2026-06-01')])
  return c
}

test('§ 288 BGB: interest also on invoices paid late; the half years count with their own rate', () => {
  const c = late()
  const [claim] = interestClaims(db, c, '2026-08-31', false)
  // Invoice 1: 16 April to 30 June 76 days at 10,27 %, 1 to 15 July 15 days at 10,52 %: 21,3841 + 4,3233 = 25,71 €.
  // Invoice 2: 16 July to 31 August 47 days at 10,52 % on 2.000 €: 27,09 €.
  expect(claim).toMatchObject({ account: '10001', consumer: false, points: 9, interest: 5_280, flatFee: 0, total: 5_280 })
  expect(claim!.lines.map((l) => [l.doc1, l.from, l.to, l.days, l.interest, l.steps.map((s) => s.interest)])).toEqual([['1', '2026-04-16', '2026-07-15', 91, 2_571, [2_139, 432]], ['2', '2026-07-16', '2026-08-31', 47, 2_709, [2_709]]])
  // § 288 Abs. 5 BGB: 40 € for each claim.
  expect(interestClaims(db, c, '2026-08-31', true)[0]).toMatchObject({ flatFee: 8_000, total: 13_280 })
})

test('a statement is booked without VAT, goes on where it ended and bears no interest itself (§ 289 BGB)', async () => {
  const c = late()
  const one = await createInterest(db, c, { date: '2026-09-01', until: '2026-08-31', payUntil: '2026-09-15', flatFee: true, accounts: ['10001'] }, null)
  expect(one).toHaveLength(1)
  expect(interestStatements(db, c.id)).toMatchObject([{ number: 'Z2026-1', account: '10001', interest: 5_280, flatFee: 8_000, open: 13_280, state: 'open' }])
  expect([balance(c, '2650'), balance(c, '8605'), balance(c, '10001'), balance(c, '1776')]).toEqual([-5_280, -8_000, 213_280, -(15_966 + 31_933)])
  expect(items(db, c.id, { account: '10001', asOf: '2026-09-30' }).map((i) => [i.doc1, i.open, i.dueDate, i.discountUntil])).toEqual([['2', 200_000, '2026-06-15', null], ['Z2026-1', 5_280, '2026-09-15', null], ['Z2026-1', 8_000, '2026-09-15', null]])
  // Invoice 2 from 1 to 30 September: 30 days at 10,52 % on 2.000 €. The flat fee counts once.
  expect(interestClaims(db, c, '2026-09-30', true)).toMatchObject([{ interest: 1_729, flatFee: 0, lines: [{ doc1: '2', from: '2026-09-01' }] }])
  const long = interestClaims(db, c, '2026-12-31', false)[0]!
  expect(long.lines.map((l) => l.doc1)).toEqual(['2'])
  expect(preview(db, c, '2026-09-30').letters[0]!.lines.map((l) => [l.doc1, l.interest])).toEqual([['2', 0], ['Z2026-1', 0], ['Z2026-1', 0]])
})

test('taken back, the interest can be charged again; money on it has to go first', async () => {
  const c = late()
  const run = (until: string) => createInterest(db, c, { date: until, until, payUntil: '2026-12-31', flatFee: false, accounts: ['10001'] }, null)
  const [one] = await run('2026-08-31')
  const [two] = await run('2026-09-30')
  expect(() => cancelInterest(db, c, one!, null)).toThrow('baut darauf auf')
  post(db, c.id, [paid('Z2026-2', 1_729, '2026-10-05')])
  expect(interestStatements(db, c.id).map((s) => [s.number, s.state])).toEqual([['Z2026-2', 'paid'], ['Z2026-1', 'open']])
  expect(() => cancelInterest(db, c, two!, null)).toThrow('Ausgleich')
  deleteEntry(db, c.id, db.value<number>("SELECT id FROM entries WHERE clientId = ? AND contra = '10001' AND doc1 = 'Z2026-2'", [c.id])!)
  // Locked books are not changed, the statement is cancelled by a reversal.
  for (const b of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(db, c.id, b.id)
  cancelInterest(db, c, two!, null)
  cancelInterest(db, c, one!, null)
  expect(interestStatements(db, c.id).map((s) => [s.state, s.open])).toEqual([['cancelled', 0], ['cancelled', 0]])
  expect(() => cancelInterest(db, c, one!, null)).toThrow('schon')
  expect([balance(c, '2650'), balance(c, '10001')]).toEqual([0, 200_000])
  expect(interestClaims(db, c, '2026-08-31', false)[0]!.interest).toBe(5_280)
  await run('2026-08-31')
  const third = () => interestStatements(db, c.id).find((s) => s.number === 'Z2026-3')
  expect(third()?.state).toBe('open')
  // Whoever deletes the booking in the journal has taken the statement back as well.
  deleteEntry(db, c.id, db.value<number>("SELECT id FROM entries WHERE clientId = ? AND doc1 = 'Z2026-3'", [c.id])!)
  expect(third()?.state).toBe('cancelled')
})

test('consumers owe interest only after a reminder; old interest is barred (§§ 195, 199 BGB)', () => {
  const c = testClient(db)
  customer(c, '10002', 'Sabine Vogt')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02', '10002')])
  expect(interestClaims(db, c, '2026-08-31', true)).toEqual([])
  // Interest of 2023 can be claimed until the end of 2026.
  expect([claimableSince('2026-12-31'), claimableSince('2027-01-01')]).toEqual(['2023-01-01', '2024-01-01'])
})

test('over HTTP: letter, statement, and no access to another client', async () => {
  const c = late()
  const other = testClient(db)
  const letter = await fetch(`opos/${c.id}/interest.pdf?account=10001&date=2026-09-01&until=2026-08-31&payUntil=2026-09-15`)
  expect([letter.status, letter.headers.get('content-type')]).toEqual([200, 'application/pdf'])
  await expect(call('opos.createInterest', { clientId: c.id, date: '2026-08-01', until: '2026-08-31', payUntil: '2026-09-15', flatFee: false, accounts: ['10001'] })).rejects.toThrow('Tag des Schreibens')
  const { ids } = await call('opos.createInterest', { clientId: c.id, date: '2026-09-01', until: '2026-08-31', payUntil: '2026-09-15', flatFee: false, accounts: ['10001'] })
  await expect(call('opos.cancelInterest', { clientId: other.id, id: ids[0] })).rejects.toThrow('gibt es nicht')
  await expect(call('opos.createInterest', { clientId: other.id, date: '2026-09-01', until: '2026-08-31', payUntil: '2026-09-15', flatFee: false, accounts: ['10001'] })).rejects.toThrow('keine Zinsen')
  expect(await call('opos.interestStatements', { clientId: other.id })).toEqual([])
})
