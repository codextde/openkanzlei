import { zipSync } from 'fflate'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { gaps } from '../../../core/practice/letters.ts'
import { objectionDeadline } from '../../../core/tax/deadlines.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, type Ctx, fileResponse, firm, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { type DocumentKind, type DocumentRow, openNames, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { channels, postKinds, taxKinds } from './kinds.ts'
import { type Address, clientAddress, fillLetter, letterTemplate, letterValues, officeAddress, renderLetter } from './letters.ts'
import { placeOf } from './place.ts'
import { extensionTemplate, zDelivery } from './plan.ts'
import { inOffice, inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'
import { addDeadline, type DeadlineRow, logDeadline, noticeFor, responsibleFor, sameObjection, setDeadline } from './service.ts'

export interface PostRow {
  id: number
  direction: 'in' | 'out'
  date: string
  clientId: number | null
  kind: keyof typeof postKinds
  channel: keyof typeof channels
  partner: string
  address: string | null
  email: string | null
  subject: string
  body: string | null
  templateKey: string | null
  userId: number | null
  /** in: open until somebody dealt with it. out: draft, then done when it left the house. */
  status: 'draft' | 'open' | 'done'
  documentId: number | null
  deadlineId: number | null
  noticeDate: string | null
  taxKind: keyof typeof taxKinds | null
  taxYear: number | null
  amount: number | null
  /** How the assessment reached us; decides when the objection period starts. */
  delivery: z.infer<typeof zDelivery> | null
  received: string | null
  missingInstruction: number
  doneAt: string | null
  doneBy: number | null
  sentAt: string | null
  createdAt: string
  createdBy: number | null
}
const load = (c: Ctx, id: number) => rowOf<PostRow>(c, 'postItems', id, 'Diesen Eintrag im Postbuch')
const documentKindOf: Partial<Record<PostRow['kind'], DocumentKind>> = { assessment: 'assessment', contract: 'contract', invoice: 'invoice_in' }

/** The scan follows the letter to its client. */
function moveDocument(db: Db, post: PostRow, clientId: number | null, kind: PostRow['kind'], subject: string) {
  if (post.documentId) db.run('UPDATE documents SET clientId = ?, kind = ?, title = ? WHERE id = ?', [clientId, documentKindOf[kind] ?? 'letter', subject, post.documentId])
}

/** An assessment starts the objection period; a changed date moves it. */
export function assessmentDeadline(db: Db, post: PostRow, userId: number | null): number {
  const period = objectionDeadline(post.noticeDate!, placeOf(db, post.clientId), { delivery: post.delivery ?? 'post', received: post.received ?? undefined, missingInstruction: Boolean(post.missingInstruction) })
  const title = `Einspruch gegen Bescheid ${taxKinds[post.taxKind ?? 'other']} ${post.taxYear ?? ''}`.trim()
  const ref = `post:${post.id}`
  const row = post.deadlineId ? db.one<DeadlineRow>('SELECT * FROM deadlines WHERE id = ?', [post.deadlineId]) : sameObjection(db, post.clientId, title, period.end)
  if (!row) {
    const id = addDeadline(db, { clientId: post.clientId, kind: 'objection', title, due: period.end, received: period.delivered, strict: true, ref, source: 'post', note: `Bescheid vom ${formatDate(post.noticeDate)}, bekannt gegeben am ${formatDate(period.delivered)}. ${period.law}`, userId: post.userId ?? responsibleFor(db, post.clientId, 'objection', post.taxYear ?? 0), createdBy: userId })
    db.update('postItems', post.id, { deadlineId: id })
    return id
  }
  if (!row.ref) db.update('deadlines', row.id, { ref })
  setDeadline(db, { clientId: post.clientId, kind: 'objection', title, due: period.end, strict: true, ref: row.ref ?? ref, userId: row.userId ?? post.userId })
  db.update('deadlines', row.id, { clientId: post.clientId, received: period.delivered, source: row.source })
  db.update('postItems', post.id, { deadlineId: row.id })
  return row.id
}

/** Letters that belong to a deadline or an assessment bring its facts along. */
function valuesFor(db: Db, o: { client: Client | null; userName: string; post?: PostRow | null; deadline?: DeadlineRow | null; extra?: Record<string, string> }): Record<string, string> {
  const values = letterValues(db, o.client, o.userName)
  if (o.post?.noticeDate) {
    Object.assign(values, { 'bescheid.art': taxKinds[o.post.taxKind ?? 'other'], 'bescheid.jahr': String(o.post.taxYear ?? ''), 'bescheid.datum': formatDate(o.post.noticeDate), betrag: o.post.amount ? formatEuro(o.post.amount) : '' })
    const due = o.post.deadlineId && db.value<string>('SELECT due FROM deadlines WHERE id = ?', [o.post.deadlineId])
    if (due) values['bescheid.frist'] = formatDate(due)
  }
  if (o.deadline) Object.assign(values, { frist: formatDate(o.deadline.due), fristsache: o.deadline.title })
  for (const [key, value] of Object.entries(o.extra ?? {})) if (value) values[key] = value
  return values
}

interface Draft {
  clientId: number | null
  templateKey: string | null
  values?: Record<string, string>
  subject?: string
  body?: string
  postId?: number | null
  deadlineId?: number | null
  userId: number
  userName: string
}
export function createLetter(db: Db, d: Draft): number {
  const client = d.clientId === null ? null : getClient(db, d.clientId)
  const template = d.templateKey ? letterTemplate(db, d.templateKey) : null
  const source = d.postId ? db.one<PostRow>('SELECT * FROM postItems WHERE id = ? AND clientId IS ?', [d.postId, d.clientId]) : null
  const deadline = d.deadlineId ? db.one<DeadlineRow>('SELECT * FROM deadlines WHERE id = ? AND clientId IS ?', [d.deadlineId, d.clientId]) : null
  const text = fillLetter(template ?? { subject: d.subject ?? '', body: d.body ?? '' }, valuesFor(db, { client, userName: d.userName, post: source, deadline, extra: d.values }))
  const to: Address = !client ? { name: '' } : template?.recipient === 'office' ? officeAddress(client) : clientAddress(client)
  return db.insert('postItems', {
    direction: 'out', date: today(), clientId: d.clientId, kind: template?.paper ? 'contract' : 'letter', channel: 'post', partner: to.name, address: JSON.stringify(to), email: template?.recipient === 'office' ? null : (client?.email ?? null), subject: text.subject, body: text.body,
    templateKey: d.templateKey, status: 'draft', deadlineId: d.deadlineId, noticeDate: source?.noticeDate, taxKind: source?.taxKind, taxYear: source?.taxYear, userId: d.userId, createdAt: new Date().toISOString(), createdBy: d.userId,
  })
}

const addressOf = (post: PostRow): Address => ({ name: post.partner, ...(post.address ? readRow('Schreiben', post, (r) => JSON.parse(r.address!) as Address) : {}) })
const letterBytes = (db: Db, post: PostRow, date = post.date) => {
  const client = post.clientId ? getClient(db, post.clientId) : null
  return renderLetter(db, { to: addressOf(post), date, subject: post.subject, facts: client ? [['Mandant', String(client.number)], ...(client.taxNumber && post.partner.startsWith('Finanzamt') ? [['Steuernummer', client.taxNumber] as [string, string]] : [])] : [], body: post.body ?? '' })
}

export async function issueLetter(db: Db, post: PostRow, channel: PostRow['channel'], userId: number | null): Promise<{ documentId: number; bytes: Uint8Array }> {
  const missing = gaps(`${post.subject}\n${post.body}`)
  if (missing.length) throw new AppError(`Im Brief fehlt noch: ${missing.join(', ')}`, 'body')
  if (!post.partner.trim()) throw new AppError('Der Empfänger fehlt.', 'partner')
  const now = new Date().toISOString()
  const bytes = await letterBytes(db, post, today())
  return db.tx(() => {
    if (db.value<string>('SELECT status FROM postItems WHERE id = ?', [post.id]) !== 'draft') throw new AppError('Dieser Brief ist schon ausgegangen.')
    const title = post.subject.split('\n')[0]!
    const documentId = saveDocument(db, { clientId: post.clientId, name: `${title.replace(/[/\\:]/g, ' ')}.pdf`, mime: 'application/pdf', bytes, kind: post.kind === 'contract' ? 'contract' : 'letter', status: 'filed', title, date: today(), partnerName: post.partner, source: 'practice', userId })
    db.update('postItems', post.id, { status: 'done', channel, date: today(), documentId, sentAt: now, doneAt: now, doneBy: userId })
    const paper = post.templateKey ? letterTemplate(db, post.templateKey).paper : undefined
    if (paper && post.clientId) db.insert('clientPapers', { clientId: post.clientId, kind: paper, title, status: 'sent', documentId, postId: post.id, createdAt: now, createdBy: userId })
    if (post.templateKey?.startsWith('einspruch') && post.deadlineId) {
      const deadline = db.one<DeadlineRow>("SELECT * FROM deadlines WHERE id = ? AND status = 'open'", [post.deadlineId])
      if (deadline) {
        db.update('deadlines', deadline.id, { status: 'check', doneAt: now, doneBy: userId })
        logDeadline(db, deadline.id, 'done', userId, 'Einspruch ist hinausgegangen')
      }
    }
    writeAudit(db, userId, post.clientId, 'send', 'post', post.id, { channel, documentId })
    return { documentId, bytes }
  })
}

const zTaxKind = z.enum(Object.keys(taxKinds) as [keyof typeof taxKinds])
const zPostKind = z.enum(Object.keys(postKinds) as [keyof typeof postKinds])
const zChannel = z.enum(Object.keys(channels) as [keyof typeof channels])
const zAddress = z.object({ name: z.string().trim().min(2, 'Empfänger fehlt').max(200), contact: z.string().max(120).nullable().optional(), street: z.string().max(120).nullable().optional(), zip: z.string().max(12).nullable().optional(), city: z.string().max(80).nullable().optional(), country: z.string().max(2).nullable().optional() })

const view = `SELECT p.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName, d.due AS deadlineDue, d.status AS deadlineStatus, f.mime AS mime, f.name AS fileName FROM postItems p
  LEFT JOIN clients c ON c.id = p.clientId LEFT JOIN users u ON u.id = p.userId LEFT JOIN deadlines d ON d.id = p.deadlineId LEFT JOIN documents f ON f.id = p.documentId`
export type PostView = PostRow & { clientName: string | null; clientNumber: number | null; userName: string | null; deadlineDue: string | null; deadlineStatus: string | null; mime: string | null; fileName: string | null }

export const postApi = {
  post: firm('kanzlei:read', { direction: z.enum(['in', 'out']), clientId: zId.optional(), state: z.enum(['open', 'all']).default('all'), from: zDate.optional(), search: z.string().trim().max(100).optional() }, (c, i) => {
    const named = openNames(c)
    return c.db.all<PostView>(
      `${view} WHERE p.direction = $direction AND ${inSight('p.clientId', 'p.userId, p.createdBy')} AND ($clientId IS NULL OR p.clientId = $clientId) AND ($state = 'all' OR p.status <> 'done') AND ($from IS NULL OR p.date >= $from)
       AND ($search IS NULL OR p.subject LIKE $search OR p.partner LIKE $search OR c.name LIKE $search) ORDER BY p.status = 'done', p.date DESC, p.id DESC LIMIT 2000`,
      { seen: seen(c), direction: i.direction, clientId: i.clientId, state: i.state, from: i.from, search: i.search ? `%${i.search}%` : null },
    ).map((row) => ({ ...row, fileName: named(row.documentId, row.fileName) }))
  }),
  postItem: firm('kanzlei:read', { id: zId }, (c, i) => {
    rowOf(c, 'postItems', i.id, 'Diesen Eintrag im Postbuch', 'read')
    const row = c.db.one<PostView>(`${view} WHERE p.id = ?`, [i.id])!
    return { ...row, fileName: openNames(c)(row.documentId, row.fileName), address: addressOf(row), missing: row.status === 'draft' ? gaps(`${row.subject}\n${row.body}`) : [], mailReady: mailReady(c.db) }
  }),
  /** Enters or corrects incoming mail. An assessment gets its objection deadline here. */
  savePost: firm(
    'kanzlei:write',
    {
      id: zId.optional(), date: zDate, clientId: zId.nullable(), kind: zPostKind, channel: zChannel, partner: z.string().trim().min(2, 'Absender fehlt').max(200), subject: z.string().trim().min(2, 'Betreff fehlt').max(300), userId: zId.nullable(),
      assessment: z.object({ noticeDate: zDate, taxKind: zTaxKind, taxYear: z.number().int().min(1990).max(2100).nullable(), amount: zCents.nullable(), delivery: zDelivery, received: zDate.nullable().optional(), missingInstruction: z.boolean().default(false) }).nullable().optional(),
    },
    (c, { id, assessment, ...i }) => {
      mustSee(c, i.clientId)
      mustBeStaff(c, i.userId)
      if (i.date > today()) throw new AppError('Der Eingang liegt in der Zukunft.', 'date')
      if (assessment && !i.clientId) throw new AppError('Ein Bescheid gehört zu einem Mandanten.', 'clientId')
      if (assessment && assessment.noticeDate > i.date) throw new AppError('Der Bescheid kann nicht nach dem Eingang datiert sein.', 'noticeDate')
      const row = { ...i, noticeDate: assessment?.noticeDate, taxKind: assessment?.taxKind, taxYear: assessment?.taxYear, amount: assessment?.amount, delivery: assessment?.delivery, received: assessment?.received, missingInstruction: assessment?.missingInstruction ?? false }
      if (id) {
        const before = load(c, id)
        if (before.direction !== 'in') throw new AppError('Das ist kein Eingang.')
        moveDocument(c.db, before, i.clientId, i.kind, i.subject)
        c.db.update('postItems', id, row)
        c.audit('update', 'post', id, { before, after: row })
      } else {
        id = c.db.insert('postItems', { ...row, direction: 'in', createdAt: new Date().toISOString(), createdBy: c.user.id })
        c.audit('create', 'post', id, row)
      }
      const deadlineId = assessment ? assessmentDeadline(c.db, c.db.one<PostRow>('SELECT * FROM postItems WHERE id = ?', [id])!, c.user.id) : null
      return { id, deadlineId, due: deadlineId ? c.db.value<string>('SELECT due FROM deadlines WHERE id = ?', [deadlineId]) : null }
    },
  ),
  /** Links mail to a deadline of the book, or enters a new one for it. */
  postDeadline: firm('kanzlei:write', { id: zId, title: z.string().trim().min(2).max(160), due: zDate, strict: z.boolean(), userId: zId.nullable() }, (c, i) => {
    const post = load(c, i.id)
    if (post.deadlineId) throw new AppError('Zu diesem Schreiben gibt es schon eine Frist.')
    mustBeStaff(c, i.userId)
    const kind = post.kind === 'court' ? 'court' : 'other'
    const id = addDeadline(c.db, { clientId: post.clientId, kind, title: i.title, due: i.due, received: post.date, notice: noticeFor(kind, i.due, placeOf(c.db, post.clientId)), strict: i.strict, ref: `post:${post.id}`, source: 'post', userId: i.userId, createdBy: c.user.id })
    c.db.update('postItems', post.id, { deadlineId: id })
    return { id }
  }),
  finishPost: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), done: z.boolean().default(true) }, (c, i) => {
    for (const id of i.ids) {
      const post = load(c, id)
      if (post.direction !== 'in') continue
      c.db.run('UPDATE postItems SET status = ?, doneAt = ?, doneBy = ? WHERE id = ?', [i.done ? 'done' : 'open', i.done ? new Date().toISOString() : null, i.done ? c.user.id : null, id])
      c.audit(i.done ? 'done' : 'reopen', 'post', id)
    }
    return true
  }),

  createLetter: firm('kanzlei:write', { clientId: zId.nullable(), templateKey: z.string().max(60).nullable(), values: z.record(z.string(), z.string().max(8000)).optional(), subject: z.string().max(400).optional(), body: z.string().max(30_000).optional(), postId: zId.nullable().optional(), deadlineId: zId.nullable().optional() }, (c, i) => {
    mustSee(c, i.clientId)
    if (i.templateKey && i.clientId === null) throw new AppError('Bitte einen Mandanten wählen.', 'clientId')
    return { id: createLetter(c.db, { ...i, userId: c.user.id, userName: c.user.name }) }
  }),
  /** One letter for each client. */
  serialLetter: firm('kanzlei:write', { clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(2000), templateKey: z.string().max(60), values: z.record(z.string(), z.string().max(8000)).optional() }, (c, i) => {
    const ids = i.clientIds.map((clientId) => {
      mustSee(c, clientId)
      return createLetter(c.db, { clientId, templateKey: i.templateKey, values: i.values, userId: c.user.id, userName: c.user.name })
    })
    c.audit('serial', 'post', null, { template: i.templateKey, letters: ids.length })
    return { ids }
  }),
  saveLetter: firm('kanzlei:write', { id: zId, address: zAddress, email: z.string().trim().max(200).nullable(), subject: z.string().trim().min(2, 'Betreff fehlt').max(400), body: z.string().trim().min(2, 'Text fehlt').max(30_000) }, (c, i) => {
    const post = load(c, i.id)
    if (post.status !== 'draft') throw new AppError('Dieser Brief ist schon ausgegangen.')
    c.db.update('postItems', i.id, { partner: i.address.name, address: JSON.stringify(i.address), email: i.email, subject: i.subject, body: i.body })
    return { missing: gaps(`${i.subject}\n${i.body}`) }
  }),
  removeLetter: firm('kanzlei:write', { ids: z.array(zId).min(1).max(2000) }, (c, i) => {
    for (const id of i.ids) {
      const post = load(c, id)
      if (post.status !== 'draft') throw new AppError('Ausgegangene Briefe bleiben im Postbuch.')
      c.db.run("UPDATE deadlines SET extensionPostId = NULL, extensionState = NULL, extensionUntil = NULL WHERE extensionPostId = ? AND extensionState = 'requested'", [id])
      c.db.remove('postItems', id)
      c.audit('delete', 'post', id, { subject: post.subject, clientId: post.clientId })
    }
    return true
  }),
  /** Files the letter as sent; the PDF is final from here on. */
  issueLetters: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), channel: zChannel }, async (c, i) => {
    const posts = i.ids.map((id) => load(c, id))
    for (const post of posts) await issueLetter(c.db, post, i.channel, c.user.id)
    return { count: posts.length }
  }),
  mailLetter: firm('kanzlei:write', { id: zId, to: z.email('Die E-Mail-Adresse stimmt nicht.'), text: z.string().trim().max(8000) }, async (c, i) => {
    const post = load(c, i.id)
    const own = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
    const doc = post.documentId ? c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [post.documentId]) : null
    if (doc) requireOpen(c, doc)
    if (!mailReady(c.db)) throw new AppError('Es ist noch kein Postausgang eingerichtet (Verwaltung, E-Mail).')
    const bytes = doc ? readDocument(c.db, doc) : await letterBytes(c.db, post, today())
    if (!doc && gaps(`${post.subject}\n${post.body}`).length) throw new AppError(`Im Brief fehlt noch: ${gaps(`${post.subject}\n${post.body}`).join(', ')}`)
    const subject = post.subject.split('\n')[0]!
    await sendMail(c.db, { to: i.to, subject, text: i.text || `Guten Tag,\n\nanbei unser Schreiben: ${subject}\n\n${own.name}`, fromName: own.name, replyTo: own.email, attachments: [{ name: `${subject.replace(/[/\\:]/g, ' ')}.pdf`, mime: 'application/pdf', bytes }] })
    if (!doc) await issueLetter(c.db, post, 'email', c.user.id)
    c.db.tx(() => c.audit('mail', 'post', post.id, { to: i.to }))
    return true
  }),
  requestExtension: firm('kanzlei:write', { id: zId, until: zDate, reason: z.string().trim().min(5, 'Bitte kurz begründen').max(2000) }, (c, i) => {
    const deadline = rowOf<DeadlineRow>(c, 'deadlines', i.id, 'Diese Frist')
    if (deadline.status !== 'open') throw new AppError('Diese Frist ist nicht mehr offen.')
    if (deadline.kind === 'objection') throw new AppError('Einspruchsfristen lassen sich nicht verlängern (§ 109 AO gilt nur für behördliche Fristen und Erklärungen).')
    if (!deadline.clientId) throw new AppError('Diese Frist gehört keinem Mandanten.')
    if (i.until <= deadline.due) throw new AppError(`Der neue Termin muss nach dem ${formatDate(deadline.due)} liegen.`, 'until')
    if (deadline.extensionState === 'requested') throw new AppError('Eine Verlängerung ist schon beantragt.')
    const postId = createLetter(c.db, { clientId: deadline.clientId, templateKey: extensionTemplate(c.db, deadline, i.until), deadlineId: deadline.id, values: { neueFrist: formatDate(i.until), grund: i.reason }, userId: c.user.id, userName: c.user.name })
    c.db.update('deadlines', deadline.id, { extensionState: 'requested', extensionUntil: i.until, extensionPostId: postId })
    logDeadline(c.db, deadline.id, 'extensionRequested', c.user.id, i.reason, { until: i.until })
    return { postId }
  }),
}

/** The scan, the filed letter, or the draft as it would look. */
async function file(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const post = rowOf<PostRow>(c, 'postItems', Number(c.params.id), 'Diesen Eintrag im Postbuch', 'read')
  const doc = post.documentId ? c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [post.documentId]) : null
  const download = c.url.searchParams.get('download') === '1'
  if (doc) requireOpen(c, doc)
  if (doc) return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, !download)
  if (post.direction === 'in') throw new AppError('Zu diesem Eingang gibt es keine Datei.', undefined, 404)
  return fileResponse(await letterBytes(c.db, post, today()), `${post.subject.split('\n')[0]!.replace(/[/\\:]/g, ' ')}.pdf`, 'application/pdf', !download)
}

/** Scans dropped on the post book; each file is one incoming letter. */
async function uploadScans(c: RouteCtx): Promise<Response> {
  inOffice(c, 'write')
  const form = await c.req.formData()
  const id = Number(form.get('postId')) || null
  const clientId = Number(form.get('clientId')) || null
  mustSee(c, clientId)
  const files = form.getAll('file').filter((f): f is File => f instanceof File)
  if (files.length === 0) throw new AppError('Es kam keine Datei an.')
  const read = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type || 'application/octet-stream', bytes: new Uint8Array(await f.arrayBuffer()) })))
  const ids = c.db.tx(() =>
    read.map((f) => {
      const target = id ? load(c, id) : null
      const subject = target?.subject ?? f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')
      const documentId = saveDocument(c.db, { ...f, clientId: target ? target.clientId : clientId, kind: documentKindOf[target?.kind ?? 'letter'] ?? 'letter', status: 'filed', title: subject, date: today(), source: 'post', userId: c.user.id })
      if (target) return (c.db.update('postItems', target.id, { documentId }), target.id)
      return c.db.insert('postItems', { direction: 'in', date: today(), clientId, kind: 'letter', channel: 'post', partner: 'Noch offen', subject, documentId, userId: c.user.id, createdAt: new Date().toISOString(), createdBy: c.user.id })
    }),
  )
  return Response.json({ ids })
}

/** Printable letters of a serial run in one archive. */
async function letters(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const ids = (c.url.searchParams.get('ids') ?? '').split(',').map(Number).filter(Boolean).slice(0, 500)
  const files: Record<string, Uint8Array> = {}
  for (const id of ids) {
    const post = rowOf<PostRow>(c, 'postItems', id, 'Diesen Eintrag im Postbuch', 'read')
    const doc = post.documentId ? c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [post.documentId]) : null
    if (doc) requireOpen(c, doc)
    files[`${String(id).padStart(5, '0')} ${post.partner.replace(/[/\\:]/g, ' ')}.pdf`] = doc ? readDocument(c.db, doc) : await letterBytes(c.db, post, today())
  }
  return fileResponse(zipSync(files), 'Briefe.zip', 'application/zip')
}
export const postRoutes = { 'GET /practice/post/:id/file': file, 'POST /practice/post': uploadScans, 'GET /practice/letters.zip': letters }
