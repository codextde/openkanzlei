import { z } from 'zod'
import { version as program } from '../../../../package.json'
import { today } from '../../../core/dates.ts'
import { filingFaults, filingLimits, filingName } from '../../../core/legal/filing.ts'
import { personOf } from '../../../core/legal/forms/fields.ts'
import type { MatterArea } from '../../../core/legal/labels.ts'
import { courtAreas, courtOf, courts, documentKinds, filingRecord, recordName, type RecordParty, type RolePair, rolePairs, standardOn } from '../../../core/legal/xjustiz.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Ctx, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { checkPdf } from '../documents/read/extract.ts'
import { type DocumentRow, readDocument, requireOpen } from '../files/service.ts'
import { renderLetter } from '../practice/letters.ts'
import { zipOf } from '../reports/package.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf, routeMatter } from './base.ts'
import { extensionOf, linked } from './files.ts'
import { addNote, partiesOf, type PartyRow } from './matters.ts'
import { readable } from './papers.ts'

const pairs = Object.keys(rolePairs) as [RolePair, ...RolePair[]]
const zCode = z.string().regex(/^[A-Z0-9]{1,12}$/)
/** What the record says beyond the matter; without it the beA writes its own small one. */
const zRecord = z.object({
  court: zCode, reference: z.enum(['number', 'new', 'unknown']), area: zCode, roles: z.enum(pairs), answering: z.boolean(), urgent: z.boolean(), title: z.string().trim().min(2, 'Bezeichnung des Verfahrens fehlt').max(300),
  /** Kinds of the brief and of each document. */
  kinds: z.array(zCode).min(1).max(filingLimits.files), personIds: z.array(zId).max(100), clientIsPerson: z.boolean(),
})
export interface StoredRecord extends z.output<typeof zRecord> {
  id: string
  ids: string[]
}
interface MessageRow {
  id: number
  matterId: number
  recipient: string
  safeId: string | null
  reference: string | null
  subject: string
  body: string
  documents: string
  record: string | null
  sentAt: string | null
  createdAt: string
  createdBy: number | null
}
const missing = (id: number): never => {
  throw new AppError(`Dokument ${id} liegt nicht mehr in der Akte.`)
}

const areaOf: Partial<Record<MatterArea, string>> = { labour: '053', tax: '054', admin: '056', family: '010', criminal: '037', insolvency: '018' }
const areaOfCourt: [RegExp, string][] = [[/arbeitsgericht/i, '053'], [/finanzgericht|finanzhof/i, '054'], [/sozialgericht/i, '055'], [/verwaltungsgericht/i, '056'], [/mahngericht|mahnabteilung/i, '023']]
const rolesOf: Partial<Record<MatterArea, RolePair>> = { criminal: 'criminal', family: 'application', insolvency: 'application' }
const isPerson = (name: string) => personOf({ name }).kind !== 'company'
const clientIsPerson = (c: Pick<Client, 'name' | 'legalForm'>) => ['privat', 'einzelunternehmen', 'freiberufler'].includes(c.legalForm) && isPerson(c.name)
const counted = ['coClient', 'opponent', 'other']
const names = (list: { name: string }[]) => (list.length > 2 ? `${list[0]!.name} u. a.` : list.map((p) => p.name).join(' und '))

const partyOf = (p: { name: string; street?: string | null; zip?: string | null; city?: string | null; ref?: string | null }, person: boolean): RecordParty => {
  const { name, firstName, street, houseNumber, zip, city } = personOf(p)
  return { company: !person, name: person ? name : p.name, firstName: person ? firstName : '', street, houseNumber, zip, city, ref: p.ref ?? undefined }
}
function recordOf(db: Db, matter: MatterRow, row: MessageRow, record: StoredRecord, files: { name: string; title: string; date: string }[]): string {
  const parties = partiesOf(db, matter.id)
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const of = (role: string) => parties.filter((p) => p.role === role)
  const side = (list: PartyRow[]) => list.map((p) => partyOf(p, record.personIds.includes(p.id)))
  return filingRecord({
    version: standardOn((row.sentAt ?? new Date().toISOString()).slice(0, 10)), id: record.id, at: row.sentAt ?? new Date().toISOString(), sender: own.name, ownRef: matter.number,
    court: record.court, reference: record.reference === 'number' ? { number: row.reference! } : record.reference, area: record.area, title: record.title, subject: matter.title, urgent: record.urgent, roles: record.roles, answering: record.answering,
    lawyer: { ...partyOf(own, false), person: db.value<string>('SELECT name FROM users WHERE id = ?', [row.createdBy]) ?? '' },
    clients: [partyOf(getClient(db, matter.clientId), record.clientIsPerson), ...side(of('coClient'))], opponents: side(of('opponent')), opponentLawyers: of('opponentLawyer').map((p) => partyOf(p, false)), others: side(of('other')),
    documents: files.map((f, n) => ({ id: record.ids[n]!, file: f.name, title: f.title, kind: record.kinds[n]!, date: f.date })), program: { name: 'OpenKanzlei', version: program },
  })
}

/** The message as files the way the courts want them: PDF, numbered, clean names, and the record that lists them all. */
async function messageZip(c: RouteCtx): Promise<Response> {
  const matter = routeMatter(c)
  const row = c.db.one<MessageRow>('SELECT * FROM legalMessages WHERE id = ? AND matterId = ?', [Number(c.params.message), matter.id])
  if (!row) throw new AppError('Diese Nachricht gibt es nicht.', undefined, 404)
  const documents = (readRow('Nachricht an das Gericht', row, (r) => JSON.parse(r.documents) as number[])).map((id) => linked(c.db, matter.id, id) ?? missing(id))
  for (const d of documents) requireOpen(c, d)
  const date = row.sentAt?.slice(0, 10) ?? today()
  const main = await renderLetter(c.db, { to: { name: row.recipient }, date, subject: [row.subject, row.reference && `Aktenzeichen ${row.reference}`].filter(Boolean).join(', '), facts: [['Unser Zeichen', matter.number]], body: `${row.body}\n\n${c.db.value<string>('SELECT name FROM users WHERE id = ?', [row.createdBy]) ?? c.user.name}` })
  const titleOf = (d: DocumentRow) => d.title ?? d.name.replace(/\.\w+$/, '')
  const files = [
    { name: filingName(1, `${row.subject}_${matter.number}`, 'pdf'), title: row.subject, date, bytes: main },
    ...documents.map((d, n) => ({ name: filingName(n + 2, `Anlage_${n + 1}_${titleOf(d)}`, extensionOf(d.name)), title: `Anlage ${n + 1}: ${titleOf(d)}`, date: d.date ?? date, bytes: readDocument(c.db, d) })),
  ]
  if (files.reduce((n, f) => n + f.bytes.length, 0) > filingLimits.bytes) throw new AppError('Die Nachricht ist größer als 200 MB. Bitte auf mehrere Nachrichten verteilen.')
  const record = row.record ? [{ name: recordName, bytes: new TextEncoder().encode(recordOf(c.db, matter, row, JSON.parse(row.record) as StoredRecord, files)) }] : []
  return fileResponse(zipOf([...record, ...files]), `beA ${matter.number.replace(/\W+/g, '-')} ${row.id}.zip`, 'application/zip')
}

/** Faults of the PDFs among these papers. A file is looked at in the thread for strangers' files. */
async function faultsOf(c: Ctx, matter: MatterRow, ids: number[]) {
  const found: { id: number; name: string; stop: boolean; text: string }[] = []
  for (const id of ids) {
    const doc = linked(c.db, matter.id, id)
    if (!doc) throw new AppError('Eine Anlage liegt nicht in dieser Akte.', 'documents')
    requireOpen(c, doc)
    if (!['application/pdf', 'image/tiff'].includes(doc.mime)) found.push({ id, name: doc.name, stop: true, text: 'Gerichte nehmen nur PDF an, für Bilder zusätzlich TIFF (§ 2 ERVV). Bitte vorher umwandeln.' })
    else if (doc.mime === 'application/pdf') found.push(...filingFaults(await readable(doc.name, checkPdf(readDocument(c.db, doc)))).map((f) => ({ id, name: doc.name, ...f })))
  }
  return found
}

export const messageApi = {
  /** Every court of the official list. */
  courts: desk('read', {}, () => Object.entries(courts).map(([code, name]) => ({ code, name }))),
  /** What the program would put into the record of this matter. */
  messageDraft: desk('read', { matterId: zId }, (c, i) => {
    const matter = matterOf(c, i.matterId, 'read')
    const client = getClient(c.db, matter.clientId)
    const parties = partiesOf(c.db, matter.id).filter((p) => counted.includes(p.role))
    const sides = [[client, ...parties.filter((p) => p.role === 'coClient')], parties.filter((p) => p.role === 'opponent')]
    const answering = matter.side === 'defendant'
    return {
      court: courtOf(matter.court), reference: matter.courtRef ? 'number' as const : 'new' as const, area: areaOfCourt.find(([pattern]) => pattern.test(matter.court ?? ''))?.[1] ?? areaOf[matter.area] ?? '047', roles: rolesOf[matter.area] ?? 'claim' as const, answering,
      title: (answering ? sides.toReversed() : sides).map(names).filter(Boolean).join(' ./. '), parties: [{ id: 0, name: client.name, person: clientIsPerson(client) }, ...parties.map((p) => ({ id: p.id, name: p.name, person: isPerson(p.name) }))],
      areas: Object.entries(courtAreas).map(([value, label]) => ({ value, label })), kinds: Object.entries(documentKinds).map(([value, label]) => ({ value, label })),
    }
  }),
  checkPapers: desk('read', { matterId: zId, ids: z.array(zId).max(50) }, (c, i) => faultsOf(c, matterOf(c, i.matterId, 'read'), i.ids)),

  saveMessage: desk('write', { matterId: zId, recipient: z.string().trim().min(2, 'Empfänger fehlt').max(200), safeId: z.string().trim().max(120).nullable(), reference: z.string().trim().max(80).nullable(), subject: z.string().trim().min(2, 'Betreff fehlt').max(160), body: z.string().trim().min(10, 'Text fehlt').max(100_000), documents: z.array(zId).max(filingLimits.files - 2), record: zRecord.nullable().default(null) }, async (c, { record, ...i }) => {
    const matter = openMatter(c, i.matterId)
    const [fault] = (await faultsOf(c, matter, i.documents)).filter((f) => f.stop)
    if (fault) throw new AppError(`${fault.name}: ${fault.text}`, 'documents')
    if (c.db.value<number>('SELECT COALESCE(SUM(size), 0) FROM documents WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(i.documents)])! > filingLimits.bytes) throw new AppError('Die Anlagen sind zusammen größer als 200 MB. Bitte auf mehrere Nachrichten verteilen.', 'documents')
    if (record) {
      if (!courts[record.court]) throw new AppError('Dieses Gericht steht nicht im Verzeichnis der Justiz.', 'recipient')
      if (!courtAreas[record.area]) throw new AppError('Bitte ein Sachgebiet wählen.')
      if (record.reference === 'number' && !i.reference) throw new AppError('Das Aktenzeichen fehlt.', 'reference')
      if (record.kinds.length !== i.documents.length + 1 || record.kinds.some((k) => !documentKinds[k])) throw new AppError('Jedes Dokument braucht eine Art.', 'documents')
    }
    const stored: StoredRecord | null = record && { ...record, id: crypto.randomUUID(), ids: record.kinds.map(() => crypto.randomUUID()) }
    const id = c.db.insert('legalMessages', { ...i, documents: JSON.stringify(i.documents), record: stored && JSON.stringify(stored), createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('create', 'legalMessage', id, { matterId: matter.id, subject: i.subject })
    return { id }
  }),
  markSent: desk('write', { id: zId }, (c, i) => {
    const row = partOf<MessageRow>(c, 'legalMessages', i.id, 'Diese Nachricht')
    if (row.sentAt) return true
    c.db.tx(() => {
      c.db.update('legalMessages', row.id, { sentAt: new Date().toISOString() })
      addNote(c.db, row.matterId, 'sent', `Über beA gesendet an ${row.recipient}: ${row.subject}`, c.user.id)
    })
    c.audit('sent', 'legalMessage', row.id)
    return true
  }),
  removeMessage: desk('write', { id: zId }, (c, i) => {
    const row = partOf<MessageRow>(c, 'legalMessages', i.id, 'Diese Nachricht')
    if (row.sentAt) throw new AppError('Diese Nachricht ist als gesendet vermerkt und bleibt in der Akte.')
    c.db.remove('legalMessages', row.id)
    return true
  }),
}
export const messageRoutes = { 'GET /legal/matters/:id/messages/:message/zip': messageZip }
