import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'

export interface KeyPair {
  /** Uncompressed point on P-256, base64url. */
  publicKey: string
  /** base64url */
  privateKey: string
}
export interface PushTarget {
  endpoint: string
  /** The browser's public key and shared secret, base64url. */
  p256dh: string
  auth: string
}

const bytes = (text: string) => Buffer.from(text, 'base64url')
const text = (data: Uint8Array) => Buffer.from(data).toString('base64url')
const recordSize = 4096

function ecdh(privateKey?: string) {
  const own = createECDH('prime256v1')
  if (privateKey) own.setPrivateKey(bytes(privateKey))
  else own.generateKeys()
  return own
}

export function newKeyPair(): KeyPair {
  const own = ecdh()
  return { publicKey: text(own.getPublicKey()), privateKey: text(own.getPrivateKey()) }
}

/** Whether a browser could have sent these: a point on the curve and 16 octets (RFC 8291, section 2). */
export function validTarget(t: Pick<PushTarget, 'p256dh' | 'auth'>): boolean {
  if (bytes(t.auth).length !== 16 || bytes(t.p256dh).length !== 65 || bytes(t.p256dh)[0] !== 4) return false
  try {
    ecdh().computeSecret(bytes(t.p256dh))
    return true
  } catch {
    return false
  }
}

/** RFC 8291 with one record of aes128gcm (RFC 8188). `given` is only for the example of the standard; key and salt are new for every message. */
export function encryptPush(plain: Uint8Array, to: Pick<PushTarget, 'p256dh' | 'auth'>, given?: { privateKey: string; salt: Uint8Array }): Buffer {
  if (plain.byteLength > recordSize - 86 - 17) throw new Error('Push message too long')
  const own = ecdh(given?.privateKey)
  const salt = given?.salt ?? randomBytes(16)
  const theirs = bytes(to.p256dh)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), theirs, own.getPublicKey()])
  const ikm = Buffer.from(hkdfSync('sha256', own.computeSecret(theirs), bytes(to.auth), info, 32))
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12))
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const head = Buffer.alloc(5)
  head.writeUInt32BE(recordSize)
  head[4] = 65
  return Buffer.concat([salt, head, own.getPublicKey(), cipher.update(plain), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
}

/** Authorization header that proves who sends (RFC 8292). `contact`: https: or mailto: address the push service can turn to. */
export function vapid(endpoint: string, keys: KeyPair, contact: string | null, now: number): string {
  const point = bytes(keys.publicKey)
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: text(point.subarray(1, 33)), y: text(point.subarray(33)), d: keys.privateKey } })
  const part = (data: object) => text(Buffer.from(JSON.stringify(data)))
  const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, ...(contact && { sub: contact }) })}`
  return `vapid t=${claims}.${text(sign('sha256', Buffer.from(claims), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.publicKey}`
}
