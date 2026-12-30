import { beforeEach, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { expireAuditors } from '../../src/server/modules/exchange/auditors.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
let cookie: string
let room: number
let docs: number[]
const as = async <T = any>(name: string, input: object = {}): Promise<T> => {
  const response = await w.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(input) })
  const body = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(body.error)
  return body
}
const invite = (extra: object = {}) => ({ clientId: c.id, name: 'Petra Prüferin', email: 'pruefung@finanzamt.example', office: 'Finanzamt Musterstadt', start: '2026-01-01', end: '2026-03-31', validFrom: today(), validUntil: addDays(today(), 30), origin: 'http://localhost', ...extra })

beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
  savePartner(w.db, c, { kind: 'customer', name: 'Kundin', account: '10001' })
  const file = (name: string, kind: 'invoice_out' | 'contract', date: string) => saveDocument(w.db, { clientId: c.id, name, mime: 'application/pdf', bytes: new TextEncoder().encode(name), kind, date })
  docs = [file('a.pdf', 'invoice_out', '2026-02-10'), file('b.pdf', 'invoice_out', '2026-05-10'), file('vertrag.pdf', 'contract', '2026-02-01')]
  post(w.db, c.id, [
    { date: '2026-02-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1', documentId: docs[0] }, { date: '2026-05-10', amount: 11_900, side: 'S', account: '10001', contra: '8400', doc1: 'RE-2', documentId: docs[1] },
    { date: '2026-02-20', amount: 5_000, side: 'S', account: '4990', contra: '4999', book: 'calc' },
  ])
  const made = await w.call('exchange.addAuditor', invite())
  room = made.id
  const accept = await w.fetch('system.acceptInvite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: new URL(made.link).searchParams.get('einladung'), password: 'geheim-pruefung-1' }) })
  cookie = accept.headers.get('set-cookie')!.split(';')[0]!
})

test('§ 147 Abs. 6 Satz 1 Nr. 1 AO: the auditor reads the period of the audit, and nothing else', async () => {
  expect(await as('exchange.rooms')).toHaveLength(1)
  const journal = await as('exchange.roomJournal', { id: room, from: '2020-01-01', to: '2030-12-31' })
  expect(journal.rows.map((r: any) => r.doc1)).toEqual(['RE-1'])
  const { years } = await as('exchange.room', { id: room })
  expect(years).toEqual([{ id: expect.any(Number), name: '2026', from: '2026-01-01', to: '2026-03-31' }])
  const accounts = await as('exchange.roomAccounts', { id: room, yearId: years[0].id })
  expect(Object.fromEntries(accounts.map((a: any) => [a.account, a.balance]))).toEqual({ 1776: -19_000, 8400: -100_000, 10001: 119_000 })
  expect((await as('exchange.roomSheet', { id: room, yearId: years[0].id, account: '8400' })).balance).toBe(-100_000)
  expect((await as('exchange.roomPartners', { id: room })).map((p: any) => [p.account, p.open])).toEqual([['10001', 119_000]])
  expect((await as('exchange.roomDocuments', { id: room })).map((d: any) => d.id)).toEqual([docs[0]])
})

test('every other door stays shut', async () => {
  for (const [name, input] of [['clients.get', {}], ['ledger.entries', {}], ['exchange.imports', {}], ['exchange.auditors', {}], ['exchange.runExport', { fiscalYearId: 1, from: '2026-01-01', to: '2026-12-31', content: ['bookings'] }]] as const) await expect(as(name, { clientId: c.id, ...input })).rejects.toThrow(/fehlt das Recht|gibt es nicht/)
  expect(await as('clients.list')).toEqual([])
  expect((await w.fetch(`files/${c.id}/${docs[0]}`, { headers: { cookie } })).status).toBe(403)
  const file = (id: number) => w.fetch(`exchange/room/${room}/document/${id}`, { headers: { cookie } })
  expect((await file(docs[0]!)).status).toBe(200)
  expect((await file(docs[1]!)).status).toBe(404)
  expect((await file(docs[2]!)).status).toBe(404)
  // Staff see the room in the list of the client, but do not enter it.
  await expect(w.call('exchange.room', { id: room })).rejects.toThrow('gibt es nicht')
})

test('the access ends on its last day or when somebody ends it', async () => {
  w.db.run('UPDATE exchangeAuditors SET validUntil = ? WHERE id = ?', [addDays(today(), -1), room])
  await expect(as('exchange.room', { id: room })).rejects.toThrow('abgelaufen')
  expect(expireAuditors(w.db)).toBe(1)
  await expect(as('exchange.rooms')).rejects.toThrow('Bitte anmelden')

  // Months later the account starts anew: nobody gets back in with the old password.
  const again = await w.call('exchange.addAuditor', invite())
  expect(again.link).toContain('einladung=')
  expect(w.db.value('SELECT passwordHash FROM users WHERE email = ?', ['pruefung@finanzamt.example'])).toBeNull()
  await w.call('exchange.endAuditor', { clientId: c.id, id: again.id })
  expect(w.db.value('SELECT active FROM users WHERE email = ?', ['pruefung@finanzamt.example'])).toBe(0)
  expect((await w.call('exchange.auditors', { clientId: c.id })).rows.map((r: any) => r.live)).toEqual([false, false])
})

test('no access beyond a year, and not for somebody who already works with the program', async () => {
  await expect(w.call('exchange.addAuditor', invite({ email: 'x@finanzamt.example', validUntil: addDays(today(), 400) }))).rejects.toThrow('höchstens ein Jahr')
  await expect(w.call('exchange.addAuditor', invite({ email: 'admin@test.example' }))).rejects.toThrow('hat schon einen Zugang')
})

test('staff of one client never get a link into an account that also reads another client', async () => {
  const other = testClient(w.db)
  // Has a password: only the person changes it, whoever asks.
  await expect(w.call('exchange.auditorLink', { clientId: c.id, id: room, origin: 'http://localhost' })).rejects.toThrow('selbst')
  // Nobody has proven yet whose account it is; see test/admin/admission.test.ts.
  await expect(w.call('exchange.addAuditor', invite({ clientId: other.id }))).rejects.toThrow('per E-Mail bestätigen')
  w.db.run('UPDATE users SET mailConfirmedAt = ? WHERE email = ?', [today(), 'pruefung@finanzamt.example'])
  const second = await w.call('exchange.addAuditor', invite({ clientId: other.id, name: 'Falscher Name' }))
  expect(second).toEqual({ id: expect.any(Number), link: null, waiting: false })
  await expect(w.call('exchange.auditorLink', { clientId: other.id, id: second.id, origin: 'http://localhost' })).rejects.toThrow('selbst')
  expect(w.db.value<string>('SELECT name FROM users WHERE email = ?', ['pruefung@finanzamt.example'])).toBe('Petra Prüferin')
  expect(w.db.value('SELECT inviteHash FROM users WHERE email = ?', ['pruefung@finanzamt.example'])).toBeNull()

  // Invited, but no password yet: the open link of the first client must not open the second one too.
  const fresh = await w.call('exchange.addAuditor', invite({ email: 'neu@finanzamt.example' }))
  expect(fresh.link).toContain('einladung=')
  expect((await w.call('exchange.auditorLink', { clientId: c.id, id: fresh.id, origin: 'http://localhost' })).link).toContain('einladung=')
  await expect(w.call('exchange.addAuditor', invite({ clientId: other.id, email: 'neu@finanzamt.example' }))).rejects.toThrow('per E-Mail bestätigen')
})
