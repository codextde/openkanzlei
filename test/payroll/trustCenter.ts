import { createHash, createPublicKey, generateKeyPair, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { addDays, today } from '../../src/core/dates.ts'
import { children, der, integer, node, objectId, sequence, set, whole, bits } from '../../src/core/payroll/transport/asn1.ts'
import { type Certificate, readCertificate, roots } from '../../src/core/payroll/transport/certificates.ts'
import { type Identity, pss, signPss } from '../../src/core/payroll/transport/cms.ts'
import { subjectOf } from '../../src/core/payroll/transport/request.ts'

/** A trust centre of our own for the tests, with certificates like those of the ITSG. The real ones carry the names of people and stay out of the repository. */
export const newKey = async (length = 2048): Promise<string> => (await promisify(generateKeyPair)('rsa', { modulusLength: length })).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const spki = (key: string) => createPublicKey(key).export({ type: 'spki', format: 'der' })
const printable = (id: string, value: string) => set(sequence(objectId(id), der(0x13, Buffer.from(value))))
const name = (organization: string) => sequence(printable('2.5.4.6', 'DE'), printable('2.5.4.10', organization))
const moment = (day: string, clock: string) => der(0x17, Buffer.from(`${day.replaceAll('-', '').slice(2)}${clock}Z`))

export function issue(o: { subject: Uint8Array; spki: Uint8Array; issuer: { subject: Uint8Array; key: string }; from?: string; to?: string; authority?: boolean; host?: string }): Certificate {
  const serial = randomBytes(8)
  serial[0] = 1 + (serial[0]! & 63)
  const basic = sequence(objectId('2.5.29.19'), der(1, Uint8Array.of(255)), der(4, sequence(...(o.authority ? [der(1, Uint8Array.of(255))] : []))))
  const names = o.host ? [sequence(objectId('2.5.29.17'), der(4, sequence(der(0x82, Buffer.from(o.host)))))] : []
  const extensions = der(0xa3, sequence(basic, ...names))
  const tbs = sequence(der(0xa0, integer(2)), der(2, serial), pss, o.issuer.subject, sequence(moment(o.from ?? addDays(today(), -30), '000000'), moment(o.to ?? addDays(today(), 335), '235959')), o.subject, o.spki, extensions)
  return readCertificate(sequence(tbs, pss, bits(signPss(tbs, o.issuer.key))))
}

export interface TrustCenter {
  pca: Certificate
  ca: Certificate
  issue: (number: string, key: string, more?: { firm?: string; person?: string; from?: string; to?: string }) => Certificate
  /** The way of the trust centre: the answer to a request, with its own certificates. */
  answer: (request: Uint8Array, more?: { from?: string; to?: string }) => Uint8Array
  identity: (number: string, key: string) => Identity
  /** For a server with this name. */
  host: (name: string, key: string) => Certificate
  /** A revocation list like "sperrliste-ag-rsa4096.crl", signed with another key on request. */
  revoke: (list: Certificate[], key?: string) => Uint8Array
  /** In the form of annahme-rsa4096.agv. */
  list: (...certificates: Certificate[]) => Uint8Array
}
export const pkcs7 = (...certificates: Certificate[]): Uint8Array =>
  sequence(objectId('1.2.840.113549.1.7.2'), der(0xa0, sequence(integer(1), der(0x31), sequence(objectId('1.2.840.113549.1.7.1')), der(0xa0, ...certificates.map((c) => c.der)), der(0x31))))

export async function trustCenter(): Promise<TrustCenter> {
  const [root, middle] = await Promise.all([newKey(), newKey()])
  const top = { subject: name('Datenaustausch im Gesundheits- und Sozialwesen'), key: root }
  const own = { subject: name('ITSG TrustCenter fuer Arbeitgeber'), key: middle }
  const [from, to] = [addDays(today(), -400), addDays(today(), 2000)]
  const pca = issue({ subject: top.subject, spki: spki(root), issuer: top, from, to, authority: true })
  const ca = issue({ subject: own.subject, spki: spki(middle), issuer: top, from, to, authority: true })
  roots.add(createHash('sha256').update(pca.der).digest('hex'))
  const make: TrustCenter['issue'] = (number, key, { firm = 'Annahmestelle', person = 'Erika Muster', ...more } = {}) => issue({ subject: subjectOf({ number, firm, person }), spki: spki(key), issuer: own, ...more })
  return {
    pca, ca, issue: make,
    answer: (request, more) => {
      const [, subject, key] = children(request, children(request, node(request, 0))[0]!)
      return pkcs7(issue({ subject: whole(request, subject!), spki: whole(request, key!), issuer: own, ...more }), ca, pca)
    },
    identity: (number, key) => ({ key, certificate: make(number, key), path: [ca, pca] }),
    host: (host, key) => issue({ subject: name(host), spki: spki(key), issuer: own, host }),
    revoke: (list, key = middle) => {
      const serials = list.map((c) => sequence(whole(c.id, children(c.id, node(c.id, 0))[1]!), moment(today(), '000000')))
      const tbs = sequence(integer(1), pss, own.subject, moment(today(), '000000'), moment(addDays(today(), 30), '000000'), ...(serials.length ? [sequence(...serials)] : []))
      return Buffer.from(`-----BEGIN X509 CRL-----\n${Buffer.from(sequence(tbs, pss, bits(signPss(tbs, key)))).toString('base64')}\n-----END X509 CRL-----\n`)
    },
    list: (...certificates) => Buffer.from([pca, ca, ...certificates].map((c) => `${Buffer.from(c.der).toString('base64').match(/.{1,64}/g)!.join('\r\n')}\r\n`).join('\r\n')),
  }
}
