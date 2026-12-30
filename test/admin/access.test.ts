import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { totp } from '../../src/server/modules/system/auth.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, actor, person, signIn } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let staff: Actor
let partner: Actor
let outside: Actor
beforeAll(async () => {
  w = await world()
  a = testClient(w.db)
  b = testClient(w.db)
  staff = await person(w, { email: 'staff@kanzlei.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'write', rewe: 'write', kanzlei: 'write' }, clients: [{ clientId: a.id, perms: {} }] })
  partner = await person(w, { email: 'partner@kanzlei.example', kind: 'staff', role: 'partner', allClients: true })
  outside = await person(w, { email: 'kunde@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', kanzlei: 'commit', beratung: 'commit' } }] })
})
const now = () => Math.floor(Date.now() / 30_000)
const codeOf = (secret: string, step = now()) => totp(secret, step)

describe('sign-in', () => {
  test('the same answer for unknown, blocked and wrong', async () => {
    const wrong = [await signIn(w, 'niemand@kanzlei.example'), await signIn(w, 'staff@kanzlei.example', {}, 'falsch-falsch')]
    expect(wrong.map((r) => [r.response.status, r.body.error])).toEqual([[401, 'E-Mail oder Passwort stimmt nicht.'], [401, 'E-Mail oder Passwort stimmt nicht.']])
    const forgot = await Promise.all(['niemand@kanzlei.example', 'staff@kanzlei.example'].map((email) => w.call('system.forgotPassword', { email })))
    expect(forgot).toEqual([true, true])
  })

  test('eight wrong passwords lock this address for one person, not the others', async () => {
    const { response } = await signIn(w, 'opfer@kanzlei.example')
    expect(response.status).toBe(401)
    for (let n = 0; n < 7; n++) await signIn(w, 'opfer@kanzlei.example')
    expect((await signIn(w, 'opfer@kanzlei.example')).response.status).toBe(429)
    expect((await signIn(w, 'staff@kanzlei.example')).response.status).toBe(200)
  })

  test('an invitation works once, and ends old sessions', async () => {
    const { id, invite } = await w.call('system.saveUser', { email: 'neu@kanzlei.example', name: 'Neu', kind: 'staff', role: 'staff' })
    expect(await w.call('system.invite', { token: invite })).toEqual({ name: 'Neu', email: 'neu@kanzlei.example' })
    await expect(w.call('system.acceptInvite', { token: invite, password: 'kurz' })).rejects.toThrow('10 Zeichen')
    expect(await w.call('system.acceptInvite', { token: invite, password: 'sehr-geheim-1' })).toEqual({ signedIn: true })
    await expect(w.call('system.acceptInvite', { token: invite, password: 'sehr-geheim-2' })).rejects.toThrow('schon benutzt')
    const session = actor(w, id, (await signIn(w, 'neu@kanzlei.example')).cookie)
    await session.call('system.me')
    const again = await w.call('system.renewInvite', { id, block: true })
    await expect(session.call('system.me')).rejects.toThrow('anmelden')
    expect((await signIn(w, 'neu@kanzlei.example')).response.status).toBe(401)
    w.db.run("UPDATE users SET inviteExpires = '2026-01-01T00:00:00Z' WHERE id = ?", [id])
    await expect(w.call('system.invite', { token: again.invite })).rejects.toThrow('abgelaufen')
  })

  test('changing the password ends the other sessions, signing out ends this one', async () => {
    const one = await signIn(w, 'partner@kanzlei.example')
    const two = await signIn(w, 'partner@kanzlei.example')
    const first = actor(w, partner.id, one.cookie)
    const second = actor(w, partner.id, two.cookie)
    expect((await first.call('system.sessions')).filter((s: { current: boolean }) => s.current)).toHaveLength(1)
    await expect(first.call('system.changePassword', { current: 'falsch-falsch', next: 'noch-geheimer-1' })).rejects.toThrow('jetzige Passwort')
    expect((await first.call('system.changePassword', { current: 'sehr-geheim-1', next: 'noch-geheimer-1' })).ended).toBeGreaterThanOrEqual(2)
    await first.call('system.me')
    await expect(second.call('system.me')).rejects.toThrow('anmelden')
    await first.call('system.logout')
    await expect(first.call('system.me')).rejects.toThrow('anmelden')
    partner = actor(w, partner.id, (await signIn(w, 'partner@kanzlei.example', {}, 'noch-geheimer-1')).cookie)
  })
})

describe('two factors', () => {
  test('a code works once, recovery codes too', async () => {
    const p = await person(w, { email: 'zwei@kanzlei.example', kind: 'staff', role: 'staff' })
    const { secret, uri, qr } = await p.call('system.startTwoFactor')
    expect(uri).toContain(secret)
    expect(qr).toStartWith('<svg')
    await expect(p.call('system.enableTwoFactor', { secret, code: '000000' })).rejects.toThrow('Code')
    const { recovery } = await p.call('system.enableTwoFactor', { secret, code: codeOf(secret, now() - 1) })
    expect(recovery).toHaveLength(8)
    expect((await signIn(w, 'zwei@kanzlei.example')).body).toEqual({ needsCode: true })
    const code = codeOf(secret)
    expect((await signIn(w, 'zwei@kanzlei.example', { code })).cookie).not.toBe('')
    expect((await signIn(w, 'zwei@kanzlei.example', { code })).response.status).toBe(401)
    expect((await signIn(w, 'zwei@kanzlei.example', { code: recovery[0] })).cookie).not.toBe('')
    expect((await signIn(w, 'zwei@kanzlei.example', { code: recovery[0] })).response.status).toBe(401)
    expect((await p.call('system.account')).recovery).toBe(7)
    // A new password by link does not get around the second factor.
    const { invite } = await w.call('system.renewInvite', { id: p.id })
    expect(await w.call('system.acceptInvite', { token: invite, password: 'sehr-geheim-1' })).toEqual({ signedIn: false })
    await w.call('system.resetTwoFactor', { id: p.id })
    expect((await signIn(w, 'zwei@kanzlei.example')).cookie).not.toBe('')
  })

  test('the firm can demand it: no session without', async () => {
    await expect(w.call('system.saveSecurity', { force: 'staff' })).rejects.toThrow('eigenen zweiten Faktor')
    const mine = await w.call('system.startTwoFactor')
    await w.call('system.enableTwoFactor', { secret: mine.secret, code: codeOf(mine.secret) })
    await w.call('system.saveSecurity', { force: 'staff' })
    await expect(staff.call('system.me')).rejects.toThrow('anmelden')
    await outside.call('system.me')
    const first = await signIn(w, 'staff@kanzlei.example')
    expect(first.cookie).toBe('')
    expect(first.body.enroll.secret).toMatch(/^[A-Z2-7]{32}$/)
    const { secret } = first.body.enroll
    expect((await signIn(w, 'staff@kanzlei.example', { secret, code: '000000' })).response.status).toBe(401)
    const done = await signIn(w, 'staff@kanzlei.example', { secret, code: codeOf(secret) })
    expect(done.body.recovery).toHaveLength(8)
    staff = actor(w, staff.id, done.cookie)
    await expect(staff.call('system.disableTwoFactor', { password: 'sehr-geheim-1' })).rejects.toThrow('verlangt')
    await w.call('system.saveSecurity', { force: 'none' })
    partner = actor(w, partner.id, (await signIn(w, 'partner@kanzlei.example', {}, 'noch-geheimer-1')).cookie)
  })
})

describe('nobody gets more rights than given', () => {
  test('administration is closed to everybody but the admin', async () => {
    const admin = ['users', 'saveUser', 'setAccess', 'renewInvite', 'mailInvite', 'resetTwoFactor', 'signOutUser', 'security', 'saveSecurity', 'firmSettings', 'saveFirm', 'saveLogo', 'saveUrl', 'saveMail', 'testMail', 'audit', 'auditFilters',
      'webhooks', 'saveWebhook', 'deleteWebhook', 'testWebhook', 'backups', 'saveBackup', 'showBackupPassword', 'backupNow', 'testBackup', 'retentions', 'setHold', 'deleteClient', 'deletions', 'systemStatus', 'checkSystem', 'runJob', 'jobErrors']
    const sample: Record<string, unknown> = {
      email: 'staff@kanzlei.example', name: 'Staff', kind: 'staff', role: 'admin', id: staff.id, userId: staff.id, clientId: b.id, access: null, force: 'none', firm: {}, logo: null, url: 'https://x.example', mail: null, to: 'x@x.example', origin: 'https://x.example',
      events: ['entry.posted'], enabled: false, dir: '/tmp/x', hour: 1, daily: 1, monthly: 1, password: 'sehr-geheim-1x', hold: '', number: 1, key: 'x',
    }
    for (const who of [staff, partner, outside]) for (const name of admin) {
      await expect(who.call(`system.${name}`, name === 'audit' ? {} : sample)).rejects.toThrow('nur die Administration')
    }
    for (const path of ['system/audit.csv', 'system/backups/1', 'system/deletions/1', 'system/activities.pdf', 'system/letterhead.pdf']) for (const who of [staff, partner, outside]) expect((await who.fetch(path)).status).toBe(403)
  })

  test('a client login stays inside its company, whatever is stored', async () => {
    await expect(outside.call('clients.get', { clientId: b.id })).rejects.toThrow('gibt es nicht')
    await expect(outside.call('clients.update', { clientId: a.id, name: 'Meins' })).rejects.toThrow('Recht')
    // "kanzlei" and "beratung" are stored above, but never open to people outside.
    expect((await outside.call('clients.get', { clientId: a.id })).access).toMatchObject({ kanzlei: 'none', beratung: 'none', stammdaten: 'read' })
    for (const name of ['clients.create', 'clients.nextNumber', 'system.staff']) await expect(outside.call(name, {})).rejects.toThrow()
    for (const name of ['clients.access', 'clients.history']) await expect(outside.call(name, { clientId: a.id })).rejects.toThrow('nur Ihre Kanzlei')
  })

  test('staff see only their clients', async () => {
    expect((await staff.call('clients.list')).map((c: { id: number }) => c.id)).toEqual([a.id])
    await expect(staff.call('clients.update', { clientId: b.id, name: 'Neuer Name' })).rejects.toThrow('Recht')
    await expect(staff.call('clients.copySetup', { clientId: a.id, fromId: b.id })).rejects.toThrow('Recht')
    await expect(staff.call('clients.removeYear', { clientId: a.id, id: 1 })).rejects.toThrow('Recht')
  })

  test('roles must fit the kind, the last admin stays admin', async () => {
    await expect(w.call('system.saveUser', { email: 'x@y.example', name: 'Xaver', kind: 'client', role: 'admin' })).rejects.toThrow('Rolle')
    await expect(w.call('system.saveUser', { email: 'x@y.example', name: 'Xaver', kind: 'staff', role: 'client' })).rejects.toThrow('Rolle')
    const me = await w.call('system.me')
    await expect(w.call('system.saveUser', { id: me.id, email: me.email, name: me.name, kind: 'staff', role: 'staff' })).rejects.toThrow('nicht herabstufen')
    const { id } = await w.call('system.saveUser', { email: 'client@y.example', name: 'Klient', kind: 'client', role: 'client', allClients: true, perms: { rewe: 'commit' } })
    expect(w.db.one('SELECT allClients, perms FROM users WHERE id = ?', [id])).toEqual({ allClients: 0, perms: '{}' })
  })

  test('a password typed as the name of a key is refused', async () => {
    await expect(staff.call('system.createToken', { name: 'sehr-geheim-1', password: 'sehr-geheim-1' })).rejects.toThrow('Hier steht Ihr Passwort')
    expect(await staff.call('system.tokens')).toEqual([])
  })

  test('blocking a person ends sessions and API tokens at once', async () => {
    const { token } = await staff.call('system.createToken', { name: 'Auswertung', password: 'sehr-geheim-1' })
    const byToken = (name: string, input: unknown = {}) => w.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, cookie: '' }, body: JSON.stringify(input) })
    expect((await byToken('clients.list')).status).toBe(200)
    // A token reads data, but it cannot make itself permanent.
    for (const [name, input] of [['system.createToken', { name: 'x' }], ['system.startTwoFactor', {}], ['system.changePassword', { current: 'sehr-geheim-1', next: 'sehr-geheim-2' }], ['system.changeEmail', { email: 'a@b.example', password: 'sehr-geheim-1' }], ['system.endSessions', {}]] as const) expect((await byToken(name, input)).status).toBe(403)
    const row = (await w.call('system.users')).find((u: { id: number }) => u.id === staff.id)
    await w.call('system.saveUser', { ...row, active: false })
    expect((await byToken('clients.list')).status).toBe(401)
    await expect(staff.call('system.me')).rejects.toThrow('anmelden')
  })
})
