import { constants, createHash, type KeyObject, verify, X509Certificate } from 'node:crypto'
import { pemBlocks, text, time } from '../../cash/tse/der.ts'
import trust from '../../../data/lohn/trustcenter.json' with { type: 'json' }
import type { IsoDate } from '../../dates.ts'
import { algorithm, children, content, DerError, node, oid, sequence, whole } from './asn1.ts'

/** Certificates of the exchange with the social security bodies: PCA, trust centre, participants (Gemeinsame Grundsätze Technik, Anlage 16, chapter 4). */
export interface Certificate {
  der: Uint8Array
  /** IssuerAndSerialNumber, how messages name a certificate. */
  id: Uint8Array
  subject: Uint8Array
  issuer: Uint8Array
  /** "Muster GmbH" out of the first OU; the trust centre's own certificates have none. */
  name: string
  person: string
  /** Of the participant: company, sender or payer number. */
  number: string | null
  /** Given by the trust centre, in hex. */
  serial: string
  from: string
  to: string
  key: KeyObject
  authority: boolean
  fingerprint: string
}

export function readCertificate(bytes: Uint8Array): Certificate {
  const root = node(bytes, 0)
  const own = whole(bytes, root)
  const fields = children(own, children(own, node(own, 0))[0]!).filter((n) => n.tag !== 0xa0)
  const [serial, , issuer, validity, subject] = fields
  if (serial?.tag !== 2 || !issuer || !validity || !subject) throw new DerError('Das ist kein Zertifikat.')
  const [from, to] = children(own, validity).map((n) => time(own, n))
  const names = children(own, subject).flatMap((s) => children(own, s)).map((pair) => children(own, pair)).map(([type, value]) => [oid(own, type!), text(own, value!)] as const)
  const units = names.filter(([type]) => type === '2.5.4.11').map(([, value]) => value)
  const number = units.map((u) => /^(?:BN|IK)([A-Z]?\d{7,9})$/.exec(u)?.[1]).find(Boolean) ?? null
  const x509 = new X509Certificate(own)
  return {
    der: own, id: sequence(whole(own, issuer), whole(own, serial)),
    subject: whole(own, subject), issuer: whole(own, issuer), name: units.filter((u) => !/^(?:BN|IK)[A-Z]?\d+$/.test(u)).join(' '), person: names.find(([type]) => type === '2.5.4.3')?.[1] ?? '',
    number, serial: x509.serialNumber, from: from!, to: to!, key: x509.publicKey, authority: x509.ca, fingerprint: createHash('sha256').update(own).digest('hex'),
  }
}

const signedDataId = '1.2.840.113549.1.7.2'
/** The certificates inside a PKCS#7 file without content, how the trust centre answers a request. */
function inPkcs7(b: Uint8Array): Uint8Array[] {
  const [type, wrapped] = children(b, node(b, 0))
  if (type?.tag !== 6 || oid(b, type) !== signedDataId || !wrapped) return []
  const list = children(b, node(b, wrapped.from)).find((n) => n.tag === 0xa0)
  return list ? children(b, list).filter((n) => n.tag === 0x30).map((n) => whole(b, n)) : []
}
/** The list of all receivers has 44, the answer of the trust centre a handful. */
export const mostCertificates = 200
/** Every certificate in a file, none when there are too many: one or a PKCS#7 file in DER, PEM, or the lists of the trust centre, which are plain base64 with an empty line between two certificates. */
export function readCertificates(bytes: Uint8Array): Certificate[] {
  const ders: Uint8Array[] = []
  const add = (b: Uint8Array) => void ders.push(...(children(b, node(b, 0))[0]?.tag === 6 ? inPkcs7(b) : [b]))
  try {
    if (bytes[0] === 0x30) add(bytes)
    else {
      const pem = [...['CERTIFICATE', 'PKCS7', 'CMS'].flatMap((name) => [...pemBlocks(bytes, name)])]
      const plain = pem.length ? [] : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1').split(/\r?\n\s*\r?\n/).map((block) => block.replace(/\s/g, '')).filter((block) => /^[A-Za-z0-9+/]{100,}=*$/.test(block)).map((block) => Buffer.from(block, 'base64'))
      for (const b of [...pem, ...plain].slice(0, mostCertificates + 1)) add(b)
    }
    return ders.length > mostCertificates ? [] : ders.map(readCertificate)
  } catch {
    return []
  }
}

/** Fingerprints of the PCA certificates the ITSG publishes. Every other certificate counts only with a path to one of them. */
export const roots: Set<string> = new Set(trust.roots.map((r) => r.sha256))
const validOn = (c: Certificate, day: IsoDate) => c.from.slice(0, 10) <= day && day <= c.to.slice(0, 10)
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0
/** The authorities of a list that lead to a PCA certificate. Everything else is compared with these alone: what strangers put in costs no more than its length. */
export function authoritiesOf(pool: Certificate[], day: IsoDate): Certificate[] {
  let left = pool.filter((c) => c.authority && validOn(c, day))
  const proven = left.filter((c) => roots.has(c.fingerprint))
  for (let more = proven; more.length; ) {
    left = left.filter((c) => !proven.includes(c))
    more = left.filter((c) => more.some((up) => same(up.subject, c.issuer) && signedBy(c, up)))
    proven.push(...more)
  }
  return proven
}
/** The path from a certificate up to a PCA certificate, all of them valid on that day (Schalenmodell, Anlage 16, section 4.4); null: there is none. */
export function pathOf(certificate: Certificate, authorities: Certificate[], day: IsoDate): Certificate[] | null {
  const path = [certificate]
  while (path.length < 5) {
    const at = path.at(-1)!
    if (!validOn(at, day)) return null
    if (roots.has(at.fingerprint)) return path
    // The trust centre renews its certificate under the same name.
    const next = authorities.find((c) => c.authority && same(c.subject, at.issuer) && validOn(c, day) && signedBy(at, c))
    if (!next || path.some((c) => c.fingerprint === next.fingerprint)) return null
    path.push(next)
  }
  return null
}
const signedBy = (c: Certificate, issuer: Certificate) => new X509Certificate(c.der).verify(issuer.key)
/** The newest valid certificate of a participant; an older one ends with it (Anlage 13, section 3.2.6). */
export function newestOf(pool: Certificate[], number: string, day: IsoDate): Certificate | undefined {
  const authorities = authoritiesOf(pool, day)
  return pool.filter((c) => c.number === number && !c.authority && pathOf(c, authorities, day)).sort((a, b) => b.from.localeCompare(a.from))[0]
}

/** What the trust centre has withdrawn (RFC 5280 section 5): its name and the serial numbers, in hex. */
export interface Revoked {
  issuer: string
  from: string
  to: string
  serials: string[]
}
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex').replace(/^0+(?=.)/, '')
/** Reads a revocation list, signed by one of these authorities; null when it is none. */
export function readRevoked(bytes: Uint8Array, authorities: Certificate[]): Revoked | null {
  try {
    const b = bytes[0] === 0x30 ? bytes : [...pemBlocks(bytes, 'X509 CRL')][0]
    if (!b) return null
    const [list, method, signature] = children(b, node(b, 0))
    const fields = children(b, list!).filter((n) => n.tag !== 2 && n.tag !== 0xa0)
    const [, issuer, from, to, entries] = fields
    const signer = authorities.find((c) => same(c.subject, whole(b, issuer!)) && signedByPss(whole(b, list!), c, b.subarray(signature!.from + 1, signature!.to)))
    if (!signer || algorithm(b, method!).id !== '1.2.840.113549.1.1.10') return null
    return { issuer: hex(whole(b, issuer!)), from: time(b, from!), to: time(b, to!), serials: entries?.tag === 0x30 ? children(b, entries).map((e) => hex(content(b, children(b, e)[0]!))) : [] }
  } catch {
    return null
  }
}
const signedByPss = (data: Uint8Array, c: Certificate, signature: Uint8Array) => verify('sha256', data, { key: c.key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, signature)
export const isRevoked = (c: Certificate, list: Revoked | null): boolean => list !== null && hex(c.issuer) === list.issuer && list.serials.includes(c.serial.toLowerCase().replace(/^0+(?=.)/, ''))
