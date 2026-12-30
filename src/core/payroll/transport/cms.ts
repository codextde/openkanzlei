import { constants, createCipheriv, createDecipheriv, createHash, createPrivateKey, type KeyObject, privateDecrypt, publicEncrypt, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { unzipSync } from 'fflate'
import { algorithm, children, content, der, integer, node, type Node, nothing, objectId, octets, oid, sequence, set, whole } from './asn1.ts'
import { type Certificate, readCertificate } from './certificates.ts'

/** Signs a file and encrypts the signed file for one receiver, and the way back: CMS after RFC 5652 as profiled by the Gemeinsame Grundsätze Technik, Anlage 16, valid from 1 January 2026, chapters 2 and 3. */
const ids = {
  data: '1.2.840.113549.1.7.1', signed: '1.2.840.113549.1.7.2', enveloped: '1.2.840.113549.1.7.3',
  sha256: '2.16.840.1.101.3.4.2.1', mgf1: '1.2.840.113549.1.1.8', pss: '1.2.840.113549.1.1.10', oaep: '1.2.840.113549.1.1.7', aes256: '2.16.840.1.101.3.4.1.42',
  contentType: '1.2.840.113549.1.9.3', messageDigest: '1.2.840.113549.1.9.4',
}
const sha256 = sequence(objectId(ids.sha256), nothing)
const mgf1 = sequence(objectId(ids.mgf1), sha256)
/** The field for the trailer and the empty label stay away (RFC 4055 sections 3.1 and 4.1, Best Practice zur Security Schnittstelle, 2 and 3). */
export const pss = sequence(objectId(ids.pss), sequence(der(0xa0, sha256), der(0xa1, mgf1), der(0xa2, integer(32))))
const oaep = sequence(objectId(ids.oaep), sequence(der(0xa0, sha256), der(0xa1, mgf1)))

export interface Identity {
  /** PKCS#8 as PEM. */
  key: string
  certificate: Certificate
  /** Trust centre and PCA. */
  path: Certificate[]
}
const signing = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }
const wrapping = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }
export const signPss = (data: Uint8Array, key: string): Uint8Array => sign('sha256', data, { key: createPrivateKey(key), ...signing })
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest()

export const signed = (data: Uint8Array, by: Identity): Uint8Array =>
  sequence(objectId(ids.signed), der(0xa0, sequence(
    integer(1), set(sha256), sequence(objectId(ids.data), der(0xa0, der(4, data))),
    der(0xa0, by.certificate.der, ...by.path.map((c) => c.der)),
    set(sequence(integer(1), by.certificate.id, sha256, pss, der(4, signPss(data, by.key)))),
  )))

export function enveloped(data: Uint8Array, receiver: Certificate): Uint8Array {
  const [key, iv] = [randomBytes(32), randomBytes(16)]
  const cipher = createCipheriv('aes-256-cbc', key, iv)
  return sequence(objectId(ids.enveloped), der(0xa0, sequence(
    integer(0), set(sequence(integer(0), receiver.id, oaep, der(4, publicEncrypt({ key: receiver.key, ...wrapping }, key)))),
    sequence(objectId(ids.data), sequence(objectId(ids.aes256), der(4, iv)), der(0x80, cipher.update(data), cipher.final())),
  )))
}
export const pack = (data: Uint8Array, by: Identity, receiver: Certificate, zip = true): Uint8Array => enveloped(signed(zip ? gzipSync(data) : data, by), receiver)

/** Why a message is not accepted, in words for the user. */
export class MessageError extends Error {}
function inside(b: Uint8Array, id: string, problem: string): Node[] {
  try {
    const [type, wrapped] = children(b, node(b, 0))
    if (type?.tag === 6 && oid(b, type) === id && wrapped) return children(b, node(b, wrapped.from))
  } catch {
    // Not ASN.1 at all: the same answer.
  }
  throw new MessageError(problem)
}
/** SHA-256 for hash and mask, salt of 32: other values are not in the profile. */
function checkParameters(b: Uint8Array, n: Node, id: string, problem: string): void {
  const { id: found, parameters } = algorithm(b, n)
  const parts = parameters ? children(b, parameters) : []
  const part = (tag: number) => parts.find((p) => p.tag === tag)
  const [hash, mask, salt, label] = [part(0xa0), part(0xa1), part(0xa2), part(0xa3)]
  const maskIs = mask && algorithm(b, node(b, mask.from))
  const right = found === id && hash && algorithm(b, node(b, hash.from)).id === ids.sha256 && maskIs?.id === ids.mgf1 && maskIs.parameters && algorithm(b, maskIs.parameters).id === ids.sha256
  const length = salt && node(b, salt.from)
  if (!right || (id === ids.pss && !(length && length.to - length.from === 1 && b[length.from] === 32)) || (id === ids.oaep && (salt || label))) throw new MessageError(problem)
}

/** Which of our certificates a message is for: the issuers and serial numbers it names. */
export function receiversOf(message: Uint8Array): Uint8Array[] {
  const infos = inside(message, ids.enveloped, 'Diese Datei ist nicht nach PKCS#7 verschlüsselt.').find((n) => n.tag === 0x31)
  try {
    return infos ? children(message, infos).filter((n) => n.tag === 0x30).map((n) => whole(message, children(message, n)[1]!)) : []
  } catch {
    throw new MessageError(unreadable)
  }
}
const unreadable = 'Die Datei ist beschädigt oder nicht wie vorgeschrieben verschlüsselt.'
export function decrypt(b: Uint8Array, by: Pick<Identity, 'key' | 'certificate'>): Uint8Array {
  const parts = inside(b, ids.enveloped, 'Diese Datei ist nicht nach PKCS#7 verschlüsselt.')
  try {
    const infos = parts.find((n) => n.tag === 0x31)!
    const info = children(b, infos).map((n) => (n.tag === 0x30 ? children(b, n) : [])).find((n) => n[1] && Buffer.compare(whole(b, n[1]), by.certificate.id) === 0)
    if (!info) throw new MessageError('Die Datei ist für ein anderes Zertifikat verschlüsselt.')
    checkParameters(b, info[2]!, ids.oaep, 'Der Schlüssel der Datei ist nicht mit RSAES-OAEP und SHA-256 verschlüsselt.')
    const [, cipher, data] = children(b, parts.findLast((n) => n.tag === 0x30)!)
    const { id, parameters } = algorithm(b, cipher!)
    if (id !== ids.aes256 || !parameters || !data) throw new MessageError('Die Datei ist nicht mit AES-256 verschlüsselt.')
    const key = privateDecrypt({ key: createPrivateKey(by.key), ...wrapping }, octets(b, info[3]!))
    const open = createDecipheriv('aes-256-cbc', key, content(b, parameters))
    return Buffer.concat([open.update(octets(b, data)), open.final()])
  } catch (error) {
    if (error instanceof MessageError) throw error
    throw new MessageError(unreadable)
  }
}

export interface Opened {
  data: Uint8Array
  signer: Certificate
  /** Everything the sender put in, to find the path to the PCA. */
  certificates: Certificate[]
}
/** A sender puts in its own certificate and the way up. */
const mostInside = 10
/** The attributes of a signature, handed in as the content they were signed for (RFC 5652 section 5.4: both are signed the same way). */
function isAttributes(b: Uint8Array): boolean {
  try {
    const set = node(b, 0)
    return set.tag === 0x31 && set.end === b.length && children(b, set).some((n) => n.tag === 0x30 && children(b, n)[0]?.tag === 6)
  } catch {
    return false
  }
}
/** Checks the signature over the content. Whether the signer may be trusted is a question of the path of the certificate. */
export function openSigned(b: Uint8Array): Opened {
  const parts = inside(b, ids.signed, 'Die Datei ist nicht signiert.')
  const invalid = 'Die Signatur der Datei stimmt nicht.'
  try {
    const [kind, wrapped] = children(b, parts.find((n) => n.tag === 0x30)!)
    if (kind?.tag !== 6 || oid(b, kind) !== ids.data) throw new MessageError('Die signierte Datei enthält etwas anderes als Daten.')
    if (!wrapped) throw new MessageError('In der signierten Datei fehlt der Inhalt.')
    const data = octets(b, node(b, wrapped.from))
    const inside = parts.filter((n) => n.tag === 0xa0).flatMap((n) => children(b, n)).filter((n) => n.tag === 0x30)
    if (inside.length > mostInside) throw new MessageError('In der Datei stehen zu viele Zertifikate.')
    const certificates = inside.map((n) => readCertificate(whole(b, n)))
    const signers = children(b, parts.at(-1)!)
    if (signers.length !== 1 || parts.at(-1)!.tag !== 0x31) throw new MessageError('Die Datei braucht genau eine Signatur.')
    const [, id, hash, ...rest] = children(b, signers[0]!)
    const attributes = rest[0]?.tag === 0xa0 ? rest.shift() : undefined
    const signer = certificates.find((c) => Buffer.compare(c.id, whole(b, id!)) === 0)
    if (!signer) throw new MessageError('In der Datei fehlt das Zertifikat des Unterzeichners.')
    if (algorithm(b, hash!).id !== ids.sha256) throw new MessageError(invalid)
    checkParameters(b, rest[0]!, ids.pss, 'Die Datei ist nicht mit RSASSA-PSS und SHA-256 signiert.')
    let covered = data
    if (attributes) {
      const stated = (type: string) => children(b, attributes).map((n) => children(b, n)).filter(([t]) => oid(b, t!) === type).map(([, values]) => children(b, values!))
      const [hashes, types] = [stated(ids.messageDigest), stated(ids.contentType)]
      if (hashes.length !== 1 || hashes[0]!.length !== 1 || types.length !== 1 || oid(b, types[0]![0]!) !== ids.data) throw new MessageError(invalid)
      const given = content(b, hashes[0]![0]!)
      if (given.length !== 32 || !timingSafeEqual(given, digest(data))) throw new MessageError(invalid)
      // Signed as a set, written with the tag of its place (RFC 5652 section 5.4).
      covered = Buffer.concat([Uint8Array.of(0x31), whole(b, attributes).subarray(1)])
    }
    if (!attributes && isAttributes(data)) throw new MessageError(invalid)
    if (!verify('sha256', covered, { key: signer.key as KeyObject, ...signing }, octets(b, rest[1]!))) throw new MessageError(invalid)
    return { data, signer, certificates }
  } catch (error) {
    if (error instanceof MessageError) throw error
    throw new MessageError('Die Signatur der Datei ist nicht lesbar.')
  }
}

/** No file of answers may be larger, see readAnswers. */
export const largestPlain = 30_000_000
/** gzip is what the insurers use, a ZIP file with one file is allowed as well (Anlage 2, KOMPRIMIERUNG). */
export function unzip(data: Uint8Array): Uint8Array {
  const start = (...bytes: number[]) => bytes.every((v, i) => data[i] === v)
  try {
    if (start(0x1f, 0x8b)) return gunzipSync(data, { maxOutputLength: largestPlain })
    if (start(0x50, 0x4b, 3, 4)) {
      const sizes: number[] = []
      unzipSync(data, { filter: (f) => (sizes.push(f.originalSize), false) })
      if (sizes.length !== 1 || sizes[0]! > largestPlain) throw new MessageError('')
      return Object.values(unzipSync(data))[0]!
    }
    return data
  } catch {
    throw new MessageError('Die Datei ist nicht richtig gepackt oder größer als 30 MB.')
  }
}
