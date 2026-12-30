import { children, content, DerError, node, type Node, oid, whole } from '../../cash/tse/der.ts'

/** Writes ASN.1 in DER (ITU-T X.690), and reads the two things files of others do differently. */
export function der(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((n, p) => n + p.length, 0)
  const hex = size.toString(16)
  const length = size < 128 ? [size] : [128 + Math.ceil(hex.length / 2), ...Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex')]
  return Buffer.concat([Uint8Array.from([tag, ...length]), ...parts])
}
export const sequence = (...parts: Uint8Array[]): Uint8Array => der(0x30, ...parts)
/** The members of a set stand in the order of their bytes (X.690 section 11.6). */
export const set = (...parts: Uint8Array[]): Uint8Array => der(0x31, ...parts.toSorted(Buffer.compare))
export const nothing = der(5)
/** Small numbers only: versions and the length of the salt. */
export const integer = (value: number): Uint8Array => der(2, Uint8Array.of(value))
export const bits = (value: Uint8Array): Uint8Array => der(3, Uint8Array.of(0), value)
export function objectId(id: string): Uint8Array {
  const [a, b, ...rest] = id.split('.').map(Number)
  const base128 = (n: number): number[] => {
    const list = [n & 127]
    for (let left = Math.floor(n / 128); left > 0; left = Math.floor(left / 128)) list.unshift((left & 127) | 128)
    return list
  }
  return der(6, Uint8Array.from([a! * 40 + b!, ...rest.flatMap(base128)]))
}

/** The bytes of an octet string, also when it comes in pieces (BER, constructed form). Pieces of pieces are allowed there, but nobody writes them. */
export function octets(b: Uint8Array, n: Node): Uint8Array {
  if (!(n.tag & 0x20)) return content(b, n)
  return Buffer.concat(children(b, n).map((part) => {
    if (part.tag & 0x20) throw new DerError('Zu tief verschachtelt.')
    return content(b, part)
  }))
}
/** An AlgorithmIdentifier: its number and its parameters, null when they are left out or NULL. RFC 4055 wants both read alike. */
export function algorithm(b: Uint8Array, n: Node): { id: string; parameters: Node | null } {
  const [id, parameters] = children(b, n)
  if (id?.tag !== 6) throw new DerError('Verfahren fehlt.')
  return { id: oid(b, id), parameters: parameters && parameters.tag !== 5 ? parameters : null }
}
export { children, content, DerError, node, type Node, oid, whole }
