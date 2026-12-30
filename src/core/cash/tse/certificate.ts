import { createHash, createPublicKey, verify } from 'node:crypto'
import { children, content, DerError, integer, node, oid, pemBlocks, text, time, type Node, whole } from './der.ts'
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
  /** Number given by the issuer, in hex; revocation lists name it. */
  number: string
  /** Where the issuer publishes its revocation list; http and https only. */
  lists: string[]
  /** "BSI-K-TR-0717-2025", when the certificate names it (BSI TR-03145-5 appendix C). */
  certification: string | null
  der: Uint8Array
}
interface Parsed extends Certificate, Signed {
  /** What the certificate says about its own use (RFC 5280 sections 4.2.1.3 and 4.2.1.9): may it sign others, and how many authorities may stand below it. */
  signs: boolean
  below: number
  /** Extensions marked as critical that this program does not know. Such a certificate must not be used (section 4.2). */
  strange: string[]
  spki: Uint8Array
  names: { subject: string; issuer: string }
}

/** An integer without its leading zeros. */
export const hexOf = (b: Uint8Array, n: Node): string => Buffer.from(content(b, n)).toString('hex').replace(/^(00)+(?=.)/, '')
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const attributes: Record<string, string> = { '2.5.4.3': 'CN', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.5': 'SN', '2.5.4.6': 'C' }
function name(b: Uint8Array, n: Node): string {
  const parts = children(b, n).flatMap((set) => children(b, set)).map((pair) => children(b, pair)).map(([type, value]) => [attributes[oid(b, type!)], text(b, value!)] as const)
  return parts.find(([type]) => type === 'CN')?.[1] ?? parts.filter(([type]) => type).map(([type, value]) => `${type}=${value}`).join(', ')
}

/** Addresses inside the distribution points, however deep they sit (RFC 5280 section 4.2.1.13). */
const addresses = (b: Uint8Array, n: Node): string[] => (n.tag === 0x86 ? [text(b, n)] : n.tag & 0x20 ? children(b, n).flatMap((x) => addresses(b, x)) : [])

/** Key usage, alternative names, basic constraints, policies and extended key usage: they stand in the certificates of TSE authorities. */
const understood = new Set(['2.5.29.15', '2.5.29.17', '2.5.29.18', '2.5.29.19', '2.5.29.32', '2.5.29.37'])

function readDer(b: Uint8Array): Parsed {
  const root = node(b, 0)
  const [tbs, algorithm, signature] = children(b, root)
  const fields = children(b, tbs!)
  if (fields[0]!.tag === 0xa0) fields.shift()
  const [number, , issuer, validity, subject, spki, ...extra] = fields
  const [from, to] = children(b, validity!).map((n) => time(b, n))
  const [kind, bits] = children(b, spki!)
  const [type, named] = children(b, kind!)
  const curve = oid(b, type!) === '1.2.840.10045.2.1' && named?.tag === 6 ? curves.find((c) => c.oid === oid(b, named)) : undefined
  const point = b.subarray(bits!.from + 1, bits!.to)
  const extensions = extra.find((n) => n.tag === 0xa3)
  const listed = (extensions ? children(b, children(b, extensions)[0]!) : []).map((n) => children(b, n)).map((parts) => ({ id: oid(b, parts[0]!), critical: parts[1]!.tag === 1 && b[parts[1]!.from] !== 0, value: parts.at(-1)! }))
  const inside = (id: string) => listed.filter((e) => e.id === id).map((e) => node(b, e.value.from))[0]
  const [basic, points, usage] = [inside('2.5.29.19'), inside('2.5.29.31'), inside('2.5.29.15')]
  const constraints = basic && children(b, basic)
  const depth = constraints?.find((n) => n.tag === 2)
  return {
    subject: name(b, subject!), issuer: name(b, issuer!), from: from!, to: to!, key: curve ? PublicKey.from(curve, point) : null, serial: curve ? sha256(point) : null, fingerprint: sha256(whole(b, root)),
    authority: constraints?.[0]?.tag === 1 && b[constraints[0].from] !== 0, der: whole(b, root), tbs: whole(b, tbs!), spki: whole(b, spki!), algorithm: oid(b, node(b, algorithm!.from)), signature: b.subarray(signature!.from + 1, signature!.to),
    number: hexOf(b, number!), lists: points ? addresses(b, points).filter((a) => /^https?:\/\//i.test(a)) : [], certification: Buffer.from(content(b, subject!)).toString('latin1').match(/BSI-K-TR-\d{4}-\d{4}/)?.[0] ?? null,
    signs: !usage || (b[usage.from + 1]! & 4) !== 0, below: depth ? integer(b, depth) : Number.POSITIVE_INFINITY, strange: listed.filter((e) => e.critical && !understood.has(e.id)).map((e) => e.id),
    names: { subject: Buffer.from(content(b, subject!)).toString('hex'), issuer: Buffer.from(content(b, issuer!)).toString('hex') },
  }
}

const largest = 100_000
/** DER, or one or more certificates in PEM. */
export function readCertificates(bytes: Uint8Array): Certificate[] {
  if (bytes.length > largest) throw new DerError('Ein Zertifikat ist nie so groß.')
  return bytes[0] === 0x30 ? [readDer(bytes)] : [...pemBlocks(bytes, 'CERTIFICATE')].map(readDer)
}

const rsa: Record<string, string> = { '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512' }
export interface Signed {
  tbs: Uint8Array
  algorithm: string
  signature: Uint8Array
}
/** null: with a method this program cannot check. */
export function signedBy(c: Signed, by: Certificate): boolean | null {
  const issuer = by as Parsed
  if (issuer.key) return checkSignature(issuer.key, c.algorithm, c.tbs, c.signature)
  const hash = rsa[c.algorithm]
  return hash ? verify(hash, c.tbs, createPublicKey({ key: Buffer.from(issuer.spki), format: 'der', type: 'spki' }), c.signature) : null
}
/** The name as it stands in the certificate, byte by byte. */
export const nameOf = (c: Certificate): string => (c as Parsed).names.subject

export interface Chain {
  /** From the certificate of the TSE upwards. */
  certificates: Pick<Certificate, 'subject' | 'issuer' | 'from' | 'to' | 'fingerprint'>[]
  /** The last certificate signed itself. The archive cannot say whether that is the real root. */
  complete: boolean
  /** The last certificate itself (DER in base64), to look for its issuer later. Missing in archives read before this was kept. */
  last?: string
  problems: string[]
}

/** Follows the issuers as far as the archive holds them (BSI TR-03153-1 sections 10.2.1 and 10.2.2). */
export function chainOf(leaf: Certificate, all: Certificate[]): Chain {
  const { chain, complete, problems } = follow(leaf, all)
  return { certificates: chain.map(({ subject, issuer, from, to, fingerprint }) => ({ subject, issuer, from, to, fingerprint })), complete, last: Buffer.from(chain.at(-1)!.der).toString('base64'), problems }
}
export function follow(leaf: Certificate, all: Certificate[]): { chain: Certificate[]; complete: boolean; problems: string[] } {
  const chain = [leaf as Parsed]
  const problems: string[] = []
  let complete = false
  for (;;) {
    const c = chain.at(-1)!
    if (c.strange.length) problems.push(`Das Zertifikat „${c.subject}“ enthält eine zwingende Vorgabe, die das Programm nicht kennt (${c.strange.join(', ')}).`)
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
    if (!issuer.authority || !issuer.signs) problems.push(`„${issuer.subject}“ darf nach dem eigenen Zertifikat keine Zertifikate ausstellen.`)
    else if (chain.length - 1 > issuer.below) problems.push(`Unter „${issuer.subject}“ stehen mehr Zertifizierungsstellen, als sein Zertifikat erlaubt.`)
    if (c.from < issuer.from || c.to > issuer.to) problems.push(`Das Zertifikat „${c.subject}“ gilt länger als das seiner Zertifizierungsstelle.`)
    chain.push(issuer)
  }
  return { chain, complete, problems }
}
