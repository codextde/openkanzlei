import { createHash, createPrivateKey, sign } from 'node:crypto'
import { type Curve, curves, multiply, octets } from './ecdsa.ts'

/** Builds the export of an invented TSE for the demo and the tests, after BSI TR-03151-1 version 1.1.1. It protects nothing and is no TSE. */
export interface Signer {
  curve: Curve
  /** Uncompressed point. */
  publicKey: Uint8Array
  /** ecdsa-plain with this hash: index below 0.4.0.127.0.7.1.1.4.1. */
  algorithm: 3 | 4 | 5
  sign: (data: Uint8Array) => Uint8Array
}
export interface LogEvent {
  /** UTC, "2026-12-01T09:30:00". */
  time: string
  counter: number
  operation: 'startTransaction' | 'finishTransaction' | 'updateTime' | 'initialize' | 'audit'
  transaction?: number
  clientId?: string
  processType?: string
  processData?: string
}

const bytes = (text: string) => new TextEncoder().encode(text)
export function tlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const value = Buffer.concat(parts)
  const size = value.length < 128 ? [value.length] : value.length < 256 ? [0x81, value.length] : [0x82, value.length >> 8, value.length & 255]
  return Buffer.concat([Uint8Array.from([tag, ...size]), value])
}
function int(value: number, tag = 2): Uint8Array {
  const hex = value.toString(16)
  const plain = Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex')
  return tlv(tag, plain[0]! & 128 ? Buffer.concat([Uint8Array.of(0), plain]) : plain)
}
function oid(id: string): Uint8Array {
  const [a, b, ...rest] = id.split('.').map(Number)
  return tlv(6, Uint8Array.from([a! * 40 + b!, ...rest.flatMap((n) => (n < 128 ? [n] : [...(n >= 16_384 ? [(n >> 14) | 128] : []), ((n >> 7) & 127) | 128, n & 127]))]))
}
const plainOid = (signer: Signer) => tlv(0x30, oid(`0.4.0.127.0.7.1.1.4.1.${signer.algorithm}`))
export const serialOf = (signer: Pick<Signer, 'publicKey'>): Uint8Array => createHash('sha256').update(signer.publicKey).digest()

/** A key on P-256 from a fixed number, so that the demo has the same serial number every time. */
export function p256Signer(secret: bigint): Signer {
  const curve = curves[0]!
  const point = multiply(curve, secret)!
  const [d, x, y] = [secret, point.x, point.y].map((v) => octets(v, 32))
  const base64 = (v: Uint8Array) => Buffer.from(v).toString('base64url')
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: base64(d!), x: base64(x!), y: base64(y!) }, format: 'jwk' })
  return { curve, algorithm: 3, publicKey: Buffer.concat([Uint8Array.of(4), x!, y!]), sign: (data) => sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }) }
}

export function writeLog(e: LogEvent, signer: Signer, serial = serialOf(signer)): Uint8Array {
  const kind = e.operation === 'audit' ? 3 : e.transaction === undefined ? 2 : 1
  const body = Buffer.concat([
    int(3), oid(`0.4.0.127.0.7.3.7.1.${kind}`),
    ...(kind === 1 ? [tlv(0x80, bytes(e.operation)), tlv(0x81, bytes(e.clientId ?? '')), tlv(0x82, bytes(e.processData ?? '')), tlv(0x83, bytes(e.processType ?? '')), int(e.transaction!, 0x85)] : []),
    ...(kind === 2 ? [tlv(0x80, bytes(e.operation)), tlv(0xa3)] : []),
    tlv(4, serial), plainOid(signer), ...(kind === 3 ? [tlv(4, bytes('selbsterzeugt'))] : []), int(e.counter), int(Date.parse(`${e.time}Z`) / 1000),
  ])
  return tlv(0x30, body, tlv(4, signer.sign(body)))
}

const name = (text: string) => tlv(0x30, tlv(0x31, tlv(0x30, oid('2.5.4.3'), tlv(0x0c, bytes(text)))))
const day = (iso: string) => tlv(0x18, bytes(`${iso.replace(/[-:T]/g, '')}Z`))
export function writeCertificate(c: { subject: string; issuer: string; from: string; to: string; authority: boolean; serial: number; /** Address of the revocation list. */ list?: string }, owner: Signer, issuer: Signer): Uint8Array {
  const tbs = tlv(0x30, tlv(0xa0, int(2)), int(c.serial), plainOid(issuer), name(c.issuer), tlv(0x30, day(c.from), day(c.to)), name(c.subject),
    tlv(0x30, tlv(0x30, oid('1.2.840.10045.2.1'), oid(owner.curve.oid)), tlv(3, Uint8Array.of(0), owner.publicKey)),
    tlv(0xa3, tlv(0x30, tlv(0x30, oid('2.5.29.19'), tlv(1, Uint8Array.of(255)), tlv(4, tlv(0x30, ...(c.authority ? [tlv(1, Uint8Array.of(255))] : [])))),
      ...(c.list ? [tlv(0x30, oid('2.5.29.31'), tlv(4, tlv(0x30, tlv(0x30, tlv(0xa0, tlv(0xa0, tlv(0x86, bytes(c.list))))))))] : []))))
  return tlv(0x30, tbs, plainOid(issuer), tlv(3, Uint8Array.of(0), issuer.sign(tbs)))
}

/** Revocation list of an invented authority. `issuer` is its name as in the certificate. */
export function writeRevocations(list: { issuer: string; from: string; until: string; entries: { serial: number; date: string; invalid?: string; /** RevocationReason of BSI TR-03145-5 appendix B. */ reason?: number }[] }, issuer: Signer): Uint8Array {
  const extension = (id: string, value: Uint8Array) => tlv(0x30, oid(id), tlv(4, value))
  const tbs = tlv(0x30, int(1), plainOid(issuer), name(list.issuer), day(list.from), day(list.until), ...(list.entries.length ? [tlv(0x30, ...list.entries.map((e) => {
    const more = [...(e.invalid ? [extension('2.5.29.24', day(e.invalid))] : []), ...(e.reason === undefined ? [] : [extension('0.4.0.127.0.7.3.10.1.1.1', tlv(0x30, int(1), int(0, 10), int(e.reason, 10)))])]
    return tlv(0x30, int(e.serial), day(e.date), ...(more.length ? [tlv(0x30, ...more)] : []))
  }))] : []))
  return tlv(0x30, tbs, plainOid(issuer), tlv(3, Uint8Array.of(0), issuer.sign(tbs)))
}

export function writeTar(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const blocks: Uint8Array[] = []
  for (const file of files) {
    const head = Buffer.alloc(512)
    const octal = (value: number, at: number, length: number) => head.write(value.toString(8).padStart(length - 1, '0'), at, 'latin1')
    const cut = file.name.length > 100 ? file.name.indexOf('/', file.name.length - 101) : -1
    head.write(file.name.slice(cut + 1), 0, 100, 'latin1')
    if (cut > 0) head.write(file.name.slice(0, cut), 345, 155, 'latin1')
    octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(file.bytes.length, 124, 12); octal(0, 136, 12)
    head.write('        0', 148, 'latin1')
    head.write('ustar\x0000', 257, 'latin1')
    octal(head.reduce((n, b) => n + b, 0), 148, 7)
    blocks.push(head, file.bytes, new Uint8Array((512 - (file.bytes.length % 512)) % 512))
  }
  return Buffer.concat([...blocks, new Uint8Array(1024)])
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
/** File names after TR-03151-1 section 2.5.5. */
function logName(e: LogEvent): string {
  const base = `Unixt_${Date.parse(`${e.time}Z`) / 1000}_Sig-${e.counter}`
  if (e.operation === 'audit') return `${base}_Log-Aud.log`
  if (e.transaction === undefined) return `${base}_Log-Sys_${e.operation}.log`
  return `${base}_Log-Tra_No-${e.transaction}_${e.operation === 'startTransaction' ? 'Start' : 'Finish'}_Client-${e.clientId}.log`
}
export const demoAuthority = 'Demo-Wurzelzertifikat, keine echte TSE'
export function writeTse(events: LogEvent[], tse: { signer: Signer; root: Signer; from: string; to: string; maker: string; model: string; description: string; /** Address of the revocation list. */ list?: string }): Uint8Array {
  const { signer, root, from, to } = tse
  const authority = demoAuthority
  return writeTar([
    { name: 'info.csv', bytes: bytes(`"component:","device","manufacturer:","${tse.maker}","model:","${tse.model}","version:","1.0","certification-id:",""\n"description:","${tse.description}",,,,,,,,\n`) },
    { name: `${hex(serialOf(root))}_X509.cer`, bytes: writeCertificate({ subject: authority, issuer: authority, from, to, authority: true, serial: 1 }, root, root) },
    { name: `${hex(serialOf(signer))}_X509.cer`, bytes: writeCertificate({ subject: hex(serialOf(signer)), issuer: authority, from, to, authority: false, serial: 2, list: tse.list }, signer, root) },
    ...events.map((e) => ({ name: logName(e), bytes: writeLog(e, signer) })),
  ])
}
