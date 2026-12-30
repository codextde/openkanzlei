import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { type Certificate, chainOf, readCertificates } from '../../src/core/cash/tse/certificate.ts'
import { readRevocations } from '../../src/core/cash/tse/revocation.ts'
import { type Root, products, publishedRoots, trustOf } from '../../src/core/cash/tse/trust.ts'
import { certificationWords } from '../../src/core/cash/tse/words.ts'
import { type LogEvent, p256Signer, serialOf, type Signer, tlv, writeCertificate, writeLog, writeTar, writeTse } from '../../src/core/cash/tse/write.ts'
import { getClient, loadUser } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { checkPending } from '../../src/server/modules/cash/devices.ts'
import { checkOnline } from '../../src/server/modules/cash/revocation.ts'
import { openArchive } from '../../src/server/modules/system/importArchive.ts'
import { readClient } from '../../src/server/modules/system/importRun.ts'
import { exported } from '../admin/moving.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
/** What somebody can make at home must neither look genuine nor keep the server busy. */
const [ca, sub, dev, evil, mid] = [1n, 2n, 3n, 4n, 9n].map((x) => p256Signer(x)) as [Signer, Signer, Signer, Signer, Signer]
const span = { from: '2020-01-01T00:00:00', to: '2034-01-01T00:00:00' }
const read = (b: Uint8Array): Certificate => readCertificates(b)[0]!
const ascii = (text: string) => new TextEncoder().encode(text)
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
/** Far above what the work takes, far below what a search takes that starts again at every position. */
const patience = 4000
const quickly = async <T>(work: () => T | Promise<T>): Promise<T> => {
  const at = performance.now()
  const result = await work()
  expect(performance.now() - at).toBeLessThan(patience)
  return result
}

const oid = (text: string) => {
  const [a, b, ...rest] = text.split('.').map(Number) as [number, number, ...number[]]
  const out = [a * 40 + b]
  for (const v of rest) {
    const part = [v & 127]
    for (let x = v >> 7; x; x >>= 7) part.unshift((x & 127) | 128)
    out.push(...part)
  }
  return tlv(6, Uint8Array.from(out))
}
const yes = tlv(1, Uint8Array.of(255))
const extension = (id: string, value: Uint8Array) => tlv(0x30, oid(id), yes, tlv(4, value))
const basic = (below?: number) => extension('2.5.29.19', tlv(0x30, yes, ...(below === undefined ? [] : [tlv(2, Uint8Array.of(below))])))
const usage = (bits: number, unused: number) => extension('2.5.29.15', tlv(3, Uint8Array.of(unused, bits)))
/** A certificate with extensions of one's own choice. */
function certificate(c: { subject: string; issuer: string; extensions: Uint8Array[] }, owner: Signer, by: Signer): Uint8Array {
  const name = (text: string) => tlv(0x30, tlv(0x31, tlv(0x30, oid('2.5.4.3'), tlv(0x0c, ascii(text)))))
  const day = (iso: string) => tlv(0x18, ascii(`${iso.replace(/[-:T]/g, '')}Z`))
  const algorithm = tlv(0x30, oid('0.4.0.127.0.7.1.1.4.1.3'))
  const tbs = tlv(0x30, tlv(0xa0, tlv(2, Uint8Array.of(2))), tlv(2, Uint8Array.of(7)), algorithm, name(c.issuer), tlv(0x30, day(span.from), day(span.to)), name(c.subject), tlv(0x30, tlv(0x30, oid('1.2.840.10045.2.1'), oid(owner.curve.oid)), tlv(3, Uint8Array.of(0), owner.publicKey)), tlv(0xa3, tlv(0x30, ...c.extensions)))
  return tlv(0x30, tbs, algorithm, tlv(3, Uint8Array.of(0), by.sign(tbs)))
}

describe('certificates that must not issue others (RFC 5280 sections 4.2 and 6.1.4)', () => {
  const top = writeCertificate({ ...span, subject: 'R', issuer: 'R', authority: true, serial: 1 }, ca, ca)
  const roots: Root[] = [{ operator: 'Bekannt', page: '', own: false, certificate: read(top) }]
  const leaf = (issuer = 'S', by = sub) => writeCertificate({ ...span, subject: 'TSE', issuer, authority: false, serial: 3 }, dev, by)
  const check = (others: Uint8Array[], first = leaf()) => trustOf(chainOf(read(first), others.map(read)), roots)
  const authority = (...extensions: Uint8Array[]) => certificate({ subject: 'S', issuer: 'R', extensions }, sub, ca)

  test('one with the right to sign certificates leads to the root', () => {
    expect(check([writeCertificate({ ...span, subject: 'S', issuer: 'R', authority: true, serial: 2 }, sub, ca)]).state).toBe('genuine')
    expect(check([authority(basic(0), usage(0x06, 1))]).state).toBe('genuine')
  })
  test('key usage without keyCertSign', () => {
    const trust = check([authority(basic(), usage(0x80, 7))])
    expect([trust.state, trust.chain.problems.join()]).toEqual(['broken', '„S“ darf nach dem eigenen Zertifikat keine Zertifikate ausstellen.'])
  })
  test('more authorities below than pathLenConstraint allows', () => {
    const between = certificate({ subject: 'M', issuer: 'R', extensions: [basic(0), usage(0x06, 1)] }, mid, ca)
    const below = writeCertificate({ ...span, subject: 'S', issuer: 'M', authority: true, serial: 5 }, sub, mid)
    expect(check([between, below])).toMatchObject({ state: 'broken', chain: { problems: ['Unter „M“ stehen mehr Zertifizierungsstellen, als sein Zertifikat erlaubt.'] } })
  })
  test('an unknown critical extension, in an authority or in the TSE itself', () => {
    const strange = extension('1.2.3.4', tlv(5))
    expect(check([authority(basic(), strange)])).toMatchObject({ state: 'broken', chain: { problems: [expect.stringContaining('(1.2.3.4)')] } })
    const own = certificate({ subject: 'TSE', issuer: 'R', extensions: [strange] }, dev, ca)
    expect(check([], own).state).toBe('broken')
  })
})

describe('endless texts', () => {
  test('a PEM file full of beginnings is no list and no certificate, at once', async () => {
    await quickly(() => expect(() => readRevocations(ascii('-----BEGIN X509 CRL-----'.repeat(150_000)))).toThrow('keine lesbare Sperrliste'))
    await quickly(() => expect(readCertificates(ascii('-----BEGIN CERTIFICATE-----'.repeat(3_000)))).toEqual([]))
  })
  test('largest sizes: 5 MB for a list, 100 KB for a certificate', () => {
    expect(() => readRevocations(new Uint8Array(5_000_001))).toThrow('größer als 5 MB')
    expect(() => readCertificates(new Uint8Array(100_001))).toThrow('nie so groß')
  })
  test('two PEM certificates in one file with words around them', () => {
    const pem = (der: Uint8Array) => `Bag Attributes\n-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`
    const two = ['A', 'B'].map((subject) => writeCertificate({ ...span, subject, issuer: subject, authority: true, serial: 1 }, ca, ca))
    expect(readCertificates(ascii(two.map(pem).join(''))).map((c) => c.subject)).toEqual(['A', 'B'])
  })
  test('elements nested without end', () => {
    const deep = new Uint8Array(90_000).map((_, i) => (i % 2 ? 0x80 : 0x30))
    expect(() => readRevocations(deep)).toThrow('keine lesbare Sperrliste')
  })
  test('an export with a certificate of 810 KB, and one with hundreds of them', async () => {
    const w = await world()
    const c = testClient(w.db)
    const log = { name: 'Unixt_1_Sig-1_Log-Sys_updateTime.log', bytes: writeLog({ time: '2026-12-01T10:00:00', counter: 1, operation: 'updateTime' } as LogEvent, evil) }
    const send = async (tar: Uint8Array) => (await w.fetch(`cash/${c.id}/import`, { method: 'POST', body: form(tar) })).json() as Promise<{ error?: string }>
    expect((await quickly(() => send(writeTar([{ name: 'a_X509.pem', bytes: ascii('-----BEGIN CERTIFICATE-----'.repeat(30_000)) }, log])))).error).toContain('ist nicht lesbar')
    const der = writeCertificate({ ...span, subject: 'S', issuer: 'S', authority: true, serial: 1 }, ca, ca)
    expect((await quickly(() => send(writeTar([...Array.from({ length: 101 }, (_, i) => ({ name: `${i}_X509.cer`, bytes: der })), log])))).error).toContain('mehr als 100 Zertifikate')
  })
})
const form = (tar: Uint8Array, name = 'tse.tar') => {
  const f = new FormData()
  f.append('file', new File([tar as BlobPart], name))
  f.append('mapping', '{}')
  return f
}

describe('the certification of the BSI', () => {
  const id = products[0]!.id
  const device = { components: [{ type: 'device', maker: '', model: '', version: '', certification: id }], certificate: null, log: { to: `${products[0]!.from}T10:00:00` } }
  test('its number stands in an unsigned file: it counts only beside a known root', () => {
    expect(certificationWords(device, true)).toMatchObject([{ tone: 'good', text: expect.stringContaining('Das BSI hat diese TSE zertifiziert') }])
    expect(certificationWords(device, false)).toMatchObject([{ tone: 'plain', text: expect.stringMatching(new RegExp(`^Der Export nennt die Zertifizierung ${id}`)) }])
  })
  test('another number in the certificate itself goes first', () => {
    const own = { ...device, certificate: { from: '', to: '', certification: 'BSI-K-TR-0001-2099' } }
    expect(certificationWords(own, true).map((r) => r.tone)).toEqual(['plain', 'plain'])
  })
  test('a TSE made at home that names a certified product gets no green line', async () => {
    const w = await world()
    const c = testClient(w.db)
    const name = hex(serialOf(evil))
    const tar = writeTar([
      { name: 'info.csv', bytes: ascii(`"component:","device","manufacturer:","${products[0]!.maker}","model:","X","version:","1","certification-id:","${id}"\n`) },
      { name: `${name}_X509.cer`, bytes: writeCertificate({ ...span, subject: name, issuer: 'Eigene CA', authority: false, serial: 3 }, evil, evil) },
      { name: 'ca_X509.cer', bytes: writeCertificate({ ...span, subject: 'Eigene CA', issuer: 'Eigene CA', authority: true, serial: 1 }, evil, evil) },
      { name: 'Unixt_1_Sig-1_Log-Sys_updateTime.log', bytes: writeLog({ time: '2026-12-01T10:00:00', counter: 1, operation: 'updateTime' } as LogEvent, evil) },
    ])
    expect((await w.fetch(`cash/${c.id}/import`, { method: 'POST', body: form(tar) })).status).toBe(200)
    const [file] = (await w.call('cash.archive', { clientId: c.id })).files
    expect(file.device.trust.filter((r: { tone: string }) => r.tone === 'good')).toEqual([])
    expect(JSON.stringify(file.device.trust)).toContain(`Der Export nennt die Zertifizierung ${id}`)
  })
})

describe('an extract written by hand', () => {
  let w: World
  let c: Client
  let files: Record<string, Uint8Array>
  const manifestName = 'einlesen/inhalt.json'
  /** Changes a table of the extract and its checksum, as anybody can with an editor. */
  const edit = (table: string, change: (row: Record<string, unknown>) => void) => {
    const manifest = JSON.parse(strFromU8(files[manifestName]!))
    const name = Object.keys(files).find((n) => n.endsWith(`/${table}.jsonl`))!
    const [head, ...lines] = strFromU8(files[name]!).trim().split('\n').map((l) => JSON.parse(l) as unknown[])
    const rows = lines.map((l) => {
      const row = Object.fromEntries(head!.map((h, i) => [h, l[i]]))
      change(row)
      return head!.map((h) => row[h as string])
    })
    files[name] = strToU8(`${[head, ...rows].map((r) => JSON.stringify(r)).join('\n')}\n`)
    manifest.tables[table].sha = createHash('sha256').update(files[name]!).digest('hex')
    files[manifestName] = strToU8(JSON.stringify(manifest))
  }
  let number = 70
  const move = async () => {
    const { id } = await readClient(w.db, openArchive([zipSync(files)]), { number: ++number, userId: 1, rehearse: false })
    return id
  }
  const report = async (id: number) => (await w.call('cash.archive', { clientId: id })).files[0]
  const words = (file: { device: { trust: object[]; log: object[] } }) => JSON.stringify([...file.device.trust, ...file.device.log])

  beforeAll(async () => {
    const a = await world()
    w = await world()
    c = testClient(a.db)
    const events = [10, 11].map((h, i): LogEvent => ({ time: `2026-12-0${i + 1}T${h}:00:00`, counter: i + 1, operation: 'updateTime' }))
    const tar = writeTse(events, { signer: evil, root: evil, from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'x', model: 'x', description: '' })
    // One message changed after signing: the check has to find it again here.
    const at = Buffer.from(tar).lastIndexOf('updateTime')
    const broken = tar.slice()
    broken[at] = 'U'.charCodeAt(0)
    expect((await a.fetch(`cash/${c.id}/import`, { method: 'POST', body: form(broken) })).status).toBe(200)
    const userId = a.db.insert('users', { email: 'x@client.example', name: 'X', kind: 'client', role: 'client', createdAt: '2026-01-01' })
    a.db.insert('clientAccess', { userId, clientId: c.id, perms: JSON.stringify(Object.fromEntries(['stammdaten', 'belege', 'rewe', 'bank', 'auftrag', 'lohn', 'steuern', 'abschluss'].map((x) => [x, 'read']))) })
    files = unzipSync(await exported(a.db, loadUser(a.db, userId)!, getClient(a.db, c.id)))
    const root = publishedRoots[0]!.certificate
    edit('tillFiles', (r) => {
      const text = typeof r.device === 'string'
      const put = (v: unknown) => (text ? JSON.stringify(v) : v)
      const device = (text ? JSON.parse(r.device as string) : r.device) as { chain: unknown }
      device.chain = { certificates: [{ subject: 'TSE', issuer: root.subject, from: span.from, to: span.to, fingerprint: 'x' }, { subject: root.subject, issuer: root.subject, from: root.from, to: root.to, fingerprint: root.fingerprint }], complete: true, problems: [], last: Buffer.from(root.der).toString('base64') }
      const good = { state: 'good', from: '2026-12-29T00:00:00', until: '2027-12-31T00:00:00' }
      Object.assign(r, { device: put(device), signatures: put({ checked: 2, total: 2, good: 2, wrong: [], unknown: 0 }), pending: 0, revocation: put({ checkedAt: '2026-12-30T00:00:00Z', how: 'web', results: [{ subject: 'TSE', issuer: root.subject, ...good }, { subject: root.subject, issuer: root.subject, ...good }] }) })
    })
  })

  test('its findings count for nothing: they are made again from the original', async () => {
    const id = await move()
    const before = await report(id)
    expect(before.device).toMatchObject({ trust: [], log: [{ tone: 'plain', text: expect.stringContaining('liest das Original neu ein') }] })
    await checkPending(w.db)
    const after = await report(id)
    expect(words(after)).not.toContain('Es ist dasselbe, das der Betreiber veröffentlicht')
    expect(words(after)).not.toContain('Keines der Zertifikate ist gesperrt')
    expect(words(after)).toContain('ist noch nicht geprüft')
    expect(after.device.log[0]).toMatchObject({ tone: 'bad' })
  })
  test('without the original nothing is said, and other archives do not wait for it', async () => {
    const id = await move()
    const plain = w.db.insert('documents', { ...w.db.one<Record<string, never>>('SELECT * FROM documents WHERE id = (SELECT documentId FROM tillFiles WHERE clientId = ?)', [id])!, id: undefined, sha: '0'.repeat(64) })
    w.db.run('UPDATE tillFiles SET documentId = ? WHERE clientId = ?', [plain, id])
    const next = await move()
    await checkPending(w.db)
    expect((await report(id)).device).toMatchObject({ trust: [], comparison: [], log: [{ tone: 'warn', text: expect.stringMatching(/^Nicht prüfbar/) }] })
    expect(words(await report(next))).toContain('ist noch nicht geprüft')
    // The export can be loaded once more, and what it says goes before what came along.
    w.db.insert('tillTransactions', { unitId: w.db.value<number>('SELECT unitId FROM tillFiles WHERE clientId = ?', [id]), number: 9, fileId: w.db.value<number>('SELECT id FROM tillFiles WHERE clientId = ?', [id]), clientName: 'erfunden', start: null, end: '2026-12-01T10:00:00', processType: '', data: '' })
    const event = (operation: string, counter: number): LogEvent => ({ time: `2026-12-03T10:00:0${counter}`, counter, operation, transaction: 9, clientId: 'Kasse 1', processType: 'Kassenbeleg-V1', processData: 'Beleg^1.00_0.00_0.00_0.00_0.00^1.00:Bar' }) as LogEvent
    const again = writeTse([event('startTransaction', 3), event('finishTransaction', 4)], { signer: evil, root: evil, from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'x', model: 'x', description: '' })
    expect((await w.fetch(`cash/${id}/import`, { method: 'POST', body: form(again) })).status).toBe(200)
    expect(w.db.all('SELECT clientName FROM tillTransactions WHERE number = 9 AND unitId IN (SELECT id FROM tillUnits WHERE clientId = ?)', [id])).toEqual([{ clientName: 'Kasse 1' }])
  })
  test('findings beside a file of another kind are not shown', async () => {
    edit('tillFiles', (r) => void (r.format = 'dsfinvk'))
    expect((await report(await move())).device).toBeNull()
  })
})

test('an address in a certificate that is none ends in a sentence', async () => {
  const w = await world()
  const c = testClient(w.db)
  const tar = writeTse([{ time: '2026-12-01T10:00:00', counter: 1, operation: 'updateTime' }], { signer: dev, root: ca, from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'x', model: 'x', description: '', list: 'http://[' })
  expect((await w.fetch(`cash/${c.id}/import`, { method: 'POST', body: form(tar) })).status).toBe(200)
  const fileId = w.db.value<number>('SELECT id FROM tillFiles')!
  await expect(checkOnline(w.db, c.id, fileId)).rejects.toThrow('Keine Sperrliste ließ sich abrufen. http://[: Die Adresse muss mit https:// beginnen.')
})
