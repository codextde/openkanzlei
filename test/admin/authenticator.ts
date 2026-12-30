import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto'

/** A passkey in software, for tests: does what a browser and its authenticator do, and on request what an attacker would send. */
type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor> | boolean
type Algorithm = 'ES256' | 'EdDSA' | 'RS256' | 'ES384'

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n])
  if (n < 256) return Buffer.from([(major << 5) | 24, n])
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255])
}
export function cbor(value: Cbor): Buffer {
  if (typeof value === 'boolean') return Buffer.from([value ? 0xf5 : 0xf4])
  if (typeof value === 'number') return value < 0 ? head(1, -1 - value) : head(0, value)
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value])
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)])
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])])
}

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest()
const b64 = (data: Uint8Array | string) => Buffer.from(data).toString('base64url')

function coseKey(algorithm: Algorithm, key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' }) as Record<string, string>
  const part = (name: string) => Buffer.from(jwk[name]!, 'base64url')
  if (algorithm === 'EdDSA') return cbor(new Map<Cbor, Cbor>([[1, 1], [3, -8], [-1, 6], [-2, part('x')]]))
  if (algorithm === 'RS256') return cbor(new Map<Cbor, Cbor>([[1, 3], [3, -257], [-1, part('n')], [-2, part('e')]]))
  const [alg, curve] = algorithm === 'ES256' ? [-7, 1] : [-35, 2]
  return cbor(new Map<Cbor, Cbor>([[1, 2], [3, alg], [-1, curve], [-2, part('x')], [-3, part('y')]]))
}

function keyPair(algorithm: Algorithm) {
  if (algorithm === 'EdDSA') return generateKeyPairSync('ed25519')
  if (algorithm === 'RS256') return generateKeyPairSync('rsa', { modulusLength: 2048 })
  return generateKeyPairSync('ec', { namedCurve: algorithm === 'ES256' ? 'P-256' : 'P-384' })
}

/** What an attacker or a broken device changes. */
export interface Lie {
  origin?: string
  rpId?: string
  challenge?: string
  type?: string
  flags?: number
  counter?: number
  /** More members of the client data, e.g. crossOrigin. */
  client?: Record<string, unknown>
  userHandle?: string | null
  /** Bytes put behind the authenticator data. */
  tail?: Uint8Array
  format?: string
  signature?: (s: Buffer) => Buffer
}

export class Passkey {
  readonly id = randomBytes(32)
  readonly publicKey: Buffer
  readonly #private: KeyObject
  counter = 0
  userHandle: string | null = null

  constructor(readonly algorithm: Algorithm = 'ES256', readonly origin = 'http://localhost') {
    const pair = keyPair(algorithm)
    this.#private = pair.privateKey
    this.publicKey = coseKey(algorithm, pair.publicKey)
  }

  #client(type: string, challenge: string, lie: Lie) {
    return Buffer.from(JSON.stringify({ type: lie.type ?? type, challenge: lie.challenge ?? challenge, origin: lie.origin ?? this.origin, crossOrigin: false, ...lie.client }))
  }
  #data(rpId: string, flags: number, lie: Lie, credential = Buffer.alloc(0)) {
    const counter = Buffer.alloc(4)
    counter.writeUInt32BE(lie.counter ?? this.counter)
    return Buffer.concat([sha256(lie.rpId ?? rpId), Buffer.from([lie.flags ?? flags]), counter, credential, lie.tail ?? Buffer.alloc(0)])
  }

  /** navigator.credentials.create() */
  create(options: { challenge: string; rp: { id: string }; user: { id: string } }, lie: Lie = {}) {
    this.userHandle = options.user.id
    const length = Buffer.from([this.id.length >> 8, this.id.length & 255])
    const authData = this.#data(options.rp.id, 0x45, lie, Buffer.concat([Buffer.alloc(16), length, this.id, this.publicKey]))
    const statement = new Map<Cbor, Cbor>(lie.format ? [['alg', -7], ['sig', Buffer.from('nobody checks this')]] : [])
    return { clientDataJSON: b64(this.#client('webauthn.create', options.challenge, lie)), attestationObject: b64(cbor(new Map<Cbor, Cbor>([['fmt', lie.format ?? 'none'], ['attStmt', statement], ['authData', authData]]))) }
  }

  /** navigator.credentials.get() */
  get(options: { challenge: string; rpId: string }, lie: Lie = {}) {
    const clientData = this.#client('webauthn.get', options.challenge, lie)
    const authData = this.#data(options.rpId, 0x05, lie)
    const signature = sign(this.algorithm === 'EdDSA' ? null : 'sha256', Buffer.concat([authData, sha256(clientData)]), this.#private)
    return { id: b64(this.id), clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(lie.signature?.(signature) ?? signature), userHandle: lie.userHandle === undefined ? this.userHandle : lie.userHandle }
  }
}
