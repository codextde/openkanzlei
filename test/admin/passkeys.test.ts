import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { hashToken, totp } from '../../src/server/modules/system/auth.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './actors.ts'
import { type Lie, Passkey } from './authenticator.ts'

setDefaultTimeout(60_000)
const password = 'sehr-geheim-1'
const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const code = () => totp(secret, Math.floor(Date.now() / 30_000))

interface Answer {
  status: number
  body: any
  cookie: string
}
/** A page in a browser: sends its origin, keeps its cookie. */
class Page {
  constructor(readonly w: World, public cookie = '', readonly headers: Record<string, string> = { origin: 'http://localhost' }) {}
  async ask(name: string, input: unknown = {}): Promise<Answer> {
    const response = await this.w.fetch(`system.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: this.cookie, ...this.headers }, body: JSON.stringify(input) })
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' }
  }
  async call(name: string, input: unknown = {}): Promise<any> {
    const { status, body } = await this.ask(name, input)
    if (status !== 200) throw new Error(body.error)
    return body
  }
  async add(passkey = new Passkey(), name = 'iPhone', lie: Lie = {}): Promise<{ passkey: Passkey; id: number; recovery?: string[] }> {
    const options = await this.call('startPasskey', { password })
    return { passkey, ...(await this.call('addPasskey', { name, credential: passkey.create(options, lie) })) }
  }
  async signIn(passkey: Passkey, lie: Lie = {}): Promise<Answer> {
    return this.ask('passkeyLogin', { passkey: passkey.get(await this.call('startPasskeyLogin'), lie) })
  }
}

let w: World
let admin: Page
/** Somebody without a session. */
let nobody: Page
beforeEach(async () => {
  w = await world()
  admin = new Page(w, w.cookie)
  nobody = new Page(w)
})
const people = { staff: { kind: 'staff', role: 'staff' }, client: { kind: 'client', role: 'client' }, employee: { kind: 'employee', role: 'employee' } }
const visitor = async (email: string, kind: keyof typeof people = 'client') => {
  const actor = await person(w, { email, ...people[kind] })
  return Object.assign(new Page(w, actor.cookie), { id: actor.id, email })
}
const login = (email: string, extra: object = {}, pass = password) => nobody.ask('login', { email, password: pass, ...extra })
const log = (action: string) => w.db.all<{ userId: number; entityId: string; data: string | null }>('SELECT userId, entityId, data FROM auditLog WHERE action = ? ORDER BY id', [action])
const refused = 'Das hat mit dem Passkey nicht geklappt. Bitte noch einmal versuchen.'

describe('adding one', () => {
  test('needs the password; the first one brings codes for the emergency', async () => {
    await expect(admin.call('startPasskey')).rejects.toThrow('Passwort')
    await expect(admin.call('startPasskey', { password: 'falsch-falsch' })).rejects.toThrow('Passwort')
    await expect(admin.call('startPasskey', { name: password, password })).rejects.toThrow('Hier steht Ihr Passwort')
    const options = await admin.call('startPasskey', { password })
    expect(options).toMatchObject({ rp: { id: 'localhost', name: 'Testkanzlei' }, attestation: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: [], timeout: 300_000 })
    expect(options.pubKeyCredParams.map((p: { alg: number }) => p.alg)).toEqual([-7, -8, -257])
    expect(Buffer.from(options.challenge, 'base64url')).toHaveLength(32)
    // The handle stays the same and does not say who it is.
    expect(Buffer.from(options.user.id, 'base64url')).toHaveLength(32)
    const passkey = new Passkey()
    const { id, recovery } = await admin.call('addPasskey', { name: ' iPhone ', credential: passkey.create(options) })
    expect(recovery).toHaveLength(8)
    expect(await admin.call('passkeys')).toEqual([{ id, name: 'iPhone', createdAt: expect.any(String), lastUsed: null }])
    expect(log('addPasskey')).toEqual([{ userId: 1, entityId: '1', data: '{"passkey":"iPhone"}' }])
    const next = await admin.call('startPasskey', { password })
    expect([next.user.id, next.excludeCredentials]).toEqual([options.user.id, [{ type: 'public-key', id: passkey.id.toString('base64url') }]])
    expect((await admin.add(new Passkey('EdDSA'), 'Schlüssel')).recovery).toBeUndefined()
  })
  test('with one passkey the next one can be added without the password', async () => {
    const { passkey } = await admin.add()
    const options = await admin.call('startPasskey', { passkey: passkey.get(await admin.call('askPasskey')) })
    await admin.call('addPasskey', { name: 'Mac', credential: new Passkey().create(options) })
    expect(await admin.call('passkeys')).toHaveLength(2)
  })
  test('other attestation is accepted, but nothing is believed because of it', async () => {
    const { passkey } = await admin.add(new Passkey(), 'Schlüssel', { format: 'packed' })
    expect((await nobody.signIn(passkey)).status).toBe(200)
  })
  test('the same passkey cannot belong to two people', async () => {
    const { passkey } = await admin.add()
    const anna = await visitor('anna@alpha.example')
    await expect(anna.add(passkey)).rejects.toThrow('schon')
    await expect(admin.add(passkey)).rejects.toThrow('schon')
  })
  test('an API token cannot add, rename or remove one', async () => {
    const { id, passkey } = await admin.add()
    const { token } = await admin.call('createToken', { name: 'Programm', password })
    const program = new Page(w, '', { authorization: `Bearer ${token}`, origin: 'http://localhost' })
    const options = await admin.call('startPasskey', { password })
    for (const [name, input] of [['startPasskey', { password }], ['addPasskey', { name: 'x', credential: new Passkey().create(options) }], ['askPasskey', {}], ['renamePasskey', { id, name: 'x' }], ['removePasskey', { id, password }], ['removePasskey', { id, passkey: passkey.get(await admin.call('askPasskey')) }]] as const) {
      const { status, body } = await program.ask(name, input)
      expect([name, status, body.error]).toEqual([name, 403, 'Das geht nur nach der Anmeldung im Browser.'])
    }
    expect((await admin.call('passkeys'))[0].name).toBe('iPhone')
  })
})

describe('signing in without e-mail and password', () => {
  test.each(['staff', 'client', 'employee'] as const)('%s', async (kind) => {
    const anna = await visitor('anna@alpha.example', kind)
    const { passkey } = await anna.add()
    w.db.run('UPDATE users SET lastLogin = NULL')
    const { status, cookie } = await nobody.signIn(passkey)
    expect(status).toBe(200)
    expect(await new Page(w, cookie).call('me')).toMatchObject({ id: anna.id, email: 'anna@alpha.example', twoFactor: true })
    expect(cookie).not.toBe(anna.cookie)
    expect(log('login').at(-1)).toEqual({ userId: anna.id, entityId: String(anna.id), data: '{"passkey":"iPhone"}' })
    expect(w.db.value<string>('SELECT lastLogin FROM users WHERE id = ?', [anna.id])).not.toBeNull()
    expect((await anna.call('passkeys'))[0].lastUsed).not.toBeNull()
    // The new session can be ended like any other.
    await anna.call('endSessions')
    expect((await new Page(w, cookie).ask('me')).status).toBe(401)
  })
  test('the question names nobody, and every refusal reads the same', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add()
    const question = await nobody.call('startPasskeyLogin')
    expect(question).toEqual({ challenge: expect.any(String), rpId: 'localhost', timeout: 300_000, userVerification: 'required', allowCredentials: [] })
    const blocked = await visitor('ben@alpha.example')
    const other = (await blocked.add()).passkey
    w.db.run('UPDATE users SET active = 0 WHERE id = ?', [blocked.id])
    const stranger = new Passkey()
    stranger.userHandle = passkey.userHandle
    const answers = [
      await nobody.signIn(stranger), await nobody.signIn(other), await nobody.signIn(passkey, { signature: (s) => Buffer.concat([s.subarray(0, -1), Buffer.from([s.at(-1)! ^ 1])]) }),
      await nobody.signIn(passkey, { userHandle: null }), await nobody.signIn(passkey, { userHandle: other.userHandle }), await nobody.signIn(passkey, { flags: 0x01 }), await nobody.signIn(passkey, { flags: 0x04 }),
      await nobody.signIn(passkey, { rpId: 'attacker.example' }),
    ]
    for (const answer of answers) expect(answer).toEqual({ status: 401, body: { error: refused, field: 'passkey' }, cookie: '' })
    expect((await nobody.signIn(passkey)).status).toBe(200)
  })
  test('not for somebody who is locked, or whose password the firm has blocked', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add()
    w.db.run('UPDATE users SET active = 0 WHERE id = ?', [anna.id])
    expect((await nobody.signIn(passkey)).status).toBe(401)
    w.db.run('UPDATE users SET active = 1, passwordHash = NULL WHERE id = ?', [anna.id])
    expect((await nobody.signIn(passkey)).status).toBe(401)
  })
  test('after a break-in "Passwort sperren" ends the passkeys as well: one of them may be the burglar\'s', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add()
    const { invite } = await admin.call('renewInvite', { id: anna.id, block: true })
    expect((await nobody.signIn(passkey)).status).toBe(401)
    await nobody.call('acceptInvite', { token: invite, password })
    expect((await nobody.signIn(passkey)).status).toBe(401)
    expect(w.db.value('SELECT recovery FROM users WHERE id = ?', [anna.id])).toBeNull()
  })
  test('tries are limited, and given back after it worked', async () => {
    const { passkey } = await admin.add()
    const questions = await Promise.all(Array.from({ length: 30 }, () => nobody.call('startPasskeyLogin')))
    const answers = await Promise.all(questions.map((q) => nobody.ask('passkeyLogin', { passkey: passkey.get(q, { flags: 1 }) })))
    expect([401, 429].map((s) => answers.filter((a) => a.status === s).length)).toEqual([8, 22])
    expect((await nobody.signIn(passkey)).status).toBe(429)
    const other = (await admin.add()).passkey
    for (let i = 0; i < 70; i++) expect((await nobody.signIn(other)).status).toBe(200)
    // Somebody who only asks for questions is stopped as well.
    const asked = await Promise.all(Array.from({ length: 70 }, () => nobody.ask('startPasskeyLogin')))
    expect(asked.filter((a) => a.status === 429).length).toBeGreaterThan(9)
  })
})

describe('second factor after the password', () => {
  test('equal to the code: password alone is no longer enough, passkey or code for the emergency is', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey, recovery } = await anna.add()
    const first = await login(anna.email)
    expect(first).toMatchObject({ status: 200, cookie: '', body: { needsCode: true, passkey: { rpId: 'localhost', userVerification: 'required', allowCredentials: [{ type: 'public-key', id: passkey.id.toString('base64url') }] } } })
    // Only after the right password one learns that there is a passkey.
    expect((await login(anna.email, {}, 'falsch-falsch')).body).toEqual((await login('niemand@alpha.example')).body)
    const answer = passkey.get(first.body.passkey)
    expect((await login(anna.email, { passkey: answer }, 'falsch-falsch')).status).toBe(401)
    const done = await login(anna.email, { passkey: answer })
    expect([done.status, done.body]).toEqual([200, { needsCode: false }])
    expect((await new Page(w, done.cookie).call('me')).id).toBe(anna.id)
    expect(log('login').at(-1)?.data).toBe('{"passkey":"iPhone"}')
    expect((await login(anna.email, { code: '000000' })).status).toBe(401)
    expect((await login(anna.email, { code: recovery![0] })).cookie).not.toBe('')
    expect((await login(anna.email, { code: recovery![0] })).status).toBe(401)
  })
  test('beside the authenticator app either of the two is enough', async () => {
    const anna = await visitor('anna@alpha.example')
    w.db.run('UPDATE users SET totpSecret = ? WHERE id = ?', [secret, anna.id])
    expect((await login(anna.email)).body).toEqual({ needsCode: true })
    const { passkey } = await anna.add()
    expect((await login(anna.email, { code: code() })).cookie).not.toBe('')
    expect((await login(anna.email, { passkey: passkey.get((await login(anna.email)).body.passkey) })).cookie).not.toBe('')
  })
  test('the passkey of somebody else does not help', async () => {
    const anna = await visitor('anna@alpha.example')
    const ben = await visitor('ben@alpha.example')
    await anna.add()
    const theirs = (await ben.add()).passkey
    const { body } = await login(anna.email)
    expect((await login(anna.email, { passkey: theirs.get(body.passkey) })).status).toBe(401)
  })
})

describe('challenges', () => {
  const pending = () => w.db.all<{ hash: string; purpose: string; userId: number | null; expires: number }>('SELECT * FROM passkeyChallenges')
  test('random, stored hashed, for five minutes', async () => {
    const one = await nobody.call('startPasskeyLogin')
    const two = await admin.call('startPasskey', { password })
    expect(one.challenge).not.toBe(two.challenge)
    const rows = pending()
    expect(rows.map((r) => [r.purpose, r.userId])).toEqual([['login', null], ['register', 1]])
    for (const row of rows) {
      expect(row.expires - Date.now()).toBeWithin(290_000, 300_001)
      for (const { challenge } of [one, two]) expect([challenge, hashToken(challenge)]).not.toContain(row.hash)
    }
  })
  test('works once, for each of the four uses', async () => {
    const options = await admin.call('startPasskey', { password })
    const passkey = new Passkey()
    await admin.call('addPasskey', { name: 'a', credential: passkey.create(options) })
    await expect(admin.call('addPasskey', { name: 'b', credential: new Passkey().create(options) })).rejects.toThrow('nicht anlegen')
    const answer = passkey.get(await nobody.call('startPasskeyLogin'))
    expect([(await nobody.ask('passkeyLogin', { passkey: answer })).status, (await nobody.ask('passkeyLogin', { passkey: answer })).status]).toEqual([200, 401])
    const second = passkey.get((await login('admin@test.example')).body.passkey)
    expect([(await login('admin@test.example', { passkey: second })).status, (await login('admin@test.example', { passkey: second })).status]).toEqual([200, 401])
    const confirm = passkey.get(await admin.call('askPasskey'))
    await admin.call('startPasskey', { passkey: confirm })
    await expect(admin.call('startPasskey', { passkey: confirm })).rejects.toThrow(refused)
    expect(pending().filter((r) => r.purpose === 'login')).toEqual([])
  })
  test('sent at once it still opens only one session', async () => {
    const { passkey } = await admin.add()
    const answer = passkey.get(await nobody.call('startPasskeyLogin'))
    const all = await Promise.all(Array.from({ length: 6 }, () => nobody.ask('passkeyLogin', { passkey: answer })))
    expect(all.filter((a) => a.status === 200)).toHaveLength(1)
  })
  test('a wrong answer uses it up', async () => {
    const { passkey } = await admin.add()
    const question = await nobody.call('startPasskeyLogin')
    expect((await nobody.ask('passkeyLogin', { passkey: passkey.get(question, { flags: 1 }) })).status).toBe(401)
    expect((await nobody.ask('passkeyLogin', { passkey: passkey.get(question) })).status).toBe(401)
  })
  test('too old', async () => {
    const { passkey } = await admin.add()
    const question = await nobody.call('startPasskeyLogin')
    const options = await admin.call('startPasskey', { password })
    w.db.run('UPDATE passkeyChallenges SET expires = ?', [Date.now() - 1])
    expect((await nobody.ask('passkeyLogin', { passkey: passkey.get(question) })).status).toBe(401)
    await expect(admin.call('addPasskey', { name: 'b', credential: new Passkey().create(options) })).rejects.toThrow('nicht anlegen')
    // Asking for a new one clears the old ones away.
    await nobody.call('startPasskeyLogin')
    expect(pending()).toHaveLength(1)
  })
  test('given out for one use, one person and one session, it is worth nothing elsewhere', async () => {
    const { passkey } = await admin.add()
    const anna = await visitor('anna@alpha.example')
    const annas = (await anna.add()).passkey
    const register = await admin.call('startPasskey', { password })
    const signIn = (challenge: string) => nobody.ask('passkeyLogin', { passkey: passkey.get({ challenge, rpId: 'localhost' }) })
    expect((await signIn(register.challenge)).status).toBe(401)
    expect((await signIn((await admin.call('askPasskey')).challenge)).status).toBe(401)
    expect((await signIn((await login('admin@test.example')).body.passkey.challenge)).status).toBe(401)
    expect((await signIn(passkey.id.toString('base64url'))).status).toBe(401)
    // From signing in to the second factor, and to the question before something sensitive.
    const open = await nobody.call('startPasskeyLogin')
    expect((await login('admin@test.example', { passkey: passkey.get(open) })).status).toBe(401)
    await expect(admin.call('startPasskey', { passkey: passkey.get(open) })).rejects.toThrow(refused)
    // The question before something sensitive needs no password, so it must not be good for a new passkey; nor the other way round.
    await expect(admin.call('addPasskey', { name: 'x', credential: new Passkey().create({ ...register, ...(await admin.call('askPasskey')) }) })).rejects.toThrow('nicht anlegen')
    const confirmable = await admin.call('startPasskey', { password })
    await expect(admin.call('startPasskey', { passkey: passkey.get({ challenge: confirmable.challenge, rpId: 'localhost' }) })).rejects.toThrow(refused)
    // Another person, and the same person on another device.
    await expect(anna.call('addPasskey', { name: 'x', credential: new Passkey().create(register) })).rejects.toThrow('nicht anlegen')
    const elsewhere = new Page(w, (await nobody.signIn(passkey)).cookie)
    await expect(elsewhere.call('addPasskey', { name: 'x', credential: new Passkey().create(register) })).rejects.toThrow('nicht anlegen')
    await expect(anna.call('startPasskey', { passkey: annas.get(await admin.call('askPasskey')) })).rejects.toThrow(refused)
    // Untouched by all that, it still works where it belongs.
    await admin.call('addPasskey', { name: 'x', credential: new Passkey().create(register) })
  })
})

describe('address', () => {
  test('the page of an attacker who passes everything on gets nowhere', async () => {
    const { passkey } = await admin.add()
    const evil = { origin: 'https://kanzlei-login.example' }
    expect((await nobody.signIn(passkey, evil)).status).toBe(401)
    // Same with headers that fit his own page: the passkey signed for our name, not for his.
    const relay = new Page(w, '', { origin: evil.origin, 'x-forwarded-host': 'kanzlei-login.example' })
    expect((await relay.signIn(passkey, { rpId: 'localhost', ...evil })).status).toBe(401)
    expect((await relay.signIn(passkey, { rpId: 'localhost' })).status).toBe(401)
    // Headers that contradict each other name no address at all.
    const mixed = new Page(w, '', { origin: evil.origin, 'sec-fetch-site': 'same-origin' })
    expect((await mixed.ask('startPasskeyLogin')).body.error).toContain('Adresse')
    await expect(admin.add(new Passkey(), 'x', evil)).rejects.toThrow('nicht anlegen')
    await expect(admin.add(new Passkey(), 'x', { rpId: 'kanzlei-login.example' })).rejects.toThrow('nicht anlegen')
  })
  test('without a setting it is the address the page was opened with, behind a proxy too', async () => {
    const page = new Page(w, w.cookie, { origin: 'https://kanzlei.example', 'x-forwarded-host': 'kanzlei.example' })
    const { passkey } = await page.add(new Passkey('ES256', 'https://kanzlei.example'))
    page.cookie = ''
    expect((await page.call('startPasskeyLogin')).rpId).toBe('kanzlei.example')
    expect((await page.signIn(passkey)).status).toBe(200)
    expect((await page.signIn(passkey, { origin: 'http://kanzlei.example' })).status).toBe(401)
  })
  test('the setting wins over what the call says', async () => {
    setSetting(w.db, 'url', 'https://kanzlei.example')
    expect((await nobody.call('startPasskeyLogin')).rpId).toBe('kanzlei.example')
    const { passkey } = await admin.add(new Passkey('RS256', 'https://kanzlei.example'))
    expect((await nobody.signIn(passkey)).status).toBe(200)
    expect((await nobody.signIn(passkey, { origin: 'http://localhost', rpId: 'localhost' })).status).toBe(401)
  })
  test('a program that names no page gets an explanation; password and code work as before', async () => {
    const { recovery } = await admin.add()
    const program = new Page(w, '', {})
    expect((await program.ask('startPasskeyLogin')).body.error).toContain('Adresse dieser Installation')
    expect((await program.ask('login', { email: 'admin@test.example', password })).body).toEqual({ needsCode: true })
    expect((await program.ask('login', { email: 'admin@test.example', password, code: recovery![1] })).cookie).not.toBe('')
  })
})

describe('counter', () => {
  test('going back is refused and written to the log, also down to 0', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add(new Passkey(), 'Schlüssel', { counter: 5 })
    expect((await nobody.signIn(passkey, { counter: 9 })).status).toBe(200)
    for (const counter of [8, 9, 0]) {
      const { status, body, cookie } = await nobody.signIn(passkey, { counter })
      expect([status, body.error, cookie]).toEqual([401, expect.stringContaining('Kopie'), ''])
    }
    expect(log('passkeyCounter').map((r) => [r.userId, JSON.parse(r.data!)])).toEqual([8, 9, 0].map((given) => [anna.id, { passkey: 'Schlüssel', stored: 9, given }]))
    expect((await nobody.signIn(passkey, { counter: 10 })).status).toBe(200)
  })
  test('passkeys that do not count always send 0', async () => {
    const { passkey } = await admin.add()
    for (let i = 0; i < 3; i++) expect((await nobody.signIn(passkey)).status).toBe(200)
    expect(log('passkeyCounter')).toEqual([])
  })
})

describe('removing and renaming', () => {
  test('needs the password or a passkey', async () => {
    const { id, passkey } = await admin.add()
    const second = await admin.add(new Passkey(), 'Mac')
    for (const input of [{ id }, { id, password: 'falsch-falsch' }, { id, passkey: new Passkey().get(await admin.call('askPasskey')) }]) expect((await admin.ask('removePasskey', input)).status).toBe(400)
    expect(await admin.call('passkeys')).toHaveLength(2)
    await admin.call('renamePasskey', { id, name: 'Altes iPhone' })
    await admin.call('removePasskey', { id, passkey: second.passkey.get(await admin.call('askPasskey')) })
    expect((await admin.call('passkeys')).map((p: { name: string }) => p.name)).toEqual(['Mac'])
    expect((await nobody.signIn(passkey)).status).toBe(401)
    expect(log('removePasskey').map((r) => r.data)).toEqual(['{"passkey":"Altes iPhone"}'])
    // Without any the password is enough again, and the codes for the emergency are gone.
    expect((await admin.call('account')).recovery).toBe(8)
    await admin.call('removePasskey', { id: second.id, password })
    expect((await login('admin@test.example')).cookie).not.toBe('')
    expect(w.db.value('SELECT recovery FROM users WHERE id = 1')).toBeNull()
  })
  test("somebody else's does not exist, not even for the administration", async () => {
    const anna = await visitor('anna@alpha.example')
    const { id } = await anna.add()
    for (const [name, input] of [['removePasskey', { id, password }], ['renamePasskey', { id, name: 'x' }], ['removePasskey', { id: 9999, password }]] as const) {
      const { status, body } = await admin.ask(name, input)
      expect([status, body.error]).toEqual([404, 'Diesen Passkey gibt es nicht.'])
    }
    expect(await admin.call('passkeys')).toEqual([])
    expect((await anna.call('passkeys'))[0].name).toBe('iPhone')
  })
  test('the password cannot be guessed here', async () => {
    const { id } = await admin.add()
    const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => admin.ask('removePasskey', { id, password: `falsch-${i}` })))
    expect([400, 429].map((s) => tries.filter((t) => t.status === s).length)).toEqual([8, 12])
  })
  test('goes with the person when a client is deleted', async () => {
    const a = testClient(w.db)
    const anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read' } }] })
    await new Page(w, anna.cookie).add()
    await w.call('system.deleteClient', { clientId: a.id, number: a.number, password })
    expect(w.db.value('SELECT COUNT(*) FROM passkeys')).toBe(0)
    expect(w.db.value("SELECT COUNT(*) FROM auditLog WHERE data LIKE '%iPhone%'")).toBe(0)
  })
})

describe('the firm demands a second factor', () => {
  test('a passkey is one, wherever this is asked', async () => {
    await expect(admin.call('saveSecurity', { force: 'all' })).rejects.toThrow('zweiten Faktor')
    const { passkey, id } = await admin.add()
    const anna = await visitor('anna@alpha.example')
    const ben = await visitor('ben@alpha.example')
    const annas = await anna.add()
    await admin.call('saveSecurity', { force: 'all' })
    // Who has none is signed out and has to set one up; who has a passkey goes on.
    expect((await anna.call('me')).twoFactor).toBe(true)
    expect((await ben.ask('me')).status).toBe(401)
    expect((await login(ben.email)).body.enroll).toBeDefined()
    expect((await login(anna.email)).body).toEqual({ needsCode: true, passkey: expect.anything() })
    expect((await nobody.signIn(annas.passkey)).status).toBe(200)
    const users = (await admin.call('users')) as { email: string; twoFactor: boolean }[]
    expect(users.map((u) => [u.email, u.twoFactor]).sort()).toEqual([['admin@test.example', true], ['anna@alpha.example', true], ['ben@alpha.example', false]])
    // The last one stays; the authenticator app may go as long as there is a passkey.
    await expect(admin.call('removePasskey', { id, password })).rejects.toThrow('verlangt')
    await admin.call('enableTwoFactor', { secret, code: code() })
    await admin.call('disableTwoFactor', { password })
    expect(await admin.call('account')).toMatchObject({ totp: false, passkeys: 1, recovery: 8 })
    await admin.call('enableTwoFactor', { secret, code: code() })
    await admin.call('removePasskey', { id, passkey: passkey.get(await admin.call('askPasskey')) })
    await expect(admin.call('disableTwoFactor', { password })).rejects.toThrow('verlangt')
  })
  test('codes for the emergency can be renewed with a passkey alone', async () => {
    await expect(admin.call('renewRecovery', { password })).rejects.toThrow('nicht eingerichtet')
    const old = (await admin.add()).recovery!
    const { recovery } = await admin.call('renewRecovery', { password })
    expect((await login('admin@test.example', { code: old[0] })).status).toBe(401)
    expect((await login('admin@test.example', { code: recovery[0] })).cookie).not.toBe('')
  })
})

describe('links for a new password', () => {
  test('do not get around a passkey', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add()
    const { invite } = await admin.call('renewInvite', { id: anna.id })
    const accepted = await nobody.ask('acceptInvite', { token: invite, password: 'ein-neues-passwort' })
    expect([accepted.body, accepted.cookie]).toEqual([{ signedIn: false }, ''])
    const next = await login(anna.email, {}, 'ein-neues-passwort')
    expect([next.cookie, next.body.needsCode]).toEqual(['', true])
    expect((await login(anna.email, { passkey: passkey.get(next.body.passkey) }, 'ein-neues-passwort')).cookie).not.toBe('')
  })
  test('the administration can take the second factor away: passkeys, app and codes, on all devices', async () => {
    const anna = await visitor('anna@alpha.example')
    const { passkey } = await anna.add()
    const waiting = await anna.call('startPasskey', { password })
    await admin.call('resetTwoFactor', { id: anna.id })
    expect((await anna.ask('me')).status).toBe(401)
    expect((await nobody.signIn(passkey)).status).toBe(401)
    expect((await anna.ask('addPasskey', { name: 'x', credential: new Passkey().create(waiting) })).status).toBe(401)
    const again = await login(anna.email)
    expect([again.body, again.cookie === '']).toEqual([{ needsCode: false }, false])
    expect(await new Page(w, again.cookie).call('account')).toMatchObject({ passkeys: 0, recovery: 0 })
    await expect(admin.call('resetTwoFactor', { id: 1 })).rejects.toThrow('Mein Zugang')
  })
})
