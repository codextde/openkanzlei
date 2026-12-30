import { createHash, createPublicKey, type KeyObject, verify as native } from 'node:crypto'

/**
 * Signature check for the curves a TSE and its certificates may use (BSI TR-03116-5, Stand 2025, 2 July 2025, sections 2.2 and 2.3). The crypto library of the runtime has no Brainpool curves and is slow on P-384,
 * so everything except P-256 is computed here. Only public data is handled: there is no secret that timing could give away.
 * Domain parameters: RFC 5639 section 3 (Brainpool), NIST SP 800-186 section 3.2.1 (P-256, P-384, P-521).
 */
export interface Curve {
  name: string
  /** Object identifier of the named curve. */
  oid: string
  /** Bytes of one coordinate and of r and s. */
  size: number
  p: bigint
  a: bigint
  b: bigint
  g: Point
  n: bigint
}
export interface Point {
  x: bigint
  y: bigint
}

const curve = (name: string, oid: string, size: number, p: string, a: string, b: string, x: string, y: string, n: string): Curve => {
  const [P, A, B, X, Y, N] = [p, a, b, x, y, n].map((hex) => BigInt(`0x${hex}`)) as [bigint, bigint, bigint, bigint, bigint, bigint]
  return { name, oid, size, p: P, a: A, b: B, g: { x: X, y: Y }, n: N }
}
export const curves: Curve[] = [
  curve('P-256', '1.2.840.10045.3.1.7', 32, 'ffffffff00000001000000000000000000000000ffffffffffffffffffffffff', 'ffffffff00000001000000000000000000000000fffffffffffffffffffffffc', '5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b',
    '6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296', '4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5', 'ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  curve('P-384', '1.3.132.0.34', 48, 'fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff', 'fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000fffffffc',
    'b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef', 'aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7',
    '3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f', 'ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973'),
  curve('P-521', '1.3.132.0.35', 66, `01${'ff'.repeat(65)}`, `01${'ff'.repeat(64)}fc`, '0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00',
    '00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66', '011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650',
    `01${'ff'.repeat(32)}fa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409`),
  curve('brainpoolP256r1', '1.3.36.3.3.2.8.1.1.7', 32, 'a9fb57dba1eea9bc3e660a909d838d726e3bf623d52620282013481d1f6e5377', '7d5a0975fc2c3057eef67530417affe7fb8055c126dc5c6ce94a4b44f330b5d9', '26dc5c6ce94a4b44f330b5d9bbd77cbf958416295cf7e1ce6bccdc18ff8c07b6',
    '8bd2aeb9cb7e57cb2c4b482ffc81b7afb9de27e1e3bd23c23a4453bd9ace3262', '547ef835c3dac4fd97f8461a14611dc9c27745132ded8e545c1d54c72f046997', 'a9fb57dba1eea9bc3e660a909d838d718c397aa3b561a6f7901e0e82974856a7'),
  curve('brainpoolP384r1', '1.3.36.3.3.2.8.1.1.11', 48, '8cb91e82a3386d280f5d6f7e50e641df152f7109ed5456b412b1da197fb71123acd3a729901d1a71874700133107ec53', '7bc382c63d8c150c3c72080ace05afa0c2bea28e4fb22787139165efba91f90f8aa5814a503ad4eb04a8c7dd22ce2826',
    '04a8c7dd22ce28268b39b55416f0447c2fb77de107dcd2a62e880ea53eeb62d57cb4390295dbc9943ab78696fa504c11', '1d1c64f068cf45ffa2a63a81b7c13f6b8847a3e77ef14fe3db7fcafe0cbd10e8e826e03436d646aaef87b2e247d4af1e',
    '8abe1d7520f9c2a45cb1eb8e95cfd55262b70b29feec5864e19c054ff99129280e4646217791811142820341263c5315', '8cb91e82a3386d280f5d6f7e50e641df152f7109ed5456b31f166e6cac0425a7cf3ab6af6b7fc3103b883202e9046565'),
  curve('brainpoolP512r1', '1.3.36.3.3.2.8.1.1.13', 64, 'aadd9db8dbe9c48b3fd4e6ae33c9fc07cb308db3b3c9d20ed6639cca703308717d4d9b009bc66842aecda12ae6a380e62881ff2f2d82c68528aa6056583a48f3', '7830a3318b603b89e2327145ac234cc594cbdd8d3df91610a83441caea9863bc2ded5d5aa8253aa10a2ef1c98b9ac8b57f1117a72bf2c7b9e7c1ac4d77fc94ca',
    '3df91610a83441caea9863bc2ded5d5aa8253aa10a2ef1c98b9ac8b57f1117a72bf2c7b9e7c1ac4d77fc94cadc083e67984050b75ebae5dd2809bd638016f723', '81aee4bdd82ed9645a21322e9c4c6a9385ed9f70b5d916c1b43b62eef4d0098eff3b1f78e2d0d48d50d1687b93b97d5f7c6d5047406a5e688b352209bcb9f822',
    '7dde385d566332ecc0eabfa9cf7822fdf209f70024a57b1aa000c55b881f8111b2dcde494a5f485e5bca4bd88a2763aed1ca2b2fa8f0540678cd1e0f3ad80892', 'aadd9db8dbe9c48b3fd4e6ae33c9fc07cb308db3b3c9d20ed6639cca70330870553e5c414ca92619418661197fac10471db1d381085ddaddb58796829ca90069'),
]

const mod = (x: bigint, m: bigint): bigint => {
  const r = x % m
  return r < 0n ? r + m : r
}
export function invert(x: bigint, m: bigint): bigint {
  let [r0, r1, t0, t1] = [m, mod(x, m), 0n, 1n]
  while (r1) {
    const q = r0 / r1
    ;[r0, r1, t0, t1] = [r1, r0 - q * r1, t1, t0 - q * t1]
  }
  return mod(t0, m)
}
export const number = (bytes: Uint8Array): bigint => (bytes.length ? BigInt(`0x${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('hex')}`) : 0n)

export const octets = (value: bigint, size: number): Uint8Array => Buffer.from(value.toString(16).padStart(2 * size, '0'), 'hex')

/** Jacobian coordinates; z = 0 is the point at infinity. */
type Jacobian = [x: bigint, y: bigint, z: bigint]
const zero: Jacobian = [1n, 1n, 0n]

function double([x, y, z]: Jacobian, { p, a }: Curve): Jacobian {
  if (!y || !z) return zero
  const yy = (y * y) % p
  const s = (4n * x * yy) % p
  const zz = (z * z) % p
  const m = (3n * x * x + a * ((zz * zz) % p)) % p
  const x3 = mod(m * m - 2n * s, p)
  return [x3, mod(m * (s - x3) - 8n * yy * yy, p), (2n * y * z) % p]
}
/** Adds an affine point. */
function add([x1, y1, z1]: Jacobian, q: Point, c: Curve): Jacobian {
  const { p } = c
  if (!z1) return [q.x, q.y, 1n]
  const zz = (z1 * z1) % p
  const h = (q.x * zz - x1) % p
  const r = (q.y * ((zz * z1) % p) - y1) % p
  if (!h) return r ? zero : double([x1, y1, z1], c)
  const hh = (h * h) % p
  const hhh = (hh * h) % p
  const v = (x1 * hh) % p
  const x3 = mod(r * r - hhh - 2n * v, p)
  return [x3, mod(r * (v - x3) - y1 * hhh, p), mod(z1 * h, p)]
}
function affine(points: Jacobian[], { p }: Curve): Point[] {
  // One inversion for all of them (Montgomery).
  const products: bigint[] = []
  let product = 1n
  for (const [, , z] of points) products.push((product = (product * z) % p))
  let inverse = invert(product, p)
  const result: Point[] = new Array(points.length)
  for (let i = points.length - 1; i >= 0; i--) {
    const [x, y, z] = points[i]!
    const zi = i ? (inverse * products[i - 1]!) % p : inverse
    inverse = (inverse * z) % p
    const zz = (zi * zi) % p
    result[i] = { x: (x * zz) % p, y: (y * ((zz * zi) % p)) % p }
  }
  return result
}

const width = 5
const digitsIn = (1 << width) - 1
/** Multiples of a point per window, so that a multiplication needs only additions. */
type Comb = Point[][]
function comb(point: Point, c: Curve): Comb {
  const windows = Math.ceil((c.size * 8) / width)
  const all: Jacobian[] = []
  let base: Jacobian = [point.x, point.y, 1n]
  for (let w = 0; w < windows; w++) {
    const [start] = affine([base], c)
    let sum: Jacobian = zero
    for (let k = 0; k < digitsIn; k++) all.push((sum = add(sum, start!, c)))
    base = add(sum, start!, c)
  }
  const flat = affine(all, c)
  return Array.from({ length: windows }, (_, w) => flat.slice(w * digitsIn, (w + 1) * digitsIn))
}
function addMultiple(start: Jacobian, k: bigint, table: Comb, c: Curve): Jacobian {
  let sum = start
  const hex = k.toString(2).padStart(table.length * width, '0')
  for (let w = 0; w < table.length; w++) {
    const digit = Number.parseInt(hex.slice(hex.length - (w + 1) * width, hex.length - w * width), 2)
    if (digit) sum = add(sum, table[w]![digit - 1]!, c)
  }
  return sum
}

const bases = new Map<string, Comb>()
const baseOf = (c: Curve): Comb => bases.get(c.name) ?? bases.set(c.name, comb(c.g, c)).get(c.name)!

/** k times a point; the generator when none is given. */
export function multiply(c: Curve, k: bigint, point?: Point): Point | null {
  const product = addMultiple(zero, mod(k, c.n), point ? comb(point, c) : baseOf(c), c)
  return product[2] ? affine([product], c)[0]! : null
}
export const onCurve = ({ p, a, b }: Curve, { x, y }: Point): boolean => x < p && y < p && mod(y * y - x * x * x - a * x - b, p) === 0n

export type Hash = 'sha224' | 'sha256' | 'sha384' | 'sha512' | 'sha3-224' | 'sha3-256' | 'sha3-384' | 'sha3-512'

/** A public key ready to check many signatures. */
export class PublicKey {
  #table?: Comb
  #native?: KeyObject
  constructor(
    readonly curve: Curve,
    /** Uncompressed: 04, x, y (BSI TR-03111 section 3.2.1). */
    readonly bytes: Uint8Array,
  ) {}

  static from(curve: Curve, bytes: Uint8Array): PublicKey | null {
    if (bytes.length !== 1 + 2 * curve.size || bytes[0] !== 4) return null
    const point = { x: number(bytes.subarray(1, 1 + curve.size)), y: number(bytes.subarray(1 + curve.size)) }
    return onCurve(curve, point) ? new PublicKey(curve, bytes) : null
  }

  /** Plain signature: r and s, each as long as a coordinate (BSI TR-03111 V2.10 section 5.2.1). */
  verify(scheme: 'ecdsa' | 'ecsdsa', hash: Hash, data: Uint8Array, signature: Uint8Array): boolean {
    const { curve: c, bytes } = this
    if (signature.length !== 2 * c.size) return false
    if (c.name === 'P-256' && scheme === 'ecdsa' && !hash.startsWith('sha3')) {
      const coordinate = (start: number) => Buffer.from(bytes.subarray(start, start + 32)).toString('base64url')
      this.#native ??= createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: coordinate(1), y: coordinate(33) }, format: 'jwk' })
      return native(hash, data, { key: this.#native, dsaEncoding: 'ieee-p1363' }, signature)
    }
    const [r, s] = [number(signature.subarray(0, c.size)), number(signature.subarray(c.size))]
    if (!r || !s || s >= c.n) return false
    this.#table ??= comb({ x: number(bytes.subarray(1, 1 + c.size)), y: number(bytes.subarray(1 + c.size)) }, c)
    /** The leftmost bits of the hash, as many as the order has; for P-521 no hash is that long. */
    const digest = (...parts: Uint8Array[]) => number(parts.reduce((h, part) => h.update(part), createHash(hash)).digest().subarray(0, c.size))
    if (scheme === 'ecsdsa') {
      const sum = addMultiple(addMultiple(zero, s, baseOf(c), c), mod(-r, c.n), this.#table, c)
      if (!sum[2]) return false
      const [q] = affine([sum], c)
      return digest(octets(q!.x, c.size), octets(q!.y, c.size), data) === r
    }
    if (r >= c.n) return false
    const w = invert(s, c.n)
    const [x, , z] = addMultiple(addMultiple(zero, (digest(data) * w) % c.n, baseOf(c), c), (r * w) % c.n, this.#table, c)
    if (!z) return false
    // x / z² equals r (or r + n) without another inversion.
    const zz = (z * z) % c.p
    return (r * zz) % c.p === x || (r + c.n < c.p && ((r + c.n) * zz) % c.p === x)
  }
}
