/** Files and messages of strangers: read in the time their length allows, and never taken for something else. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { today } from '../../src/core/dates.ts'
import { der, integer, node, objectId, octets, sequence, set } from '../../src/core/payroll/transport/asn1.ts'
import { authoritiesOf, isRevoked, mostCertificates, newestOf, readCertificate, readCertificates, readRevoked } from '../../src/core/payroll/transport/certificates.ts'
import { decrypt, type Identity, openSigned, pss, receiversOf, signed, signPss, unzip } from '../../src/core/payroll/transport/cms.ts'
import { type Head, parts, readExtra, sendMessage } from '../../src/core/payroll/transport/extra.ts'
import { answerTo, packageOf } from './communicationServer.ts'
import { newKey, trustCenter, type TrustCenter } from './trustCenter.ts'

let center: TrustCenter
let office: Identity
let key: string
beforeAll(async () => {
  center = await trustCenter()
  key = await newKey()
  office = center.identity('66667777', key)
}, 60_000)
const quick = (run: () => unknown, limit = 1500) => {
  const start = performance.now()
  run()
  expect(performance.now() - start).toBeLessThan(limit)
}
const data = '1.2.840.113549.1.7.1'
const sha256 = sequence(objectId('2.16.840.1.101.3.4.2.1'), der(5))
/** Signed data with attributes, like the big programs write it. */
const withAttributes = (attributes: Uint8Array, text: Uint8Array, by: Identity, kind = data, signature = signPss(set(attributes), by.key)) =>
  sequence(objectId('1.2.840.113549.1.7.2'), der(0xa0, sequence(integer(1), set(sha256), sequence(objectId(kind), der(0xa0, der(4, text))), der(0xa0, by.certificate.der),
    set(sequence(integer(1), by.certificate.id, sha256, der(0xa0, attributes), pss, der(4, signature))))))

describe('CMS', () => {
  test('Oktette in Stücken von Stücken werden nicht gelesen, so tief sie auch gehen', () => {
    let nested = der(4, randomBytes(100_000))
    for (let i = 0; i < 200; i++) nested = der(0x24, nested)
    quick(() => expect(() => octets(nested, node(nested, 0))).toThrow('verschachtelt'))
  })
  test('ein Empfänger ohne Kennung ist ein Satz und kein Absturz', () => {
    const message = sequence(objectId('1.2.840.113549.1.7.3'), der(0xa0, sequence(integer(0), set(sequence(integer(0))), sequence())))
    expect(() => receiversOf(message)).toThrow('beschädigt')
    expect(() => decrypt(message, office)).toThrow('für ein anderes Zertifikat')
  })
  test('mehr als zehn Zertifikate in einer Signatur sind zu viele', () => {
    expect(openSigned(signed(Buffer.from('x'), office)).certificates).toHaveLength(3)
    expect(() => openSigned(signed(Buffer.from('x'), { ...office, path: Array.from({ length: 10 }, () => center.ca) }))).toThrow('zu viele Zertifikate')
  })
  test('unterschriebene Attribute sind kein Inhalt, und ein anderer Inhalt sind keine Daten', () => {
    const inner = Buffer.from('VOSZ')
    const hash = new Bun.CryptoHasher('sha256').update(inner).digest()
    const attributes = [sequence(objectId('1.2.840.113549.1.9.3'), set(objectId(data))), sequence(objectId('1.2.840.113549.1.9.4'), set(der(4, hash)))]
    const all = Buffer.concat(attributes.toSorted(Buffer.compare))
    const signature = signPss(der(0x31, all), key)
    const real = withAttributes(all, inner, office, data, signature)
    expect(Buffer.from(openSigned(real).data).toString()).toBe('VOSZ')
    // The same signature over the attributes, now handed in as the content of a message without any.
    const turned = sequence(objectId('1.2.840.113549.1.7.2'), der(0xa0, sequence(integer(1), set(sha256), sequence(objectId(data), der(0xa0, der(4, der(0x31, all)))), der(0xa0, office.certificate.der),
      set(sequence(integer(1), office.certificate.id, sha256, pss, der(4, signature))))))
    expect(() => openSigned(turned)).toThrow('Signatur der Datei stimmt nicht')
    expect(() => openSigned(withAttributes(all, inner, office, '1.2.840.113549.1.9.16.1.4', signature))).toThrow('etwas anderes als Daten')
  })
  test('gepackt höchstens 30 MB, und in einer ZIP-Datei genau eine Datei', () => {
    const large = Buffer.alloc(31_000_000)
    expect(() => unzip(gzipSync(large))).toThrow('größer als 30 MB')
    expect(() => unzip(zipSync({ a: large }))).toThrow('größer als 30 MB')
    expect(() => unzip(zipSync({ a: Buffer.from('1'), b: Buffer.from('2') }))).toThrow('nicht richtig gepackt')
    expect(() => unzip(zipSync({}))).not.toThrow(TypeError)
  })
})

describe('Zertifikate', () => {
  test('eine Liste mit Hunderten ist keine des Trust Centers', () => {
    const block = `${Buffer.from(office.certificate.der).toString('base64')}\n\n`
    expect(readCertificates(Buffer.from(block.repeat(mostCertificates)))).toHaveLength(mostCertificates)
    quick(() => expect(readCertificates(Buffer.from(block.repeat(20_000)))).toEqual([]))
  })
  test('fremde Aussteller mit dem Namen des Trust Centers kosten nur ihre Länge', () => {
    const rogue = Array.from({ length: 60 }, () => readCertificate(center.ca.der)).map((c) => ({ ...c, issuer: c.subject, fingerprint: randomBytes(32).toString('hex') }))
    const pool = [...rogue, center.pca, center.ca, ...Array.from({ length: 60 }, () => office.certificate)]
    quick(() => expect(newestOf(pool, '66667777', today())?.number).toBe('66667777'))
    expect(authoritiesOf(rogue, today())).toEqual([])
  })
  test('Sperrliste: gelesen, wenn das Trust Center sie signiert hat', async () => {
    const other = center.issue('15027365', key)
    const authorities = [center.pca, center.ca]
    const list = readRevoked(center.revoke([other]), authorities)
    expect(list).toMatchObject({ serials: [other.serial.toLowerCase().replace(/^0+/, '')], to: expect.any(String) })
    expect([isRevoked(other, list), isRevoked(office.certificate, list), isRevoked(other, null)]).toEqual([true, false, false])
    // A number is only unique for its issuer.
    expect(isRevoked({ ...other, issuer: center.pca.subject }, list)).toBe(false)
    expect(readRevoked(center.revoke([]), authorities)?.serials).toEqual([])
    expect(readRevoked(center.revoke([other], await newKey()), authorities)).toBeNull()
    expect(readRevoked(center.revoke([other]), [center.pca])).toBeNull()
    expect(readRevoked(office.certificate.der, authorities)).toBeNull()
  })
})

const head: Head = { server: 'gkv', sender: '12345671', request: 'r-1', created: '2027-01-04T09:05:03', test: false, product: 'OpenKanzlei 1.0' }
const xmlOf = (m: { type: string; body: Uint8Array }) => Buffer.from(parts(m.type, m.body).get('')!).toString('latin1').replace(/>\s+</g, '><')
describe('eXTra', () => {
  test('eine Antwort voller Trennlinien und ein Kopf ohne Ende dauern nicht länger als ihre Länge', () => {
    quick(() => expect(() => parts('multipart/related; boundary=b', Buffer.alloc(8_000_000, '\r\n--b'))).toThrow('nicht lesbar'))
    quick(() => parts('multipart/related; boundary=b', Buffer.concat([Buffer.from('--b\r\n'), Buffer.alloc(8_000_000, 'Content-ID '), Buffer.from('\r\n--b--\r\n')])))
  })
  test('Rentenversicherung: Verfahren und Datenart stehen auch im Kopf des Transports, die Quittung nennt die Nummer des Pakets', () => {
    const parcel = { receiver: '66667777', request: 'p-1', code: 'DUA', name: 'EDUA0000012', mail: 'lohn@kanzlei.example', plainSize: 9, zipped: true, data: Uint8Array.of(48) }
    const inHead = (server: Head['server']) => xmlOf(sendMessage({ ...head, server }, parcel)).split('<xreq:Package>')[0]!
    expect(inHead('dsrv')).toContain('<xcpt:Procedure>Arbeitgeberservice</xcpt:Procedure><xcpt:DataType>http://www.extra-standard.de/datatype/Sendung</xcpt:DataType>')
    expect(inHead('gkv')).not.toContain('Procedure')
    // The sample of the pension insurance: ResponseID of the package 503900, of our file 503857.
    const sent = answerTo('ask', [{ code: 'I000', text: 'ok' }], [packageOf({ id: '503900', of: '503857', code: 'I000', name: 'EEBP0000001', data: Uint8Array.of(1) })])
    expect(readExtra(sent.type, sent.body).packages).toMatchObject([{ trackingId: '503857', responseId: '503900' }])
  })
  test('nur ein klares Nein des Servers heißt, dass er nichts hat', () => {
    const wrap = (inner: string) => Buffer.from(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${inner}</s:Body></s:Envelope>`, 'latin1')
    const refused = (inner: string) => {
      try {
        readExtra('text/xml', wrap(inner))
      } catch (error) {
        return (error as { refused: boolean }).refused
      }
    }
    const fault = (code: string) => `<s:Fault><faultcode>s:${code}</faultcode><faultstring>x</faultstring></s:Fault>`
    expect(['Client', 'Server'].map((c) => refused(fault(c)))).toEqual([true, false])
    expect(refused('<unerwartet/>')).toBe(false)
  })
})
