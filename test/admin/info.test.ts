import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import pkg from '../../package.json'
import { lookForUpdate, newer } from '../../src/server/modules/system/info.ts'
import { readAnswer } from '../../src/server/modules/system/outside.ts'
import { type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
beforeAll(async () => void (w = await world()))
const none = { contact: null, tracker: null, source: null, updates: null }
const says = (body: unknown, status = 200) => async () => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body) })

describe('Angaben zum Programm', () => {
  test('nennen am Anfang die Seiten des Projekts, die öffentliche Fehlerliste nur der Kanzlei', async () => {
    const source = 'https://github.com/codextde/openkanzlei'
    expect(await w.call('system.info')).toEqual({ version: pkg.version, license: 'AGPL-3.0-only', contact: null, tracker: `${source}/issues`, source, checked: null })
    expect(await w.call('system.infoSettings')).toEqual({ contact: null, tracker: `${source}/issues`, source, updates: 'https://api.github.com/repos/codextde/openkanzlei/releases/latest' })
    const { createSession } = await import('../../src/server/modules/system/auth.ts')
    const client = w.db.insert('users', { name: 'Mandantin', email: 'mandantin@test.example', kind: 'client', role: 'client', createdAt: '2026-01-01T00:00:00.000Z' })
    const seen = await w.fetch('system.info', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${createSession(w.db, client)}` }, body: '{}' })
    expect(await seen.json()).toMatchObject({ tracker: null, source })
  })
  test('sehen alle, ändern darf sie nur die Administration', async () => {
    await w.call('system.saveInfo', { ...none, contact: 'edv@kanzlei.example', tracker: 'https://fehler.example.org/liste' })
    const { createSession } = await import('../../src/server/modules/system/auth.ts')
    const guest = w.db.insert('users', { name: 'Gast', email: 'gast@test.example', kind: 'client', role: 'client', createdAt: '2026-01-01T00:00:00.000Z' })
    const as = (name: string, input: unknown) => w.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${createSession(w.db, guest)}` }, body: JSON.stringify(input) })
    const seen = await as('system.info', {})
    expect(await seen.json()).toMatchObject({ contact: 'edv@kanzlei.example', tracker: 'https://fehler.example.org/liste' })
    for (const [name, input] of [['system.infoSettings', {}], ['system.saveInfo', none], ['system.checkUpdate', {}]] as const) expect((await as(name, input)).status).toBe(403)
  })
  test('nehmen nur Adressen mit https, und zum Abfragen keine im eigenen Netz', async () => {
    for (const tracker of ['http://fehler.example.org', 'javascript:alert(1)', 'fehler.example.org']) await expect(w.call('system.saveInfo', { ...none, tracker })).rejects.toThrow('https://')
    await expect(w.call('system.saveInfo', { ...none, updates: 'https://127.0.0.1/neu.json' })).rejects.toThrow('eigenen Netz')
  })
})

describe('Suche nach einer neuen Version', () => {
  test('fragt nur, wenn eine Adresse eingetragen ist', async () => {
    await w.call('system.saveInfo', none)
    let asked = 0
    await expect(lookForUpdate(w.db, async () => ((asked++, { status: 200, body: '{}' })))).rejects.toThrow('zuerst eintragen')
    expect(asked).toBe(0)
  })
  test('liest die eigene Form und die von Git-Diensten', async () => {
    await w.call('system.saveInfo', { ...none, updates: 'https://updates.example.org/latest' })
    let url = ''
    expect(await lookForUpdate(w.db, async (u) => ((url = u.href), { status: 200, body: '{"version":"99.1.0","url":"https://updates.example.org/99"}' }))).toEqual({ version: '99.1.0', newer: true, url: 'https://updates.example.org/99' })
    expect(url).toBe('https://updates.example.org/latest')
    expect(await lookForUpdate(w.db, says({ tag_name: `v${pkg.version}`, html_url: 'https://git.example.org/r/1', url: 'https://api.git.example.org/r/1' }))).toEqual({ version: pkg.version, newer: false, url: 'https://git.example.org/r/1' })
    expect((await lookForUpdate(w.db, says({ version: '99.0.0', url: 'javascript:alert(1)' }))).url).toBeNull()
  })
  test('sagt, was an der Antwort nicht stimmt', async () => {
    await expect(lookForUpdate(w.db, says('<html>', 200))).rejects.toThrow('keine Version')
    await expect(lookForUpdate(w.db, says({ version: '<b>9</b>' }))).rejects.toThrow('keine Version')
    await expect(lookForUpdate(w.db, says('', 302))).rejects.toThrow('leitet weiter')
    await expect(lookForUpdate(w.db, says('', 404))).rejects.toThrow('404')
    await expect(lookForUpdate(w.db, () => Promise.reject(new Error('Der Server antwortet nicht.')))).rejects.toThrow('nicht erreichbar. Der Server antwortet nicht.')
  })
  test('vergleicht Zahlen, nicht Buchstaben', () => {
    expect([newer('0.10.0', '0.9.9'), newer('v1.0.0', '1.0.0'), newer('1.0', '1.0.1'), newer('2', '1.9.9'), newer('1.2.3-beta', '1.2.3')]).toEqual([true, false, false, true, false])
  })
})

describe('Antwort eines Servers', () => {
  const read = (text: string, ended = false) => readAnswer(Buffer.from(text), ended)
  test('mit Länge, in Stücken und bis zum Ende der Verbindung', () => {
    expect(read('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabcdXX')).toEqual({ status: 200, body: 'abcd' })
    expect(read('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2;x=1\r\nde\r\n0\r\n\r\n')).toEqual({ status: 200, body: 'abcde' })
    expect(read('HTTP/1.1 200 OK\r\n\r\nabc', true)).toEqual({ status: 200, body: 'abc' })
  })
  test('wartet, solange etwas fehlt, und lässt eine halbe Antwort nicht gelten', () => {
    for (const part of ['HTTP/1.1', 'HTTP/1.1 200 OK\r\nContent-Le', 'HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabc', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nab', 'HTTP/1.1 200 OK\r\n\r\nabc']) expect(read(part)).toBeUndefined()
    expect(read('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabc', true)).toBeUndefined()
    expect(() => read('SSH-2.0-OpenSSH_9.6 und noch viel mehr Text danach')).toThrow('nicht mit HTTP')
  })
})
