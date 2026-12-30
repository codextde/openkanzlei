import { createHash, createPublicKey, generateKeyPair, type KeyObject, randomBytes, sign, X509Certificate } from 'node:crypto'
import { promisify } from 'node:util'

/** A006 signs orders, X002 proves who is talking, E002 opens what the bank encrypted for us. */
export type KeyName = 'A006' | 'X002' | 'E002'
export interface UserKey {
  /** Private key, PEM. */
  key: string
  /** Self-signed certificate, DER in base64. */
  certificate: string
}
export type UserKeys = Record<KeyName, UserKey>
export interface BankKey {
  /** Public key, PEM. */
  key: string
  certificate: string | null
}
export type BankKeys = Record<'X002' | 'E002', BankKey>

const tlv = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts)
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body])
  const size = Buffer.from(body.length.toString(16).padStart(body.length > 0xffff ? 6 : body.length > 0xff ? 4 : 2, '0'), 'hex')
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length]), size, body])
}
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, 'hex'))
const sequence = (...parts: Uint8Array[]) => tlv(0x30, ...parts)
const name = (text: string) => sequence(tlv(0x31, sequence(oid('550403'), tlv(0x0c, Buffer.from(text, 'utf8')))))
/** UTCTime, as RFC 5280 wants it up to the year 2049. */
const time = (date: Date) => tlv(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`))
const sha256WithRsa = sequence(oid('2a864886f70d01010b'), Buffer.from([0x05, 0x00]))

/** What each key may do (RFC 5280 keyUsage): non-repudiation, digital signature, key encipherment. */
const usage: Record<KeyName, number> = { A006: 0x40, X002: 0x80, E002: 0x20 }
const unused: Record<KeyName, number> = { A006: 6, X002: 7, E002: 5 }

/** EBICS 3.0 wraps public keys in X.509 certificates; the bank trusts them because of the signed letter. */
export function selfSigned(privateKey: KeyObject, subject: string, kind: KeyName): Buffer {
  const now = Date.now()
  const serial = randomBytes(16)
  serial[0] = (serial[0]! & 0x7f) | 0x01
  const keyUsage = sequence(oid('551d0f'), tlv(0x01, Buffer.from([0xff])), tlv(0x04, tlv(0x03, Buffer.from([unused[kind], usage[kind]]))))
  const constraints = sequence(oid('551d13'), tlv(0x01, Buffer.from([0xff])), tlv(0x04, sequence()))
  const body = sequence(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, serial), sha256WithRsa, name(subject), sequence(time(new Date(now - 86_400_000)), time(new Date(now + 10 * 365 * 86_400_000))), name(subject),
    createPublicKey(privateKey).export({ type: 'spki', format: 'der' }), tlv(0xa3, sequence(constraints, keyUsage)),
  )
  return sequence(body, sha256WithRsa, tlv(0x03, Buffer.from([0]), sign('sha256', body, privateKey)))
}

/** Banks ask for at least 4096 bits from November 2027. */
export async function generateKeys(subject: string, bits = 4096): Promise<UserKeys> {
  const make = async (kind: KeyName): Promise<UserKey> => {
    const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: bits })
    return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, certificate: selfSigned(privateKey, subject, kind).toString('base64') }
  }
  const [A006, X002, E002] = await Promise.all((['A006', 'X002', 'E002'] as const).map(make))
  return { A006: A006!, X002: X002!, E002: E002! }
}

/** Exponent and modulus as EBICS hashes them: lower case hex without leading zeros. */
export function keyNumbers(pem: string): { exponent: string; modulus: string; bits: number } {
  const jwk = createPublicKey(pem).export({ format: 'jwk' })
  const hex = (value: string) => Buffer.from(value, 'base64url').toString('hex').replace(/^0+/, '')
  return { exponent: hex(jwk.e!), modulus: hex(jwk.n!), bits: Buffer.from(jwk.n!, 'base64url').length * 8 }
}
export function keyDigest(pem: string): Buffer {
  const { exponent, modulus } = keyNumbers(pem)
  return createHash('sha256').update(`${exponent} ${modulus}`).digest()
}
export const certificateDigest = (base64: string): Buffer => createHash('sha256').update(Buffer.from(base64, 'base64')).digest()
/** "0A 1B …" in two lines of 16, as on the letters. */
export const spelled = (digest: Buffer): string => digest.toString('hex').toUpperCase().replace(/(..)(?=.)/g, '$1 ')

export const publicKeyOf = (certificate: string): string => new X509Certificate(Buffer.from(certificate, 'base64')).publicKey.export({ type: 'spki', format: 'pem' }) as string
export const publicKeyFrom = (modulus: string, exponent: string): string =>
  createPublicKey({ key: { kty: 'RSA', n: Buffer.from(modulus, 'base64').toString('base64url'), e: Buffer.from(exponent, 'base64').toString('base64url') }, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) as string

