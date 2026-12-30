import { z } from 'zod'
import { addDays, today } from '../../../core/dates.ts'
import { filingLimits, filingName } from '../../../core/legal/filing.ts'
import { letterDrafts, type LetterFacts } from '../../../core/legal/letters.ts'
import { claimStatement } from '../../../core/legal/claim.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, fileResponse, type RouteCtx, zDate, zId } from '../../module.ts'
import { type DocumentRow, openTo, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { clientAddress, renderLetter } from '../practice/letters.ts'
import { mustBeStaff } from '../practice/rights.ts'
import { addTask } from '../practice/tasks.ts'
import { addTime, ensureActivities } from '../practice/times.ts'
import { zipOf } from '../reports/package.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf, routeMatter } from './base.ts'
import { claimEntries } from './claimData.ts'
import { finishDictation } from './dictation.ts'
import { type FeeRow, feesOf, sourceOf } from './feeData.ts'
import { inputTaxOf } from './inputTax.ts'
import { addNote, type PartyRow, partiesOf } from './matters.ts'

const mimes: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', tif: 'image/tiff', tiff: 'image/tiff', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text', eml: 'message/rfc822', txt: 'text/plain', csv: 'text/csv',
}
const extensionOf = (name: string) => /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

/** Filed at the client, only for staff with the office right, and linked to the matter. */
export function fileInto(db: Db, matter: MatterRow, f: { name: string; bytes: Uint8Array; title?: string; userId: number | null }): number {
  const extension = extensionOf(f.name)
  const mime = mimes[extension]
  if (!mime) throw new AppError(`${f.name}: Dieses Format nimmt die Akte nicht an. Möglich sind PDF, Bilder, Word, Excel, E-Mail und Text.`)
  const id = saveDocument(db, { clientId: matter.clientId, name: f.name, mime, bytes: f.bytes, kind: 'letter', status: 'filed', folder: `Akte ${matter.number}`, title: f.title ?? f.name.replace(/\.\w+$/, ''), date: today(), data: { confidential: true, matterId: matter.id }, source: 'legal', userId: f.userId })
  link(db, matter.id, id)
  return id
}
const link = (db: Db, matterId: number, documentId: number) => void db.run('INSERT OR IGNORE INTO legalDocuments (matterId, documentId, addedAt) VALUES (?, ?, ?)', [matterId, documentId, new Date().toISOString()])
const linked = (db: Db, matterId: number, documentId: number) => db.one<DocumentRow>('SELECT d.* FROM legalDocuments l JOIN documents d ON d.id = l.documentId WHERE l.matterId = ? AND l.documentId = ? AND d.deletedAt IS NULL', [matterId, documentId])

/** What the letters need to know; amounts come from the last calculation in the file. */
export function factsOf(db: Db, matter: MatterRow): LetterFacts {
  const parties = partiesOf(db, matter.id)
  const fee = db.one<FeeRow>("SELECT * FROM legalFees WHERE matterId = ? AND kind <> 'risk' ORDER BY id DESC LIMIT 1", [matter.id])
  const claim = db.one<{ id: number; creditOrder: 'law' | 'loan' }>("SELECT id, creditOrder FROM legalClaims WHERE matterId = ? AND status = 'open' ORDER BY id DESC LIMIT 1", [matter.id])
  const client = getClient(db, matter.clientId)
  const { deducts } = inputTaxOf(db, client, matter)
  return {
    matter: matter.number, title: matter.title, client: client.name, deducts, opponent: parties.filter((p) => p.role === 'opponent').map((p) => p.name).join(', '), court: matter.court, courtRef: matter.courtRef, value: matter.value, insurerNumber: matter.insurerNumber,
    fees: fee ? feesOf(sourceOf(fee)!)[deducts ? 'net' : 'total'] : null, claim: claim ? claimStatement(claimEntries(db, claim.id), today(), claim.creditOrder).total : null, due: addDays(today(), 14),
  }
}
export function addressOf(db: Db, matter: MatterRow, to: string, partyId?: number) {
  if (to === 'client') return clientAddress(getClient(db, matter.clientId))
  const parties = partiesOf(db, matter.id)
  const party: PartyRow | undefined = partyId ? parties.find((p) => p.id === partyId) : parties.find((p) => p.role === to)
  if (party) return { name: party.name, contact: party.represented, street: party.street, zip: party.zip, city: party.city }
  if (to === 'insurer' && matter.insurer) return { name: matter.insurer }
  if (to === 'court' && matter.court) return { name: matter.court }
  throw new AppError(to === 'insurer' ? 'In der Akte steht noch keine Rechtsschutzversicherung.' : 'Dieser Empfänger steht nicht in der Akte.', 'to')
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
  sentAt: string | null
  createdAt: string
  createdBy: number | null
}
/** The message as files the way the courts want them: PDF, numbered, clean names. */
async function messageZip(c: RouteCtx): Promise<Response> {
  const matter = routeMatter(c)
  const row = c.db.one<MessageRow>('SELECT * FROM legalMessages WHERE id = ? AND matterId = ?', [Number(c.params.message), matter.id])
  if (!row) throw new AppError('Diese Nachricht gibt es nicht.', undefined, 404)
  const documents = (JSON.parse(row.documents) as number[]).map((id) => linked(c.db, matter.id, id) ?? missing(id))
  for (const d of documents) requireOpen(c, d)
  const main = await renderLetter(c.db, { to: { name: row.recipient }, subject: [row.subject, row.reference && `Aktenzeichen ${row.reference}`].filter(Boolean).join(', '), facts: [['Unser Zeichen', matter.number]], body: `${row.body}\n\n${c.db.value<string>('SELECT name FROM users WHERE id = ?', [row.createdBy]) ?? c.user.name}` })
  const files = [{ name: filingName(1, `${row.subject}_${matter.number}`, 'pdf'), bytes: main }, ...documents.map((d, n) => ({ name: filingName(n + 2, `Anlage_${n + 1}_${d.title ?? d.name.replace(/\.\w+$/, '')}`, extensionOf(d.name)), bytes: readDocument(c.db, d) }))]
  if (files.reduce((n, f) => n + f.bytes.length, 0) > filingLimits.bytes) throw new AppError('Die Nachricht ist größer als 200 MB. Bitte auf mehrere Nachrichten verteilen.')
  return fileResponse(zipOf(files), `beA ${matter.number.replace(/\W+/g, '-')} ${row.id}.zip`, 'application/zip')
}
const missing = (id: number): never => {
  throw new AppError(`Dokument ${id} liegt nicht mehr in der Akte.`)
}

export const fileApi = {
  /** Papers of the client that are not in the file yet. */
  clientPapers: desk('read', { matterId: zId, search: z.string().trim().max(100).default('') }, (c, i) => {
    const matter = matterOf(c, i.matterId, 'read')
    if (!c.can('belege:read', matter.clientId)) throw new AppError('Für die Belege dieses Mandanten fehlt das Recht.', undefined, 403)
    return c.db.all<{ id: number; name: string; title: string | null; date: string | null; kind: string }>(
      `SELECT id, name, title, date, kind FROM documents d WHERE clientId = $clientId AND deletedAt IS NULL AND kind NOT IN ('payroll') AND ${openTo(c.user.id)} AND id NOT IN (SELECT documentId FROM legalDocuments WHERE matterId = $matterId)
       AND (name LIKE $like OR title LIKE $like OR number LIKE $like OR partnerName LIKE $like) ORDER BY id DESC LIMIT 100`, { clientId: matter.clientId, matterId: matter.id, like: `%${i.search}%` })
  }),
  linkDocuments: desk('write', { matterId: zId, ids: z.array(zId).min(1).max(100) }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    if (!c.can('belege:read', matter.clientId)) throw new AppError('Für die Belege dieses Mandanten fehlt das Recht.', undefined, 403)
    for (const id of i.ids) {
      if (!c.db.value(`SELECT id FROM documents d WHERE id = ? AND clientId = ? AND deletedAt IS NULL AND kind <> 'payroll' AND ${openTo(c.user.id)}`, [id, matter.clientId])) throw new AppError('Dieses Dokument gehört nicht zum Mandanten der Akte.')
      link(c.db, matter.id, id)
    }
    c.audit('linkDocuments', 'legalMatter', matter.id, { ids: i.ids })
    return true
  }),
  /** Out of the file; the document itself stays with the client. */
  unlinkDocument: desk('write', { matterId: zId, id: zId }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    c.db.run('DELETE FROM legalDocuments WHERE matterId = ? AND documentId = ?', [matter.id, i.id])
    c.audit('unlinkDocument', 'legalMatter', matter.id, { id: i.id })
    return true
  }),
  addTime: desk('write', { matterId: zId, date: zDate, minutes: z.number().int().min(1, 'Dauer fehlt').max(1440), text: z.string().trim().min(2, 'Tätigkeit fehlt').max(500), billable: z.boolean() }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    return c.db.tx(() => {
      ensureActivities(c.db)
      const id = addTime(c.db, c.user.id, { date: i.date, minutes: i.minutes, clientId: matter.clientId, activity: 'BER', text: `${matter.number}: ${i.text}`, billable: i.billable })
      c.db.insert('legalTimes', { timeId: id, matterId: matter.id })
      return { id }
    })
  }),
  addTask: desk('write', { matterId: zId, title: z.string().trim().min(2, 'Bitte benennen').max(160), due: zDate.nullable(), userId: zId.nullable() }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    mustBeStaff(c, i.userId)
    return { id: addTask(c.db, { clientId: matter.clientId, title: `${i.title} (${matter.number})`, due: i.due, userId: i.userId, link: `/akten/${matter.id}`, ref: `legal:${matter.id}:${crypto.randomUUID()}`, createdBy: c.user.id }) }
  }),

  letterDraft: desk('read', { matterId: zId, kind: z.string() }, (c, i) => {
    const draft = letterDrafts[i.kind]
    if (!draft) throw new AppError('Diese Vorlage gibt es nicht.')
    const facts = factsOf(c.db, matterOf(c, i.matterId, 'read'))
    return { to: draft.to, subject: draft.subject(facts), body: draft.body(facts) }
  }),
  /** Letter on the firm's paper, filed as PDF. */
  writeLetter: desk('write', { matterId: zId, to: z.enum(['client', 'opponent', 'opponentLawyer', 'insurer', 'court']), partyId: zId.optional(), subject: z.string().trim().min(2, 'Betreff fehlt').max(200), body: z.string().trim().min(10, 'Text fehlt').max(12_000), dictationId: zId.optional() }, async (c, i) => {
    const matter = openMatter(c, i.matterId)
    const to = addressOf(c.db, matter, i.to, i.partyId)
    const facts: [string, string][] = [['Unser Zeichen', matter.number], ...(i.to === 'insurer' && matter.insurerNumber ? [['Ihr Zeichen', matter.insurerNumber] as [string, string]] : []), ...(i.to === 'court' && matter.courtRef ? [['Aktenzeichen', matter.courtRef] as [string, string]] : [])]
    const bytes = await renderLetter(c.db, { to, subject: i.subject, facts, body: `${i.body}\n\nMit freundlichen Grüßen\n\n\n${c.user.name}` })
    return c.db.tx(() => {
      const documentId = fileInto(c.db, matter, { name: `Schreiben ${today()} ${to.name}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 100) + '.pdf', bytes, title: i.subject.slice(0, 160), userId: c.user.id })
      if (i.dictationId) finishDictation(c, matter.id, i.dictationId)
      addNote(c.db, matter.id, 'sent', `Schreiben an ${to.name}: ${i.subject}`, c.user.id)
      return { documentId, clientId: matter.clientId }
    })
  }),

  saveMessage: desk('write', { matterId: zId, recipient: z.string().trim().min(2, 'Empfänger fehlt').max(200), safeId: z.string().trim().max(120).nullable(), reference: z.string().trim().max(80).nullable(), subject: z.string().trim().min(2, 'Betreff fehlt').max(160), body: z.string().trim().min(10, 'Text fehlt').max(100_000), documents: z.array(zId).max(filingLimits.files - 1) }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    for (const id of i.documents) {
      const doc = linked(c.db, matter.id, id)
      if (!doc) throw new AppError('Eine Anlage liegt nicht in dieser Akte.', 'documents')
      if (!['application/pdf', 'image/tiff'].includes(doc.mime)) throw new AppError(`${doc.name}: Gerichte nehmen nur PDF an, für Bilder zusätzlich TIFF (§ 2 ERVV). Bitte vorher umwandeln.`, 'documents')
    }
    const id = c.db.insert('legalMessages', { ...i, documents: JSON.stringify(i.documents), createdAt: new Date().toISOString(), createdBy: c.user.id })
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

export const fileRoutes = {
  'POST /legal/matters/:id/documents': async (c: RouteCtx) => {
    const matter = routeMatter(c, 'write')
    if (matter.status === 'closed') throw new AppError('Diese Akte ist abgelegt.')
    const form = await c.req.formData()
    const files = form.getAll('file').filter((f): f is File => f instanceof File)
    if (!files.length) throw new AppError('Bitte eine Datei wählen.')
    const loaded = await Promise.all(files.map(async (f) => ({ name: f.name.slice(0, 160), bytes: new Uint8Array(await f.arrayBuffer()) })))
    const ids = c.db.tx(() => loaded.map((f) => fileInto(c.db, matter, { ...f, userId: c.user.id })))
    c.audit('upload', 'legalMatter', matter.id, { ids })
    return Response.json({ ids })
  },
  'GET /legal/matters/:id/messages/:message/zip': messageZip,
}
