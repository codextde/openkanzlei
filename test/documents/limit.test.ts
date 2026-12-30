import { beforeAll, describe, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { loadUser, makeCtx } from '../../src/server/access.ts'
import type { Client, ClientCtx } from '../../src/server/module.ts'
import { documentText, runTool, toolsFor } from '../../src/server/modules/assistant/tools.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { shareWithClient } from '../../src/server/modules/portal/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './person.ts'

/** A document limited to named people or a group exists for nobody else, whichever way they look for it. */
let w: World
let c: Client
let secret = 0
let plain = 0
let inside: ReturnType<typeof person>
let member: ReturnType<typeof person>
let other: ReturnType<typeof person>
let boss: ReturnType<typeof person>
let owner: ReturnType<typeof person>
let group = 0
const full = { belege: 'write', rewe: 'write', bank: 'write', steuern: 'write', stammdaten: 'write', lohn: 'write' } as const
const add = (name: string, extra: object = {}) => saveDocument(w.db, { clientId: c.id, name, title: name, mime: 'text/plain', bytes: new TextEncoder().encode(name), kind: 'invoice_in', amount: 77_700, date: '2026-04-01', text: `Abfindung Schwarzmeier ${name}`, ...extra })
const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort()
const status = async (p: { cookie: string }, path: string) => (await w.fetch(path, { headers: { cookie: p.cookie } })).status

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
    const staff = () => person(w, 'staff', [[c.id, full]])
  ;[inside, member, other] = [staff(), staff(), staff()]
  boss = person(w, 'staff', [])
  w.db.update('users', boss.id, { role: 'admin' })
  owner = person(w, 'client', [[c.id, full]])
  secret = add('geheim.txt')
  plain = add('offen.txt')
  group = await w.call('documents.saveDocumentGroup', { name: 'Leitung', people: [member.id] })
  await inside.call('documents.setLimit', { clientId: c.id, ids: [secret], people: [inside.id], groups: [group] })
})
const allowed = () => [inside, member]
const denied = () => [other, boss, owner]

test('list, archive counts and the search over all clients', async () => {
  for (const [people, want] of [[allowed(), [secret, plain]], [denied(), [plain]]] as [ReturnType<typeof allowed>, number[]][]) {
    for (const p of people) {
      expect(ids((await p.call('documents.list', { clientId: c.id, search: 'Abfindung' })).rows)).toEqual(want)
      expect(ids((await p.call('documents.searchAll', { search: 'Schwarzmeier' })).rows)).toEqual(want)
      expect((await p.call('documents.searchAll', { search: 'Schwarzmeier' })).count).toBe(want.length)
      expect((await p.call('documents.shelf', { clientId: c.id })).kinds).toEqual([{ kind: 'invoice_in', count: want.length }])
    }
  }
})
test('document, preview, versions and archive', async () => {
  for (const p of allowed()) {
    expect((await p.call('documents.get', { clientId: c.id, id: secret })).limit).toMatchObject({ people: [{ id: inside.id }], groups: [{ name: 'Leitung' }] })
    expect(await status(p, `files/${c.id}/${secret}`)).toBe(200)
  }
  for (const p of denied()) {
    for (const name of ['get', 'text']) await expect(p.call(`documents.${name}`, { clientId: c.id, id: secret })).rejects.toThrow('gibt es nicht')
    await expect(p.call('files.get', { clientId: c.id, id: secret })).rejects.toThrow('gibt es nicht')
    for (const path of [`files/${c.id}/${secret}`, `documents/${c.id}/${secret}/version/1`, `documents/${c.id}/${secret}/xml`, `portal/${c.id}/files/${secret}`]) expect(await status(p, path), path).toBe(404)
    expect(await status(p, `documents/${c.id}/zip?ids=${secret}`)).toBe(400)
  }
  for (const p of [other, boss]) await expect(p.call('documents.setLimit', { clientId: c.id, ids: [secret], people: [], groups: [] })).rejects.toThrow('gibt es nicht')
})
test('the export of the client, taken by the client and by the head of the firm', async () => {
  for (const p of [owner, boss]) {
    const files = unzipSync(new Uint8Array(await (await w.fetch(`system/export/${c.id}`, { headers: { cookie: p.cookie } })).arrayBuffer()))
    expect(Object.keys(files).filter((n) => n.startsWith('belege/')).map((n) => n.split('-').at(-1))).toEqual(['offen.txt'])
    expect(strFromU8(files['daten/documents.csv']!)).not.toContain('geheim.txt')
    if (p === boss) expect(strFromU8(files['LIESMICH.txt']!)).toContain('Ein Dokument ist auf einzelne Personen beschränkt')
  }
})
test('the assistant', () => {
  const ctx = (id: number) => ({ ...makeCtx(w.db, loadUser(w.db, id)!, c.id), client: c, clientId: c.id }) as ClientCtx
  const ask = (id: number) => runTool(ctx(id), toolsFor(ctx(id)), 'belege_suchen', { suche: 'Abfindung', art: '', jahr: 0, nur_offene: false }).text
  for (const p of allowed()) (expect(ask(p.id)).toContain('geheim.txt'), expect(documentText(ctx(p.id), secret)).toContain('Schwarzmeier'))
  for (const p of denied()) (expect(ask(p.id)).not.toContain('geheim.txt'), expect(() => documentText(ctx(p.id), secret)).toThrow('gibt es nicht'))
})
test('the exchange folder and the lists other modules offer to pick from', async () => {
  shareWithClient(w.db, { clientId: c.id, documentId: plain, userId: inside.id })
  const shared = add('geteilt.txt')
  shareWithClient(w.db, { clientId: c.id, documentId: shared, userId: inside.id })
  await inside.call('documents.setLimit', { clientId: c.id, ids: [shared], people: [inside.id], groups: [] })
  expect((await owner.call('portal.shares', { clientId: c.id })).rows.map((r: any) => r.documentId)).toEqual([plain])
  expect(await status(owner, `portal/${c.id}/files/${shared}`)).toBe(404)
  const names = async (p: ReturnType<typeof person>) => (await p.call('portal.shareable', { clientId: c.id, text: '' })).map((d: any) => d.id)
  expect(await names(inside)).toContain(secret)
  for (const p of [other, boss]) expect(await names(p)).not.toContain(secret)
  await expect(other.call('portal.shareDocument', { clientId: c.id, documentId: secret })).rejects.toThrow('gibt es nicht')
})
describe('changing the limit', () => {
  test('somebody must be left who may see it', async () => {
    const stranger = person(w, 'staff', [])
    await expect(inside.call('documents.setLimit', { clientId: c.id, ids: [secret], people: [stranger.id], groups: [] })).rejects.toThrow('darf niemand')
    expect((await inside.call('documents.get', { clientId: c.id, id: secret })).limit.people).toHaveLength(1)
  })
  test('a group that protects papers cannot be widened from outside, nor deleted', async () => {
    w.db.update('users', other.id, { perms: JSON.stringify({ kanzlei: 'write', belege: 'write' }) })
    await expect(other.call('documents.saveDocumentGroup', { id: group, name: 'Leitung', people: [other.id] })).rejects.toThrow('schützt Dokumente')
    await expect(w.call('documents.removeDocumentGroup', { id: group })).rejects.toThrow('schützt ein Dokument')
  })
  test('the head of the firm sees that limited papers exist, and can let themselves in with a reason that everybody hears', async () => {
    const seen = await boss.call('documents.limitedDocuments', {})
    expect(seen.find((d: any) => d.id === secret)).toMatchObject({ mine: false, orphan: false, groups: ['Leitung'] })
    expect(JSON.stringify(seen)).not.toContain('geheim')
    await expect(other.call('documents.takeAccess', { id: secret, reason: 'Ich will das sehen' })).rejects.toThrow('Kanzleileitung')
    await boss.call('documents.takeAccess', { id: secret, reason: 'Vertretung im Urlaub' })
    expect((await boss.call('documents.get', { clientId: c.id, id: secret })).id).toBe(secret)
    for (const p of allowed()) expect(w.db.value<string>('SELECT title FROM notices WHERE userId = ? ORDER BY id DESC', [p.id])).toContain('Zugriff auf ein beschränktes Dokument')
    expect(w.db.value<string>("SELECT data FROM auditLog WHERE action = 'takeAccess'")).toContain('Vertretung im Urlaub')
  })
  test('without names it is open again', async () => {
    await inside.call('documents.setLimit', { clientId: c.id, ids: [secret], people: [], groups: [] })
    expect((await other.call('documents.get', { clientId: c.id, id: secret })).limit).toBeNull()
  })
})
