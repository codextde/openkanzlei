import { beforeEach, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { endpoints, perMinute } from '../../src/server/modules/exchange/connect/endpoints.ts'
import { deleteEntry } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
const all = ['documents:write', 'invoices:write', 'postings:write', 'partners:write', 'articles:write', 'reports:read']
const connect = (scopes = all, client = c, name = 'Shop') => w.call('exchange.addConnection', { clientId: client.id, name, scopes, password: 'sehr-geheim-1' }) as Promise<{ id: number; token: string }>
const send = async (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const response = await w.fetch(`v1/${path}`, { method, headers: { cookie: '', authorization: `Bearer ${token}`, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
  return { status: response.status, headers: response.headers, body: await response.json() as any }
}
const base64 = (text: string) => Buffer.from(text).toString('base64')
const sale = { direction: 'out', number: 'RE-100', date: '2026-05-04', dueDate: '2026-05-18', partner: { name: 'Kundin Berg', street: 'Weg 2', zip: '89073', city: 'Ulm' }, lines: [{ text: 'Regal', net: 100_00, rate: 19 }, { text: 'Buch', net: 20_00, rate: 7 }], taxes: [{ rate: 19, net: 100_00, tax: 19_00 }, { rate: 7, net: 20_00, tax: 1_40 }] }
const posting = { date: '2026-05-04', amount: 119_00, debit: '1200', credit: '8400', number: 'T-1', text: 'Tagesumsatz' }

beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
})

describe('who gets in', () => {
  test('a key is shown once, kept as a hash, and opens one client with the chosen scopes', async () => {
    await expect(w.call('exchange.addConnection', { clientId: c.id, name: 'Shop', scopes: all, password: 'falsch' })).rejects.toThrow()
    const { id, token } = await connect(['reports:read'])
    expect(token).toStartWith('okc_')
    expect(JSON.stringify(w.db.all('SELECT * FROM exchangeConnections'))).not.toContain(token.slice(4))
    expect((await send(token, 'GET', 'client')).body).toMatchObject({ name: 'Test GmbH', scopes: ['reports:read'], fiscalYears: [{ start: '2026-01-01', end: '2026-12-31' }] })
    expect((await send(token, 'POST', 'postings', { postings: [posting] })).status).toBe(403)
    expect((await send('okc_falsch', 'GET', 'client')).status).toBe(401)
    // The browser session and the key do not open each other's doors.
    expect((await w.fetch('v1/client')).status).toBe(401)
    expect((await w.fetch('clients.list', { method: 'POST', headers: { cookie: '', authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    await w.call('exchange.endConnection', { clientId: c.id, id })
    expect((await send(token, 'GET', 'client')).status).toBe(401)
    expect(await w.call('exchange.connections', { clientId: c.id })).toMatchObject([{ name: 'Shop', ended: true, person: 'Test Admin' }])
  })
  test('a key never does more than the person behind it may do now', async () => {
    const { token } = await connect()
    expect((await send(token, 'GET', 'accounts')).status).toBe(200)
    w.db.run("UPDATE users SET role = 'staff', allClients = 1, perms = '{\"belege\":\"write\"}'")
    expect((await send(token, 'GET', 'accounts')).status).toBe(403)
    expect((await send(token, 'POST', 'documents', { file: { name: 'Notiz.txt', content: base64('Hallo') } })).status).toBe(200)
    // And nobody can give away a right that is not theirs.
    await expect(connect(['reports:read'])).rejects.toThrow('Recht')
    w.db.run('UPDATE users SET active = 0')
    expect((await send(token, 'GET', 'client')).status).toBe(401)
  })
  test('clients cannot make keys, and the keys of one client are not seen by another', async () => {
    const other = testClient(w.db)
    const { id } = await connect()
    expect(await w.call('exchange.connections', { clientId: other.id })).toEqual([])
    await expect(w.call('exchange.endConnection', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    w.db.run("UPDATE users SET kind = 'client', role = 'client'")
    w.db.insert('clientAccess', { clientId: c.id, userId: 1, perms: JSON.stringify({ stammdaten: 'commit', rewe: 'commit', belege: 'commit' }) })
    await expect(connect(['documents:write'])).rejects.toThrow('Kanzlei')
  })
  test('too many calls in a minute are turned away with the time to wait', async () => {
    const { token } = await connect()
    for (let i = 0; i < perMinute; i++) await send(token, 'GET', 'client')
    const over = await send(token, 'GET', 'client')
    expect(over.status).toBe(429)
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('what comes in', () => {
  test('documents as JSON and as a form; the same file is not kept twice, the state can be asked', async () => {
    const { token } = await connect()
    const first = await send(token, 'POST', 'documents', { file: { name: 'Vertrag.txt', content: base64('Vertrag über Miete') }, externalId: 'V-1', title: 'Mietvertrag', kind: 'contract' })
    expect(first.body).toMatchObject({ documents: [{ known: false }] })
    const form = new FormData()
    form.append('file', new File(['Vertrag über Miete'], 'Anders.txt'))
    expect((await send(token, 'POST', 'documents', form)).body).toEqual({ documents: [{ id: first.body.documents[0].id, name: 'Vertrag.txt', known: true }] })
    expect((await send(token, 'GET', `documents/${first.body.documents[0].id}`)).body).toMatchObject({ status: 'new', title: 'Mietvertrag', bookedAt: null })
    expect(w.db.one('SELECT source, kind FROM documents')).toEqual({ source: 'api', kind: 'contract' })
    // Papers the connection did not bring stay invisible.
    const { token: second } = await connect(all, c, 'ERP')
    expect((await send(second, 'GET', `documents/${first.body.documents[0].id}`)).status).toBe(404)
    expect((await send(token, 'POST', 'documents', { file: { name: 'x.txt', content: '***' } })).status).toBe(400)
  })

  test('an invoice of the shop waits among the documents with a finished proposal', async () => {
    const { token } = await connect()
    const { body } = await send(token, 'POST', 'invoices', { ...sale, externalId: 'order-1' })
    expect(body).toMatchObject({ known: false, gross: 140_40 })
    expect((await send(token, 'POST', 'invoices', { ...sale, externalId: 'order-1' })).body).toEqual({ ...body, known: true })
    const doc = w.db.one<{ kind: string; number: string; amount: number; status: string; mime: string }>('SELECT kind, number, amount, status, mime FROM documents WHERE id = ?', [body.id])
    expect(doc).toEqual({ kind: 'invoice_out', number: 'RE-100', amount: 140_40, status: 'new', mime: 'application/pdf' })
    const { proposal } = await w.call('documents.propose', { clientId: c.id, id: body.id })
    expect(proposal.lines.map((l: any) => [l.account, l.amount])).toEqual([['8400', 119_00], ['8300', 21_40]])
    expect(proposal.problems).toEqual([])
  })
  test('an invoice whose sums do not fit is refused with the place', async () => {
    const { token } = await connect()
    const wrong = await send(token, 'POST', 'invoices', { ...sale, taxes: [{ rate: 19, net: 100_00, tax: 16_00 }] })
    expect(wrong.status).toBe(400)
    expect(wrong.body.field).toBe('taxes[0].tax')
    expect((await send(token, 'POST', 'invoices', { ...sale, lines: [{ text: 'Regal', net: 90_00, rate: 19 }] })).body.field).toBe('lines')
    expect(w.db.value('SELECT COUNT(*) FROM documents')).toBe(0)
  })

  test('postings wait as proposals until a person books them', async () => {
    const { token } = await connect()
    const bad = await send(token, 'POST', 'postings', { postings: [posting, { ...posting, credit: '99999' }] })
    expect(bad.status).toBe(400)
    expect(bad.body.field).toBe('postings[1].credit')
    expect(w.db.value('SELECT COUNT(*) FROM exchangeProposals')).toBe(0)
    expect((await send(token, 'POST', 'postings', { postings: [{ ...posting, date: '2031-01-01' }] })).body.field).toBe('postings[0].date')

    const { body } = await send(token, 'POST', 'postings', { postings: [{ ...posting, externalId: 'day-1' }, { ...posting, number: 'T-2', externalId: 'day-2' }] })
    expect(body.postings.map((p: any) => p.known)).toEqual([false, false])
    expect((await send(token, 'POST', 'postings', { postings: [{ ...posting, externalId: 'day-1' }] })).body.postings).toEqual([{ id: body.postings[0].id, externalId: 'day-1', known: true }])
    expect(w.db.value('SELECT COUNT(*) FROM entries')).toBe(0)
    const open = await w.call('exchange.proposals', { clientId: c.id, status: 'open' })
    expect(open.rows).toMatchObject([{ source: 'Shop', posting: { debit: '1200', credit: '8400', amount: 119_00 }, debitName: 'Bank' }, { posting: { number: 'T-2' } }])

    const [one, two] = open.rows.map((r: any) => r.id)
    await w.call('exchange.bookProposals', { clientId: c.id, ids: [one] })
    const entry = w.db.one<any>('SELECT id, account, contra, side, amount, doc1, origin, createdBy FROM entries')
    expect(entry).toMatchObject({ account: '1200', contra: '8400', side: 'S', amount: 119_00, doc1: 'T-1', origin: `connect:${one}` })
    expect(w.db.value("SELECT credit FROM postings WHERE account = '1776'")).toBe(19_00)
    await expect(w.call('exchange.bookProposals', { clientId: c.id, ids: [one] })).rejects.toThrow('schon')
    await expect(w.call('exchange.rejectProposals', { clientId: c.id, ids: [two], reason: '' })).rejects.toThrow()
    await w.call('exchange.rejectProposals', { clientId: c.id, ids: [two], reason: 'Doppelt' })
    expect((await send(token, 'GET', `postings/${one}`)).body).toMatchObject({ status: 'booked', entryId: entry.id })
    expect((await send(token, 'GET', `postings/${two}`)).body).toMatchObject({ status: 'rejected', reason: 'Doppelt' })
    // Deleted in the journal: it waits again.
    deleteEntry(w.db, c.id, entry.id)
    expect((await send(token, 'GET', `postings/${one}`)).body).toMatchObject({ status: 'open', entryId: null })
    const other = testClient(w.db)
    await expect(w.call('exchange.bookProposals', { clientId: other.id, ids: [one] })).rejects.toThrow('gibt es nicht')
  })

  test('customers and articles: made once, then changed', async () => {
    const { token } = await connect()
    const made = await send(token, 'POST', 'partners', { kind: 'customer', externalId: 'k-7', name: 'Kundin Berg', city: 'Ulm' })
    expect(made.body).toMatchObject({ account: '10000', created: true })
    expect((await send(token, 'POST', 'partners', { kind: 'customer', externalId: 'k-7', name: 'Berg GmbH' })).body).toEqual({ ...made.body, created: false })
    expect(w.db.one('SELECT name, city FROM partners')).toEqual({ name: 'Berg GmbH', city: 'Ulm' })
    expect((await send(token, 'POST', 'partners', { kind: 'supplier', account: '10000', name: 'x' })).status).toBe(400)
    const article = await send(token, 'POST', 'articles', { number: 'A-1', name: 'Regal', price: 100_00 })
    expect(article.body).toMatchObject({ number: 'A-1', created: true })
    expect((await send(token, 'POST', 'articles', { number: 'A-1', name: 'Regal groß', price: 120_00 })).body).toEqual({ ...article.body, created: false })
    expect(w.db.one('SELECT name, price FROM articles')).toEqual({ name: 'Regal groß', price: 120_00 })
  })
})

describe('the same call twice', () => {
  test('one key, one effect: the second answer is the first one again', async () => {
    const { token } = await connect()
    const key = { 'idempotency-key': 'abc-1' }
    const [first, second] = await Promise.all([send(token, 'POST', 'invoices', sale, key), send(token, 'POST', 'invoices', sale, key)])
    expect(second!.body).toEqual(first!.body)
    expect([first!.headers.get('idempotency-replayed'), second!.headers.get('idempotency-replayed')].sort()).toEqual([null, 'true'])
    expect(w.db.value('SELECT COUNT(*) FROM documents')).toBe(1)
    expect((await send(token, 'POST', 'invoices', { ...sale, number: 'RE-101' }, key)).status).toBe(409)
    // What failed may be sent again after it was put right.
    const other = { 'idempotency-key': 'abc-2' }
    expect((await send(token, 'POST', 'postings', { postings: [{ ...posting, credit: '99999' }] }, other)).status).toBe(400)
    expect((await send(token, 'POST', 'postings', { postings: [posting] }, other)).status).toBe(200)
  })
})

describe('what goes out', () => {
  test('accounts, balances, result, open items and journal', async () => {
    const { token } = await connect()
    const { token: poster } = await connect(['postings:write'])
    await w.call('ledger.post', { clientId: c.id, entries: [{ date: '2026-05-04', amount: 119_00, side: 'S', account: '10000', contra: '8400', doc1: 'RE-1' }, { date: '2026-05-05', amount: 11_90, side: 'S', account: '4930', contra: '1200', taxKey: '9' }] })
    expect((await send(token, 'GET', 'accounts')).body.accounts).toContainEqual({ number: '8400', name: expect.any(String), kind: 'revenue', automaticTax: 'UST19' })
    expect((await send(token, 'GET', 'reports/trial-balance?date=2026-06-30')).body.accounts).toContainEqual({ number: '8400', name: expect.any(String), opening: 0, debit: 0, credit: 100_00, balance: -100_00 })
    expect((await send(token, 'GET', 'reports/result?month=2026-05')).body.rows).toContainEqual(expect.objectContaining({ id: 'umsatz', month: 100_00, year: 100_00 }))
    expect((await send(token, 'GET', 'reports/open-items?kind=customer&date=2026-06-30')).body.items).toMatchObject([{ account: '10000', number: 'RE-1', open: 119_00 }])
    const page = (await send(token, 'GET', 'journal?limit=1')).body
    expect(page).toMatchObject({ entries: [{ debit: '10000', credit: '8400', amount: 119_00, fixed: false }], next: expect.any(Number) })
    expect((await send(token, 'GET', `journal?after=${page.next}`)).body).toMatchObject({ entries: [{ debit: '4930' }], next: null })
    expect((await send(token, 'GET', 'journal?from=gestern')).status).toBe(400)
    expect((await send(poster, 'GET', 'journal')).status).toBe(403)
  })
})

test('the description names every address, and what comes back fits it', async () => {
  const spec = await (await w.fetch('v1/openapi.json', { headers: { cookie: '' } })).json() as any
  expect(Object.entries(spec.paths).flatMap(([path, ops]) => Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${path}`)).sort()).toEqual(endpoints.map((e) => `${e.method} ${e.path.replace(/:(\w+)/g, '{$1}')}`).sort())
  expect(spec.servers[0].url).toEndWith('/api/v1')
  const { token } = await connect()
  const calls: Record<string, [string, unknown?]> = {
    'GET /client': ['client'], 'POST /documents': ['documents', { file: { name: 'a.txt', content: base64('a') } }], 'POST /invoices': ['invoices', sale], 'POST /postings': ['postings', { postings: [posting] }], 'POST /partners': ['partners', { kind: 'customer', name: 'A' }], 'POST /articles': ['articles', { number: '1', name: 'A', price: 1 }],
    'GET /documents/:id': ['documents/1'], 'GET /postings/:id': ['postings/1'], 'GET /accounts': ['accounts'], 'GET /partners': ['partners'], 'GET /journal': ['journal'], 'GET /reports/trial-balance': ['reports/trial-balance'], 'GET /reports/result': ['reports/result'], 'GET /reports/open-items': ['reports/open-items'],
  }
  expect(Object.keys(calls).sort()).toEqual(endpoints.map((e) => `${e.method} ${e.path}`).sort())
  for (const [name, [path, body]] of Object.entries(calls)) {
    const answer = await send(token, name.split(' ')[0]!, path, body)
    expect(answer.status, `${name}: ${JSON.stringify(answer.body)}`).toBe(200)
    const e = endpoints.find((x) => `${x.method} ${x.path}` === name)!
    expect(e.output.safeParse(answer.body).error?.message, name).toBeUndefined()
  }
})
