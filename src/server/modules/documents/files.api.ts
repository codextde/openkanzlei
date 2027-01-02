import { zipSync } from 'fflate'
import { z } from 'zod'
import { formatDate, localDay, year } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, client, type ClientCtx, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { documentKinds, readBytes, readDocument } from '../files/service.ts'
import { shareWithClient } from '../portal/service.ts'
import { type Limit, limitOf } from './sharing.ts'
import { type DocumentType, setType, typeOfDoc, valuesOf } from './types.ts'
import { finalOf, type Lock, lockOf, releaseLock, requireOpenVersion, requireUnlocked } from './versions.ts'
import { type Cell, csv } from '../system/csv.ts'
import { closeAnswered, type SentWith, sentWith } from './asked.ts'
import { readDoc, readableKinds, requireReadable, requireStaff, sightSql } from './access.ts'
import { stepsOf, withdraw } from './approvals.ts'
import { liveEntries } from './booking.ts'
import { mayEdit, requireClientChange } from './clientWork.ts'
import { foreign } from './currency.ts'
import { correct, facts, rateFor, zFields } from './edit.ts'
import { autoRun, cancelRuns, runsOf, type RunView } from './flows.ts'
import { short, zKind } from './shapes.ts'
import { messagesOf } from './questions.ts'
import { invoiceIn } from './read/extract.ts'
import { ReadError, type Reading } from './read/types.ts'
import { readSoon } from './reader.ts'
import { searchDocuments, shelf, tabs } from './search.ts'
import { addVersion, dataOf, type Doc, type DocData, type Incoming, protectedNow, removeDoc, type Taken, tagsOf, takeIn, uploadBudget } from './store.ts'

const zIds = z.array(zId).min(1).max(2000)

export interface DocView extends Omit<Doc, 'text' | 'data' | 'sha' | 'clientId'> {
  reading: Reading | null
  mail: { from: string; subject: string; date: string } | null
  error: string | null
  /** What a person said about the payment. */
  payment: NonNullable<DocData['payment']> | null
  /** What the client says about the posting proposal. */
  suggestion: NonNullable<DocData['suggestion']> | null
  handedOver: string | null
  /** People of the client: the basic data may still be corrected. */
  mayEdit: boolean
  tags: string[]
  by: string | null
  versions: { version: number; name: string; size: number; note: string | null; createdAt: string; by: string | null; finalAt: string | null; finalBy: string | null }[]
  entries: { id: number; date: string; amount: Cents; side: string; account: string; contra: string; text: string | null; journalNo: number | null }[]
  isProtected: boolean
  twin: { id: number; name: string; status: Doc['status'] } | null
  /** The client sees it in the exchange folder. */
  shared: boolean
  /** Only these may see it; null for everybody with the right. */
  limit: Limit | null
  lock: Lock | null
  /** Who fixed the current version, and when. */
  final: { name: string; at: string } | null
  type: DocumentType | null
  values: Record<string, string>
  engagement: { id: number; title: string; year: number } | null
  /** For the firm: what the client sent it for. */
  sentWith: SentWith | null
}
function view(c: ClientCtx, doc: Doc): DocView {
  const { text: _, data: __, sha: ___, clientId: ____, ...rest } = doc
  const data = dataOf(doc)
  const staff = c.user.kind === 'staff'
  return {
    ...rest, reading: data.reading ?? null, mail: data.mail ?? null, error: data.error ?? null, payment: data.payment ?? null, suggestion: data.suggestion ?? null, handedOver: data.handedOver?.at ?? null, mayEdit: mayEdit(c, doc), tags: tagsOf(c.db, doc.id), by: c.db.value<string>('SELECT name FROM users WHERE id = ?', [doc.createdBy ?? 0]),
    versions: c.db.all('SELECT v.version, v.name, v.size, v.note, v.createdAt, u.name AS by, v.finalAt, f.name AS finalBy FROM documentVersions v LEFT JOIN users u ON u.id = v.createdBy LEFT JOIN users f ON f.id = v.finalBy WHERE v.documentId = ? ORDER BY v.version DESC', [doc.id]),
    entries: staff || c.can('rewe:read') ? liveEntries(c.db, doc.id).map(({ id }) => c.db.one<DocView['entries'][number]>('SELECT id, date, amount, side, account, contra, text, journalNo FROM entries WHERE id = ?', [id])!) : [],
    isProtected: protectedNow(doc), twin: doc.duplicateOf ? c.db.one('SELECT id, name, status FROM documents WHERE id = ? AND deletedAt IS NULL', [doc.duplicateOf]) : null,
    shared: Boolean(c.db.value('SELECT 1 FROM portalShares WHERE documentId = ?', [doc.id])), limit: limitOf(c.db, doc), lock: staff ? lockOf(c.db, doc, c.user.id) : null, final: finalOf(c.db, doc), type: staff ? typeOfDoc(c.db, doc.typeId) : null, values: staff ? valuesOf(c.db, doc.id) : {}, engagement: staff && doc.engagementId ? c.db.one('SELECT id, title, year FROM engagements WHERE id = ?', [doc.engagementId]) : null,
    sentWith: staff ? sentWith(c.db, doc) : null,
  }
}

/** A client may take back what they sent in themselves and nobody touched yet. */
export function requireEditable(c: ClientCtx, doc: Doc): void {
  if (c.user.kind !== 'staff' && !(doc.createdBy === c.user.id && doc.status === 'new')) throw new AppError('Diesen Beleg bearbeitet schon Ihre Kanzlei.', undefined, 403)
}

const many = (c: ClientCtx, ids: number[], deleted = false) => ids.map((id) => readDoc(c, id, deleted))

async function invoiceOf(db: Db, doc: Doc) {
  const found = await invoiceIn(readDocument(db, doc), doc.mime).catch((error) => {
    throw error instanceof ReadError ? new AppError(error.message) : error
  })
  if (!found) throw new AppError('Dieses Dokument ist keine E-Rechnung.')
  return found
}

export const filesApi = {
  list: client('belege:read', { tab: z.enum(tabs).default('all'), search: z.string().max(200).optional(), kinds: z.array(zKind).optional(), folder: short(80).optional(), tag: short(40).optional(), typeId: zId.optional(), engagementId: zId.optional(), field: short(40).optional(), from: short(40).optional(), to: short(40).optional(), year: z.number().int().optional(), partnerId: zId.optional(), limit: z.number().int().min(1).max(500).default(200), offset: z.number().int().min(0).default(0) }, (c, i) => {
    if (i.tab === 'bin') requireStaff(c)
    return searchDocuments(c, i)
  }),
  shelf: client('belege:read', {}, (c) => shelf(c)),
  get: client('belege:read', { id: zId }, (c, i) => {
    const doc = readDoc(c, i.id, c.user.kind === 'staff')
    return { ...view(c, doc), messages: messagesOf(c.db, doc.id, c.user), steps: stepsOf(c.db, doc.id, c.user.id), runs: c.user.kind === 'staff' ? runsOf(c.db, doc, c.user) : ([] as RunView[]) }
  }),
  text: client('belege:read', { id: zId }, (c, i) => readDoc(c, i.id).text ?? ''),
  /** Everything that ever happened to a document. */
  history: client('belege:read', { id: zId }, (c, i) => {
    requireStaff(c)
    readDoc(c, i.id, true)
    return c.db.all<{ id: number; at: string; action: string; name: string | null; data: string | null }>("SELECT a.id, a.at, a.action, u.name, a.data FROM auditLog a LEFT JOIN users u ON u.id = a.userId WHERE a.clientId = ? AND a.entity = 'document' AND a.entityId = ? ORDER BY a.id DESC", [c.clientId, String(i.id)]).map((r) => ({ ...r, data: json<Record<string, unknown>>(r.data ?? '{}', {}) }))
  }),
  einvoice: client('belege:read', { id: zId }, async (c, i) => {
    const { xml: _, ...rest } = await invoiceOf(c.db, readDoc(c, i.id))
    return rest
  }),

  save: client('belege:write', { id: zId, ...z.object(zFields).partial().shape }, async (c, { id, ...i }) => {
    const before = readDoc(c, id)
    if (foreign(i.currency ?? before.currency)) await rateFor(c, before, i)
    return c.db.tx(() => {
      const doc = readDoc(c, id)
      if (c.user.kind !== 'staff') requireClientChange(c, doc, i)
      if (i.kind && !readableKinds(c, c.clientId).includes(i.kind)) throw new AppError('Für diese Art von Dokument fehlt Ihnen das Recht.', 'kind')
      const booked = ['booked', 'approval', 'approved'].includes(doc.status)
      if (booked && facts.some((k) => i[k] !== undefined)) throw new AppError(doc.status === 'booked' ? 'Der Beleg ist gebucht. Ändern Sie zuerst die Buchung.' : 'Der Beleg ist in der Freigabe. Bitte erst zurücknehmen.')
      requireUnlocked(c.db, doc, c.user.id)
      if (facts.some((k) => i[k] !== undefined)) requireOpenVersion(doc)
      correct(c, doc, i)
      c.audit('change', 'document', id, i)
      if (doc.status === 'filed' && i.kind && i.kind !== doc.kind) autoRun(c.db, id)
      return true
    })
  }),
  /** Looks at the file again, e.g. after new master data. What a person typed is lost, so the screen asks first. */
  reread: client('belege:write', { ids: zIds }, (c, i) => {
    requireStaff(c)
    const docs = many(c, i.ids).filter((d) => ['new', 'checked', 'rejected', 'filed'].includes(d.status) && !d.finalAt && !d.lockedBy)
    if (docs.length === 0) throw new AppError('Gebuchte, freigegebene, festgeschriebene und ausgecheckte Belege werden nicht neu gelesen.')
    for (const doc of docs) c.db.update('documents', doc.id, { readState: 'waiting', readTries: 0, data: JSON.stringify({ ...dataOf(doc), error: undefined }) })
    c.audit('reread', 'document', null, { ids: docs.map((d) => d.id) })
    readSoon(c.db)
    return docs.length
  }),
  /** Out of the inbox into the archive, without a booking. */
  file: client('belege:write', { ids: zIds, back: z.boolean().default(false) }, (c, i) => {
    requireStaff(c)
    for (const doc of many(c, i.ids)) {
      if (i.back ? doc.status !== 'filed' : !['new', 'checked', 'rejected'].includes(doc.status)) throw new AppError(`„${doc.title ?? doc.name}“ ist ${doc.status === 'booked' ? 'gebucht' : 'in der Freigabe'} und bleibt, wo es ist.`)
      c.db.update('documents', doc.id, { status: i.back ? 'new' : 'filed' })
      c.audit(i.back ? 'unfile' : 'file', 'document', doc.id)
      if (!i.back) (autoRun(c.db, doc.id), closeAnswered(c.db, doc.id))
    }
    return i.ids.length
  }),
  /** Sorts several documents at once; what is left out stays. */
  sort: client('belege:write', { ids: zIds, kind: zKind.optional(), folder: short(80).optional(), addTags: z.array(short(40)).max(10).optional(), internal: z.boolean().optional() }, (c, i) => {
    requireStaff(c)
    for (const doc of many(c, i.ids)) {
      if (i.kind && doc.kind !== i.kind && ['booked', 'approval', 'approved'].includes(doc.status)) throw new AppError(`„${doc.title ?? doc.name}“ ist schon gebucht oder in der Freigabe. Die Art bleibt.`)
      requireUnlocked(c.db, doc, c.user.id)
      if (i.kind && i.kind !== doc.kind) requireOpenVersion(doc)
      correct(c, doc, { kind: i.kind, folder: i.folder, internal: i.internal, tags: i.addTags && [...tagsOf(c.db, doc.id), ...i.addTags] })
      c.audit('change', 'document', doc.id, { kind: i.kind, folder: i.folder, tags: i.addTags, internal: i.internal })
    }
    return i.ids.length
  }),
  renameFolder: client('belege:write', { from: short(80).min(1), to: short(80) }, (c, i) => {
    requireStaff(c)
    c.audit('renameFolder', 'document', null, i)
    return c.db.run('UPDATE documents SET folder = ? WHERE clientId = ? AND folder = ?', [i.to || null, c.clientId, i.from]).changes
  }),

  /** Shows documents of the firm to the client, in their exchange folder. */
  share: client('belege:write', { ids: zIds }, (c, i) => {
    requireStaff(c)
    for (const doc of many(c, i.ids)) {
      if (doc.internal) c.db.update('documents', doc.id, { internal: 0 })
      shareWithClient(c.db, { clientId: c.clientId, documentId: doc.id, folder: doc.folder ?? undefined, userId: c.user.id })
      c.audit('share', 'document', doc.id)
    }
    return i.ids.length
  }),

  remove: client('belege:write', { ids: zIds, reason: short(300).default('') }, (c, i) => {
    for (const doc of many(c, i.ids)) {
      requireEditable(c, doc)
      requireUnlocked(c.db, doc, c.user.id)
      removeDoc(c.db, c.client, doc, i.reason, c.user.id)
      cancelRuns(c.db, doc, c.user.id)
      if (c.user.kind === 'staff') closeAnswered(c.db, doc.id)
    }
    return i.ids.length
  }),
  restore: client('belege:write', { ids: zIds }, (c, i) => {
    requireStaff(c)
    for (const doc of many(c, i.ids, true)) {
      c.db.update('documents', doc.id, { deletedAt: null, deletedBy: null, deleteReason: null })
      c.audit('restore', 'document', doc.id)
    }
    return i.ids.length
  }),
}

const money = (cents: Cents | null) => (cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','))

async function filesOf(c: RouteCtx): Promise<{ files: { name: string; bytes: Uint8Array }[]; fields: Record<string, string> }> {
  const form = await c.req.formData()
  const files: { name: string; bytes: Uint8Array }[] = []
  const fields: Record<string, string> = {}
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') fields[key] = value
    else files.push({ name: (value as File).name || 'Beleg', bytes: new Uint8Array(await (value as File).arrayBuffer()) })
  }
  if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
  if (files.some((f) => f.bytes.byteLength === 0)) throw new AppError(`„${files.find((f) => f.bytes.byteLength === 0)!.name}“ ist leer.`)
  return { files, fields }
}
const zTarget = z.object({ target: z.enum(['inbox', 'archive']).default('inbox'), kind: zKind.optional(), folder: short(80).optional(), internal: z.enum(['0', '1']).default('0'), source: z.enum(['upload', 'camera']).default('upload'), tags: z.string().max(400).default(''), typeId: z.coerce.number().int().positive().optional() })

export interface Upload {
  taken: Taken[]
  refused: { name: string; reason: string }[]
}

function docOf(c: RouteCtx, permission: 'belege:read' | 'belege:write'): { client: ClientCtx['client']; doc: Doc } {
  const clientId = Number(c.params.clientId)
  const client = c.requireClient(clientId, permission)
  const doc = c.db.one<Doc>('SELECT * FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [Number(c.params.id), clientId])
  if (!doc) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  requireReadable(c, clientId, doc)
  return { client, doc }
}

export const fileRoutes = {
  'POST /documents/:clientId/upload': async (c: RouteCtx) => {
    const clientId = Number(c.params.clientId)
    c.requireClient(clientId, 'belege:write')
    const { files, fields } = await filesOf(c)
    const parsed = zTarget.safeParse(fields)
    if (!parsed.success) throw new AppError('Die Angaben zum Hochladen stimmen nicht.')
    const { internal, tags, typeId, ...i } = parsed.data
    const staff = c.user.kind === 'staff'
    if (i.kind && !readableKinds(c, clientId).includes(i.kind)) throw new AppError('Für diese Art von Dokument fehlt Ihnen das Recht.')
    const result: Upload = { taken: [], refused: [] }
    const budget = uploadBudget()
    for (const file of files) {
      // One bad file does not hold up the others.
      try {
        const incoming: Incoming = { ...file, ...i, target: staff ? i.target : 'inbox', internal: staff && internal === '1', tags: tags.split(',').filter(Boolean), userId: c.user.id }
        result.taken.push(...c.db.tx(() => takeIn(c.db, clientId, incoming, budget)))
      } catch (error) {
        if (!(error instanceof AppError)) console.error('documents.upload', error)
        result.refused.push({ name: file.name, reason: error instanceof AppError ? error.message : 'Die Datei ließ sich nicht öffnen.' })
      }
    }
    // What is read first starts its round trip afterwards.
    for (const { id, known } of result.taken) {
      if (known) continue
      const doc = typeId && staff ? c.db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id]) : null
      if (doc) c.db.tx(() => setType(c.db, doc, typeId!))
      autoRun(c.db, id)
    }
    readSoon(c.db)
    return Response.json(result)
  },
  'POST /documents/:clientId/:id/version': async (c: RouteCtx) => {
    const { client, doc } = docOf(c, 'belege:write')
    if (c.user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei.', undefined, 403)
    const { files, fields } = await filesOf(c)
    if (files.length !== 1) throw new AppError('Bitte genau eine Datei wählen.')
    requireUnlocked(c.db, doc, c.user.id)
    const version = c.db.tx(() => {
      if (doc.lockedBy && fields.keep !== '1') releaseLock(c.db, doc.id)
      return addVersion(c.db, doc, { ...files[0]!, note: fields.note?.slice(0, 200) }, c.user.id)
    })
    if (doc.status === 'rejected') withdraw(c.db, client.id, doc, c.user.id)
    readSoon(c.db)
    return Response.json({ version })
  },
  'GET /documents/:clientId/:id/version/:version': (c: RouteCtx) => {
    const { doc } = docOf(c, 'belege:read')
    const old = c.db.one<{ sha: string; name: string; mime: string }>('SELECT sha, name, mime FROM documentVersions WHERE documentId = ? AND version = ?', [doc.id, Number(c.params.version)])
    if (!old) throw new AppError('Diese Fassung gibt es nicht.', undefined, 404)
    return fileResponse(readBytes(c.db, old.sha), old.name, old.mime, c.url.searchParams.get('download') !== '1')
  },
  'GET /documents/:clientId/:id/xml': async (c: RouteCtx) => {
    const { doc } = docOf(c, 'belege:read')
    return fileResponse((await invoiceOf(c.db, doc)).xml, `${doc.number ?? doc.name.replace(/\.\w+$/, '')}.xml`, 'application/xml')
  },
  /** Several documents as one archive with a list of contents, e.g. for a tax audit. */
  'GET /documents/:clientId/zip': (c: RouteCtx) => {
    const clientId = Number(c.params.clientId)
    const client = c.requireClient(clientId, 'belege:read')
    const ids = (c.url.searchParams.get('ids') ?? '').split(',').map(Number).filter(Number.isInteger).slice(0, 2000)
    const rows = ids.length === 0 ? [] : c.db.all<Doc>(`SELECT * FROM documents d WHERE ${sightSql(c, clientId)} AND d.deletedAt IS NULL AND d.id IN (${ids.join(',')}) ORDER BY d.date, d.id`, { clientId })
    if (rows.length === 0) throw new AppError('Bitte zuerst Dokumente auswählen.')
    if (rows.reduce((n, r) => n + r.size, 0) > 400 * 1024 * 1024) throw new AppError('Das ist mehr als 400 MB. Bitte weniger Dokumente auswählen.')
    const files: Record<string, Uint8Array> = {}
    const lines: Cell[][] = []
    for (const r of rows) {
      const name = `${year(r.date ?? localDay(r.createdAt))}/${documentKinds[r.kind]}/${r.id}_${r.name.replace(/[/\\:*?"<>|]+/g, '_')}`
      files[name] = readDocument(c.db, r)
      lines.push([name, documentKinds[r.kind], formatDate(r.date), r.partnerName ?? r.title, r.number, money(r.amount), foreign(r.currency) ? r.currency : '', money(r.fxAmount), r.sha])
    }
    files['Inhalt.csv'] = new TextEncoder().encode(csv(['Datei', 'Art', 'Datum', 'Name', 'Nummer', 'Betrag in Euro', 'Währung', 'Betrag in Währung', 'SHA-256'], lines))
    c.audit('export', 'document', null, { clientId, count: rows.length })
    return fileResponse(zipSync(files, { level: 0 }), `Belege ${client.name.replace(/[/\\:*?"<>|]+/g, ' ')}.zip`, 'application/zip')
  },
}
