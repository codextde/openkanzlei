import type { z } from 'zod'
import { localDay } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { checkSvFile } from '../../../core/payroll/svRecords.ts'
import type { AuditProcedure } from '../../../core/payroll/transport/procedures.ts'
import { below, readXml, textBelow, type XmlRead } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import { readRows } from '../../rows.ts'
import { readStored, zAbout, zFileContent } from './stored.ts'
import type { FileProcedure } from './svFiles.ts'

/** What a record is about, in terms that survive a move to another installation. */
export interface About {
  what: 'notice' | 'number' | 'statement' | 'claim' | 'request' | 'pension' | 'account' | 'sickNote' | 'shortTime' | 'accident' | 'firm' | 'employerAccount' | 'audit' | 'clearance' | 'children' | 'scheme' | 'fund' | 'payData'
  /** Personnel number. */
  number?: number
  /** Key of the notice, kind of the certificate or the refund, insurer; of a file for the audit its place in the shipment; whether a subscription for the number of children begins or ends; for a professional scheme the notice or what a month said, for the building fund what a record said. */
  key?: string
  month?: string
  start?: string
  /** When the notice or the request was entered: tells two about the same apart. */
  createdAt?: string
  /** Id of the record this one withdraws or changes. */
  of?: string
  cancels?: boolean
}
/** Files for the audit of the pension insurance; they hold no records of single notices. */
export const auditFiles = {
  auditWages: { mark: 'AGBPL', title: 'Betriebsprüfung, Lohn (euBP)' },
  auditBooks: { mark: 'AGBPF', title: 'Betriebsprüfung, Buchführung (euBP)' },
} as const satisfies Record<AuditProcedure, object>
export const isAudit = (procedure: string): procedure is AuditProcedure => procedure in auditFiles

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
/** Broken text is no answer: the file would vanish from the list of what was sent, and go out a second time. */
const whole = <T>(shape: z.ZodType<T>, text: string): T | null => (JSON.parse(text), readStored(shape, text))
type Written = { id: number; receiver: string; content: string; createdAt: string }

/** Records of every file written, sent or not, oldest first: an answer names one of them. */
export const writtenRecords = (db: Db, clientId: number, procedure: FileProcedure | null = null): SentRecord[] =>
  readRows('Datei an die Sozialversicherung', db.all<Written>(`SELECT id, receiver, content, createdAt FROM payFiles WHERE clientId = $clientId AND ($procedure IS NULL OR procedure = $procedure) ORDER BY id`, { clientId, procedure }),
    (f) => (whole(zFileContent, f.content) ?? []).map((r) => ({ id: r.id, who: r.who, title: r.title, about: r.about ?? null, fileId: f.id, receiver: f.receiver, sentAt: f.createdAt }))).flat()

/** Copies of what went out as real data and was not turned away. */
const out = "FROM svSent r JOIN svSendings s ON s.id = r.sendingId JOIN payFiles f ON f.id = s.fileId WHERE r.clientId = $clientId AND s.test = 0 AND s.state <> 'refused'"
/** Records that are on their way or arrived, oldest first. */
export const sentRecords = (db: Db, clientId: number, procedure: FileProcedure | null, since = ''): SentRecord[] =>
  readRows('Gesendeter Datensatz', db.all<Omit<SentRecord, 'about'> & { about: string | null }>(`SELECT r.record AS id, r.who, r.title, r.about, s.fileId, f.receiver, s.createdAt AS sentAt ${out} AND r.freedAt IS NULL AND ($procedure IS NULL OR f.procedure = $procedure) AND s.createdAt >= $since ORDER BY r.id`, { clientId, procedure, since }),
    (r) => ({ ...r, about: r.about === null ? null : whole(zAbout, r.about) }))
/** Applications a communication server has taken, by personnel number and moment of entry, with the moment they were sent. */
export const receipts = (db: Db, clientId: number): Map<string, string> =>
  new Map(db.all<{ key: string; at: string }>(`SELECT json_extract(r.about, '$.number') || '|' || json_extract(r.about, '$.createdAt') AS key, s.createdAt AS at ${out} AND s.state = 'accepted' AND s.trackingId IS NOT NULL AND r.freedAt IS NULL AND json_extract(r.about, '$.what') = 'request' ORDER BY r.id`, { clientId }).map((r) => [r.key, r.at]))
/** Ids that are out, and ids that may go out again: those need a new one, the old one is taken. */
export function takenIds(db: Db, clientId: number): { out: Set<string>; freed: Set<string> } {
  const rows = db.all<{ record: string; freedAt: string | null }>(`SELECT r.record, r.freedAt ${out}`, { clientId })
  const ids = (free: boolean) => new Set(rows.filter((r) => (r.freedAt !== null) === free).map((r) => r.record))
  return { out: ids(false), freed: ids(true) }
}

const textOf = (db: Db, fileId: number) => db.value<string>('SELECT text FROM payFiles WHERE id = ?', [fileId]) ?? ''

/** A record as it went out, read back from its file. */
export const sentValues = (db: Db, r: SentRecord): FieldValues | null => checkSvFile(textOf(db, r.fileId), localDay(r.sentAt)).records.find((x) => [x.values['ds-id'], x.values['datensatz-id']].includes(r.id))?.values ?? null
/** The amount of every refund claim, by its id; every file is read once. */
export const claimedAmounts = (db: Db, list: SentRecord[]): Map<string, Cents> =>
  new Map([...Map.groupBy(list, (r) => r.fileId)].flatMap(([id, rows]) => checkSvFile(textOf(db, id), localDay(rows[0]!.sentAt)).records.flatMap(({ values: v }): [string, Cents][] => {
    const [block] = [v.DBAU, v.DBBT, v.DBZU].flatMap((b) => (Array.isArray(b) ? (b as FieldValues[]) : []))
    return block ? [[String(v['ds-id']), Number(block['eb-u'] ?? block.zumug)]] : []
  })))
export const sentElement = (db: Db, r: SentRecord, name?: string): XmlRead | null => {
  const root = readXml(textOf(db, r.fileId))
  const list = root ? (name ? below(root, name) : below(root, 'Sendungs_Body').flatMap((b) => b.children)) : []
  return list.find((e) => (textBelow(e, 'Datensatz_ID') ?? textBelow(e, 'Datensatz_Id') ?? textBelow(e, 'MessageId')) === r.id) ?? null
}
/** All of one kind by their id; every file is read once. */
export const sentElements = (db: Db, list: SentRecord[], name: string): Map<string, XmlRead> =>
  new Map([...new Set(list.map((r) => r.fileId))].flatMap((id) => {
    const root = readXml(textOf(db, id))
    return (root ? below(root, name) : []).map((e): [string, XmlRead] => [textBelow(e, 'MessageId') ?? '', e])
  }))
