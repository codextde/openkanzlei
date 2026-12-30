import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let boss: Actor
beforeEach(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  boss = await person(w, { email: 'boss@alpha.example', name: 'Berta Boss', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write', bank: 'read' }, approve: false, manage: true }] })
})
const invite = (who: Actor, extra: object = {}) => who.call('portal.invitePerson', { clientId: a.id, name: 'Nina Neu', email: 'nina@alpha.example', perms: { stammdaten: 'read', belege: 'write' }, approve: false, ...extra })

describe('the administrator of a client adds people of the own company', () => {
  test('a new person gets the rights and a link; the firm is told and the log has it', async () => {
    const r = await invite(boss)
    expect(r.link).toHaveLength(43)
    expect(w.db.one("SELECT u.kind, u.role, u.allClients, a.perms, a.approve, a.manage FROM users u JOIN clientAccess a ON a.userId = u.id WHERE email = 'nina@alpha.example'")).toEqual({ kind: 'client', role: 'client', allClients: 0, perms: '{"stammdaten":"read","belege":"write"}', approve: 0, manage: 0 })
    expect(w.db.value<string>("SELECT title FROM notices WHERE userId = 1 ORDER BY id DESC")).toBe('Berta Boss hat Nina Neu eingeladen')
    expect(w.db.value<number>("SELECT COUNT(*) FROM auditLog WHERE action = 'invite' AND entity = 'user' AND clientId = ?", [a.id])).toBe(1)
  })
  test('never more than the own rights, never for another client, never without being the administrator', async () => {
    await expect(invite(boss, { perms: { lohn: 'read' } })).rejects.toThrow('Mehr Rechte')
    await expect(invite(boss, { perms: { belege: 'commit' } })).rejects.toThrow('Mehr Rechte')
    await expect(invite(boss, { approve: true })).rejects.toThrow('Freigeben')
    await expect(invite(boss, { clientId: b.id })).rejects.toThrow('Recht')
    const plain = await person(w, { email: 'paul@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write' } }] })
    await expect(invite(plain)).rejects.toThrow('andere Person')
    expect(w.db.value<number>("SELECT COUNT(*) FROM users WHERE email = 'nina@alpha.example'")).toBe(0)
  })
  test('the firm sets how many; zero means only the firm invites', async () => {
    await w.call('portal.setSeats', { clientId: a.id, seats: 2 })
    await invite(boss)
    await expect(invite(boss, { email: 'zwei@alpha.example' })).rejects.toThrow('2 Zugänge')
    await w.call('portal.setSeats', { clientId: a.id, seats: 0 })
    await expect(invite(boss, { email: 'drei@alpha.example' })).rejects.toThrow('nur Ihre Kanzlei')
    await expect(boss.call('portal.setSeats', { clientId: a.id, seats: 50 })).rejects.toThrow('Recht')
    // Three at once do not slip through the limit.
    await w.call('portal.setSeats', { clientId: a.id, seats: 3 })
    const tries = await Promise.allSettled([1, 2, 3].map((n) => invite(boss, { email: `n${n}@alpha.example` })))
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1)
  })
  test('addresses of the firm, of employees and of strangers get the same answer, and nothing changes for them', async () => {
    await person(w, { email: 'carl@test.example', kind: 'staff', role: 'staff', perms: { kanzlei: 'read' } })
    await person(w, { email: 'emil@alpha.example', kind: 'employee', role: 'employee' })
    const told = await Promise.all(['carl@test.example', 'emil@alpha.example'].map((email) => invite(boss, { email }).catch((e: Error) => e.message)))
    expect(new Set(told).size).toBe(1)
    expect(told[0]).toContain('Kanzlei')
    expect(w.db.value<number>("SELECT COUNT(*) FROM clientAccess a JOIN users u ON u.id = a.userId WHERE u.email IN ('carl@test.example','emil@alpha.example')")).toBe(0)
  })
  test('an account that is in use elsewhere is not handed over: no link is shown', async () => {
    await person(w, { email: 'gast@beta.example', clients: [{ clientId: b.id, perms: { stammdaten: 'read' } }] })
    await expect(invite(boss, { email: 'gast@beta.example' })).rejects.toThrow()
    expect(w.db.value<number>("SELECT COUNT(*) FROM clientAccess a JOIN users u ON u.id = a.userId WHERE u.email = 'gast@beta.example'")).toBe(1)
  })
  test('the same person twice is refused', async () => {
    await invite(boss)
    await expect(invite(boss)).rejects.toThrow('schon einen Zugang')
  })
})
