import { createHash, createPublicKey, verify } from 'node:crypto'
import { children, content, node, oid, text, time, type Node, whole } from './der.ts'
import { curves, PublicKey } from './ecdsa.ts'
import { checkSignature } from './signature.ts'

/** What the check of a TSE needs from an X.509 certificate (RFC 5280). */
export interface Certificate {
  subject: string
  issuer: string
  from: string
  to: string
  /** null: not an elliptic curve that TR-03116-5 allows, for example RSA. */
  key: PublicKey | null
  /** SHA-256 of the uncompressed public key: the serial number of the TSE (BSI TR-03153-1 section 9.3.2). */
  serial: string | null
  /** SHA-256 of the whole certificate, to compare with the one published by the issuer. */
  fingerprint: string
  authority: boolean
  der: Uint8Array
}
interface Parsed extends Certificate {
  tbs: Uint8Array
  spki: Uint8Array
  algorithm: string
  signature: Uint8Array
  names: { subject: string; issuer: string }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const attributes: Record<string, string> = { '2.5.4.3': 'CN', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.5': 'SN', '2.5.4.6': 'C' }
function name(b: Uint8Array, n: Node): string {
  const parts = children(b, n).flatMap((set) => children(b, set)).map((pair) => children(b, pair)).map(([type, value]) => [attributes[oid(b, type!)], text(b, value!)] as const)
  return parts.find(([type]) => type === 'CN')?.[1] ?? parts.filter(([type]) => type).map(([type, value]) => `${type}=${value}`).join(', ')
}

function readDer(b: Uint8Array): Parsed {
  const root = node(b, 0)
  const [tbs, algorithm, signature] = children(b, root)
  const fields = children(b, tbs!)
  if (fields[0]!.tag === 0xa0) fields.shift()
  const [, , issuer, validity, subject, spki, ...extra] = fields
  const [from, to] = children(b, validity!).map((n) => time(b, n))
  const [kind, bits] = children(b, spki!)
  const [type, named] = children(b, kind!)
  const curve = oid(b, type!) === '1.2.840.10045.2.1' && named?.tag === 6 ? curves.find((c) => c.oid === oid(b, named)) : undefined
  const point = b.subarray(bits!.from + 1, bits!.to)
  const extensions = extra.find((n) => n.tag === 0xa3)
  const basic = extensions && children(b, children(b, extensions)[0]!).map((n) => children(b, n)).find(([id]) => oid(b, id!) === '2.5.29.19')
  const octet = basic?.at(-1)
  const constraints = octet && children(b, node(b, octet.from))
  return {
    subject: name(b, subject!), issuer: name(b, issuer!), from: from!, to: to!, key: curve ? PublicKey.from(curve, point) : null, serial: curve ? sha256(point) : null, fingerprint: sha256(whole(b, root)),
    authority: constraints?.[0]?.tag === 1 && b[constraints[0].from] !== 0, der: whole(b, root), tbs: whole(b, tbs!), spki: whole(b, spki!), algorithm: oid(b, node(b, algorithm!.from)), signature: b.subarray(signature!.from + 1, signature!.to),
    names: { subject: Buffer.from(content(b, subject!)).toString('hex'), issuer: Buffer.from(content(b, issuer!)).toString('hex') },
  }
}

/** DER, or one or more certificates in PEM. */
export function readCertificates(bytes: Uint8Array): Certificate[] {
  if (bytes[0] === 0x30) return [readDer(bytes)]
  const pem = new TextDecoder('latin1').decode(bytes)
  return [...pem.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map(([, body]) => readDer(Buffer.from(body!, 'base64')))
}

const rsa: Record<string, string> = { '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512' }
function signedBy(c: Parsed, issuer: Parsed): boolean | null {
  if (issuer.key) return checkSignature(issuer.key, c.algorithm, c.tbs, c.signature)
  const hash = rsa[c.algorithm]
  return hash ? verify(hash, c.tbs, createPublicKey({ key: Buffer.from(issuer.spki), format: 'der', type: 'spki' }), c.signature) : null
}

export interface Chain {
  /** From the certificate of the TSE upwards. */
  certificates: Pick<Certificate, 'subject' | 'issuer' | 'from' | 'to' | 'fingerprint'>[]
  /** The last certificate signed itself. The archive cannot say whether that is the real root. */
  complete: boolean
  problems: string[]
}

/** Follows the issuers as far as the archive holds them (BSI TR-03153-1 sections 10.2.1 and 10.2.2). Revocation lists are not part of an archive. */
export function chainOf(leaf: Certificate, all: Certificate[]): Chain {
  const chain = [leaf as Parsed]
  const problems: string[] = []
  let complete = false
  for (;;) {
    const c = chain.at(-1)!
    const self = c.names.subject === c.names.issuer
    const issuers = self ? [c] : (all as Parsed[]).filter((x) => x.names.subject === c.names.issuer && !chain.includes(x))
    if (!issuers.length) break
    const results = issuers.map((x) => signedBy(c, x))
    const issuer = issuers[results.indexOf(true)]
    if (!issuer) {
      problems.push(results.includes(null) ? `Die Unterschrift im Zertifikat „${c.subject}“ nutzt ein Verfahren, das hier nicht geprüft werden kann.` : `Das Zertifikat „${c.subject}“ ist nicht von „${c.issuer}“ unterschrieben.`)
      break
    }
    if (self) {
      complete = true
      break
    }
    if (!issuer.authority) problems.push(`„${issuer.subject}“ darf nach dem eigenen Zertifikat keine Zertifikate ausstellen.`)
    if (c.from < issuer.from || c.to > issuer.to) problems.push(`Das Zertifikat „${c.subject}“ gilt länger als das seiner Zertifizierungsstelle.`)
    chain.push(issuer)
  }
  return { certificates: chain.map(({ subject, issuer, from, to, fingerprint }) => ({ subject, issuer, from, to, fingerprint })), complete, problems }
}
