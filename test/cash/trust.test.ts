import { beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chainOf, readCertificates } from '../../src/core/cash/tse/certificate.ts'
import { readRevocations, revocationsOf } from '../../src/core/cash/tse/revocation.ts'
import { products, publishedRoots, trustOf } from '../../src/core/cash/tse/trust.ts'
import { demoAuthority, p256Signer, writeCertificate, writeRevocations, writeTse } from '../../src/core/cash/tse/write.ts'
import roots from '../../src/data/kasse/tseRoots.json'
import { checkOnline } from '../../src/server/modules/cash/revocation.ts'
import { getDocument, getSigned, type Reply } from '../../src/server/modules/system/outside.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'
import published from './published.json'

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'))
const certificate = (name: keyof typeof published.certificates) => readCertificates(bytes(published.certificates[name]))[0]!
const list = (name: keyof typeof published.lists) => readRevocations(bytes(published.lists[name]))
const root = (name: string) => publishedRoots.find((r) => r.certificate.subject === name)!.certificate

describe('root certificates of the TSE authorities', () => {
  test('each has the fingerprint its operator prints and signed itself', () => {
    for (const r of roots) {
      const der = bytes(r.der)
      expect(createHash(r.printed.length === 64 ? 'sha256' : 'sha1').update(der).digest('hex')).toBe(r.printed.toLowerCase())
      expect(chainOf(readCertificates(der)[0]!, [])).toMatchObject({ complete: true, problems: [], certificates: [{ subject: r.name }] })
    }
  })
  test('the real intermediate certificates lead to them although the root is not in the archive (BSI TR-03153-1 section 10.2.1)', () => {
    const found = Object.keys(published.certificates).map((name) => {
      const trust = trustOf(chainOf(certificate(name as never), []), publishedRoots)
      return [name, trust.state, trust.chain.certificates.at(-1)!.subject]
    })
    expect(found).toEqual([
      ['TSE CA 1', 'genuine', 'TSE Root CA 1'], ['TSE CA 2', 'genuine', 'TSE Root CA 1'], ['TSE CA 3', 'genuine', 'TSE Root CA 2'], ['DARZ-TSE-SUB-CA-01 (1)', 'genuine', 'DARZ-TSE-ROOT-CA-01'],
      ['DARZ-TSE-SUB-CA-01 (2)', 'genuine', 'DARZ-TSE-ROOT-CA-01'], ['DARZ-TSE-SUB-CA-01 (3)', 'genuine', 'DARZ-TSE-ROOT-CA-01'], ['TSE-CA Swissbit', 'genuine', 'TSE-Root-CA Swissbit'],
    ])
    expect(certificate('TSE CA 2').lists).toEqual(['http://crl.tse.telesec.de/rl/TSE_Root_CA_1.crl'])
    expect(certificate('DARZ-TSE-SUB-CA-01 (1)').lists).toEqual(['http://tse-pki.da-rz.net/tse-pki/crl?issuerDN=CN%3DDARZ-TSE-ROOT-CA-01%2CO%3DDARZ%2CC%3DDE%2CSERIALNUMBER%3D1'])
  })
  test('a root that only calls itself like a real one is not one', () => {
    const forger = p256Signer(77n)
    const [fake] = readCertificates(writeCertificate({ subject: 'D-TRUST TIM Root CA 1 2019', issuer: 'D-TRUST TIM Root CA 1 2019', from: '2019-01-01T00:00:00', to: '2034-01-01T00:00:00', authority: true, serial: 1 }, forger, forger))
    const { last: _, ...old } = chainOf(fake!, [])
    // Archives read before the certificate itself was kept are compared by the name alone.
    for (const chain of [old]) expect(trustOf(chain, publishedRoots)).toMatchObject({ state: 'unknown', alike: { operator: 'D-Trust' } })
    expect(trustOf(chainOf(fake!, []), publishedRoots)).toMatchObject({ state: 'unknown' })
  })
  test('unknown issuer, broken chain', () => {
    const [ca, other, device] = [p256Signer(1n), p256Signer(2n), p256Signer(3n)]
    const span = { from: '2026-01-01T00:00:00', to: '2030-01-01T00:00:00' }
    const [leaf] = readCertificates(writeCertificate({ ...span, subject: 'TSE', issuer: 'Fremde CA', authority: false, serial: 5 }, device, ca))
    expect(trustOf(chainOf(leaf!, []), publishedRoots).state).toBe('open')
    const [issuer, wrong] = [ca, other].map((s) => readCertificates(writeCertificate({ ...span, subject: 'Fremde CA', issuer: 'Fremde CA', authority: true, serial: 1 }, s, s))[0]!)
    expect(trustOf(chainOf(leaf!, []), [{ operator: 'X', page: '', own: true, certificate: issuer! }])).toMatchObject({ state: 'genuine', root: { own: true } })
    expect(trustOf(chainOf(leaf!, [wrong!]), publishedRoots).state).toBe('broken')
  })
})

describe('revocation lists', () => {
  test('the published ones: issuer, time, entries with reason', () => {
    expect(list('TSE Root CA 1')).toMatchObject({ from: '2026-12-08T13:40:13', until: '2027-07-08T13:40:12', only: null, entries: new Map() })
    expect(list('DARZ-TSE-ROOT-CA-01 (1)')).toMatchObject({ only: 'authorities', entries: new Map([['1b013c2843980f4502e1934a4fda6851', { date: '2024-06-10T11:54:17', invalid: '2024-06-10T11:54:17', reason: 'Berechtigung entzogen' }]]) })
    // With the extension of BSI TR-03145-5 appendix B.
    expect([...list('TSE-CA Swissbit').entries]).toEqual([['5db021dba49a71cf031222e095fc77776ce7bfbf', { date: '2026-05-06T09:20:38', invalid: expect.any(String), reason: expect.any(String) }]])
  })
  test('the real authorities are not revoked in the real lists (BSI TR-03153-1 section 10.2.3)', () => {
    const now = '2026-12-30T04:00:00'
    expect(revocationsOf([certificate('TSE CA 1'), root('TSE Root CA 1')], [list('TSE Root CA 1')], now, [])).toMatchObject([{ subject: 'TSE CA 1', state: 'good', from: '2026-12-08T13:40:13' }, { subject: 'TSE Root CA 1', state: 'good' }])
    // The list of the devices says nothing about the authority, and a list a day old no longer counts.
    expect(revocationsOf([certificate('TSE CA 1'), root('TSE Root CA 1')], [list('DARZ-TSE-SUB-CA-01 (1)')], now, [])[0]).toMatchObject({ state: 'unchecked', why: 'Eine Sperrliste von „TSE Root CA 1“ liegt nicht vor.' })
    expect(revocationsOf([certificate('DARZ-TSE-SUB-CA-01 (1)'), publishedRoots[2]!.certificate], [list('DARZ-TSE-ROOT-CA-01 (1)')], '2026-12-31T00:00:00', [])[0]).toMatchObject({ state: 'unchecked', why: expect.stringContaining('abgelaufen') })
  })

  const [ca, device] = [p256Signer(11n), p256Signer(12n)]
  const span = { from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00' }
  const top = readCertificates(writeCertificate({ ...span, subject: demoAuthority, issuer: demoAuthority, authority: true, serial: 1 }, ca, ca))[0]!
  const leaf = readCertificates(writeCertificate({ ...span, subject: 'TSE', issuer: demoAuthority, authority: false, serial: 0xa1b2 }, device, ca))[0]!
  const day = { issuer: demoAuthority, from: '2026-12-29T06:00:00', until: '2026-12-31T06:00:00' }
  const now = '2026-12-30T12:00:00'
  const signed = ['2026-11-01T10:00:00', '2026-12-01T10:00:00', '2026-12-05T10:00:00']
  const of = (entries: Parameters<typeof writeRevocations>[0]['entries'], signer = ca) => revocationsOf([leaf, top], [readRevocations(writeRevocations({ ...day, entries }, signer))], now, signed)

  test('a stolen TSE: signatures from the day it stopped counting are named, those before stay good', () => {
    expect(of([{ serial: 0xa1b2, date: '2026-12-10T08:00:00', invalid: '2026-12-01T00:00:00', reason: 1 }])).toEqual([
      { subject: 'TSE', issuer: demoAuthority, state: 'revoked', from: day.from, until: day.until, entry: { date: '2026-12-10T08:00:00', invalid: '2026-12-01T00:00:00', reason: 'TSE gestohlen oder verloren' }, after: 2 },
      { subject: demoAuthority, issuer: demoAuthority, state: 'good', from: day.from, until: day.until },
    ])
    expect(of([{ serial: 0xa1b2, date: '2026-12-20T08:00:00' }])[0]).toMatchObject({ state: 'revoked', after: 0, entry: { reason: null } })
    expect(of([{ serial: 7, date: '2026-12-20T08:00:00' }])[0]).toMatchObject({ state: 'good' })
  })
  test('a list somebody else signed, one from the future, and something that is no list', () => {
    expect(of([], device)[0]).toMatchObject({ state: 'unchecked', why: `Die Sperrliste ist nicht von „${demoAuthority}“ unterschrieben.` })
    const later = readRevocations(writeRevocations({ ...day, from: '2027-01-05T00:00:00', until: '2027-01-06T00:00:00', entries: [] }, ca))
    expect(revocationsOf([leaf, top], [later], now, signed)[0]).toMatchObject({ state: 'unchecked', why: expect.stringContaining('Zukunft') })
    for (const wrong of [leaf.der, new TextEncoder().encode('<html>'), new Uint8Array(), Uint8Array.of(0x30, 0x80)]) expect(() => readRevocations(wrong)).toThrow('keine lesbare Sperrliste')
  })
})

test('the list of the BSI: every certificate has a term', () => {
  expect(products).toHaveLength(31)
  for (const p of products) expect([/^BSI-K-TR-\d{4}-20\d\d$/.test(p.id), p.from < p.until]).toEqual([true, true])
})

test('plain http only for files with a signature of their own, and only to public servers', async () => {
  const asked: string[] = []
  const site = async (url: URL): Promise<Reply> => {
    asked.push(url.href)
    const to = url.pathname === '/inwards' ? 'http://127.0.0.1/liste.crl' : url.pathname === '/old' ? '/new.crl' : null
    return { status: url.pathname === '/robots.txt' ? 404 : to ? 302 : 200, body: Uint8Array.of(1), type: '', modified: null, location: to }
  }
  expect((await getSigned('http://crl1.example/old', site)).url).toBe('http://crl1.example/new.crl')
  expect(asked).toEqual(['http://crl1.example/robots.txt', 'http://crl1.example/old', 'http://crl1.example/new.crl'])
  await expect(getDocument('http://crl1.example/new.crl', null, site)).rejects.toThrow('https://')
  for (const address of ['http://crl1.example/inwards', 'http://192.168.1.1/x.crl', 'http://localhost/x.crl']) await expect(getSigned(address, site)).rejects.toThrow('im eigenen Netz')
  for (const address of ['http://crl1.example:8080/x.crl', 'ldap://crl1.example/x', 'file:///etc/passwd']) await expect(getSigned(address, site)).rejects.toThrow()
})

describe('in the cash archive', () => {
  let w: World
  let clientId: number
  let staff: Actor
  const [device, ca] = [p256Signer(21n), p256Signer(22n)]
  const events = (first: number) => [10, 11, 12].map((hour, i) => ({ time: `2026-12-0${i + 1}T${hour}:00:00`, counter: first + i, operation: 'updateTime' as const }))
  const tar = (list?: string, first = 1) => writeTse(events(first), { signer: device, root: ca, from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'Test', model: 'T', description: '', list })
  const file = async (path: string, fields: Record<string, string | File>, by: { fetch: World['fetch'] } = w) => {
    const body = new FormData()
    for (const [key, value] of Object.entries(fields)) body.append(key, value)
    const response = await by.fetch(`cash/${clientId}/${path}`, { method: 'POST', body })
    return [response.status, await response.json()] as [number, any]
  }
  const load = async (bytes: Uint8Array) => {
    const [status] = await file('import', { file: new File([bytes as BlobPart], 'tse.tar'), mapping: '{}' })
    expect(status).toBe(200)
    return (await w.call('cash.archive', { clientId })).files[0]
  }
  const shown = async (id: number) => (await w.call('cash.archive', { clientId })).files.find((f: any) => f.id === id).device
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 19)
  const revocations = (entries: Parameters<typeof writeRevocations>[0]['entries'] = []) => writeRevocations({ issuer: demoAuthority, from: at(-1), until: at(23), entries }, ca)

  beforeAll(async () => {
    w = await world()
    clientId = testClient(w.db).id
    staff = await person(w, { email: 'kasse@kanzlei.example', kind: 'staff', role: 'staff', perms: { bank: 'write', stammdaten: 'read' }, clients: [{ clientId, perms: { bank: 'write' } }] })
  })

  test('an unknown root is asked for, and only the fingerprint of the operator settles it', async () => {
    const { id, device: found } = await load(tar())
    expect(found.root).toMatchObject({ name: demoAuthority, ask: true, complete: true })
    expect(found.trust).toEqual([{ tone: 'warn', text: expect.stringContaining('weiß das Programm nicht') }, { tone: 'plain', text: 'Ob ein Zertifikat gesperrt wurde, ist noch nicht geprüft.' }])
    const typed = { operator: 'Test CA', page: 'https://ca.example/tse', printed: found.root.fingerprint.toUpperCase().replace(/(..)(?=.)/g, '$1:') }
    expect(await file(`archive/${id}/root`, { ...typed, printed: 'ab'.repeat(32) })).toMatchObject([400, { field: 'printed', error: expect.stringContaining('passt nicht') }])
    expect((await file(`archive/${id}/root`, typed, staff))[0]).toBe(403)
    expect((await file(`archive/${id}/root`, { ...typed, page: 'auf der Seite' }))[1].error).toContain('Adresse der Seite')
    expect((await file(`archive/${id}/root`, { ...typed, file: new File(['kein Zertifikat'], 'x.cer') }))[1].error).toContain('kein lesbares Zertifikat')
    expect((await file(`archive/${id}/root`, typed))[0]).toBe(200)
    expect((await file(`archive/${id}/root`, typed))[1].error).toContain('schon hinterlegt')
    expect((await shown(id)).trust[0]).toEqual({ tone: 'good', text: `Die Zertifikate führen zum Wurzelzertifikat „${demoAuthority}“ (Test CA). Ihre Kanzlei hat es mit der Seite des Betreibers verglichen.` })
    const own = (await w.call('cash.roots')).rows.filter((r: any) => r.id)
    expect(own).toEqual([{ id: expect.any(Number), name: demoAuthority, operator: 'Test CA', page: 'https://ca.example/tse', fingerprint: found.root.fingerprint, until: '2034-01-01' }])
  })
  test('without an address in the certificate the list comes as a file', async () => {
    const { id } = (await w.call('cash.archive', { clientId })).files[0]
    await expect(w.call('cash.checkRevocation', { clientId, id })).rejects.toThrow('keine Internetadresse')
    expect((await file(`archive/${id}/lists`, { file: new File([published.source], 'x.crl') }))[1].error).toContain('keine lesbare Sperrliste')
    expect((await file(`archive/${id}/lists`, { file: new File([bytes(published.lists['TSE Root CA 1']) as BlobPart], 'x.crl') }))[1].error).toContain('Passt die Datei zu dieser TSE?')
    expect(await file(`archive/${id}/lists`, { file: new File([revocations() as BlobPart], 'x.crl') })).toEqual([200, { revoked: 0, open: 0 }])
    expect((await shown(id)).trust[1]).toMatchObject({ tone: 'good', text: expect.stringMatching(/^Keines der Zertifikate ist gesperrt \(Liste vom \d\d\.\d\d\.\d{4}\)\.$/) })
    expect(await file(`archive/${id}/lists`, { file: new File([revocations([{ serial: 2, date: '2026-12-03T00:00:00', invalid: '2026-12-02T00:00:00', reason: 2 }]) as BlobPart], 'x.crl') })).toEqual([200, { revoked: 1, open: 0 }])
    expect((await shown(id)).trust[1]).toEqual({ tone: 'bad', text: expect.stringMatching(/wurde am 03\.12\.2026 gesperrt, es zählt schon ab 02\.12\.2026 nicht mehr \(Schlüssel oder Zugang der TSE bekannt geworden\)\. 2 Nachrichten sind danach signiert\.$/) })
  })
  test('with an address: fetched on a click, a server that is down leaves the question open', async () => {
    const { id } = await load(tar('http://crl.example/tse.crl', 11))
    const asked: string[] = []
    const server = (status: number, body: Uint8Array) => (async (address: string) => (asked.push(address), { status, body, type: '', modified: null, location: null, url: address })) as typeof getSigned
    expect((await checkOnline(w.db, clientId, id, server(200, revocations()))).results.map((r) => r.state)).toEqual(['good', 'good'])
    expect(asked).toEqual(['http://crl.example/tse.crl'])
    await expect(checkOnline(w.db, clientId, id, server(503, new Uint8Array()))).rejects.toThrow('Keine Sperrliste ließ sich abrufen. crl.example: Der Server antwortet mit 503.')
    // The last good answer stays.
    expect((await shown(id)).trust[1].tone).toBe('good')
  })
})
