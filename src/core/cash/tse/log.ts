import { children, content, DerError, integer, node, oid, text, time, type Node } from './der.ts'

/**
 * Log messages of a TSE after BSI TR-03151-1 version 1.1.1 (8 January 2024), sections 2.1 to 2.4 and 3.7.2, and version 1.0.1 (20 December 2018),
 * which most devices in shops still write. Both keep the order of the fields; the older one calls the operations "StartTransaction" instead of "startTransaction".
 */
export interface LogMessage {
  kind: 'transaction' | 'system' | 'audit'
  /** startTransaction, updateTime …; empty for audit logs. */
  operation: string
  clientId: string
  processType: string
  processData: Uint8Array
  transaction: number | null
  /** SHA-256 of the public key, hex. */
  serial: string
  algorithm: string
  counter: number
  /** UTC with seconds. */
  time: string
  signed: Uint8Array
  signature: Uint8Array
}

const kinds: Record<string, LogMessage['kind']> = { '0.4.0.127.0.7.3.7.1.1': 'transaction', '0.4.0.127.0.7.3.7.1.2': 'system', '0.4.0.127.0.7.3.7.1.3': 'audit' }
const hex = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('hex')
const nothing = new Uint8Array(0)

/** Process data handed over in one piece, or in several octet strings. */
const joined = (b: Uint8Array, n: Node): Uint8Array => (n.tag & 0x20 ? Buffer.concat(children(b, n).map((part) => content(b, part))) : content(b, n))

export function readLog(b: Uint8Array): LogMessage {
  const root = node(b, 0)
  if (root.tag !== 0x30) throw new DerError('Keine Log-Nachricht.')
  const parts = children(b, root)
  const kind = parts[1]?.tag === 6 ? kinds[oid(b, parts[1])] : undefined
  if (!kind) throw new DerError('Art der Log-Nachricht unbekannt.')
  const tagged = new Map(parts.filter((p) => p.tag & 0x80).map((p) => [p.tag & 31, p]))
  // After the type-specific fields: serial number, algorithm, (audit data,) counter, time, signature.
  const rest = parts.slice(2).filter((p) => !(p.tag & 0x80))
  const [serial, algorithm, ...tail] = rest
  if (tail[0]?.tag === 4) tail.shift()
  const [counter, created, signature] = tail
  if (serial?.tag !== 4 || algorithm?.tag !== 0x30 || counter?.tag !== 2 || !created || signature?.tag !== 4 || tail.length !== 3) throw new DerError('Aufbau der Log-Nachricht unbekannt.')
  const field = (tag: number) => (tagged.has(tag) ? text(b, tagged.get(tag)!) : '')
  const transaction = kind === 'transaction'
  return {
    kind, operation: field(0), clientId: transaction ? field(1) : '', processType: transaction ? field(3) : '', processData: transaction && tagged.has(2) ? joined(b, tagged.get(2)!) : nothing,
    transaction: transaction && tagged.has(5) ? integer(b, tagged.get(5)!) : null, serial: hex(content(b, serial)), algorithm: oid(b, node(b, algorithm.from)), counter: integer(b, counter), time: time(b, created),
    signed: b.subarray(root.from, signature.start), signature: content(b, signature),
  }
}
