import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { totp } from '../../src/server/modules/system/auth.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { csv } from '../../src/server/modules/system/csv.ts'
import { person, signIn } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const step = () => Math.floor(Date.now() / 30_000)
const wrongCodes = (n: number) => {
  const right = new Set([step() - 1, step(), step() + 1, step() + 2].map((s) => totp(secret, s)))
  return Array.from({ length: n }, (_, i) => String(i).padStart(6, '0')).filter((c) => !right.has(c))
}
const tally = <T>(list: T[]) => Object.fromEntries([...Map.groupBy(list, (x) => String(x))].map(([k, v]) => [k, v.length]))

let w: World
let a: Client
beforeEach(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
})
const withTotp = () => w.db.run('UPDATE users SET totpSecret = ? WHERE email = ?', [secret, 'admin@test.example'])

describe('tries are counted before they are checked', () => {
  test('of many codes sent at once only the allowed few are looked at', async () => {
    withTotp()
    const answers = await Promise.all(wrongCodes(100).map((code) => signIn(w, 'admin@test.example', { code })))
    expect(tally(answers.map((r) => r.response.status))).toEqual({ 401: 8, 429: answers.length - 8 })
    // Afterwards the right code does not help either, until the time is over.
    expect((await signIn(w, 'admin@test.example', { code: totp(secret, step()) })).response.status).toBe(429)
  })
  test('the same for passwords at once', async () => {
    const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => signIn(w, 'admin@test.example', {}, `falsch-${i}`)))
    expect(tally(answers.map((r) => r.response.status))).toEqual({ 401: 8, 429: 52 })
  })
  test('the same for the password asked again before something sensitive', async () => {
    const tries = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => w.call('system.disableTwoFactor', { password: `falsch-${i}` })))
    expect(tally(tries.map((t) => (t.status === 'rejected' ? /Zu viele/.test(t.reason.message) : 'open')))).toEqual({ false: 8, true: 32 })
  })
  test('signing in with password and code gives the tries back, also those of the address', async () => {
    withTotp()
    for (let i = 0; i < 12; i++) {
      w.db.run('UPDATE users SET totpStep = 0')
      expect((await signIn(w, 'admin@test.example')).body.needsCode).toBe(true)
      expect((await signIn(w, 'admin@test.example', { code: totp(secret, step()) })).response.status).toBe(200)
    }
    for (let i = 0; i < 5; i++) expect((await signIn(w, `nobody${i}@test.example`, {}, 'falsch')).response.status).toBe(401)
  })
  test('one code opens one session, however often it comes at once', async () => {
    withTotp()
    const code = totp(secret, step())
    const answers = await Promise.all(Array.from({ length: 6 }, () => signIn(w, 'admin@test.example', { code })))
    expect(answers.filter((r) => r.response.status === 200)).toHaveLength(1)
    w.db.run('DELETE FROM sessions')
    expect((await signIn(w, 'admin@test.example', { code })).response.status).toBe(401)
  })
  test('two people who enrol at once with the same password do not overwrite each other', async () => {
    withTotp()
    await w.call('system.saveSecurity', { force: 'staff' })
    w.db.run('UPDATE users SET totpSecret = NULL, totpStep = 0')
    const other = 'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU'
    const answers = await Promise.all([secret, other].map((s) => signIn(w, 'admin@test.example', { secret: s, code: totp(s, step()) })))
    expect(answers.filter((r) => r.response.status === 200)).toHaveLength(1)
  })
})

describe('API tokens', () => {
  const token = async (extra: object) => w.call('system.createToken', { name: 'Zeiterfassung', ...extra })
  test('a new one needs the password or a code', async () => {
    await expect(token({})).rejects.toThrow('Passwort')
    await expect(token({ password: 'falsch' })).rejects.toThrow('Passwort')
    expect((await token({ password: 'sehr-geheim-1' })).token).toStartWith('ok_')
    withTotp()
    expect((await token({ code: totp(secret, step()) })).token).toStartWith('ok_')
    expect(w.db.value<number>("SELECT COUNT(*) FROM auditLog WHERE action = 'createToken'")).toBe(2)
  })
  test('a reset of the password ends them, and the log says so', async () => {
    const { token: key } = await token({ password: 'sehr-geheim-1' })
    const asToken = () => w.fetch('system.me', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, cookie: '' }, body: '{}' })
    expect((await asToken()).status).toBe(200)
    const { id } = await w.call('system.me')
    const { invite } = await w.call('system.renewInvite', { id, block: false })
    await w.call('system.acceptInvite', { token: invite, password: 'ein-neues-passwort' })
    expect((await asToken()).status).toBe(401)
    expect(w.db.value<string>("SELECT data FROM auditLog WHERE action = 'acceptInvite' ORDER BY id DESC")).toContain('"tokens":1')
  })
})

describe('settings of a client', () => {
  test('there is no general way to write them: each has its own procedure with its own right', async () => {
    for (const key of ['bank', 'taxes.payees', 'payroll', 'elster', 'practice.fees', 'portal', 'privacy']) {
      await expect(w.call('clients.setting', { clientId: a.id, key, value: { fourEyes: false } })).rejects.toThrow('gibt es nicht')
    }
    expect(w.db.value<string>('SELECT settings FROM clients WHERE id = ?', [a.id])).toBe('{}')
  })
  test('clients.get does not carry them to anybody', async () => {
    for (const key of ['payroll', 'costing', 'liquidity', 'practice.crm', 'practice.fees', 'brandNew']) saveClientSetting(w.db, a.id, key, { tags: ['zahlt-schlecht'] })
    saveClientSetting(w.db, a.id, 'portal', { approvers: 2 })
    const anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { belege: 'read' } }] })
    const mine = await anna.call('clients.get', { clientId: a.id })
    expect(JSON.stringify(mine)).not.toContain('zahlt-schlecht')
    expect(mine.settings).toBeUndefined()
    const firm = await w.call('clients.get', { clientId: a.id })
    expect([firm.settings, firm.approvers]).toEqual([undefined, 2])
  })
})

describe('copying the setup of another client', () => {
  test('takes habits of the bookkeeping, never payees, addresses, people or switches of other areas', async () => {
    const b = testClient(w.db, { name: 'Beta GmbH' })
    const theirs = { opos: { graceDays: 9 }, assets: { firstNumber: 500 }, 'taxes.payees': { office: { iban: 'DE89370400440532013000' } }, reportPackage: { mailTo: 'chef@beta.example' }, bank: { fourEyes: false }, payroll: { iban: 'x' }, documents: { steps: [{ userIds: [1] }] }, 'practice.fees': { iban: 'x' }, brandNew: { a: 1 } }
    for (const [key, value] of Object.entries(theirs)) saveClientSetting(w.db, b.id, key, value)
    await w.call('clients.copySetup', { clientId: a.id, fromId: b.id })
    expect(JSON.parse(w.db.value<string>('SELECT settings FROM clients WHERE id = ?', [a.id])!)).toEqual({ opos: { graceDays: 9 }, assets: { firstNumber: 500 } })
  })
  test('needs the right to write the books', async () => {
    const b = testClient(w.db, { name: 'Beta GmbH' })
    const ben = await person(w, { email: 'ben@test.example', kind: 'staff', role: 'staff', allClients: true, perms: { stammdaten: 'write', rewe: 'read' } })
    await expect(ben.call('clients.copySetup', { clientId: a.id, fromId: b.id })).rejects.toThrow('Recht')
  })
})

describe('CSV for Excel (CWE-1236)', () => {
  const cell = (v: string | number) => csv(['a'], [[v]]).split('\r\n').slice(1, -1).join('\r\n')
  test.each(['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1', '\r=1', '\n=1', '＝1+1', '＋1', '－1+1', '＠SUM(A1)', '-A1', '-2+3', '--1', '+49 791 5550100', '-cmd|x'])('%j opens as text', (text) => {
    expect(cell(text)).toBe(`"'${text}"`)
  })
  test('amounts stay numbers, also negative and written out', () => {
    expect(cell(-1250)).toBe('-1250')
    for (const text of ['-12,50', '-1.234.567,89', '-0.5', '-3', '12,5', '−']) expect(cell(text)).toBe(`"${text}"`)
  })
  test('quotes, separators and line breaks stay inside their cell', () => {
    expect(cell('sagt "=1"; und\r\n=2')).toBe('"sagt ""=1""; und\r\n=2"')
    expect(cell('"=1+1')).toBe('"""=1+1"')
    expect(csv(['=kopf'], [])).toBe('\ufeff"\'=kopf"\r\n')
  })
})
