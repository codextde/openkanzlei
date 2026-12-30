import { createHash, createPublicKey, type KeyObject, verify } from 'node:crypto'

/**
 * What a server checks of a passkey: W3C Web Authentication Level 3 (Recommendation, 25 August 2026), sections 6.1, 6.5.1, 7.1 and 7.2.
 * The attestation statement is not looked at: we ask for none and trust none.
 */
export class WebauthnError extends Error {}

/** COSE numbers of the signatures we accept, the most common first: ES256, EdDSA (Ed25519), RS256. */
export const algorithms = [-7, -8, -257] as const

export interface Expected {
  /** Whether this challenge was given out for this purpose. Asked before anything else, so that every try uses it up. */
  challenge: (given: string) => boolean
  origin: string
  rpId: string
  /** Fingerprint, face or PIN, not only a touch. */
  userVerification: boolean
}
/** All binary values are base64url, as in the JSON of the browser. */
export interface Registration {
  clientDataJSON: string
  attestationObject: string
}
export interface Assertion {
  clientDataJSON: string
  authenticatorData: string
  signature: string
}
export interface Credential {
  id: string
  /** COSE key as the authenticator wrote it. */
  publicKey: string
  counter: number
}

const flag = { present: 1, verified: 4, backupEligible: 8, backedUp: 16, attested: 64, extensions: 128 }
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest()
const bytes = (text: string) => Buffer.from(text, 'base64url')

type Cbor = number | string | boolean | null | Buffer | Cbor[] | Map<Cbor, Cbor>

/** The part of CBOR (RFC 8949) that authenticators write: definite lengths, no tags, no fractions. */
function readCbor(data: Buffer, start: number, depth = 0): { value: Cbor; end: number } {
  const first = data[start]
  if (first === undefined || depth > 8) throw new WebauthnError('CBOR ends too early or is too deep')
  const major = first >> 5
  const info = first & 31
  if (major === 7) {
    const simple = ({ 20: false, 21: true, 22: null } as Record<number, boolean | null>)[info]
    if (simple === undefined) throw new WebauthnError('CBOR value not supported')
    return { value: simple, end: start + 1 }
  }
  const width = info < 24 ? 0 : [1, 2, 4, 8][info - 24]
  let at = start + 1 + (width ?? 0)
  if (width === undefined || major === 6 || at > data.length) throw new WebauthnError('CBOR length not supported')
  const n = width === 0 ? info : width === 8 ? Number(data.readBigUInt64BE(start + 1)) : data.readUIntBE(start + 1, width)
  if (!Number.isSafeInteger(n)) throw new WebauthnError('CBOR number too large')
  if (major < 2) return { value: major === 0 ? n : -1 - n, end: at }
  if (major < 4) {
    if (at + n > data.length) throw new WebauthnError('CBOR ends too early')
    const part = data.subarray(at, at + n)
    return { value: major === 2 ? part : part.toString('utf8'), end: at + n }
  }
  const next = () => {
    const item = readCbor(data, at, depth + 1)
    at = item.end
    return item.value
  }
  if (major === 4) {
    const list: Cbor[] = []
    while (list.length < n) list.push(next())
    return { value: list, end: at }
  }
  const map = new Map<Cbor, Cbor>()
  for (let i = 0; i < n; i++) {
    const key = next()
    if (map.has(key)) throw new WebauthnError('CBOR key twice')
    map.set(key, next())
  }
  return { value: map, end: at }
}

function wholeMap(data: Buffer): Map<Cbor, Cbor> {
  const { value, end } = readCbor(data, 0)
  if (!(value instanceof Map) || end !== data.length) throw new WebauthnError('CBOR map expected')
  return value
}

/** COSE key (RFC 9052, RFC 9053) of one of our three algorithms. */
function readKey(cose: Buffer): { key: KeyObject; hash: 'sha256' | null } {
  const map = wholeMap(cose)
  const part = (label: number, min: number, max = min) => {
    const value = map.get(label)
    if (!Buffer.isBuffer(value) || value.length < min || value.length > max) throw new WebauthnError('Public key has the wrong size')
    return value.toString('base64url')
  }
  const kind = [map.get(1), map.get(3)].join()
  let jwk: JsonWebKey
  if (kind === '2,-7' && map.get(-1) === 1) jwk = { kty: 'EC', crv: 'P-256', x: part(-2, 32), y: part(-3, 32) }
  else if (kind === '1,-8' && map.get(-1) === 6) jwk = { kty: 'OKP', crv: 'Ed25519', x: part(-2, 32) }
  else if (kind === '3,-257') jwk = { kty: 'RSA', n: part(-1, 256, 512), e: part(-2, 1, 4) }
  else throw new WebauthnError('Algorithm not offered')
  try {
    return { key: createPublicKey({ key: jwk, format: 'jwk' }), hash: jwk.kty === 'OKP' ? null : 'sha256' }
  } catch {
    throw new WebauthnError('Public key is not valid')
  }
}

function checkClientData(raw: Buffer, type: 'webauthn.create' | 'webauthn.get', expected: Expected): void {
  let data: Record<string, unknown> | null
  try {
    data = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new WebauthnError('Client data is not JSON')
  }
  if (typeof data?.challenge !== 'string' || !expected.challenge(data.challenge)) throw new WebauthnError('Challenge unknown, used or too old')
  if (data.type !== type) throw new WebauthnError('Client data of another ceremony')
  if (data.origin !== expected.origin) throw new WebauthnError('Foreign origin')
  if (data.crossOrigin === true || data.topOrigin !== undefined) throw new WebauthnError('Inside a foreign page')
}

function readAuthData(data: Buffer, expected: Expected): { counter: number; credential: Omit<Credential, 'counter'> | null } {
  if (data.length < 37) throw new WebauthnError('Authenticator data too short')
  const flags = data[32]!
  if (!data.subarray(0, 32).equals(sha256(expected.rpId))) throw new WebauthnError('Made for another address')
  if (!(flags & flag.present)) throw new WebauthnError('Nobody was present')
  if (expected.userVerification && !(flags & flag.verified)) throw new WebauthnError('Person was not verified')
  if (flags & flag.backedUp && !(flags & flag.backupEligible)) throw new WebauthnError('Flags contradict each other')
  let end = 37
  let credential: Omit<Credential, 'counter'> | null = null
  if (flags & flag.attested) {
    // 16 bytes AAGUID (the model of the authenticator), 2 bytes length, id, key
    const idEnd = data.length < 55 ? 0 : 55 + data.readUInt16BE(53)
    if (idEnd <= 55 || idEnd > data.length || idEnd - 55 > 1023) throw new WebauthnError('Credential id has the wrong size')
    end = readCbor(data, idEnd).end
    credential = { id: data.subarray(55, idEnd).toString('base64url'), publicKey: data.subarray(idEnd, end).toString('base64url') }
  }
  if (flags & flag.extensions) end = readCbor(data, end).end
  if (end !== data.length) throw new WebauthnError('Authenticator data has the wrong length')
  return { counter: data.readUInt32BE(33), credential }
}

export function verifyRegistration(given: Registration, expected: Expected): Credential {
  checkClientData(bytes(given.clientDataJSON), 'webauthn.create', expected)
  const authData = wholeMap(bytes(given.attestationObject)).get('authData')
  if (!Buffer.isBuffer(authData)) throw new WebauthnError('Authenticator data missing')
  const { counter, credential } = readAuthData(authData, expected)
  if (!credential) throw new WebauthnError('Credential missing')
  readKey(bytes(credential.publicKey))
  return { ...credential, counter }
}

/** Returns the new counter; the caller compares it with the stored one. */
export function verifyAssertion(given: Assertion, publicKey: string, expected: Expected): number {
  const clientData = bytes(given.clientDataJSON)
  const authData = bytes(given.authenticatorData)
  checkClientData(clientData, 'webauthn.get', expected)
  const { counter } = readAuthData(authData, expected)
  const { key, hash } = readKey(bytes(publicKey))
  if (!verify(hash, Buffer.concat([authData, sha256(clientData)]), key, bytes(given.signature))) throw new WebauthnError('Signature is wrong')
  return counter
}

/** A counter that does not grow means that there may be a copy of the key (section 7.2, step 22). Many passkeys do not count and always send 0. */
export const counterGrows = (stored: number, given: number): boolean => (stored === 0 && given === 0) || given > stored
