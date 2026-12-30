import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { type DocumentKind, saveDocument } from '../../src/server/modules/files/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './person.ts'

/** Search over all clients: every row must be one the person could open. */
let w: World
let a: Client
let b: Client
let closed: Client
const add = (c: Client, title: string, kind: DocumentKind, extra: Record<string, string | number> = {}) => {
  const id = saveDocument(w.db, { clientId: c.id, name: `${title}.txt`, title, mime: 'text/plain', bytes: new TextEncoder().encode(`${c.id}${title}`), kind, date: '2026-05-04', text: `Es geht um die Wärmepumpe im Haus, ${title}. Danach folgt noch viel mehr Text.` })
  w.db.update('documents', id, extra)
  return id
}
const titles = async (p: ReturnType<typeof person>, input: object = {}) => (await p.call('documents.searchAll', { search: 'Wärmepumpe', ...input })).rows.map((r: any) => r.title).sort()

beforeAll(async () => {
  w = await world()
  ;[a, b, closed] = [testClient(w.db, { name: 'Alpha GmbH' }), testClient(w.db, { name: 'Beta GmbH' }), testClient(w.db, { name: 'Closed GmbH' })]
  add(a, 'A-Rechnung', 'invoice_in')
  add(a, 'A-Lohn', 'payroll')
  add(a, 'A-Bescheid', 'assessment')
  add(a, 'A-Intern', 'invoice_in', { internal: 1 })
  add(a, 'A-Brief', 'letter')
  add(a, 'A-Gelöscht', 'invoice_in', { deletedAt: '2026-06-01' })
  add(b, 'B-Lohn', 'payroll')
  add(b, 'B-Quittung', 'receipt')
  add(closed, 'C-Rechnung', 'invoice_in')
})

test('staff find what their rights for each client allow, nothing else', async () => {
  const p = person(w, 'staff', [[a.id, { belege: 'read' }], [b.id, { belege: 'read', lohn: 'read' }]])
  expect(await titles(p)).toEqual(['A-Brief', 'A-Intern', 'A-Rechnung', 'B-Lohn', 'B-Quittung'])
  expect(await titles(p, { clientId: b.id })).toEqual(['B-Lohn', 'B-Quittung'])
  expect(await titles(p, { clientId: closed.id })).toEqual([])
  expect(await titles(p, { kinds: ['payroll'] })).toEqual(['B-Lohn'])
  expect(await titles(p, { year: 2025 })).toEqual([])
})
test('people of a client find only their own companies, without internal papers and drafts', async () => {
  expect(await titles(person(w, 'client', [[a.id, { belege: 'read', lohn: 'read' }]]))).toEqual(['A-Rechnung'])
  expect(await titles(person(w, 'client', [[a.id, { belege: 'read' }], [closed.id, { belege: 'read' }]]))).toEqual(['A-Rechnung', 'C-Rechnung'])
})
test('rights for all clients count too, and an exception for one client narrows them', async () => {
  const p = person(w, 'staff', [[closed.id, { belege: 'none' }]])
  w.db.update('users', p.id, { allClients: 1, perms: JSON.stringify({ belege: 'read' }) })
  expect(await titles(p)).toEqual(['A-Brief', 'A-Intern', 'A-Rechnung', 'B-Quittung'])
})
test('nobody without rights finds anything, employees never', async () => {
  expect(await titles(person(w, 'staff', []))).toEqual([])
  expect(await titles(person(w, 'staff', [[a.id, { rewe: 'write' }]]))).toEqual([])
})
describe('the chief', () => {
  const find = (input: object) => w.call('documents.searchAll', input)
  test('sees all, with the client, a piece of the text and the numbers per client', async () => {
    const r = await find({ search: 'Wärmepumpe' })
    expect(r.count).toBe(8)
    expect(r.clients).toEqual([{ id: a.id, name: 'Alpha GmbH', count: 5 }, { id: b.id, name: 'Beta GmbH', count: 2 }, { id: closed.id, name: 'Closed GmbH', count: 1 }])
    expect(r.rows[0].clientName).toBeString()
    expect(r.rows[0].snippet).toContain('Wärmepumpe')
  })
  test('finds by name, number and amount, and gets nothing without a word', async () => {
    const id = add(b, 'Rechnung Meier', 'invoice_in', { number: 'ME-778', amount: 123_456 })
    for (const search of ['ME-778', '1.234,56', 'meier']) expect((await find({ search })).rows.map((r: any) => r.id), search).toEqual([id])
    expect((await find({ search: ' ' })).rows).toEqual([])
  })
})
