import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDate, today, year } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'

export const documentKinds = {
  invoice_in: 'Rechnungseingang',
  invoice_out: 'Rechnungsausgang',
  receipt: 'Quittung',
  cash: 'Kasse',
  bank: 'Kontoauszug',
  contract: 'Vertrag',
  payroll: 'Lohn',
  tax: 'Steuer',
  assessment: 'Bescheid',
  report: 'Auswertung',
  letter: 'Schriftverkehr',
  other: 'Sonstiges',
} as const
export type DocumentKind = keyof typeof documentKinds

export interface DocumentRow {
  id: number
  /** null: belongs to the firm itself. */
  clientId: number | null
  sha: string
  name: string
  mime: string
  size: number
  kind: DocumentKind
  folder: string | null
  status: 'new' | 'checked' | 'approval' | 'approved' | 'rejected' | 'booked' | 'filed'
  title: string | null
  number: string | null
  date: string | null
  partnerId: number | null
  partnerName: string | null
  amount: number | null
  currency: string | null
  text: string | null
  data: string
  source: string
  keepUntil: string | null
  createdAt: string
  createdBy: number | null
  deletedAt: string | null
}

/** A checksum comes from a row, and a row may come from a changed export: anything else would be a path to any file. */
export const isSha = (sha: string): boolean => /^[0-9a-f]{64}$/.test(sha)
/** Where the bytes with this SHA-256 lie. The only place that builds this path. */
export function storedPath(db: Db, sha: string): string {
  if (!isSha(sha)) throw new AppError('Die Prüfsumme dieser Datei stimmt nicht. Bitte die Datei neu ablegen oder aus einer Sicherung zurückholen.', undefined, 409)
  return join(db.dir, 'files', sha.slice(0, 2), sha)
}

/** Stores bytes under their SHA-256, so that a file can never change unnoticed. */
export function saveBytes(db: Db, bytes: Uint8Array): string {
  const sha = createHash('sha256').update(bytes).digest('hex')
  const path = storedPath(db, sha)
  if (!existsSync(path)) {
    mkdirSync(join(db.dir, 'files', sha.slice(0, 2)), { recursive: true, mode: 0o700 })
    const temporary = `${path}.${process.pid}.tmp`
    writeFileSync(temporary, bytes, { mode: 0o600 })
    renameSync(temporary, path)
  }
  return sha
}

export function readBytes(db: Db, sha: string): Uint8Array {
  const bytes = readFileSync(storedPath(db, sha))
  if (createHash('sha256').update(bytes).digest('hex') !== sha) throw new AppError('Die Datei im Archiv ist beschädigt. Bitte aus der Sicherung zurückholen.', undefined, 500)
  return new Uint8Array(bytes)
}

export interface NewDocument {
  clientId: number | null
  name: string
  mime: string
  bytes: Uint8Array
  kind?: DocumentKind
  status?: DocumentRow['status']
  folder?: string | null
  title?: string | null
  number?: string | null
  date?: string | null
  partnerId?: number | null
  partnerName?: string | null
  amount?: number | null
  currency?: string | null
  text?: string | null
  data?: unknown
  source?: string
  userId?: number | null
}

/** § 147 AO: vouchers eight years, books and annual accounts ten years, letters six, from the end of the year. */
export function keepUntil(kind: DocumentKind, date: string, longVouchers = false): string {
  const years = kind === 'letter' || kind === 'contract' || kind === 'other' ? 6 : kind === 'report' || kind === 'tax' || kind === 'assessment' || longVouchers ? 10 : 8
  return makeDate(year(date) + years, 12, 31)
}

/** Banks, insurers and investment firms keep vouchers ten years (§ 257 Abs. 4 HGB, Art. 97 § 19a Abs. 3 EGAO). */
export const longVouchers = (db: Db, clientId: number | null): boolean => clientId !== null && clientSetting(getClient(db, clientId), 'retention', { longVouchers: false }).longVouchers

/** Files a document (upload, payslip, sent invoice, tax return). Returns its id. */
export function saveDocument(db: Db, d: NewDocument): number {
  const kind = d.kind ?? 'other'
  // The number of a deleted document stays with its proof.
  const last = db.value<number>('SELECT last FROM documentNumbers') ?? 0
  return db.insert('documents', {
    id: last > (db.value<number>('SELECT MAX(id) FROM documents') ?? 0) ? last + 1 : undefined, clientId: d.clientId, sha: saveBytes(db, d.bytes), name: d.name, mime: d.mime, size: d.bytes.byteLength, kind, folder: d.folder, status: d.status ?? 'new',
    title: d.title, number: d.number, date: d.date, partnerId: d.partnerId, partnerName: d.partnerName, amount: d.amount, currency: d.currency, text: d.text,
    data: JSON.stringify(d.data ?? {}), source: d.source ?? 'upload', keepUntil: keepUntil(kind, d.date ?? today(), longVouchers(db, d.clientId)), createdAt: new Date().toISOString(), createdBy: d.userId,
  })
}

export function getDocument(db: Db, clientId: number | null, id: number): DocumentRow {
  const row = db.one<DocumentRow>('SELECT * FROM documents WHERE id = ? AND clientId IS ? AND deletedAt IS NULL', [id, clientId])
  if (!row) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  return row
}

export const readDocument = (db: Db, doc: Pick<DocumentRow, 'sha'>): Uint8Array => readBytes(db, doc.sha)

/** Takes a document out for good. The caller has checked the retention period. Returns the files nobody else uses: remove them with forgetBytes() as the last step. */
export function eraseDocument(db: Db, id: number): string[] {
  const hold = db.value<string>('SELECT hold FROM documents WHERE id = ?', [id])
  if (hold) throw new AppError(`Auf dem Dokument liegt eine Löschsperre: ${hold}`)
  const shas = db.all<{ sha: string }>('SELECT sha FROM documents WHERE id = $id UNION SELECT sha FROM documentVersions WHERE documentId = $id', { id }).map((r) => r.sha)
  db.remove('documents', id)
  return shas.filter((sha) => !db.value('SELECT 1 FROM documents WHERE sha = $sha UNION ALL SELECT 1 FROM documentVersions WHERE sha = $sha LIMIT 1', { sha }))
}
export function forgetBytes(db: Db, shas: string[]): void {
  for (const sha of shas) if (isSha(sha)) rmSync(storedPath(db, sha), { force: true })
}

/** For routes of any module that hand out a stored file. */
export function requireOpen(c: { db: Db; user: { id: number } }, doc: Pick<DocumentRow, 'id'>): void {
  if (!c.db.value(`SELECT 1 FROM documents d WHERE d.id = ? AND ${openTo(c.user.id)}`, [doc.id])) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
}
/** What people read instead of the name of a document they may not open. */
export const closedName = 'Beschränktes Dokument'
/** Names of files in a place that opens them with requireOpen(), e.g. a message: only a limit to named people closes them there. Everywhere else: namesFor() of the documents. */
export function openNames(c: { db: Db; user: { id: number } }): <T extends string | null>(id: number | null, name: T) => T | string {
  const sql = `SELECT 1 FROM documents d WHERE d.id = ? AND ${openTo(c.user.id)}`
  return (id, name) => (id === null || name === null || c.db.value(sql, [id]) ? name : closedName)
}
/** Limited papers never go into a package for others; whoever may see them hands them over. */
export const limitedNote = (count: number): string => `${count === 1 ? 'Ein Dokument ist' : `${count} Dokumente sind`} auf einzelne Personen beschränkt und ${count === 1 ? 'fehlt' : 'fehlen'} hier. Wer sie sehen darf, gibt sie einzeln heraus.`

/** SQL for lists of `documents`: a document limited to named people or groups exists for nobody else, whatever other rights they have. */
export const openTo = (userId: number, alias = 'd'): string =>
  `(${alias}.limited = 0 OR EXISTS (SELECT 1 FROM documentAccess da WHERE da.documentId = ${alias}.id AND ((da.kind = 'user' AND da.refId = ${Number(userId)}) OR (da.kind = 'group' AND da.refId IN (SELECT groupId FROM documentGroupMembers WHERE userId = ${Number(userId)})))))`
