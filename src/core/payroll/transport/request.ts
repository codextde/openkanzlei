import { createHash, createPublicKey } from 'node:crypto'
import { bits, children, content, der, integer, node, objectId, sequence, set } from './asn1.ts'
import { pss, signPss } from './cms.ts'

/** The request for a certificate of the trust centre of the ITSG: PKCS#10 as in "Kurzanleitung zur Schlüsselgenerierung mit OpenSSL" and Anlage 16, section 5.9.2. */
export interface Applicant {
  /** Company, sender or payer number. */
  number: string
  firm: string
  person: string
}
const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', '&': 'und', '+': 'und' }
/** Only A-Z, a-z, 0-9, slash, hyphen, full stop, brackets and blank are allowed. */
export const plainName = (name: string): string =>
  name.replace(/[äöüÄÖÜß&+]/g, (c) => letters[c]!).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9/\-.() ]/g, ' ').replace(/ +/g, ' ').trim()

const printable = (id: string, value: string) => set(sequence(objectId(id), der(0x13, Buffer.from(value, 'latin1'))))
export const authority = 'ITSG TrustCenter fuer Arbeitgeber'
export const subjectOf = (a: Applicant): Uint8Array =>
  sequence(printable('2.5.4.6', 'DE'), printable('2.5.4.10', authority), printable('2.5.4.11', plainName(a.firm).slice(0, 64)), printable('2.5.4.11', `BN${a.number}`), printable('2.5.4.3', plainName(a.person).slice(0, 64)))

const publicOf = (key: string) => createPublicKey(key).export({ type: 'spki', format: 'der' })
export function certificateRequest(a: Applicant, key: string): Uint8Array {
  const info = sequence(integer(0), subjectOf(a), publicOf(key), der(0xa0))
  return sequence(info, pss, bits(signPss(info, key)))
}
/** SHA-256 of the public key without its algorithm, as the trust centre compares it with the paper. */
export function hashCode(key: string): string {
  const b = publicOf(key)
  const value = children(b, node(b, 0))[1]!
  return createHash('sha256').update(content(b, value).subarray(1)).digest('hex').toUpperCase()
}
