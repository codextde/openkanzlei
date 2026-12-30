import { beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDays, today } from '../../src/core/dates.ts'
import { bits, children, der, node, objectId, octets, sequence } from '../../src/core/payroll/transport/asn1.ts'
import { newestOf, pathOf, readCertificates } from '../../src/core/payroll/transport/certificates.ts'
import { decrypt, enveloped, type Identity, openSigned, pack, receiversOf, signed, unzip } from '../../src/core/payroll/transport/cms.ts'
import { certificateRequest, hashCode, plainName } from '../../src/core/payroll/transport/request.ts'
import { issue, newKey, pkcs7, trustCenter, type TrustCenter } from './trustCenter.ts'

let center: TrustCenter
let sender: Identity
let office: Identity
beforeAll(async () => {
  const [a, b, c] = await Promise.all([trustCenter(), newKey(), newKey()])
  center = a
  sender = center.identity('12345671', b)
  office = center.identity('66667777', c)
}, 60_000)
const file = Buffer.from(`${'Meldesatz mit Ümläuten '.repeat(400)}\n`, 'latin1')

describe('Anlage 16 der Gemeinsamen Grundsätze Technik: signieren, dann verschlüsseln', () => {
  test('hin und zurück, mit Unterzeichner und Pfad', () => {
    const message = pack(file, sender, office.certificate)
    expect(Buffer.compare(receiversOf(message)[0]!, office.certificate.id)).toBe(0)
    const opened = openSigned(decrypt(message, office))
    expect(opened.signer.number).toBe('12345671')
    expect(opened.certificates).toHaveLength(3)
    expect(Buffer.compare(unzip(opened.data), file)).toBe(0)
    expect(pathOf(opened.signer, opened.certificates, today())?.map((c) => c.fingerprint)).toEqual([sender.certificate, center.ca, center.pca].map((c) => c.fingerprint))
  })

  test('Kennungen und Parameter stehen da wie veröffentlicht', () => {
    const inner = Buffer.from(signed(file, sender)).toString('hex')
    // RSASSA-PSS with SHA-256, MGF1 with SHA-256, salt 32 and no trailer field (RFC 4055 appendix, rSASSA-PSS-SHA256-Params).
    expect(inner).toContain('304106092a864886f70d01010a3034a00f300d06096086480165030402010500a11c301a06092a864886f70d010108300d06096086480165030402010500a203020120')
    const outer = Buffer.from(enveloped(file, office.certificate)).toString('hex')
    expect(outer).toContain('303c06092a864886f70d010107302fa00f300d06096086480165030402010500a11c301a06092a864886f70d010108300d06096086480165030402010500')
    expect(outer).toContain('301d060960864801650304012a0410')
    expect(inner.startsWith('3082')).toBeTrue()
  })

  test('verändert, fremd, nicht signiert oder nicht verschlüsselt: jedes Mal ein Satz', () => {
    const message = pack(file, sender, office.certificate)
    expect(() => decrypt(message, sender)).toThrow('für ein anderes Zertifikat')
    expect(() => decrypt(message.subarray(0, message.length - 40), office)).toThrow()
    expect(() => decrypt(Buffer.from('VOSZ AGDEU'), office)).toThrow('nicht nach PKCS#7 verschlüsselt')
    expect(() => openSigned(file)).toThrow('nicht signiert')
    const wrong = Buffer.from(signed(file, sender))
    wrong[wrong.indexOf('Meldesatz')] = 77 + 1
    expect(() => openSigned(wrong)).toThrow('Signatur der Datei stimmt nicht')
    expect(() => openSigned(signed(file, { ...sender, key: office.key }))).toThrow('Signatur der Datei stimmt nicht')
  })

  test('Oktette in Stücken und mit offener Länge (BER) werden gelesen', () => {
    const pieces = Buffer.concat([Uint8Array.of(0x24, 0x80), der(4, Buffer.from('Melde')), der(4, Buffer.from('satz')), Uint8Array.of(0, 0)])
    expect(Buffer.from(octets(pieces, node(pieces, 0))).toString()).toBe('Meldesatz')
  })
})

describe('Zertifikate', () => {
  test('Antwort des Trust Centers, Schlüsselliste, PEM und einzelne Datei', async () => {
    const key = await newKey()
    const answer = center.answer(certificateRequest({ number: '12345671', firm: 'Kanzlei Größe & Söhne GbR', person: 'Jörg Müßig' }, key))
    const [own, ca, pca] = readCertificates(answer)
    expect(own).toMatchObject({ number: '12345671', name: 'Kanzlei Groesse und Soehne GbR', person: 'Joerg Muessig', authority: false })
    expect([ca!.fingerprint, pca!.fingerprint]).toEqual([center.ca.fingerprint, center.pca.fingerprint])
    expect(own!.key.export({ type: 'spki', format: 'pem' })).toBe(readCertificates(answer)[0]!.key.export({ type: 'spki', format: 'pem' }))
    const list = readCertificates(center.list(office.certificate))
    expect(list.map((c) => c.number)).toEqual([null, null, '66667777'])
    const pem = `-----BEGIN PKCS7-----\n${Buffer.from(answer).toString('base64')}\n-----END PKCS7-----\n`
    expect(readCertificates(Buffer.from(pem))).toHaveLength(3)
    expect(readCertificates(office.certificate.der)).toHaveLength(1)
    expect(readCertificates(Buffer.from('kein Zertifikat'))).toEqual([])
  })

  test('das neueste gültige mit Pfad bis zur PCA zählt', () => {
    const older = center.issue('66667777', office.key, { from: addDays(today(), -200), to: addDays(today(), 100) })
    const over = center.issue('01000262', office.key, { from: addDays(today(), -400), to: addDays(today(), -1) })
    const pool = readCertificates(center.list(older, office.certificate, over))
    expect(newestOf(pool, '66667777', today())?.fingerprint).toBe(office.certificate.fingerprint)
    expect(newestOf(pool, '01000262', today())).toBeUndefined()
    expect(newestOf(pool, '15027365', today())).toBeUndefined()
    // Without the trust centre there is no path, and a participant cannot make certificates.
    expect(newestOf([office.certificate], '66667777', today())).toBeUndefined()
    const forged = issue({ subject: office.certificate.subject, spki: office.certificate.key.export({ type: 'spki', format: 'der' }), issuer: { subject: sender.certificate.subject, key: sender.key } })
    expect(pathOf(forged, [sender.certificate, center.ca, center.pca], today())).toBeNull()
    expect(pathOf(center.pca, [], today())).toHaveLength(1)
  })

  test('nur Zeichen, die das Trust Center annimmt', () => {
    expect(plainName('Müller & Söhne GmbH (Nord), "Ça va"')).toBe('Mueller und Soehne GmbH (Nord) Ca va')
  })
})

/** LibreSSL is enough. OPENSSL names another program. */
const openssl = process.env.OPENSSL ?? Bun.which('openssl')
describe.skipIf(!openssl)('Gegenprobe mit openssl', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-'))
  const at = (name: string) => join(dir, name)
  const pem = (der: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`
  const run = (...args: string[]) => {
    const r = Bun.spawnSync([openssl!, ...args], { stdin: null })
    if (r.exitCode !== 0) throw new Error(r.stderr.toString())
    return r.stdout.toString() + r.stderr.toString()
  }
  beforeAll(() => {
    for (const [name, who] of [['sender', sender], ['office', office]] as const) {
      writeFileSync(at(`${name}.key`), who.key)
      writeFileSync(at(`${name}.pem`), pem(who.certificate.der))
    }
    writeFileSync(at('chain.pem'), pem(center.ca.der) + pem(center.pca.der))
    writeFileSync(at('plain'), file)
  })

  test('openssl entschlüsselt und prüft, was wir schreiben', () => {
    writeFileSync(at('ours'), pack(file, sender, office.certificate, false))
    run('cms', '-decrypt', '-binary', '-inform', 'DER', '-in', at('ours'), '-inkey', at('office.key'), '-recip', at('office.pem'), '-out', at('ours.signed'))
    run('cms', '-verify', '-binary', '-inform', 'DER', '-in', at('ours.signed'), '-CAfile', at('chain.pem'), '-purpose', 'any', '-out', at('ours.plain'))
    expect(Buffer.compare(readFileSync(at('ours.plain')), file)).toBe(0)
  })

  test('wir öffnen, was openssl signiert und verschlüsselt, mit und ohne signierte Attribute', () => {
    for (const more of [[], ['-noattr']]) {
      run('cms', '-sign', '-binary', '-nodetach', '-md', 'sha256', '-in', at('plain'), '-signer', at('sender.pem'), '-inkey', at('sender.key'), '-certfile', at('chain.pem'), '-keyopt', 'rsa_padding_mode:pss', '-keyopt', 'rsa_pss_saltlen:32', '-outform', 'DER', '-out', at('theirs.signed'), ...more)
      run('cms', '-encrypt', '-binary', '-aes256', '-in', at('theirs.signed'), '-recip', at('office.pem'), '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256', '-keyopt', 'rsa_mgf1_md:sha256', '-outform', 'DER', '-out', at('theirs'))
      const opened = openSigned(decrypt(readFileSync(at('theirs')), office))
      expect(Buffer.compare(opened.data, file)).toBe(0)
      expect(pathOf(opened.signer, opened.certificates, today())).toHaveLength(3)
    }
  })

  test('ältere Verfahren werden abgelehnt: PKCS#1 v1.5', () => {
    run('cms', '-sign', '-binary', '-nodetach', '-md', 'sha256', '-in', at('plain'), '-signer', at('sender.pem'), '-inkey', at('sender.key'), '-outform', 'DER', '-out', at('old.signed'))
    expect(() => openSigned(readFileSync(at('old.signed')))).toThrow('nicht mit RSASSA-PSS')
    run('cms', '-encrypt', '-binary', '-aes256', '-in', at('plain'), '-outform', 'DER', '-out', at('old'), at('office.pem'))
    expect(() => decrypt(readFileSync(at('old')), office)).toThrow('nicht mit RSAES-OAEP')
  })

  test('Zertifikatsantrag: Unterschrift, Name und Hashcode wie in der Kurzanleitung der ITSG', () => {
    writeFileSync(at('own.p10'), certificateRequest({ number: '12345671', firm: 'Muster GmbH', person: 'Max Mustermann' }, sender.key))
    const text = run('req', '-in', at('own.p10'), '-inform', 'DER', '-noout', '-text', '-verify', '-nameopt', 'multiline')
    expect(text).toMatch(/verify OK|self-signature verify/i)
    expect(text.replace(/ +/g, ' ')).toContain(['countryName = DE', 'organizationName = ITSG TrustCenter fuer Arbeitgeber', 'organizationalUnitName = Muster GmbH', 'organizationalUnitName = BN12345671', 'commonName = Max Mustermann'].join('\n '))
    expect(text).toMatch(/rsassaPss/)
    run('req', '-in', at('own.p10'), '-inform', 'DER', '-pubkey', '-noout', '-out', at('pub.key'))
    // The shorter key of the test moves nothing: the bit string starts at 19 with 2048 bits as well.
    run('asn1parse', '-in', at('pub.key'), '-strparse', '19', '-out', at('values.key'))
    expect(run('dgst', '-sha256', at('values.key')).trim().toUpperCase()).toEndWith(hashCode(sender.key))
  })
})

test('Ein PKCS#7 ohne Zertifikate und eines mit fremdem Inhalt ergeben nichts', () => {
  expect(readCertificates(pkcs7())).toEqual([])
  expect(readCertificates(sequence(objectId('1.2.840.113549.1.7.1'), bits(Uint8Array.of(1))))).toEqual([])
  expect(children(der(0x31), node(der(0x31), 0))).toEqual([])
})
