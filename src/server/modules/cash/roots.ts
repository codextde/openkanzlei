import { createHash } from 'node:crypto'
import type { TseArchive } from '../../../core/cash/tse/archive.ts'
import { type Certificate, readCertificates } from '../../../core/cash/tse/certificate.ts'
import { publishedRoots, type Root } from '../../../core/cash/tse/trust.ts'
import { type Db, json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { getFile } from './archive.ts'

const ownRoots = (db: Db) => db.all<{ id: number; operator: string; page: string; fingerprint: string; certificate: string }>('SELECT * FROM tseRoots ORDER BY operator, id')
export const rootsOf = (db: Db): Root[] => [...publishedRoots, ...ownRoots(db).map((r) => ({ operator: r.operator, page: r.page, own: true, certificate: readCertificates(Buffer.from(r.certificate, 'base64'))[0]! }))]
/** For the list in the program: where each comes from and how long it runs. */
export const listRoots = (db: Db) => {
  const own = new Map(ownRoots(db).map((r) => [r.fingerprint, r.id]))
  return rootsOf(db).map(({ certificate: c, operator, page }) => ({ id: own.get(c.fingerprint) ?? null, name: c.subject, operator, page, fingerprint: c.fingerprint, until: c.to.slice(0, 10) }))
}

/** The certificate at the top of an archive, when it signed itself. */
function topOf(db: Db, clientId: number, fileId: number): Certificate | null {
  const chain = json<TseArchive | null>(getFile(db, clientId, fileId).device, null)?.chain
  return chain?.complete && chain.last ? readCertificates(Buffer.from(chain.last, 'base64'))[0]! : null
}

/** Trusts a root after somebody compared it with the page of its operator: the fingerprint typed from there must be that of the certificate. */
export function saveRoot(db: Db, i: { operator: string; page: string; printed: string; file: Uint8Array | null; from: { clientId: number; fileId: number } | null }, userId: number | null): number {
  let certificate = i.from && topOf(db, i.from.clientId, i.from.fileId)
  if (i.file) {
    try {
      certificate = readCertificates(i.file)[0] ?? null
    } catch {
      certificate = null
    }
    if (!certificate) throw new AppError('Diese Datei ist kein lesbares Zertifikat.', 'file')
  }
  if (!certificate) throw new AppError('Bitte das Wurzelzertifikat von der Seite des Betreibers auswählen.', 'file')
  const printed = i.printed.toLowerCase().replace(/[^0-9a-f]/g, '')
  if (printed.length !== 64 && printed.length !== 40) throw new AppError('Ein Fingerabdruck hat 64 Zeichen (SHA-256) oder 40 (SHA-1).', 'printed')
  if (createHash(printed.length === 64 ? 'sha256' : 'sha1').update(certificate.der).digest('hex') !== printed) throw new AppError('Der Fingerabdruck passt nicht zu diesem Zertifikat. Bitte dem Export nicht trauen, bevor das geklärt ist.', 'printed')
  if (!certificate.authority) throw new AppError('Das ist kein Zertifikat einer Zertifizierungsstelle.', 'file')
  if (publishedRoots.some((r) => r.certificate.fingerprint === certificate.fingerprint) || db.value('SELECT 1 FROM tseRoots WHERE fingerprint = ?', [certificate.fingerprint])) throw new AppError('Dieses Zertifikat ist schon hinterlegt.')
  return db.insert('tseRoots', { operator: i.operator, page: i.page, fingerprint: certificate.fingerprint, certificate: Buffer.from(certificate.der).toString('base64'), createdAt: new Date().toISOString(), createdBy: userId })
}
