import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { checkSvFile } from '../../../core/payroll/svRecords.ts'
import { below, readXml, textBelow, type XmlRead } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import { readStored, zFileContent } from './stored.ts'
import type { FileProcedure } from './svFiles.ts'

/** What a record is about, in terms that survive a move to another installation. */
export interface About {
  what: 'notice' | 'number' | 'statement' | 'claim' | 'request' | 'pension' | 'account' | 'sickNote' | 'shortTime' | 'accident' | 'firm'
  /** Personnel number. */
  number?: number
  /** Key of the notice, kind of the certificate or the refund, insurer. */
  key?: string
  month?: string
  start?: string
  /** When the notice or the request was entered: tells two about the same apart. */
  createdAt?: string
  /** Id of the record this one withdraws or changes. */
  of?: string
  cancels?: boolean
}
export interface SentRecord {
  id: string
  who: string
  title: string
  about: About | null
  fileId: number
  receiver: string
  /** Moment the file was written, German time. */
  sentAt: string
}
type Stored = { id: number; receiver: string; content: string; createdAt: string }

/** Records of the files written so far, oldest first. */
export function sentRecords(db: Db, clientId: number, procedure: FileProcedure | null = null, since = ''): SentRecord[] {
  return db
    .all<Stored>(`SELECT id, receiver, content, createdAt FROM payFiles WHERE clientId = ? AND createdAt >= ? ${procedure ? 'AND procedure = ?' : ''} ORDER BY id`, [clientId, since, ...(procedure ? [procedure] : [])])
    .flatMap((f) => (readStored(zFileContent, f.content) ?? []).map((r) => ({ id: r.id, who: r.who, title: r.title, about: r.about ?? null, fileId: f.id, receiver: f.receiver, sentAt: f.createdAt })))
}
const textOf = (db: Db, fileId: number) => db.value<string>('SELECT text FROM payFiles WHERE id = ?', [fileId]) ?? ''

/** A record as it went out, read back from its file. */
export const sentValues = (db: Db, r: SentRecord): FieldValues | null => checkSvFile(textOf(db, r.fileId), r.sentAt.slice(0, 10)).records.find((x) => [x.values['ds-id'], x.values['datensatz-id']].includes(r.id))?.values ?? null
export const sentElement = (db: Db, r: SentRecord, name: string): XmlRead | null => {
  const root = readXml(textOf(db, r.fileId))
  return (root && below(root, name).find((e) => textBelow(e, 'Datensatz_ID') === r.id)) ?? null
}
