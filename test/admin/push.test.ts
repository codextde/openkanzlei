import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { encryptPush, newKeyPair, validTarget, vapid } from '../../src/core/webpush.ts'
import type { Client } from '../../src/server/module.ts'
import { notify } from '../../src/server/modules/portal/service.ts'
import { pushText, sendPushes } from '../../src/server/modules/system/push.ts'
import { getSetting, setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { actor, type Actor, pdf, person, signIn } from './actors.ts'

setDefaultTimeout(60_000)
const b64 = (data: Uint8Array) => Buffer.from(data).toString('base64url')
const raw = (text: string) => Buffer.from(text.replace(/\s/g, ''), 'base64url')

/** The browser's half of RFC 8291, written from the text of the standard and not from our own code. */
function decrypt(body: Uint8Array, browser: { privateKey: string; publicKey: string; auth: string }): string {
  const message = Buffer.from(body)
  const salt = message.subarray(0, 16)
  const sender = message.subarray(21, 21 + message[20]!)
  const own = createECDH('prime256v1')
  own.setPrivateKey(raw(browser.privateKey))
  const ikm = Buffer.from(hkdfSync('sha256', own.computeSecret(sender), raw(browser.auth), Buffer.concat([Buffer.from('WebPush: info\0'), raw(browser.publicKey), sender]), 32))
  const derive = (info: string, length: number) => Buffer.from(hkdfSync('sha256', ikm, salt, `Content-Encoding: ${info}\0`, length))
  const record = message.subarray(21 + message[20]!)
  const open = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12))
  open.setAuthTag(record.subarray(-16))
  const plain = Buffer.concat([open.update(record.subarray(0, -16)), open.final()])
  expect(plain.at(-1)).toBe(2)
  return plain.subarray(0, -1).toString()
}

describe('encryption (RFC 8291)', () => {
  // Section 5 and Appendix A of https://www.rfc-editor.org/rfc/rfc8291
  const example = {
    plain: 'When I grow up, I want to be a watermelon',
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    browserKey: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    senderKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
    body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
      mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
      pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`,
  }
  test('gives the body of the example', () => {
    const body = encryptPush(Buffer.from(example.plain), example, { privateKey: example.senderKey, salt: raw(example.salt) })
    expect(b64(body)).toBe(b64(raw(example.body)))
  })
  test('uses a new key and salt for every message, and the browser can read both', () => {
    const browser = { privateKey: example.browserKey, publicKey: example.p256dh, auth: example.auth }
    const [a, b] = [1, 2].map(() => encryptPush(Buffer.from('Grüße'), example)) as [Buffer, Buffer]
    expect(a.subarray(0, 16)).not.toEqual(b.subarray(0, 16))
    expect(a.subarray(21, 86)).not.toEqual(b.subarray(21, 86))
    expect([decrypt(a, browser), decrypt(b, browser)]).toEqual(['Grüße', 'Grüße'])
  })
  test('refuses keys that are not on the curve or have another length', () => {
    expect(validTarget(example)).toBe(true)
    expect(validTarget({ ...example, auth: 'AAAA' })).toBe(false)
    expect(validTarget({ ...example, p256dh: b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)])) })).toBe(false)
    expect(validTarget({ ...example, p256dh: example.p256dh.slice(0, 40) })).toBe(false)
  })
})

/** Checks as a push service does (RFC 8292, section 4.2). */
function checkVapid(header: string, endpoint: string, publicKey: string, now = Date.now()): Record<string, unknown> {
  const [, token, k] = header.match(/^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/)!
  const [head, claims, signature] = token!.split('.') as [string, string, string]
  expect(JSON.parse(raw(head).toString())).toEqual({ typ: 'JWT', alg: 'ES256' })
  const point = raw(k!)
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } })
  expect(raw(signature)).toHaveLength(64)
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, raw(signature))).toBe(true)
  expect(k).toBe(publicKey)
  const body = JSON.parse(raw(claims).toString()) as { aud: string; exp: number }
  expect(body.aud).toBe(new URL(endpoint).origin)
  expect(body.exp).toBeGreaterThan(now / 1000)
  expect(body.exp).toBeLessThanOrEqual(now / 1000 + 24 * 3600)
  return body
}

describe('who sends (RFC 8292)', () => {
  const keys = newKeyPair()
  test('signature, audience, expiry and contact', () => {
    const now = Date.now()
    const endpoint = 'https://push.example.net:8443/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV'
    const claims = checkVapid(vapid(endpoint, keys, 'mailto:kanzlei@test.example', now), endpoint, keys.publicKey, now)
    expect(claims).toMatchObject({ aud: 'https://push.example.net:8443', sub: 'mailto:kanzlei@test.example' })
    expect(checkVapid(vapid(endpoint, keys, null, now), endpoint, keys.publicKey, now)).not.toHaveProperty('sub')
  })
  test('a changed claim breaks the signature', () => {
    const header = vapid('https://push.example.net/x', keys, null, Date.now())
    const [start, claims, rest] = header.split('.') as [string, string, string]
    const forged = b64(Buffer.from(raw(claims).toString().replace('push.example.net', 'evil.example.net')))
    expect(() => checkVapid([start, forged, rest].join('.'), 'https://evil.example.net/x', keys.publicKey)).toThrow()
  })
})

/** A browser with its own keys, as the push service of its maker knows it. */
function browser(name: string) {
  const { privateKey, publicKey } = newKeyPair()
  const auth = b64(randomBytes(16))
  return { privateKey, publicKey, auth, subscription: { endpoint: `https://push.example.net/${name}`, p256dh: publicKey, auth } }
}
type Browser = ReturnType<typeof browser>

/** Push service on this machine; the name in the path says how it answers. */
const answers = new Map<string, () => Response | Promise<Response>>()
const got: { path: string; body: Uint8Array; headers: Headers }[] = []
const service = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    got.push({ path, body: new Uint8Array(await req.arrayBuffer()), headers: req.headers })
    return answers.get(path)?.() ?? new Response(null, { status: 201 })
  },
})
afterAll(() => service.stop(true))
const send = async (url: URL, body: Uint8Array, headers: Record<string, string>) => (await fetch(`http://localhost:${service.port}${url.pathname}`, { method: 'POST', body: body as BodyInit, headers, redirect: 'manual' })).status
const received = (b: Browser) => got.filter((g) => `https://push.example.net${g.path}` === b.subscription.endpoint).map((g) => JSON.parse(decrypt(g.body, b)) as { title: string; href: string })

let w: World
let a: Client
let anna: Actor
let phone: Browser
let run = 0
beforeEach(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write' } }] })
  phone = browser(`anna-${++run}`)
  answers.clear()
  got.length = 0
})
const devices = () => w.db.value<number>('SELECT COUNT(*) FROM pushSubscriptions')
const tell = (title: string, href = `/m/${a.id}/nachrichten/1`, userId = anna.id) => notify(w.db, { userId, clientId: a.id, title, href })
/** Notices of this millisecond belong to the next run. */
const soon = () => Bun.sleep(3)
const push = async () => (await soon(), sendPushes(w.db, send))
/** As if the pause after a failure were over. */
const pushLater = () => {
  const real = Date.now
  Date.now = () => real() + 61 * 60_000
  try {
    return sendPushes(w.db, send)
  } finally {
    Date.now = real
  }
}

describe('from the inbox to the phone', () => {
  test('one line rings once, signed, encrypted, and says nothing confidential', async () => {
    setSetting(w.db, 'url', 'https://portal.test.example')
    await anna.call('system.savePush', phone.subscription)
    tell('Nachricht: Kündigung Herr Geheim')
    expect(await push()).toBe(1)
    expect(received(phone)).toEqual([{ title: 'Neue Nachricht von Ihrer Kanzlei', href: `/m/${a.id}/nachrichten/1` }])
    const [call] = got as [(typeof got)[number]]
    expect(call.headers.get('content-encoding')).toBe('aes128gcm')
    expect(Number(call.headers.get('ttl'))).toBe(86_400)
    const { key } = await anna.call('system.push')
    expect(checkVapid(call.headers.get('authorization')!, phone.subscription.endpoint, key)).toMatchObject({ sub: 'https://portal.test.example' })
    expect(Buffer.from(call.body).toString('latin1')).not.toContain('Nachricht')
    expect(await push()).toBe(0)
  })
  test('texts name the kind, never the title', () => {
    expect(pushText('client', 1, '/m/7/freigaben/3').title).toBe('Eine Freigabe wartet auf Sie')
    expect(pushText('staff', 1, '/m/7/austausch').title).toBe('Neues Dokument')
    expect(pushText('employee', 1, '/ich/abrechnungen').title).toBe('Neue Mitteilung')
    expect(pushText('client', 1, null)).toEqual({ title: 'Neue Mitteilung', href: '/ich/mitteilungen' })
    expect(pushText('client', 3, '/m/7/freigaben/3')).toEqual({ title: '3 neue Mitteilungen', href: '/ich/mitteilungen' })
    expect(pushText('client', 1, '/m/7/constructor').title).toBe('Neue Mitteilung')
  })
  test('what was rolled back, read, or there before the device joined does not ring', async () => {
    tell('alt')
    await soon()
    await anna.call('system.savePush', phone.subscription)
    expect(() => w.db.tx(() => (tell('nie geschehen'), JSON.parse('{')))).toThrow()
    expect(await push()).toBe(0)
    tell('gelesen')
    await anna.call('portal.readNotices')
    expect(await push()).toBe(0)
    expect(got).toHaveLength(0)
  })
  test('the private key is stored sealed and the pair stays the same', async () => {
    const { key } = await anna.call('system.push')
    expect((await w.call('system.push')).key).toBe(key)
    const stored = getSetting<{ publicKey: string; sealed: string }>(w.db, 'push.keys', { publicKey: '', sealed: '' })
    expect(stored.publicKey).toBe(key)
    expect(stored.sealed).toStartWith('v1.')
    expect(JSON.stringify(await anna.call('system.push'))).not.toContain(stored.sealed)
  })
})

describe('push services that do not play along', () => {
  test('410 and 404 forget the device', async () => {
    for (const status of [410, 404]) {
      await anna.call('system.savePush', phone.subscription)
      answers.set(new URL(phone.subscription.endpoint).pathname, () => new Response(null, { status }))
      tell(`Nachricht ${status}`)
      expect(await push()).toBe(0)
      expect(devices()).toBe(0)
    }
  })
  test('500 is tried again after a pause, nothing is lost and nothing rings twice', async () => {
    const path = new URL(phone.subscription.endpoint).pathname
    await anna.call('system.savePush', phone.subscription)
    answers.set(path, () => new Response(null, { status: 500 }))
    tell('Nachricht')
    await expect(push()).rejects.toThrow('1 von 1 Geräten sind nicht erreicht. push.example.net: Antwort 500')
    expect(await push()).toBe(0)
    expect(got).toHaveLength(1)
    answers.delete(path)
    expect(await pushLater()).toBe(1)
    expect(await pushLater()).toBe(0)
    expect(got).toHaveLength(2)
  })
  test('a redirect is not followed and counts as failure', async () => {
    await anna.call('system.savePush', phone.subscription)
    answers.set(new URL(phone.subscription.endpoint).pathname, () => new Response(null, { status: 307, headers: { location: `http://localhost:${service.port}/anderswo` } }))
    tell('Nachricht')
    await expect(push()).rejects.toThrow('Antwort 307')
    expect(got.map((g) => g.path)).not.toContain('/anderswo')
    expect(devices()).toBe(1)
  })
  test('a slow one holds up nobody else, and a second run meanwhile does not ring twice', async () => {
    const quick = browser(`admin-${run}`)
    await anna.call('system.savePush', phone.subscription)
    await w.call('system.savePush', quick.subscription)
    const { id: admin } = await w.call('system.me')
    const slow = Promise.withResolvers<Response>()
    answers.set(new URL(phone.subscription.endpoint).pathname, () => slow.promise)
    tell('langsam')
    tell('schnell', `/m/${a.id}/nachrichten/1`, admin)
    const first = push()
    while (got.length < 2) await Bun.sleep(2)
    expect(received(quick)).toEqual([{ title: 'Neue Nachricht', href: `/m/${a.id}/nachrichten/1` }])
    expect(await push()).toBe(0)
    slow.resolve(new Response(null, { status: 201 }))
    expect(await first).toBe(2)
    expect(got).toHaveLength(2)
  })
  test('the action behind it never notices: the notice is stored whatever the push service does', async () => {
    await anna.call('system.savePush', phone.subscription)
    await w.call('portal.startThread', { clientId: a.id, subject: 'Bilanz', text: 'Bitte ansehen' })
    await soon()
    await expect(sendPushes(w.db, () => Promise.reject(new Error('Verbindung abgelehnt')))).rejects.toThrow('Verbindung abgelehnt')
    expect((await anna.call('portal.notices')).unread).toBe(1)
  })
})

describe('whose device', () => {
  test('a device of somebody else cannot be taken over, looked at or removed', async () => {
    const ben = await person(w, { email: 'ben@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read' } }] })
    await anna.call('system.savePush', phone.subscription)
    await expect(ben.call('system.savePush', phone.subscription)).rejects.toThrow('anderen Zugang')
    await expect(ben.call('system.savePush', { ...browser('x').subscription, endpoint: phone.subscription.endpoint })).rejects.toThrow('anderen Zugang')
    expect(await ben.call('system.push')).toMatchObject({ on: false })
    expect(await ben.call('system.removePush')).toBe(false)
    tell('Nachricht')
    tell('für Ben', undefined, ben.id)
    expect(await push()).toBe(1)
    expect(received(phone)).toHaveLength(1)
  })
  test('after signing out the same browser may belong to the next person', async () => {
    const ben = await person(w, { email: 'ben@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read' } }] })
    await anna.call('system.savePush', phone.subscription)
    await anna.call('system.logout')
    tell('nach dem Abmelden')
    expect(await push()).toBe(0)
    expect(await ben.call('system.savePush', phone.subscription)).toBe(true)
    tell('noch eine für Anna', '/ich/x')
    expect(await push()).toBe(0)
    tell('für Ben', undefined, ben.id)
    expect(await push()).toBe(1)
  })
  test('each way to end a session stops its device, and only that one', async () => {
    const second = async () => {
      const { cookie } = await signIn(w, 'anna@alpha.example')
      const other = actor(w, anna.id, cookie)
      await other.call('system.savePush', browser(`zweites-${++run}`).subscription)
      return other
    }
    await anna.call('system.savePush', phone.subscription)
    const tablet = await second()
    const current = (await tablet.call('system.sessions')).find((s: { current: boolean }) => s.current)
    await anna.call('system.endSessions', { id: current.id })
    expect([devices(), await anna.call('system.push')]).toMatchObject([1, { on: true }])
    await second()
    await anna.call('system.changePassword', { current: 'sehr-geheim-1', next: 'ein-neues-passwort' })
    expect([devices(), await anna.call('system.push')]).toMatchObject([1, { on: true }])
    await w.call('system.signOutUser', { id: anna.id })
    expect(devices()).toBe(0)
  })
  test('a locked person, a new password and an expired session ring no more', async () => {
    const again = async (password: string) => {
      const { cookie } = await signIn(w, 'anna@alpha.example', {}, password)
      anna = actor(w, anna.id, cookie)
      await anna.call('system.savePush', phone.subscription)
    }
    await anna.call('system.savePush', phone.subscription)
    const { invite } = await w.call('system.renewInvite', { id: anna.id })
    await w.call('system.acceptInvite', { token: invite, password: 'ein-neues-passwort' })
    expect(devices()).toBe(0)
    await again('ein-neues-passwort')
    w.db.run('UPDATE sessions SET expiresAt = ? WHERE userId = ?', [new Date().toISOString(), anna.id])
    tell('abgelaufen')
    expect(await push()).toBe(0)
    w.db.run("UPDATE sessions SET expiresAt = '2999-01-01' WHERE userId = ?", [anna.id])
    await w.call('system.saveUser', { id: anna.id, email: 'anna@alpha.example', name: 'Anna', kind: 'client', role: 'client', active: false })
    expect(devices()).toBe(0)
    expect(got).toHaveLength(0)
  })
  test('one address per browser and at most ten devices per person', async () => {
    await anna.call('system.savePush', phone.subscription)
    await anna.call('system.savePush', browser('erneuert').subscription)
    expect(w.db.all('SELECT endpoint FROM pushSubscriptions')).toEqual([{ endpoint: 'https://push.example.net/erneuert' }])
    for (let i = 0; i < 11; i++) {
      const { cookie } = await signIn(w, 'anna@alpha.example')
      await actor(w, anna.id, cookie).call('system.savePush', browser(`gerät-${i}`).subscription)
    }
    expect(devices()).toBe(10)
    expect(await anna.call('system.push')).toMatchObject({ on: false })
  })
  test('needs a browser session, not an API key', async () => {
    const { token } = await anna.call('system.createToken', { name: 'Skript', password: 'sehr-geheim-1' })
    const response = await w.fetch('system.savePush', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, cookie: '' }, body: JSON.stringify(phone.subscription) })
    expect(response.status).toBe(403)
  })
})

describe('the address comes from outside and is not trusted', () => {
  test.each(['http://push.example.net/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.8/x', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://[::ffff:192.168.1.1]/x', 'https://nas.local/x', 'https://user:pass@push.example.net/x', 'x'])('refuses %s', async (endpoint) => {
    await expect(anna.call('system.savePush', { ...phone.subscription, endpoint })).rejects.toThrow()
    expect(devices()).toBe(0)
  })
  test('is checked again when sending: a name may point into the own network by then', async () => {
    await anna.call('system.savePush', phone.subscription)
    w.db.run("UPDATE pushSubscriptions SET endpoint = 'https://192.168.0.1/x'")
    tell('Nachricht')
    await expect(push()).rejects.toThrow('eigenen Netz')
    expect(got).toHaveLength(0)
  })
  test('keys that no browser would send are refused', async () => {
    await expect(anna.call('system.savePush', { ...phone.subscription, p256dh: b64(Buffer.concat([Buffer.from([4]), randomBytes(64)])) })).rejects.toThrow('Schlüssel')
    await expect(anna.call('system.savePush', { ...phone.subscription, auth: 'kurz' })).rejects.toThrow()
  })
})

describe('receipts that waited on a phone', () => {
  const deliver = async (who: Actor, owner: number, content: string) => {
    const form = new FormData()
    form.append('file', new File([content], 'quittung.pdf', { type: 'application/pdf' }))
    form.append('source', 'camera')
    const response = await who.fetch(`documents/${a.id}/upload`, { method: 'POST', body: form, headers: { 'x-openkanzlei-user': String(owner) } })
    return { status: response.status, body: (await response.json()) as { taken: { id: number; known: boolean }[]; error?: string } }
  }
  const stored = () => w.db.value<number>("SELECT COUNT(*) FROM documents WHERE name = 'quittung.pdf'")
  test('are stored once, also when the answer got lost and the phone sends them again', async () => {
    const first = await deliver(anna, anna.id, pdf)
    expect(first.body.taken).toMatchObject([{ known: false }])
    expect((await deliver(anna, anna.id, pdf)).body.taken).toMatchObject([{ id: first.body.taken[0]!.id, known: true }])
    const both = await Promise.all([deliver(anna, anna.id, `${pdf}\n`), deliver(anna, anna.id, `${pdf}\n`)])
    expect(both.map((r) => r.body.taken[0]!.known).sort()).toEqual([false, true])
    expect(stored()).toBe(2)
  })
  test('are refused when somebody else is signed in by now, also with the same rights', async () => {
    const ben = await person(w, { email: 'ben@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write' } }] })
    expect(await deliver(ben, anna.id, pdf)).toEqual({ status: 412, body: { error: 'Hier ist jemand anderes angemeldet.' } as never })
    expect(stored()).toBe(0)
  })
})
