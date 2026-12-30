import { expect, test } from 'bun:test'
import { parseCents, round, splitGross } from '../../src/core/money.ts'
import { parseDate } from '../../src/core/dates.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, post, reverseEntry, verifyChain } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const state = (id: number, year = '2026-06-01') => Object.fromEntries([...balances(db, id, fiscalYearAt(db, id, year)!)].map(([k, v]) => [k, v.balance]))

test('money and dates read what people type', () => {
  expect(parseCents('1.234,56')).toBe(123456)
  expect(parseCents('1234.5')).toBe(123450)
  expect(parseCents('119+38,50')).toBe(15750)
  expect(parseCents('10*2,5')).toBe(2500)
  expect(parseCents('-3,20')).toBe(-320)
  expect(parseCents('abc')).toBeNull()
  expect(round(1.005, 2)).toBe(1.01)
  expect(round(-2.5)).toBe(-3)
  expect(splitGross(11900, 19)).toEqual({ net: 10000, tax: 1900 })
  expect(parseDate('1503', '2026-01-01')).toBe('2026-03-15')
  expect(parseDate('15.3.', '2026-01-01')).toBe('2026-03-15')
  expect(parseDate('310226', '2026-01-01')).toBeNull()
})

test('automatic account splits VAT off the gross', () => {
  const c = testClient(db)
  post(db, c.id, [{ date: '2026-03-15', amount: 11900, side: 'S', account: '10001', contra: '8400' }])
  expect(state(c.id)).toEqual({ '10001': 11900, '8400': -10000, '1776': -1900 })
})

test('a booking key puts input tax on the expense', () => {
  const c = testClient(db, { chart: 'skr04' })
  post(db, c.id, [{ date: '2026-03-15', amount: 5950, side: 'H', account: '1800', contra: '6805', taxKey: '9' }])
  expect(state(c.id)).toEqual({ '1800': -5950, '6805': 5000, '1406': 950 })
})

test('reverse charge owes and deducts', () => {
  const c = testClient(db)
  post(db, c.id, [{ date: '2026-03-15', amount: 10000, side: 'H', account: '70001', contra: '4806', taxKey: '506' }])
  expect(state(c.id)).toEqual({ '70001': -10000, '4806': 10000, '1577': 1900, '1787': -1900 })
})

test('cash discount corrects the VAT', () => {
  const c = testClient(db)
  post(db, c.id, [{ date: '2026-03-20', amount: 11662, side: 'S', account: '1200', contra: '10001', discount: 238, taxKey: '3' }])
  expect(state(c.id)).toEqual({ '1200': 11662, '10001': -11900, '8736': 200, '1776': 38 })
})

test('cash accounting keeps VAT pending until paid; small businesses have none', () => {
  const ist = testClient(db, { vatMethod: 'ist' })
  post(db, ist.id, [{ date: '2026-03-15', amount: 11900, side: 'S', account: '10001', contra: '8400' }])
  expect(state(ist.id)).toEqual({ '10001': 11900, '8400': -10000, '1766': -1900 })
  const small = testClient(db, { vatMethod: 'none' })
  post(db, small.id, [{ date: '2026-03-15', amount: 11900, side: 'S', account: '1200', contra: '8400' }])
  expect(state(small.id)).toEqual({ '1200': 11900, '8400': -11900 })
})

test('Generalumkehr leaves no turnover', () => {
  const c = testClient(db)
  const [id] = post(db, c.id, [{ date: '2026-03-15', amount: 11900, side: 'S', account: '10001', contra: '8400' }])
  reverseEntry(db, c.id, id!)
  const all = balances(db, c.id, fiscalYearAt(db, c.id, '2026-06-01')!)
  expect([...all.values()].every((b) => b.debit === 0 && b.credit === 0 && b.balance === 0)).toBe(true)
})

test('wrong input is refused with a reason', () => {
  const c = testClient(db)
  const line = { date: '2026-03-15', amount: 100, side: 'S', account: '1200', contra: '8400' } as const
  expect(() => post(db, c.id, [{ ...line, contra: '9999' }])).toThrow('Gegenkonto 9999')
  expect(() => post(db, c.id, [{ ...line, taxKey: '9' }])).toThrow('automatisch')
  expect(() => post(db, c.id, [{ ...line, account: '3400' }])).toThrow('Beide Konten')
  expect(() => post(db, c.id, [{ ...line, date: '2031-01-01' }])).toThrow('kein Wirtschaftsjahr')
  expect(db.value('SELECT COUNT(*) FROM entries WHERE clientId = ?', [c.id])).toBe(0)
})

test('locked entries cannot be changed, not even in the database', () => {
  const c = testClient(db)
  const [id] = post(db, c.id, [{ date: '2026-03-15', amount: 11900, side: 'S', account: '10001', contra: '8400' }])
  const batch = db.value<number>('SELECT batchId FROM entries WHERE id = ?', [id!])!
  expect(commitBatch(db, c.id, batch)).toBe(1)
  expect(() => db.run('UPDATE entries SET amount = 1 WHERE id = ?', [id!])).toThrow('festgeschrieben')
  expect(() => db.run('DELETE FROM postings WHERE entryId = ?', [id!])).toThrow('festgeschrieben')
  const fy = fiscalYearAt(db, c.id, '2026-03-15')!
  expect(verifyChain(db, c.id, fy.id)).toEqual({ checked: 1, brokenAt: null })
  db.raw.run('DROP TRIGGER postingsLockedUpdate')
  db.run('UPDATE postings SET debit = debit + 100 WHERE entryId = ? AND debit > 0', [id!])
  expect(verifyChain(db, c.id, fy.id).brokenAt).toBe(1)
})

test('the API needs a session and the right', async () => {
  const c = testClient(db)
  expect((await fetch('ledger.accounts', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ clientId: c.id }) })).status).toBe(401)
  expect((await fetch('ledger.accounts', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body: JSON.stringify({ clientId: c.id }) })).status).toBe(403)
  const { invite } = await call('system.saveUser', { email: 'm@test.example', name: 'Mandant', kind: 'client', role: 'client', clients: [{ clientId: c.id, perms: { belege: 'write' } }] })
  const accepted = await fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  expect((await fetch('ledger.accounts', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: c.id }) })).status).toBe(403)
  expect(((await (await fetch('clients.list', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })).json()) as unknown[]).length).toBe(1)
})
