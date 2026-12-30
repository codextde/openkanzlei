import type { Hash, PublicKey } from './ecdsa.ts'
import { children, content, node } from './der.ts'

/** Signature algorithms of BSI TR-03111 V2.10 section 5.2; X9.62 only occurs in certificates. */
interface Algorithm {
  name: string
  scheme: 'ecdsa' | 'ecsdsa'
  hash: Hash
  der?: true
}
const hashes: [index: number, hash: Hash][] = [[2, 'sha224'], [3, 'sha256'], [4, 'sha384'], [5, 'sha512'], [8, 'sha3-224'], [9, 'sha3-256'], [10, 'sha3-384'], [11, 'sha3-512']]
const label = (hash: Hash) => hash.toUpperCase().replace(/^SHA(\d{3})$/, 'SHA$1')
export const algorithms: Record<string, Algorithm> = {
  ...Object.fromEntries(hashes.map(([i, hash]) => [`0.4.0.127.0.7.1.1.4.1.${i}`, { name: `ecdsa-plain-${label(hash)}`, scheme: 'ecdsa', hash }])),
  ...Object.fromEntries(hashes.map(([, hash], i) => [`0.4.0.127.0.7.1.1.4.4.${i + 1}`, { name: `ecsdsa-plain-${label(hash)}`, scheme: 'ecsdsa', hash }])),
  ...Object.fromEntries((['sha224', 'sha256', 'sha384', 'sha512'] as const).map((hash, i) => [`1.2.840.10045.4.3.${i + 1}`, { name: `ecdsa-with-${label(hash)}`, scheme: 'ecdsa', hash, der: true }])),
}

/** null: this program does not know the algorithm. */
export function checkSignature(key: PublicKey, algorithm: string, data: Uint8Array, signature: Uint8Array): boolean | null {
  const known = algorithms[algorithm]
  if (!known) return null
  let plain = signature
  if (known.der) {
    try {
      const [r, s] = children(signature, node(signature, 0)).map((n) => content(signature, n)).map((v) => v.subarray(Math.max(0, v.length - key.curve.size)))
      plain = Buffer.concat([r!, s!].map((v) => Buffer.concat([new Uint8Array(key.curve.size - v.length), v])))
    } catch {
      return false
    }
  }
  return key.verify(known.scheme, known.hash, data, plain)
}
