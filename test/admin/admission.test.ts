import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { getClient } from '../../src/server/access.ts'
import * as mail from '../../src/server/mail.ts'
import { AppError, type Client } from '../../src/server/module.ts'
import { deleteClient } from '../../src/server/modules/system/deletion.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { staffMember } from '../hr/helpers.ts'
import { testClient, type World, world } from '../helpers.ts'
import { type Actor, actor, signIn } from './actors.ts'

setDefaultTimeout(60_000)
const victim = 'opfer@post.example'
const origin = 'http://localhost'
const sent: mail.Mail[] = []
let fails = false
const send = spyOn(mail, 'sendMail')
beforeAll(() => {
  send.mockImplementation(async (_db, m) => {
    if (fails) throw new AppError('Die E-Mail ging nicht raus.')
    sent.push(m)
  })
})
afterAll(() => send.mockRestore())

let w: World
let a: Client
let b: Client
beforeEach(async () => {
  sent.length = 0
  fails = false
  w = await world()
  a = testClient(w.db)
  b = testClient(w.db)
})
const mailServer = () => {
  setSetting(w.db, 'mail', { host: 'mail.example', port: 465, user: 'x', password: 'x', from: 'kanzlei@test.example' })
  setSetting(w.db, 'url', 'https://portal.test.example')
}
const tokenIn = (text: string) => text.match(/einladung=([\w-]+)/)![1]!
const accept = async (token: string, password: string): Promise<Actor> => {
  const response = await w.fetch('system.acceptInvite', { method: 'POST', headers: { 'content-type': 'application/json', cookie: '' }, body: JSON.stringify({ token, password }) })
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
  return actor(w, 0, response.headers.get('set-cookie')?.split(';')[0] ?? '')
}
const passkey = (userId: number) => w.db.insert('passkeys', { userId, credentialId: crypto.randomUUID(), publicKey: 'x', name: 'Fremdes Telefon', createdAt: today() })
const idOf = (email: string) => w.db.value<number>('SELECT id FROM users WHERE email = ?', [email])!

const auditor = (client: Client) => w.call('exchange.addAuditor', { clientId: client.id, name: 'Petra Prüferin', email: victim, office: 'Finanzamt', start: '2026-01-01', end: '2026-12-31', validFrom: today(), validUntil: addDays(today(), 30), origin })
const employee = (client: Client, extra: object = {}) => w.call('hr.openAccess', { clientId: client.id, employeeId: staffMember(w, client), email: victim, origin, ...extra })

interface Place {
  name: string
  /** Somebody of client a registers the address of another person and takes the link. */
  register(): Promise<string>
  /** Client b invites the person who owns the address. */
  invite(): Promise<unknown>
  /** What the account opens. */
  sees(who: Actor): Promise<number>
}
const rooms = async (who: Actor) => (await who.call('exchange.rooms')).length
const jobs = async (who: Actor) => w.db.value<number>('SELECT COUNT(*) FROM employees WHERE userId = ?', [(await who.call('system.me')).id])!
const companies = async (who: Actor) => (await who.call('clients.list')).length
const places: Place[] = [
  { name: 'tax auditor', register: async () => tokenIn((await auditor(a)).link), invite: () => auditor(b), sees: rooms },
  { name: 'employee', register: async () => (await employee(a)).invite, invite: () => employee(b), sees: jobs },
  {
    name: 'person of a client', sees: companies,
    register: async () => (await w.call('system.saveUser', { email: victim, name: 'Opfer', kind: 'client', role: 'client', clients: [{ clientId: a.id, perms: { stammdaten: 'read' } }] })).invite,
    invite: () => w.call('system.setAccess', { userId: idOf(victim), clientId: b.id, access: { perms: { stammdaten: 'read' } } }),
  },
]

for (const place of places) describe(`somebody registered the address of this person first: ${place.name}`, () => {
  test('without a mail server the second client is refused, and nothing opens', async () => {
    const attacker = await accept(await place.register(), 'angreifer-1')
    expect(await place.sees(attacker)).toBe(1)
    await expect(place.invite()).rejects.toThrow('per E-Mail bestätigen')
    // A mail server alone does not help: the address of the program must not come from whoever invites.
    setSetting(w.db, 'mail', { host: 'mail.example', port: 465, user: 'x', password: 'x', from: 'kanzlei@test.example' })
    await expect(place.invite()).rejects.toThrow('per E-Mail bestätigen')
    expect(await place.sees(attacker)).toBe(1)
    expect(sent).toEqual([])
  })

  test('with one the access starts when the owner of the address uses the mailed link, and the other person is out', async () => {
    const attacker = await accept(await place.register(), 'angreifer-1')
    const id = idOf(victim)
    const { token: apiKey } = await attacker.call('system.createToken', { name: 'Hintertür', password: 'angreifer-1' })
    passkey(id)
    mailServer()
    const answer = await place.invite()
    expect(await place.sees(attacker)).toBe(1)
    expect(sent.map((m) => m.to)).toEqual([victim])
    const token = tokenIn(sent[0]!.text)
    expect(sent[0]!.text).toContain('https://portal.test.example/?einladung=')
    expect(JSON.stringify(answer)).not.toContain(token)

    const owner = await accept(token, 'eigenes-passwort-1')
    expect(await place.sees(owner)).toBe(2)
    await expect(attacker.call('system.me')).rejects.toThrow('anmelden')
    expect((await signIn(w, victim, {}, 'angreifer-1')).response.status).toBe(401)
    expect((await w.fetch('system.me', { method: 'POST', headers: { cookie: '', authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    expect(w.db.value('SELECT COUNT(*) FROM passkeys WHERE userId = ?', [id])).toBe(0)
  })

  test('taking the account to another address takes no access along', async () => {
    const attacker = await accept(await place.register(), 'angreifer-1')
    mailServer()
    await place.invite()
    await attacker.call('system.changeEmail', { email: 'angreifer@post.example', password: 'angreifer-1' })
    await expect(accept(tokenIn(sent[0]!.text), 'angreifer-2')).rejects.toThrow('abgelaufen')
    await w.call('system.forgotPassword', { email: 'angreifer@post.example' })
    await Bun.sleep(20)
    expect(await place.sees(await accept(tokenIn(sent[1]!.text), 'angreifer-3'))).toBe(1)
  })
})

describe('when an address counts as confirmed', () => {
  const confirmed = () => w.db.value<string | null>('SELECT mailConfirmedAt FROM users WHERE email = ?', [victim]) !== null
  const reset = async () => {
    await w.call('system.forgotPassword', { email: victim })
    await Bun.sleep(20)
    return tokenIn(sent.at(-1)!.text)
  }

  test('after a mailed link: the next client opens at once. A link somebody has seen takes that back', async () => {
    mailServer()
    const { invite, mailed } = await employee(a, { mail: true })
    expect([invite, mailed]).toEqual([null, true])
    const owner = await accept(tokenIn(sent[0]!.text), 'eigenes-passwort-1')
    expect(confirmed()).toBe(true)
    expect(await employee(b)).toEqual({ invite: null, mailed: false, waiting: false })
    expect(await jobs(owner)).toBe(2)
    expect(sent).toHaveLength(1)

    const shown = await w.call('system.renewInvite', { id: idOf(victim) })
    await accept(shown.invite, 'eigenes-passwort-2')
    expect(confirmed()).toBe(false)
    expect((await employee(testClient(w.db))).waiting).toBe(true)
  })

  test('a forgotten password does not get rid of passkeys, and with them proves nothing', async () => {
    await accept((await employee(a)).invite, 'angreifer-1')
    passkey(idOf(victim))
    mailServer()
    await accept(await reset(), 'eigenes-passwort-1')
    expect(confirmed()).toBe(false)
    expect(w.db.value('SELECT COUNT(*) FROM passkeys')).toBe(1)
    w.db.run('DELETE FROM passkeys')
    await accept(await reset(), 'eigenes-passwort-2')
    expect(confirmed()).toBe(true)
  })
})

describe('invitations that wait', () => {
  const waiting = () => w.db.value<number>('SELECT COUNT(*) FROM waitingAccess')
  beforeEach(mailServer)

  test('are gone when the mail fails, and when they are withdrawn', async () => {
    const attacker = await accept(await places[0]!.register(), 'angreifer-1')
    fails = true
    await expect(auditor(b)).rejects.toThrow('ging nicht raus')
    expect(waiting()).toBe(0)
    fails = false
    expect(await auditor(b)).toEqual({ id: null, link: null, waiting: true })
    const { rows } = await w.call('exchange.auditors', { clientId: b.id })
    expect(rows).toMatchObject([{ email: victim, waiting: true, live: true, canLink: false, visits: 0 }])
    await w.call('exchange.endAuditor', { clientId: b.id, id: rows[0].id, waiting: true })
    await accept(tokenIn(sent[0]!.text), 'eigenes-passwort-1')
    await expect(attacker.call('system.me')).rejects.toThrow('anmelden')
    expect((await w.call('exchange.auditors', { clientId: b.id })).rows).toEqual([])
  })

  test('are shown in the personnel file and with the person, and end there', async () => {
    await accept(await places[1]!.register(), 'angreifer-1')
    const employeeId = staffMember(w, b)
    const again = () => w.call('hr.openAccess', { clientId: b.id, employeeId, email: victim, origin })
    await again()
    await again()
    expect(waiting()).toBe(1)
    expect((await w.call('hr.personnelFile', { clientId: b.id, employeeId })).access).toMatchObject({ email: victim, waiting: true, lastLogin: null })
    await w.call('hr.closeAccess', { clientId: b.id, employeeId })
    expect((await w.call('hr.personnelFile', { clientId: b.id, employeeId })).access).toBeNull()
    expect(w.db.value('SELECT active FROM users WHERE email = ?', [victim])).toBe(1)
  })

  test('for somebody who is taken off the payroll again never open the file of the next person', async () => {
    await accept(await places[1]!.register(), 'angreifer-1')
    const employeeId = staffMember(w, b)
    await w.call('hr.openAccess', { clientId: b.id, employeeId, email: victim, origin })
    await w.call('payroll.removePerson', { clientId: b.id, id: employeeId })
    // SQLite gives the highest number out again.
    expect(staffMember(w, b)).toBe(employeeId)
    const owner = await accept(tokenIn(sent.at(-1)!.text), 'eigenes-passwort-1')
    expect((await owner.call('hr.myJobs')).filter((j: { id: number }) => j.id === employeeId)).toEqual([])
    expect(waiting()).toBe(0)
  })
})

describe('the administration', () => {
  const save = (extra: object) => w.call('system.saveUser', { id: idOf(victim), email: victim, name: 'Opfer', kind: 'client', role: 'client', ...extra })
  const at = (...clients: Client[]) => clients.map((c) => ({ clientId: c.id, perms: { stammdaten: 'read' } }))
  const isWaiting = async () => (await w.call('system.users')).find((u: { email: string }) => u.email === victim).waiting

  test('adds a company in the sheet of the person: what was there stays, the new one waits', async () => {
    const attacker = await accept(await places[2]!.register(), 'angreifer-1')
    await expect(save({ clients: at(a, b) })).rejects.toThrow('das Passwort dieser Person sperren')
    mailServer()
    expect(await save({ clients: at(a, b) })).toMatchObject({ invite: null, waiting: true })
    expect(await isWaiting()).toEqual([{ clientId: b.id, name: b.name }])
    await save({ name: 'Anders', clients: at(a) })
    expect(await companies(attacker)).toBe(1)
    expect(await isWaiting()).toHaveLength(1)
    await w.call('system.setAccess', { userId: idOf(victim), clientId: b.id, access: null })
    expect(await isWaiting()).toEqual([])
  })

  test('gets along without a mail server: the password is taken away first, and an older link ends', async () => {
    const attacker = await accept(await places[2]!.register(), 'angreifer-1')
    const { invite: older } = await w.call('system.renewInvite', { id: idOf(victim), block: true })
    const { invite, waiting } = await save({ clients: at(a, b) })
    expect(waiting).toBe(false)
    await expect(attacker.call('system.me')).rejects.toThrow('anmelden')
    await expect(accept(older, 'angreifer-2')).rejects.toThrow('abgelaufen')
    expect(await companies(await accept(invite, 'eigenes-passwort-1'))).toBe(2)
  })

  test('makes somebody part of the firm: whoever had the account before is out', async () => {
    const attacker = await accept(await places[2]!.register(), 'angreifer-1')
    const { invite } = await save({ kind: 'staff', role: 'partner' })
    expect(invite).toBeString()
    await expect(attacker.call('system.me')).rejects.toThrow('anmelden')
    expect((await signIn(w, victim, {}, 'angreifer-1')).response.status).toBe(401)
  })

  test('blocks a person: nobody else opens the account again', async () => {
    await accept(await places[1]!.register(), 'angreifer-1')
    w.db.run('UPDATE users SET active = 0 WHERE email = ?', [victim])
    await expect(employee(b)).rejects.toThrow('gesperrt')
    expect(w.db.value('SELECT active FROM users WHERE email = ?', [victim])).toBe(0)
  })
})

test('deleting a client leaves people alone who work elsewhere', async () => {
  await accept(await places[1]!.register(), 'eigenes-passwort-1')
  mailServer()
  await employee(b)
  w.db.run("UPDATE clients SET until = '2010-12-31' WHERE id = ?", [b.id])
  await deleteClient(w.db, getClient(w.db, b.id), 1)
  expect(idOf(victim)).toBeNumber()
  expect(w.db.value('SELECT COUNT(*) FROM waitingAccess')).toBe(0)
})
