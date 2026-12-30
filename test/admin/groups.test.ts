import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { allowed, levelsAt, loadUser, visibleClients } from '../../src/server/access.ts'
import type { Client, Permissions } from '../../src/server/module.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { forgetViews } from '../../src/server/modules/system/views.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const now = new Date().toISOString()
let w: World
let [a, b, c] = [] as unknown as [Client, Client, Client]
let ida: number
const as = async (userId: number, name: string, input: unknown = {}) => {
  const response = await w.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${createSession(w.db, userId)}` }, body: JSON.stringify(input) })
  const body = (await response.json()) as { error?: string }
  if (!response.ok) throw new Error(body.error)
  return body as any
}
const person = (name: string, kind: string, perms: Permissions = {}, extra: Record<string, unknown> = {}) => w.db.insert('users', { name, email: `${name.toLowerCase()}@test.example`, kind, role: kind === 'staff' ? 'staff' : 'client', perms: JSON.stringify(perms), createdAt: now, ...extra })

beforeAll(async () => {
  w = await world()
  ;[a, b, c] = [testClient(w.db, { name: 'Ahorn GmbH' }), testClient(w.db, { name: 'Birke GmbH' }), testClient(w.db, { name: 'Cypresse GmbH' })]
  ida = person('Ida', 'staff', { stammdaten: 'read' })
})

describe('Mandantengruppen', () => {
  let group: number
  const may = (permission: Parameters<typeof allowed>[2], client: Client) => allowed(w.db, loadUser(w.db, ida)!, permission, client.id)
  test('eine Gruppe öffnet ihre Mandanten, mit ihren Rechten und nur diese', async () => {
    expect(visibleClients(w.db, loadUser(w.db, ida)!, 'stammdaten:read')).toEqual([])
    group = (await w.call('clients.saveGroup', { name: 'Team Süd', clientIds: [a.id, b.id], people: [{ userId: ida, perms: { rewe: 'write' } }] })).id
    expect(visibleClients(w.db, loadUser(w.db, ida)!, 'rewe:write').sort()).toEqual([a.id, b.id].sort())
    expect([may('rewe:write', a), may('rewe:commit', a), may('stammdaten:read', a), may('lohn:read', a), may('rewe:read', c)]).toEqual([true, false, true, false, false])
    expect((await as(ida, 'clients.list')).map((x: { id: number }) => x.id).sort()).toEqual([a.id, b.id].sort())
    await expect(as(ida, 'clients.get', { clientId: c.id })).rejects.toThrow()
  })
  test('wer in zwei Gruppen ist, hat an gemeinsamen Mandanten das stärkere Recht', async () => {
    await w.call('clients.saveGroup', { name: 'Abschlüsse', clientIds: [b.id, c.id], people: [{ userId: ida, perms: { rewe: 'commit', abschluss: 'write' } }] })
    expect([may('rewe:commit', a), may('rewe:commit', b), may('abschluss:write', b), may('abschluss:read', a)]).toEqual([false, true, true, false])
  })
  test('was bei einem Mandanten einzeln eingetragen ist, geht vor', () => {
    w.db.insert('clientAccess', { userId: ida, clientId: b.id, perms: JSON.stringify({ rewe: 'read' }) })
    expect([may('rewe:read', b), may('rewe:write', b), may('abschluss:write', b)]).toEqual([true, false, true])
    expect(levelsAt(w.db, loadUser(w.db, ida)!, b.id).rewe).toBe('read')
    w.db.run('DELETE FROM clientAccess WHERE userId = ?', [ida])
  })
  test('ein neuer Mandant der Gruppe zählt sofort, ein entfernter nicht mehr', async () => {
    await w.call('clients.saveGroup', { id: group, name: 'Team Süd', clientIds: [c.id], people: [{ userId: ida, perms: { rewe: 'write' } }] })
    expect([may('rewe:write', a), may('rewe:write', c)]).toEqual([false, true])
    await w.call('clients.removeGroup', { id: group })
    expect(w.db.value('SELECT COUNT(*) FROM clientGroupAccess WHERE groupId = ?', [group])).toBe(0)
  })
  test('Nachrichten gehen an die Gruppe; wer ohnehin alle betreut, verdrängt durch eine Gruppe niemanden', async () => {
    const { peopleOf } = await import('../../src/server/modules/portal/service.ts')
    const olga = person('Olga', 'staff', { stammdaten: 'read' }, { allClients: 1 })
    const { id } = await w.call('clients.saveGroup', { name: 'Lohn', clientIds: [a.id], people: [{ userId: olga, perms: { lohn: 'read' } }] })
    expect(peopleOf(w.db, a.id, 'firm').sort()).toEqual([1, olga].sort())
    await w.call('clients.saveGroup', { id, name: 'Lohn', clientIds: [a.id], people: [{ userId: olga, perms: { lohn: 'read' } }, { userId: ida, perms: {} }] })
    expect(peopleOf(w.db, a.id, 'firm')).toEqual([ida])
    await w.call('clients.removeGroup', { id })
  })
  test('nur Personen der Kanzlei, nur vorhandene Mandanten, jeder Name einmal, und nur durch die Administration', async () => {
    const guest = person('Gustav', 'client')
    const base = { name: 'Neu', clientIds: [a.id], people: [] as unknown[] }
    await expect(w.call('clients.saveGroup', { ...base, people: [{ userId: guest, perms: {} }] })).rejects.toThrow('arbeitet nicht')
    await expect(w.call('clients.saveGroup', { ...base, clientIds: [9999] })).rejects.toThrow('gibt es nicht')
    await expect(w.call('clients.saveGroup', { ...base, clientIds: [] })).rejects.toThrow('mindestens einen')
    await expect(w.call('clients.saveGroup', { ...base, name: 'Abschlüsse' })).rejects.toThrow('gibt es schon')
    await expect(as(ida, 'clients.saveGroup', base)).rejects.toThrow()
    await expect(as(ida, 'clients.groups')).rejects.toThrow()
  })
})

describe('Wer hat was geöffnet', () => {
  let gast: number
  let document: number
  const views = (input: unknown = {}) => w.call<{ user: string; client: string | null; kind: string; title: string; count: number; userKind: string }[]>('system.views', input)
  beforeAll(async () => {
    gast = person('Greta', 'client')
    w.db.insert('clientAccess', { userId: gast, clientId: a.id, perms: JSON.stringify({ stammdaten: 'read', belege: 'read', rewe: 'read' }) })
    const { saveDocument } = await import('../../src/server/modules/files/service.ts')
    document = saveDocument(w.db, { clientId: a.id, name: 'Mietvertrag.pdf', title: 'Mietvertrag', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 Test'), kind: 'invoice_in', status: 'booked', source: 'upload', userId: 1 })
  })
  test('ein geöffnetes Dokument steht einmal am Tag da, mit der Zahl der Aufrufe', async () => {
    for (let i = 0; i < 3; i++) expect((await w.fetch(`files/${a.id}/${document}`, { headers: { cookie: `ok_session=${createSession(w.db, gast)}` } })).status).toBe(200)
    expect(await views({ userId: gast })).toMatchObject([{ user: 'Greta', userKind: 'client', client: 'Ahorn GmbH', kind: 'document', title: 'Mietvertrag.pdf', count: 3 }])
  })
  test('eine Auswertung am Bildschirm zählt auch, eine abgelehnte Anfrage nicht', async () => {
    await as(gast, 'reports.bwa', { clientId: a.id, fiscalYearId: w.db.value('SELECT id FROM fiscalYears WHERE clientId = ?', [a.id]), month: '2026-03' })
    await expect(as(gast, 'reports.bwa', { clientId: b.id, fiscalYearId: 1, month: '2026-03' })).rejects.toThrow()
    expect((await w.fetch(`files/${b.id}/${document}`, { headers: { cookie: `ok_session=${createSession(w.db, gast)}` } })).status).toBeGreaterThanOrEqual(400)
    expect((await views({ kind: 'report' })).map((v) => [v.user, v.client])).toEqual([['Greta', 'Ahorn GmbH']])
  })
  test('die Suche filtert, die Tabelle enthält dasselbe, und nur die Administration kommt heran', async () => {
    expect(await views({ text: 'mietv' })).toHaveLength(1)
    expect(await views({ clientId: b.id })).toEqual([])
    expect(await views({ to: '2020-01-01' })).toEqual([])
    expect(await (await w.fetch('system/views.csv?kind=document')).text()).toContain('Mietvertrag.pdf')
    for (const id of [ida, gast]) {
      await expect(as(id, 'system.views')).rejects.toThrow()
      expect((await w.fetch('system/views.csv', { headers: { cookie: `ok_session=${createSession(w.db, id)}` } })).status).toBe(403)
    }
  })
  test('nach einem Jahr ist der Eintrag weg', async () => {
    w.db.run("UPDATE viewLog SET day = '2020-01-01' WHERE entity = 'document'")
    forgetViews(w.db)
    expect((await views()).map((v) => v.kind)).toEqual(['report'])
  })
})
