import { type IsoDate, localDay } from '../../dates.ts'

/** Reads ASN.1 as it stands in log messages and certificates (DER; ITU-T X.690). Positions refer to the bytes given. */
export interface Node {
  tag: number
  /** First byte of tag and length. */
  start: number
  /** First and last (exclusive) byte of the content. */
  from: number
  to: number
  /** First byte after the element; later than `to` with the indefinite form, which ends with two zero bytes. */
  end: number
}
export class DerError extends Error {}

/** Log messages nest a handful of levels; endless ones would only exhaust the program. */
const deepest = 20
export function node(b: Uint8Array, at: number, limit = b.length, depth = 0): Node {
  const tag = b[at]
  let length = b[at + 1]
  if (tag === undefined || length === undefined || at + 2 > limit || (tag & 31) === 31) throw new DerError('Unerwartetes Ende.')
  let from = at + 2
  if (length === 128) {
    // BSI TR-03151-1 section 3.7.2.3: process data handed over in several steps.
    if (depth === deepest) throw new DerError('Zu tief verschachtelt.')
    let next = from
    while (!(b[next] === 0 && b[next + 1] === 0)) next = node(b, next, limit, depth + 1).end
    return { tag, start: at, from, to: next, end: next + 2 }
  }
  if (length > 128) {
    const bytes = length - 128
    if (bytes > 4) throw new DerError('Länge ungültig.')
    length = 0
    for (let i = 0; i < bytes; i++) length = length * 256 + (b[from++] ?? 0)
  }
  if (from + length > limit) throw new DerError('Länge ungültig.')
  return { tag, start: at, from, to: from + length, end: from + length }
}
export function children(b: Uint8Array, parent: Node): Node[] {
  const list: Node[] = []
  for (let at = parent.from; at < parent.to; at = list.at(-1)!.end) list.push(node(b, at, parent.to))
  return list
}
export const content = (b: Uint8Array, n: Node): Uint8Array => b.subarray(n.from, n.to)
export const whole = (b: Uint8Array, n: Node): Uint8Array => b.subarray(n.start, n.end)

export function integer(b: Uint8Array, n: Node): number {
  let value = 0
  for (let i = n.from; i < n.to; i++) value = value * 256 + b[i]!
  if (!Number.isSafeInteger(value)) throw new DerError('Zahl zu groß.')
  return value
}
export function oid(b: Uint8Array, n: Node): string {
  const parts: number[] = []
  let value = 0
  for (let i = n.from; i < n.to; i++) {
    value = value * 128 + (b[i]! & 127)
    if (b[i]! & 128) continue
    if (parts.length) parts.push(value)
    else parts.push(Math.min(2, Math.floor(value / 40)), value - 40 * Math.min(2, Math.floor(value / 40)))
    value = 0
  }
  return parts.join('.')
}
/** The blocks of a PEM file under one name (RFC 7468). It ends where a block has no end, so a text full of beginnings costs nothing. */
export function* pemBlocks(bytes: Uint8Array, name: string): Generator<Uint8Array> {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1')
  const [begin, end] = [`-----BEGIN ${name}-----`, `-----END ${name}-----`]
  for (let at = text.indexOf(begin); at >= 0; ) {
    const stop = text.indexOf(end, at)
    if (stop < 0) return
    yield new Uint8Array(Buffer.from(text.slice(at + begin.length, stop), 'base64'))
    at = text.indexOf(begin, stop)
  }
}
const utf8 = new TextDecoder()
export const text = (b: Uint8Array, n: Node): string => utf8.decode(content(b, n))

/** UTCTime, GeneralizedTime or Unix time as ISO text in UTC with seconds. */
export function time(b: Uint8Array, n: Node): string {
  if (n.tag === 2) return new Date(integer(b, n) * 1000).toISOString().slice(0, 19)
  const raw = text(b, n)
  const digits = n.tag === 0x17 ? `${Number(raw.slice(0, 2)) < 50 ? 20 : 19}${raw}` : raw
  const [, y, m, d, h, i, s = '00', zone = ''] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?(Z|[+-]\d{4})?$/.exec(digits) ?? []
  if (!y) throw new DerError('Zeit ungültig.')
  const offset = zone.length === 5 ? Number(`${zone[0]}1`) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3))) : 0
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(i) - offset, Number(s))).toISOString().slice(0, 19)
}
/** The day in Germany of such a time. */
export const signedDay = (at: string | null | undefined): IsoDate | null => (at ? localDay(`${at}Z`) : null)
