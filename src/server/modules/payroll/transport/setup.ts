import { createPublicKey, generateKeyPair } from 'node:crypto'
import { promisify } from 'node:util'
import { diffDays, formatDate, today } from '../../../../core/dates.ts'
import { accidentOffice, jobOffice } from '../../../../core/payroll/svRulesBenefit.ts'
import { authoritiesOf, type Certificate, isRevoked, mostCertificates, newestOf, pathOf, readCertificate, readCertificates, readRevoked, type Revoked, roots } from '../../../../core/payroll/transport/certificates.ts'
import type { Identity } from '../../../../core/payroll/transport/cms.ts'
import { type Approval, type Server, servers } from '../../../../core/payroll/transport/procedures.ts'
import { type Applicant, certificateRequest, plainName } from '../../../../core/payroll/transport/request.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type User } from '../../../module.ts'
import { seal, unseal } from '../../../secrets.ts'
import { openSealed } from '../../documents/read/extract.ts'
import { getSetting, setSetting } from '../../system/settings.ts'
import { eubpSettings } from '../eubp.ts'
import { type ReportNumbers, reportNumbers } from '../reportNumbers.ts'
import { payrollSettings } from '../settings.ts'
import type { SealedAnswer } from './sealed.ts'

/** What sending needs: the approval of the ITSG, a certificate of the trust centre for the sender, and the certificates of the receivers. */
export interface TransportSettings extends Approval {
  test: boolean
  /** Empty: the published address. */
  gkv: string
  dsrv: string
}
export const transportSettings = (db: Db): TransportSettings => getSetting(db, 'payroll.svTransport', { product: '', modification: '', test: true, gkv: '', dsrv: '' })
export const saveTransportSettings = (db: Db, s: TransportSettings) => setSetting(db, 'payroll.svTransport', s)
export const addressOf = (s: TransportSettings, server: Server): string => s[server] || servers[server][s.test ? 'test' : 'live']

/** Who holds the certificate: the firm for all clients it sends for, or the client that sends by itself. */
export interface Owner {
  number: string
  clientId: number | null
}
export function ownerOf(db: Db, client: Client): Owner {
  const { sender } = eubpSettings(db, client)
  return sender ? { number: sender, clientId: null } : { number: payrollSettings(client).companyNumber, clientId: client.id }
}

/** With the certificate of the firm come answers for all its clients: that stays with its people. */
export function mustBeStaff(user: Pick<User, 'kind'>, owner: Owner): void {
  if (owner.clientId === null && user.kind !== 'staff') throw new AppError('Antworten für den Absender der Kanzlei holt und liest die Kanzlei ein.', undefined, 403)
}

/** The certificate of the firm speaks for a client only after an administrator has released it, and only for the numbers the client had then. */
interface Release {
  sender: string
  company: string
  payer: string
  /** All of them as JSON. */
  numbers: string | null
  createdAt: string
}
const numbersOf = (db: Db, client: Client) => {
  const all = reportNumbers(client)
  return { sender: eubpSettings(db, client).sender, company: all.companyNumber[0] ?? '', payer: all.payerNumber[0] ?? '', numbers: JSON.stringify(all), more: [all.sites, all.payerBefore, all.account, all.accident].some((n) => n.length > 0) }
}
/** Null when there is none for these numbers. */
export function releaseOf(db: Db, client: Client): Release | null {
  const row = db.one<Release>('SELECT sender, company, payer, numbers, createdAt FROM svReleases WHERE clientId = ?', [client.id])
  const now = numbersOf(db, client)
  return row && row.sender === now.sender && row.company === now.company && row.payer === now.payer && (row.numbers === null ? !now.more : row.numbers === now.numbers) ? row : null
}
export function setRelease(db: Db, client: Client, on: boolean, userId: number): { sender: string; numbers: ReportNumbers } {
  const { more: _, ...numbers } = numbersOf(db, client)
  if (on && !(numbers.sender && (numbers.company || numbers.payer))) throw new AppError('Freigeben geht erst mit der Betriebsnummer der Kanzlei als Absender und der Nummer des Mandanten.')
  db.run('DELETE FROM svReleases WHERE clientId = ?', [client.id])
  if (on) db.insert('svReleases', { clientId: client.id, ...numbers, createdAt: new Date().toISOString(), createdBy: userId })
  return { sender: numbers.sender, numbers: reportNumbers(client) }
}

export interface KeyRow {
  id: number
  clientId: number | null
  number: string
  firm: string
  person: string
  key: string
  request: string
  /** The own certificate and those of the trust centre, base64. */
  certificate: string | null
  validFrom: string | null
  validTo: string | null
  createdAt: string
}
const keysOf = (db: Db, o: Owner): KeyRow[] => db.all<KeyRow>('SELECT * FROM svKeys WHERE number = ? AND clientId IS ? ORDER BY id DESC', [o.number, o.clientId])
/** The newest certificate; an older one ends with it. */
export const certifiedKey = (db: Db, o: Owner): KeyRow | undefined => keysOf(db, o).filter((k) => k.certificate).sort((a, b) => b.validFrom!.localeCompare(a.validFrom!))[0]
export const openRequest = (db: Db, o: Owner): KeyRow | undefined => keysOf(db, o).find((k) => !k.certificate)
export function requestOf(db: Db, o: Owner, id: number): KeyRow {
  const row = keysOf(db, o).find((k) => k.id === id)
  if (!row) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
  return row
}
export const daysLeft = (k: KeyRow): number => diffDays(today(), k.validTo!.slice(0, 10))

function identityOf(db: Db, k: KeyRow): Identity {
  const [certificate, ...path] = (JSON.parse(k.certificate!) as string[]).map((c) => readCertificate(Buffer.from(c, 'base64')))
  return { key: unseal(db, k.key), certificate: certificate!, path }
}
/** null: none, or not valid today. */
export function identity(db: Db, o: Owner): Identity | null {
  const k = certifiedKey(db, o)
  return k && k.validFrom!.slice(0, 10) <= today() && daysLeft(k) >= 0 ? identityOf(db, k) : null
}

/** A new pair of keys for every request (Anlage 16, section 5.9.1); the private one never leaves this computer. */
export async function createRequest(db: Db, a: Applicant, owner: Owner, userId: number): Promise<number> {
  if (!plainName(a.firm) || !plainName(a.person)) throw new AppError('Name und Ansprechpartner dürfen nicht leer sein.')
  const refuse = () => {
    const open = openRequest(db, owner)
    if (open) throw new AppError(`Der Antrag vom ${formatDate(open.createdAt.slice(0, 10))} läuft noch. Bitte erst sein Zertifikat einlesen oder ihn verwerfen.`)
  }
  refuse()
  const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: process.env.NODE_ENV === 'test' ? 2048 : 4096 })
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  return db.tx(() => {
    refuse()
    return db.insert('svKeys', { ...owner, firm: plainName(a.firm), person: plainName(a.person), key: seal(db, key), request: Buffer.from(certificateRequest(a, key)).toString('base64'), createdAt: new Date().toISOString(), createdBy: userId })
  })
}
export const keyOf = (db: Db, k: KeyRow): string => unseal(db, k.key)

const spki = (key: Parameters<typeof createPublicKey>[0]) => createPublicKey(key).export({ type: 'spki', format: 'der' })
/** Takes the answer of the trust centre: the certificate has to fit one of our keys and lead to a PCA certificate. */
export function takeCertificate(db: Db, owner: Owner, bytes: Uint8Array): KeyRow {
  const found = readCertificates(bytes)
  if (!found.length) throw new AppError('Diese Datei enthält kein Zertifikat. Erwartet wird die Antwort des Trust Centers, eine Datei mit der Endung p7c.')
  const pairs = keysOf(db, owner).map((k) => ({ k, own: found.find((c) => !c.authority && Buffer.compare(c.key.export({ type: 'spki', format: 'der' }), spki(keyOf(db, k))) === 0) }))
  const hit = pairs.find((p) => p.own)
  if (!hit?.own) throw new AppError('Dieses Zertifikat gehört zu keinem Schlüssel, der hier erzeugt wurde.')
  if (hit.own.number !== owner.number) throw new AppError(`Dieses Zertifikat ist für die Nummer ${hit.own.number ?? 'ohne Angabe'} ausgestellt, der Absender hat ${owner.number}.`)
  if (hit.own.to.slice(0, 10) < today()) throw new AppError(`Dieses Zertifikat ist am ${formatDate(hit.own.to.slice(0, 10))} abgelaufen.`)
  const path = pathOf(hit.own, authoritiesOf([...found, ...offices(db)], today()), today())
  if (!path) throw new AppError('Der Weg dieses Zertifikats führt zu keiner Zertifizierungsstelle, die das Trust Center der ITSG veröffentlicht hat.')
  db.update('svKeys', hit.k.id, { certificate: JSON.stringify(path.map((c) => Buffer.from(c.der).toString('base64'))), validFrom: hit.own.from, validTo: hit.own.to })
  return hit.k
}

interface OfficeList {
  at: string
  list: string[]
}
const officeList = (db: Db) => getSetting<OfficeList | null>(db, 'payroll.svOffices', null)
const offices = (db: Db): Certificate[] => (officeList(db)?.list ?? []).map((c) => readCertificate(Buffer.from(c, 'base64')))
/** How many receivers the list has, and until when. */
export function officesInfo(db: Db): { at: string; count: number; until: string } | null {
  const stored = officeList(db)
  const own = offices(db).filter((c) => !c.authority)
  return stored && own.length ? { at: stored.at, count: own.length, until: own.map((c) => c.to.slice(0, 10)).sort()[0]! } : null
}
/** Reads "annahme-rsa4096.agv". Only what leads to a PCA certificate is kept, so it does not matter which way the file came. */
export function takeOffices(db: Db, bytes: Uint8Array): number {
  const all = readCertificates(bytes)
  const authorities = authoritiesOf(all, today())
  const valid = all.filter((c) => pathOf(c, authorities, today()))
  const own = valid.filter((c) => !c.authority && c.number)
  if (!own.length) throw new AppError(`In dieser Datei steht kein gültiges Zertifikat einer Annahmestelle. Erwartet wird die Liste „annahme-rsa4096.agv“ des Trust Centers, sie hat weniger als ${mostCertificates} Einträge.`)
  const before = offices(db)
  const older = own.find((c) => before.some((b) => !b.authority && b.number === c.number && b.from > c.from) && !own.some((x) => x.number === c.number && x.from > c.from))
  if (older) throw new AppError(`Diese Liste ist älter als die gespeicherte: Für ${older.number} (${older.name}) gibt es schon ein neueres Zertifikat. Bitte die aktuelle Liste laden.`)
  setSetting(db, 'payroll.svOffices', { at: new Date().toISOString(), list: valid.map((c) => Buffer.from(c.der).toString('base64')) } satisfies OfficeList)
  return own.length
}
export const revoked = (db: Db): Revoked | null => getSetting<Revoked | null>(db, 'payroll.svRevoked', null)
/** Reads the revocation list of the trust centre, "sperrliste-ag-rsa4096.crl". */
export function takeRevoked(db: Db, bytes: Uint8Array): Revoked {
  const list = readRevoked(bytes, authoritiesOf(offices(db), today()))
  if (!list) throw new AppError('Das ist keine Sperrliste des Trust Centers. Bitte zuerst die Liste der Annahmestellen und dann die Datei „sperrliste-ag-rsa4096.crl“ einlesen.')
  if (list.from < (revoked(db)?.from ?? '')) throw new AppError('Diese Sperrliste ist älter als die gespeicherte. Bitte die aktuelle laden.')
  setSetting(db, 'payroll.svRevoked', list)
  return list
}
/** Published without a certificate, as of December 2026. */
const unlisted: string[] = [accidentOffice, jobOffice]
/** Offices the trust centre publishes no certificate for cannot be reached this way. Without a list the two that are known count. */
export function reaches(db: Db): (receiver: string) => boolean {
  const known = new Set(offices(db).flatMap((c) => (c.number && !c.authority ? [c.number] : [])))
  return (receiver) => (known.size ? known.has(receiver) : !unlisted.includes(receiver))
}
export function receiverCertificate(db: Db, number: string): Certificate {
  const found = newestOf(offices(db), number, today())
  if (!found) throw new AppError(`Die Annahmestelle ${number} steht mit keinem gültigen Zertifikat in der Liste des Trust Centers und ist auf diesem Weg nicht zu erreichen.`)
  if (isRevoked(found, revoked(db))) throw new AppError(`Das Zertifikat der Annahmestelle ${number} ist gesperrt. Bitte die aktuelle Liste der Annahmestellen einlesen.`)
  return found
}

/** What is still missing, in the order in which it is done. */
export function missingFor(db: Db, client: Client): string[] {
  const s = transportSettings(db)
  const owner = ownerOf(db, client)
  return [
    !(s.product && s.modification) && 'Zulassung der ITSG mit Produkt- und Modifikationsnummer',
    !identity(db, owner) && `gültiges Zertifikat für den Absender ${owner.number}`,
    owner.clientId === null && !releaseOf(db, client) && 'Freigabe dieses Mandanten durch einen Administrator',
    !officesInfo(db) && 'Liste der Annahmestellen',
  ].filter((m) => typeof m === 'string')
}

/** An encrypted file of an insurer or office, opened and read in the thread for files of strangers: decrypted with the certificate it names, signed by an office of the list, unpacked. */
export async function openAnswer(db: Db, owner: Owner, bytes: Uint8Array): Promise<SealedAnswer> {
  const keys = keysOf(db, owner).filter((k) => k.certificate)
  if (!keys.length) throw new AppError(`Für den Absender ${owner.number} gibt es kein Zertifikat. Die Datei lässt sich nicht entschlüsseln.`)
  return openSealed(bytes, { keys: keys.map((k) => ({ key: unseal(db, k.key), certificate: (JSON.parse(k.certificate!) as string[])[0]! })), offices: officeList(db)?.list ?? [], revoked: revoked(db), roots: [...roots], day: today() })
}
/** Files of the exchange start with their letters, encrypted ones with an ASN.1 sequence. */
export const isEncrypted = (bytes: Uint8Array): boolean => bytes[0] === 0x30 && bytes[1]! >= 0x80
