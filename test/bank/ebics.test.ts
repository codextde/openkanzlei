import { beforeAll, describe, expect, test } from 'bun:test'
import { createPublicKey, randomBytes, X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { today } from '../../src/core/dates.ts'
import { camtStatement } from '../../src/server/modules/bank/demoStatement.ts'
import { canonical } from '../../src/server/modules/bank/ebics/c14n.ts'
import { EbicsClient } from '../../src/server/modules/bank/ebics/client.ts'
import { type BankKeys, generateKeys, keyDigest, publicKeyOf, type UserKeys } from '../../src/server/modules/bank/ebics/keys.ts'
import { decryptData, encryptData, services } from '../../src/server/modules/bank/ebics/protocol.ts'
import { currentClient, world } from '../helpers.ts'
import { between, MockBank } from './mockBank.ts'

const access = { url: 'https://ebics.bank.example/ebics', hostId: 'TESTHOST', partnerId: 'KUNDE01', userId: 'NUTZER01' }

let ours: UserKeys
let theirs: UserKeys
let bankKeys: BankKeys
beforeAll(async () => {
  ;[ours, theirs] = await Promise.all([generateKeys('Mandant', 2048), generateKeys('Bank', 2048)])
  bankKeys = { X002: { key: publicKeyOf(theirs.X002.certificate), certificate: theirs.X002.certificate }, E002: { key: publicKeyOf(theirs.E002.certificate), certificate: theirs.E002.certificate } }
})

test('Zertifikate: selbst signiert, passen zu den Schlüsseln', () => {
  for (const kind of ['A006', 'X002', 'E002'] as const) {
    const cert = new X509Certificate(Buffer.from(ours[kind].certificate, 'base64'))
    expect(cert.subject).toBe('CN=Mandant')
    expect(cert.verify(cert.publicKey)).toBeTrue()
    expect(cert.publicKey.export({ type: 'spki', format: 'pem' })).toBe(createPublicKey(ours[kind].key).export({ type: 'spki', format: 'pem' }))
  }
})

describe('Mit einer nachgestellten Bank', () => {
  test('Eine Antwort ohne Unterschrift gilt nicht, auch nicht in der Form der Schlüsselverwaltung', async () => {
    const answer = '<?xml version="1.0"?><ebicsKeyManagementResponse xmlns="urn:org:ebics:H005"><header><static/><mutable><ReturnCode>000000</ReturnCode><OrderID>X</OrderID></mutable></header><body><ReturnCode>000000</ReturnCode></body></ebicsKeyManagementResponse>'
    await expect(new EbicsClient(access, ours, bankKeys, async () => answer).upload(services.CCT, '<x/>', true)).rejects.toThrow('nicht die Unterschrift der Bank')
  })

  test('Schlüssel übertragen und Bankschlüssel holen', async () => {
    const bank = new MockBank(theirs, ours)
    const client = new EbicsClient(access, ours, null, bank.send)
    await client.sendKeys()
    const ini = inflateSync(Buffer.from(between(bank.seen[0]!, 'OrderData'), 'base64')).toString()
    expect(between(ini, 'X509Certificate')).toBe(ours.A006.certificate)
    const got = await client.fetchBankKeys()
    expect(got).toEqual(bankKeys)
  })

  test('Kontoauszug in zwei Teilen: erst speichern, dann bestätigen', async () => {
    const bank = new MockBank(theirs, ours)
    bank.waiting = zipSync({ 'auszug.xml': new TextEncoder().encode('<Document/>'.repeat(50)) })
    const client = new EbicsClient(access, ours, bankKeys, bank.send)
    let confirmedBefore = -1
    const size = await client.download(services.C53, (data) => ((confirmedBefore = bank.receipts.length), data.length))
    expect(size).toBe(bank.waiting.length)
    expect(confirmedBefore).toBe(0)
    expect(bank.receipts).toEqual(['0'])
    expect(between(bank.seen[0]!, 'Service')).toBe('<ServiceName>EOP</ServiceName><Scope>DE</Scope><Container containerType="ZIP"></Container><MsgName version="08">camt.053</MsgName>')
  })

  test('Speichern klappt nicht: Bank soll die Daten behalten', async () => {
    const bank = new MockBank(theirs, ours)
    bank.waiting = new Uint8Array([1, 2, 3])
    const client = new EbicsClient(access, ours, bankKeys, bank.send)
    await expect(client.download(services.C53, () => { throw new Error('voll') })).rejects.toThrow('voll')
    expect(bank.receipts).toEqual(['1'])
  })

  test('Nichts abzuholen ist kein Fehler', async () => {
    expect(await new EbicsClient(access, ours, bankKeys, new MockBank(theirs, ours).send).download(services.C53, () => 1)).toBeNull()
  })

  test('Überweisung senden: Unterschrift A006 über die Daten ohne Zeilenenden, Segmente', async () => {
    const bank = new MockBank(theirs, ours)
    const client = new EbicsClient(access, ours, bankKeys, bank.send)
    const noise = Array.from({ length: 30_000 }, () => randomBytes(32).toString('base64')).join('\n')
    expect(await client.upload(services.CCT, `<Document>\n${noise}\n</Document>`, false)).toBe('A001')
    expect(bank.uploads[0]).toBe(`<Document>${noise.replaceAll('\n', '')}</Document>`)
    expect(bank.seen[0]).not.toContain('SignatureFlag')
    expect(bank.seen.length).toBeGreaterThan(2)
  })

  test('Bank rechnet mit dem Hash des Zertifikats: zweiter Versuch passt', async () => {
    const bank = new MockBank(theirs, ours)
    bank.wantsCertificate = true
    expect(await new EbicsClient(access, ours, bankKeys, bank.send).upload(services.CCT, '<Document/>', true)).toBe('A001')
    expect(bank.uploads).toEqual(['<Document/>'])
    expect(bank.seen[1]).toContain('<SignatureFlag></SignatureFlag>')
  })

  test('Antwort mit falscher Unterschrift wird nicht angenommen', async () => {
    const bank = new MockBank(theirs, ours)
    bank.forge = true
    await expect(new EbicsClient(access, ours, bankKeys, bank.send).download(services.C53, () => 1)).rejects.toThrow('Unterschrift der Bank')
  })
})

test('Füllzeichen: auch Banken mit PKCS7 oder Nullen werden gelesen', () => {
  const key = randomBytes(16)
  expect(decryptData(encryptData(Buffer.from('Kontoauszug'), key), key).toString()).toBe('Kontoauszug')
  expect(inflateSync(Buffer.concat([deflateSync(Buffer.from('x')), Buffer.alloc(9)])).toString()).toBe('x')
})

describe.skipIf(!Bun.which('xmllint'))('Kanonisches XML gegen xmllint', () => {
  test('Namensräume, Reihenfolge, Sonderzeichen, leere Elemente', () => {
    const xml = `<?xml version="1.0"?>\n<!-- weg -->\n<b:a xmlns:b="urn:b" xmlns="urn:a" z="1" b:k="2" a='x"y'>\r\n <c xmlns="" d="&lt;&#9;&amp;"/><![CDATA[1 < 2 & 3]]><b:e xmlns:b="urn:b"/><f xmlns="urn:a">&gt;&#xE4;&quot;</f></b:a>`
    const path = join(mkdtempSync(join(tmpdir(), 'c14n-')), 'in.xml')
    writeFileSync(path, xml)
    const expected = Bun.spawnSync(['xmllint', '--c14n', path]).stdout.toString().replace(/<!--[\s\S]*?-->\n/, '').trim()
    expect(canonical(xml, (name) => name === 'b:a')[0]).toBe(expected)
  })
})

/** The EBICS schemas may not be passed on. EBICS_XSD names a folder with the files of H005 and S002. */
const schemas = process.env.EBICS_XSD
describe.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen die Schemas von EBICS 3.0', () => {
  const check = (xml: string, schema: string) => {
    const path = join(mkdtempSync(join(tmpdir(), 'ebics-')), 'message.xml')
    writeFileSync(path, xml)
    const run = Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, schema), path])
    expect(run.stderr.toString()).toContain('validates')
  }
  test('alle Nachrichten', async () => {
    const bank = new MockBank(theirs, ours)
    bank.waiting = new Uint8Array(200)
    await new EbicsClient(access, ours, null, bank.send).sendKeys()
    await new EbicsClient(access, ours, null, bank.send).fetchBankKeys()
    const client = new EbicsClient(access, ours, bankKeys, bank.send)
    await client.download(services.C53, () => 1, { from: '2026-12-01', to: '2026-12-02' })
    await client.upload(services.CDD, '<Document/>', true)
    expect(bank.seen).toHaveLength(8)
    for (const xml of bank.seen) check(xml, 'ebics_H005.xsd')
    check(inflateSync(Buffer.from(between(bank.seen[0]!, 'OrderData'), 'base64')).toString(), 'ebics_signature_S002.xsd')
    check(inflateSync(Buffer.from(between(bank.seen[1]!, 'OrderData'), 'base64')).toString(), 'ebics_H005.xsd')
  })
})

describe('Bankzugang von der Einrichtung bis zum Auftrag', () => {
  test('Schlüssel, Brief, Vergleich, Abruf, Überweisung', async () => {
    const bank = new MockBank(theirs)
    const server = Bun.serve({ port: 0, fetch: async (req) => new Response(await bank.send(req.url, await req.text()), { headers: { 'content-type': 'text/xml' } }) })
    try {
      const w = await world()
      const client = currentClient(w.db, { name: 'Muster GmbH' })
      const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
      const iban = 'DE89370400440532013000'
      const contact = { bankName: 'Testbank', url: `http://localhost:${server.port}/ebics`, hostId: 'TESTHOST', partnerId: 'KUNDE01', userId: 'NUTZER01', daily: true, transport: true }
      await expect(call('saveEbics', { ...contact, url: 'http://bank.example/ebics' })).rejects.toThrow('https://')
      const { id } = await call('saveEbics', contact)
      await expect(call('fetchEbics', { id })).rejects.toThrow('noch nicht fertig')
      await call('sendEbicsKeys', { id })
      const sealed = w.db.value<string>('SELECT keys FROM bankEbics')!
      expect(sealed).toStartWith('v1.')
      const letter = await w.fetch(`bank/${client.id}/ebics/${id}/letter`)
      expect(new TextDecoder().decode((await letter.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
      await call('fetchEbicsKeys', { id })
      const [row] = await call('ebics')
      expect(row).toMatchObject({ state: 'keys', hasKeys: true })
      expect(JSON.stringify(row)).not.toContain('PRIVATE KEY')
      expect(row.hashes[0].key.replaceAll(' ', '').toLowerCase()).toBe(keyDigest(bankKeys.X002.key).toString('hex'))
      await call('confirmEbicsKeys', { id })

      const day = today()
      const file = camtStatement({ iban, owner: 'Muster GmbH', number: 1, from: day, to: day, opening: 0, lines: [{ date: day, amount: 5_000, name: 'Kunde' }] })
      bank.waiting = zipSync({ 'C53.xml': new TextEncoder().encode(file) })
      await expect(call('fetchEbics', { id })).rejects.toThrow('noch nicht als Bankkonto angelegt')
      expect(bank.receipts).toEqual(['1'])
      const { id: accountId } = await call('saveAccount', { kind: 'giro', name: 'Konto', account: '1200', iban })
      expect(await call<string>('fetchEbics', { id })).toBe('1 Auszug mit 1 neuen Umsätzen.')
      expect(bank.receipts).toEqual(['1', '0'])
      // The bank sends the file again, then the same statement written anew.
      bank.waiting = zipSync({ 'C53.xml': new TextEncoder().encode(file) })
      expect(await call<string>('fetchEbics', { id })).toBe('0 Auszüge mit 0 neuen Umsätzen.')
      bank.waiting = zipSync({ 'neu.xml': new TextEncoder().encode(`${file}\n`) })
      expect(await call<string>('fetchEbics', { id })).toBe('1 Auszug mit 0 neuen Umsätzen.')
      expect(w.db.value('SELECT COUNT(*) FROM bankTransactions')).toBe(1)

      const { id: paymentId } = await call('savePayment', { kind: 'transfer', purpose: 'other', name: 'Lieferant', iban: 'DE02120300000000202051', amount: 100, text: 'Test', date: day })
      await call('approve', { ids: [paymentId] })
      const { runs: [run] } = await call('exportPayments', { ids: [paymentId], bankAccountId: accountId })
      expect(await call<string>('sendRun', { id: run.id, ebicsId: id })).toContain('Auftragsnummer A001')
      expect(bank.uploads[0]).toContain(run.messageId)
      expect(bank.seen.findLast((x) => x.includes('<BTUOrderParams'))).toContain('<ServiceOption>VOI</ServiceOption>')
      await expect(call('sendRun', { id: run.id, ebicsId: id })).rejects.toThrow('schon am')

      const stranger = currentClient(w.db, { name: 'Andere GmbH' })
      for (const name of ['removeEbics', 'resetEbics', 'fetchEbics', 'fetchEbicsKeys']) await expect(w.call(`bank.${name}`, { clientId: stranger.id, id })).rejects.toThrow('gibt es nicht')
      expect((await w.fetch(`bank/${stranger.id}/ebics/${id}/letter`)).status).toBe(400)
    } finally {
      void server.stop(true)
    }
  }, 30_000)
})
