import { createHash } from 'node:crypto'
import { type Certificate, type Chain, chainOf, follow, readCertificates } from './certificate.ts'
import { LogCheck, type LogFindings, type TseTransaction } from './check.ts'
import { DerError } from './der.ts'
import type { PublicKey } from './ecdsa.ts'
import { type LogMessage, readLog } from './log.ts'
import { algorithms, checkSignature } from './signature.ts'
import { tarFiles, TseError } from './tar.ts'

/** Export of a TSE after BSI TR-03151-1 version 1.1.1 section 2.5, without the signatures: they take time and are checked in steps. */
export interface TseArchive {
  serial: string
  /** Hash over all messages: the same for a second export of the same messages, although dates and order in the TAR differ. */
  fingerprint: string
  algorithm: string
  curve: string | null
  description: string
  /** Type, maker, model, version and certification of the parts, from info.csv. */
  components: { type: string; maker: string; model: string; version: string; certification: string }[]
  certificate: { from: string; to: string; certification?: string | null } | null
  chain: Chain | null
  log: LogFindings
  transactions: TseTransaction[]
  /** Files that are no readable log messages. */
  unreadable: string[]
  /** Messages with another serial number than the hash of the key in the certificate. */
  foreign: number
  /** Messages signed before or after the certificate was valid. */
  outside: number
  problems: string[]
}

const short = (name: string) => name.split('/').at(-1)!
const isLog = (name: string) => /\.log$/i.test(name)

/** One record per line, quoted with commas (RFC 4180). */
function readInfo(csv: string): Pick<TseArchive, 'components' | 'description'> {
  const lines = csv.split(/\r?\n/).map((line) => [...line.matchAll(/"((?:[^"]|"")*)"|([^,"]+)/g)].map((m) => (m[1] ?? m[2] ?? '').replaceAll('""', '"').trim()))
  const value = (cells: string[], label: string) => (cells.includes(label) ? (cells[cells.indexOf(label) + 1] ?? '') : '')
  return {
    components: lines.filter((c) => c[0] === 'component:').map((c) => ({ type: value(c, 'component:'), maker: value(c, 'manufacturer:'), model: value(c, 'model:'), version: value(c, 'version:'), certification: c.slice(c.indexOf('certification-id:') + 1).filter(Boolean).join(', ') })),
    description: value(lines.find((c) => c[0] === 'description:') ?? [], 'description:'),
  }
}

const mostCertificates = 100
function open(tar: Uint8Array) {
  const certificates: Certificate[] = []
  const logs: { name: string; bytes: Uint8Array }[] = []
  let info = ''
  for (const file of tarFiles(tar)) {
    if (isLog(file.name)) logs.push(file)
    else if (/\.(cer|crt|pem|der)$/i.test(file.name)) {
      try {
        certificates.push(...readCertificates(file.bytes))
      } catch {
        throw new TseError(`Das Zertifikat „${short(file.name)}“ ist nicht lesbar.`)
      }
      if (certificates.length > mostCertificates) throw new TseError(`Das Archiv enthält mehr als ${mostCertificates} Zertifikate. So viele hat keine TSE.`)
    } else if (/(^|\/)info\.csv$/i.test(file.name)) info = new TextDecoder().decode(file.bytes)
  }
  if (!logs.length) throw new TseError('Das TAR-Archiv enthält keine Log-Nachrichten einer TSE.')
  return { certificates, logs, info }
}

export function readTse(tar: Uint8Array): TseArchive {
  const { certificates, logs, info } = open(tar)
  const check = new LogCheck()
  const unreadable: string[] = []
  const serials = new Map<string, number>()
  const times: string[] = []
  const contents: string[] = []
  let algorithm = ''
  for (const file of logs) {
    let message: LogMessage
    try {
      message = readLog(file.bytes)
    } catch (error) {
      if (!(error instanceof DerError)) throw error
      unreadable.push(short(file.name))
      continue
    }
    check.add(message)
    algorithm ||= message.algorithm
    serials.set(message.serial, (serials.get(message.serial) ?? 0) + 1)
    times.push(message.time)
    contents.push(`${message.counter} ${Buffer.from(message.signature).toString('base64')}`)
  }
  if (!serials.size) throw new TseError('Keine Log-Nachricht in diesem Archiv ist lesbar.')
  const [serial] = [...serials].sort((a, b) => b[1] - a[1])[0]!
  const certificate = certificates.find((c) => c.serial === serial) ?? null
  const problems: string[] = []
  if (!certificate) {
    const leaf = certificates.find((c) => c.serial && !c.authority)
    problems.push(leaf ? `Die Log-Nachrichten nennen die TSE ${serial.slice(0, 12)}…, der Schlüssel im Zertifikat ergibt ${leaf.serial!.slice(0, 12)}….` : `Im Archiv fehlt das Zertifikat der TSE ${serial.slice(0, 12)}….`)
  }
  return {
    serial, fingerprint: createHash('sha256').update(contents.sort().join('\n')).digest('hex'), algorithm: algorithms[algorithm]?.name ?? algorithm, curve: certificate?.key?.curve.name ?? null, ...readInfo(info), certificate: certificate && { from: certificate.from, to: certificate.to, certification: certificate.certification }, chain: certificate && chainOf(certificate, certificates),
    log: check.result(), transactions: [...check.transactions.values()], unreadable, foreign: [...serials].filter(([s]) => s !== serial).reduce((n, [, count]) => n + count, 0),
    outside: certificate ? times.filter((t) => t < certificate.from || t > certificate.to).length : 0, problems,
  }
}

/** The certificates from the TSE upwards and the time of each signature, for the check against revocation lists. */
export function signedWith(tar: Uint8Array, serial: string, roots: Certificate[]): { chain: Certificate[]; times: string[] } {
  const { certificates, logs } = open(tar)
  const leaf = certificates.find((c) => c.serial === serial)
  const times = logs.flatMap((file) => {
    try {
      const { serial: own, time } = readLog(file.bytes)
      return own === serial ? [time] : []
    } catch (error) {
      if (error instanceof DerError) return []
      throw error
    }
  })
  return { chain: leaf ? follow(leaf, [...certificates, ...roots.filter((r) => !certificates.some((c) => c.fingerprint === r.fingerprint))]).chain : [], times }
}

export interface SignatureState {
  /** Files looked at so far, in the order of the archive. */
  checked: number
  total: number
  good: number
  /** Counters of messages whose signature does not fit their content. */
  wrong: number[]
  /** Without key or with an algorithm this program does not know. */
  unknown: number
}

/** Checks one signature per step and counts it in `state`, so that the caller can pause. Every message is checked with the certificate its serial number names. */
export function* checkSignatures(tar: Uint8Array, state: SignatureState): Generator<void> {
  const { certificates, logs } = open(tar)
  const keys = new Map<string, PublicKey>(certificates.flatMap((c) => (c.serial && c.key ? [[c.serial, c.key] as const] : [])))
  state.total = logs.length
  while (state.checked < logs.length) {
    const good = holds(logs[state.checked++]!.bytes, keys)
    if (typeof good === 'number') state.wrong.push(good)
    else if (good) state.good++
    else state.unknown++
    yield
  }
}
/** true: the signature fits. false: nobody can say. A number: the counter of a message whose signature does not fit. */
function holds(bytes: Uint8Array, keys: Map<string, PublicKey>): boolean | number {
  let message: LogMessage
  try {
    message = readLog(bytes)
  } catch (error) {
    if (error instanceof DerError) return false
    throw error
  }
  const key = keys.get(message.serial)
  const good = key ? checkSignature(key, message.algorithm, message.signed, message.signature) : null
  return good === null ? false : good || message.counter
}
