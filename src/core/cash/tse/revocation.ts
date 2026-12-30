import { type Certificate, hexOf, nameOf, type Signed, signedBy } from './certificate.ts'
import { children, content, DerError, node, oid, pemBlocks, time, whole } from './der.ts'
import { TseError } from './tar.ts'

/** Reasons of a TSE authority (BSI TR-03145-5 appendix B) and the usual ones (RFC 5280 section 5.3.1), in words. */
const tseReasons = ['ohne nähere Angabe', 'TSE gestohlen oder verloren', 'Schlüssel oder Zugang der TSE bekannt geworden', 'TSE nicht mehr sicher', 'Zertifizierung abgelaufen', 'Zertifizierung zurückgenommen', 'Schlüssel der Zertifizierungsstelle bekannt geworden', 'Fehler in der Herstellung']
const usualReasons: Record<number, string> = { 0: 'ohne nähere Angabe', 1: 'Schlüssel bekannt geworden', 2: 'Schlüssel der Zertifizierungsstelle bekannt geworden', 3: 'Angaben geändert', 4: 'ersetzt', 5: 'Betrieb beendet', 6: 'vorläufig gesperrt', 9: 'Berechtigung entzogen', 10: 'Schlüssel bekannt geworden' }

export interface Entry {
  /** Day and time of the revocation, UTC. */
  date: string
  /** From here on the certificate does not count; may be earlier (RFC 5280 section 5.3.2). */
  invalid: string
  reason: string | null
}
export interface RevocationList {
  /** Name of the issuer, byte by byte. */
  issuer: string
  from: string
  /** Day and time of the next one. */
  until: string | null
  /** Only certificates of authorities, only those of devices. */
  only: 'authorities' | 'devices' | null
  /** By serial number in hex. */
  entries: Map<string, Entry>
  signed: Signed
}

function entryOf(b: Uint8Array, parts: ReturnType<typeof children>): Entry {
  const date = time(b, parts[1]!)
  let [invalid, reason]: [string, string | null] = [date, null]
  for (const extension of parts[2] ? children(b, parts[2]) : []) {
    const inside = children(b, extension)
    const id = oid(b, inside[0]!)
    const value = node(b, inside.at(-1)!.from)
    if (id === '2.5.29.24') invalid = time(b, value)
    else if (id === '2.5.29.21') reason ??= usualReasons[b[value.from]!] ?? null
    else if (id === '0.4.0.127.0.7.3.10.1.1.1') reason = tseReasons[b[children(b, value)[2]?.from ?? -1] ?? -1] ?? reason
  }
  return { date, invalid: invalid < date ? invalid : date, reason }
}

const largest = 5_000_000
/** Reads a revocation list (RFC 5280 section 5), DER or PEM. */
export function readRevocations(bytes: Uint8Array): RevocationList {
  if (bytes.length > largest) throw new TseError('Diese Sperrliste ist größer als 5 MB. So groß ist die Liste einer TSE nicht.')
  const b = bytes[0] === 0x30 ? bytes : (pemBlocks(bytes, 'X509 CRL').next().value ?? bytes)
  try {
    const [tbs, algorithm, signature] = children(b, node(b, 0))
    const fields = children(b, tbs!)
    if (fields[0]!.tag === 2) fields.shift()
    const [, issuer, from, ...rest] = fields
    const until = rest[0]?.tag === 0x17 || rest[0]?.tag === 0x18 ? rest.shift() : undefined
    const list = rest.find((n) => n.tag === 0x30)
    const extensions = rest.find((n) => n.tag === 0xa0)
    let only: RevocationList['only'] = null
    for (const extension of extensions ? children(b, children(b, extensions)[0]!) : []) {
      const inside = children(b, extension)
      const id = oid(b, inside[0]!)
      const critical = inside[1]!.tag === 1 && b[inside[1]!.from] !== 0
      if (id === '2.5.29.28') {
        const flags = children(b, node(b, inside.at(-1)!.from)).filter((n) => n.tag !== 0xa0 && b[n.from] !== 0).map((n) => n.tag)
        if (flags.some((tag) => tag !== 0x81 && tag !== 0x82)) throw new TseError('Diese Sperrliste gilt nur für einen Teil der Zertifikate.')
        only = flags.includes(0x82) ? 'authorities' : flags.includes(0x81) ? 'devices' : null
      } else if (id === '2.5.29.27') throw new TseError('Diese Sperrliste enthält nur Änderungen (Delta). Bitte die vollständige Liste verwenden.')
      else if (critical) throw new TseError('Diese Sperrliste enthält Angaben, die das Programm nicht kennt.')
    }
    return {
      issuer: Buffer.from(content(b, issuer!)).toString('hex'), from: time(b, from!), until: until ? time(b, until) : null, only,
      entries: new Map((list ? children(b, list) : []).map((n) => children(b, n)).map((parts) => [hexOf(b, parts[0]!), entryOf(b, parts)])),
      signed: { tbs: whole(b, tbs!), algorithm: oid(b, node(b, algorithm!.from)), signature: b.subarray(signature!.from + 1, signature!.to) },
    }
  } catch (error) {
    if (error instanceof TseError) throw error
    if (error instanceof DerError || error instanceof TypeError) throw new TseError('Das ist keine lesbare Sperrliste.')
    throw error
  }
}

export interface Finding {
  subject: string
  issuer: string
  /** unchecked: `why` says what was in the way. */
  state: 'good' | 'revoked' | 'unchecked'
  why?: string
  /** Of the list used. */
  from?: string
  until?: string | null
  entry?: Entry
  /** Log messages signed from the moment the certificate no longer counted. */
  after?: number
}

/**
 * Looks every certificate of a chain up in the list of its issuer (BSI TR-03153-1 section 10.2.3). `now` and `signed` are UTC;
 * what counts is the time of each signature, not today.
 */
export function revocationsOf(chain: Certificate[], lists: RevocationList[], now: string, signed: string[]): Finding[] {
  return chain.map((c, i): Finding => {
    // A root that had to be given up stands in its own list (TR-03145-5 RM.Req.12).
    const issuer = chain[i + 1] ?? c
    const about = { subject: c.subject, issuer: c.issuer }
    const own = lists.filter((l) => l.issuer === nameOf(issuer) && (!l.only || (l.only === 'authorities') === c.authority)).sort((a, b) => b.from.localeCompare(a.from))
    if (!own.length) return { ...about, state: 'unchecked', why: `Eine Sperrliste von „${c.issuer}“ liegt nicht vor.` }
    const list = own.find((l) => signedBy(l.signed, issuer))
    if (!list) return { ...about, state: 'unchecked', why: `Die Sperrliste ist nicht von „${c.issuer}“ unterschrieben.` }
    const used = { ...about, from: list.from, until: list.until }
    if (list.from > now) return { ...used, state: 'unchecked', why: `Die Sperrliste von „${c.issuer}“ trägt ein Datum in der Zukunft.` }
    if (list.until && list.until < now) return { ...used, state: 'unchecked', why: `Die Sperrliste von „${c.issuer}“ ist abgelaufen.` }
    const entry = list.entries.get(c.number)
    return entry ? { ...used, state: 'revoked', entry, after: signed.filter((t) => t >= entry.invalid).length } : { ...used, state: 'good' }
  })
}
