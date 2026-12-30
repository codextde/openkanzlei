import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, client, type ClientCtx, zDate, zId } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { seal, unseal } from '../../secrets.ts'
import { readDoc } from '../documents/access.ts'
import { type DocumentKind, getDocument, openNames, readDocument, saveDocument } from '../files/service.ts'
import { confirmPerson } from '../system/security.ts'
import { originsOf } from '../system/importOrigin.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'
import { ownUploads } from './files.ts'
import { areaNames, mayApprove, mustReadArea, readableAreas } from './rights.ts'
import { answered, approvalById, approvers, notify, requestApproval, requireStaff } from './service.ts'

export interface ApprovalRow {
  id: number
  clientId: number
  ref: string
  area: Area
  title: string
  message: string | null
  documentId: number | null
  sha: string | null
  due: string | null
  needed: number
  status: 'open' | 'approved' | 'rejected' | 'withdrawn'
  requestedBy: number | null
  requestedAt: string
  remindedAt: string | null
  proofId: number | null
}
interface Answer {
  id: number
  approvalId: number
  clientId: number
  userId: number | null
  name: string
  email: string
  decision: 'approved' | 'rejected'
  comment: string | null
  method: 'password' | 'totp' | 'paper'
  at: string
  sha: string | null
  hash: string
}

function loadApproval(c: ClientCtx, id: number): ApprovalRow {
  const row = c.db.one<ApprovalRow>('SELECT * FROM approvals WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diese Freigabe gibt es nicht.', undefined, 404)
  mustReadArea(c, row.area, c.clientId)
  return row
}

/** Key outside the database file: whoever changes only the database cannot make the hashes fit again. */
function proofKey(db: Db): string {
  const stored = getSetting<string | null>(db, 'portal.proofKey', null)
  if (stored) return unseal(db, stored)
  const key = randomBytes(32).toString('hex')
  setSetting(db, 'portal.proofKey', seal(db, key))
  return key
}
const link = (key: string, previous: string, a: ApprovalRow, w: Omit<Answer, 'id' | 'hash'>) =>
  createHmac('sha256', key).update(JSON.stringify([previous, a.id, a.clientId, a.ref, a.title, a.message, a.sha, a.needed, a.requestedAt, w.userId, w.name, w.email, w.decision, w.comment, w.method, w.at])).digest('hex')

type Decision = Pick<Answer, 'name' | 'email' | 'decision' | 'comment' | 'method'> & { userId: number }

/** Stores one answer in the chain and closes the request when it is decided. Runs in one transaction. */
export function record(db: Db, id: number, d: Decision, at = new Date().toISOString()): boolean {
  return db.tx(() => {
    const a = db.one<ApprovalRow>('SELECT * FROM approvals WHERE id = ?', [id])!
    if (a.status !== 'open') throw new AppError(a.status === 'withdrawn' ? 'Diese Anfrage wurde zurückgezogen. Vielleicht gibt es schon eine neue.' : 'Darüber ist schon entschieden.')
    if (a.documentId) {
      const doc = getDocument(db, a.clientId, a.documentId)
      if (doc.sha !== a.sha) throw new AppError('Das Dokument wurde inzwischen ausgetauscht. Bitte lassen Sie sich die Freigabe neu schicken.')
      readDocument(db, doc)
    }
    if (d.method !== 'paper' && db.value('SELECT 1 FROM approvalAnswers WHERE approvalId = ? AND userId = ?', [id, d.userId])) throw new AppError('Sie haben schon freigegeben. Es fehlt noch eine zweite Person.')
    const previous = db.value<string>('SELECT hash FROM approvalAnswers WHERE clientId = ? ORDER BY id DESC LIMIT 1', [a.clientId]) ?? ''
    const row = { approvalId: id, clientId: a.clientId, ...d, at, sha: a.sha }
    db.insert('approvalAnswers', { ...row, hash: link(proofKey(db), previous, a, row) })
    const yes = db.value<number>("SELECT COUNT(*) FROM approvalAnswers WHERE approvalId = ? AND decision = 'approved'", [id])!
    const decided = d.decision === 'rejected' ? 'rejected' : yes >= a.needed || d.method === 'paper' ? 'approved' : null
    if (!decided) return false
    db.update('approvals', id, { status: decided })
    const approval = approvalById(db, id)
    for (const fn of answered) fn(db, approval)
    const line = { clientId: a.clientId, title: `${d.name} hat „${a.title}“ ${decided === 'approved' ? 'freigegeben' : 'abgelehnt'}`, href: `/m/${a.clientId}/freigaben/${id}` }
    notify(db, a.requestedBy ? { ...line, userId: a.requestedBy } : { ...line, to: 'firm', permission: `${a.area}:read`, except: d.userId })
    db.run("UPDATE notices SET readAt = ? WHERE href = ? AND readAt IS NULL AND userId IN (SELECT id FROM users WHERE kind = 'client')", [row.at, line.href])
    return true
  })
}

const imported = (db: Db, clientId: number, last: number) =>
  db.all<ApprovalRow & Answer>('SELECT a.*, w.* FROM approvalAnswers w JOIN approvals a ON a.id = w.approvalId WHERE w.clientId = ? AND w.id <= ? ORDER BY w.id', [clientId, last])
/** Answers from another installation: their key stayed there, so the chain cannot be recomputed here. This seal shows whether they are still as they arrived. */
export const sealImported = (db: Db, clientId: number, last: number): string =>
  createHmac('sha256', proofKey(db)).update(JSON.stringify(imported(db, clientId, last).map((r) => [r.ref, r.title, r.message, r.sha, r.needed, r.requestedAt, r.name, r.email, r.decision, r.comment, r.method, r.at, r.hash]))).digest('hex')

/** Recomputes the chain of a client; names the first answer that was changed. Of imported answers it only knows whether they changed since they came. */
export function verifyApprovals(db: Db, clientId: number): { checked: number; imported: number; brokenAt: number | null; reason: string | null } {
  const key = proofKey(db)
  const origin = originsOf(db, clientId).findLast((o) => o.approvals !== null)
  const last = origin?.last.approvalAnswers ?? 0
  let hash = ''
  let checked = 0
  const answers = db.all<Answer>('SELECT * FROM approvalAnswers WHERE clientId = ? ORDER BY id', [clientId])
  const count = answers.filter((w) => w.id <= last).length
  if (origin && sealImported(db, clientId, last) !== origin.approvals) return { checked, imported: count, brokenAt: answers[0]?.approvalId ?? 0, reason: 'Eine übernommene Freigabe wurde seit dem Einlesen verändert.' }
  for (const w of answers) {
    checked++
    const a = db.one<ApprovalRow>('SELECT * FROM approvals WHERE id = ?', [w.approvalId])
    if (!a) return { checked, imported: count, brokenAt: w.approvalId, reason: 'Die Anfrage fehlt.' }
    hash = w.id <= last ? w.hash : link(key, hash, a, w)
    if (hash !== w.hash) return { checked, imported: count, brokenAt: w.approvalId, reason: 'Der Eintrag wurde nachträglich verändert.' }
    if (a.documentId) {
      const doc = db.one<{ sha: string }>('SELECT sha FROM documents WHERE id = ?', [a.documentId])
      if (doc?.sha !== a.sha) return { checked, imported: count, brokenAt: a.id, reason: 'Das freigegebene Dokument ist nicht mehr dasselbe.' }
    }
  }
  return { checked, imported: count, brokenAt: null, reason: null }
}

const methods = { password: 'Passwort erneut eingegeben', totp: 'Einmalcode der Zwei-Faktor-Anmeldung', paper: 'Unterschrift auf Papier, von der Kanzlei erfasst' }
const proofKinds: Partial<Record<Area, DocumentKind>> = { steuern: 'tax', abschluss: 'report', lohn: 'payroll' }
const clock = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'medium' })

/** Files the proof as PDF beside the client's documents. */
export async function writeProof(db: Db, id: number): Promise<number> {
  const a = db.one<ApprovalRow>('SELECT * FROM approvals WHERE id = ?', [id])!
  const c = getClient(db, a.clientId)
  const doc = a.documentId ? getDocument(db, a.clientId, a.documentId) : null
  const answers = db.all<Answer>('SELECT * FROM approvalAnswers WHERE approvalId = ? ORDER BY id', [id])
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const fact = (label: string, value: string) => [{ text: label, style: 'muted' }, { text: value }]
  const bytes = await renderPdf({
    info: { title: `Nachweis ${a.title}` },
    content: [
      { text: firm.name, style: 'muted' },
      { text: a.status === 'approved' ? 'Nachweis der Freigabe' : 'Nachweis der Ablehnung', style: 'title', margin: [0, 2, 0, 12] },
      {
        layout: 'noBorders',
        table: {
          widths: [120, '*'],
          body: [fact('Mandant', `${c.name} (${c.number})`), fact('Gegenstand', a.title), ...(a.message ? [fact('Text der Anfrage', a.message)] : []), fact('Angefordert am', `${clock(a.requestedAt)} Uhr`), ...(doc ? [fact('Dokument', doc.name), fact('SHA-256 des Dokuments', a.sha!)] : [])],
        },
      },
      { text: 'Entscheidung', style: 'h2' },
      ...answers.map((w) => ({
        layout: plainTable, margin: [0, 0, 0, 10] as [number, number, number, number],
        table: { widths: [114, '*'], body: [fact(w.decision === 'approved' ? 'Freigegeben von' : 'Abgelehnt von', w.email ? `${w.name}, ${w.email}` : w.name), fact('Zeitpunkt', `${clock(w.at)} Uhr`), fact('Bestätigt durch', methods[w.method]), ...(w.comment ? [fact('Bemerkung', w.comment)] : []), fact('Prüfsumme', w.hash)] },
      })),
      { text: 'Jede Prüfsumme enthält die Anfrage, das Dokument, die Entscheidung und die Prüfsumme der vorigen Entscheidung dieses Mandanten. Eine spätere Änderung an einem dieser Teile fällt bei der Prüfung in OpenKanzlei auf (Freigaben, Nachweis prüfen).', color: ink.muted, fontSize: 8 },
    ],
  })
  return db.tx(() => {
    const proofId = saveDocument(db, { clientId: a.clientId, name: `Nachweis-Freigabe-${id}.pdf`, mime: 'application/pdf', bytes, kind: proofKinds[a.area] ?? 'letter', status: 'filed', folder: 'Freigaben', title: `Nachweis: ${a.title}`, date: today(), source: 'portal' })
    db.update('approvals', id, { proofId })
    return proofId
  })
}

const listSql = `SELECT a.*, d.name AS documentName, d.mime, u.name AS requestedByName FROM approvals a LEFT JOIN documents d ON d.id = a.documentId LEFT JOIN users u ON u.id = a.requestedBy`

export const approvalApi = {
  approvals: client('stammdaten:read', {}, (c) => {
    const rows = c.db.all<ApprovalRow & { documentName: string | null; mime: string | null; requestedByName: string | null }>(
      `${listSql} WHERE a.clientId = $clientId AND a.area IN (SELECT value FROM json_each($areas)) AND ($staff OR a.status <> 'withdrawn') ORDER BY a.status <> 'open', a.id DESC LIMIT 300`,
      { clientId: c.clientId, areas: readableAreas(c.db, c.user, c.clientId), staff: c.user.kind === 'staff' },
    )
    const answers = Map.groupBy(c.db.all<Answer>('SELECT * FROM approvalAnswers WHERE clientId = ? ORDER BY id', [c.clientId]), (w) => w.approvalId)
    const named = openNames(c)
    return rows.map((r) => ({ ...r, documentName: named(r.documentId, r.documentName), answers: (answers.get(r.id) ?? []).map(({ name, decision, comment, method, at, userId }) => ({ name, decision, comment, method, at, mine: userId === c.user.id })) }))
  }),
  approval: client('stammdaten:read', { id: zId }, (c, i) => {
    const a = loadApproval(c, i.id)
    const doc = a.documentId ? c.db.one<{ name: string; mime: string }>('SELECT name, mime FROM documents WHERE id = ?', [a.documentId]) : null
    const answers = c.db.all<Answer>('SELECT * FROM approvalAnswers WHERE approvalId = ? ORDER BY id', [a.id]).map(({ name, email, decision, comment, method, at, userId, hash }) => ({ name, email, decision, comment, method, at, hash, mine: userId === c.user.id }))
    return {
      ...a, documentName: openNames(c)(a.documentId, doc?.name ?? null), mime: doc?.mime ?? null, answers,
      mayAnswer: a.status === 'open' && mayApprove(c) && !answers.some((w) => w.mine),
      twoFactor: c.db.value('SELECT totpSecret FROM users WHERE id = ?', [c.user.id]) !== null,
      people: c.user.kind === 'staff' ? approvers(c.db, c.clientId, a.area).length : null,
    }
  }),
  /** The client's decision. Asks for the password or a code once more. */
  answerApproval: client('stammdaten:read', { id: zId, decision: z.enum(['approved', 'rejected']), comment: z.string().trim().max(2000).optional(), password: z.string().max(200).optional(), code: z.string().max(20).optional() }, async (c, i) => {
    loadApproval(c, i.id)
    if (!mayApprove(c)) throw new AppError(c.user.kind === 'staff' ? 'Freigeben kann nur der Mandant. Eine Unterschrift auf Papier können Sie erfassen.' : 'Sie dürfen für dieses Unternehmen nicht freigeben. Bitte fragen Sie Ihre Kanzlei.', undefined, 403)
    if (i.decision === 'rejected' && !i.comment) throw new AppError('Bitte schreiben Sie kurz, was nicht stimmt.', 'comment')
    const method = await confirmPerson(c, i, { field: 'comment', text: i.comment })
    const final = c.db.tx(() => {
      const done = record(c.db, i.id, { userId: c.user.id, name: c.user.name, email: c.user.email, decision: i.decision, comment: i.comment || null, method })
      c.audit(i.decision === 'approved' ? 'approve' : 'reject', 'approval', i.id, { method })
      return done
    })
    if (final) await writeProof(c.db, i.id)
    return { final }
  }),

  askApproval: client('stammdaten:write', { title: z.string().trim().min(3, 'Was soll freigegeben werden?').max(200), message: z.string().trim().max(5000).optional(), documentId: zId.nullable(), area: z.enum(areaNames), due: zDate.nullable(), needed: z.number().int().min(1).max(5).default(1) }, (c, i) => {
    requireStaff(c.user)
    if (i.documentId) {
      const doc = readDoc(c, i.documentId)
      if (doc.mime !== 'application/pdf') throw new AppError('Zur Freigabe geht nur ein PDF.', 'documentId')
      if (doc.source === 'portal' && doc.createdBy === c.user.id) ownUploads(c, c.clientId, [doc.id])
    }
    const id = requestApproval(c.db, { ...i, clientId: c.clientId, ref: `manual:${crypto.randomUUID()}`, userId: c.user.id })
    c.audit('request', 'approval', id, { title: i.title, documentId: i.documentId })
    return { id }
  }),
  withdrawRequest: client('stammdaten:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const a = loadApproval(c, i.id)
    if (a.status !== 'open') throw new AppError('Darüber ist schon entschieden.')
    c.db.update('approvals', a.id, { status: 'withdrawn' })
    c.audit('withdraw', 'approval', a.id)
    return true
  }),
  remindApproval: client('stammdaten:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const a = loadApproval(c, i.id)
    if (a.status !== 'open') throw new AppError('Darüber ist schon entschieden.')
    const people = remind(c.db, a)
    if (!people) throw new AppError('Beim Mandanten darf niemand freigeben. Bitte unter „Personen“ einen Zugang anlegen.')
    c.audit('remind', 'approval', a.id)
    return { people }
  }),
  /** The client signed on paper: closes the request with the name of who signed. */
  recordPaper: client('stammdaten:write', { id: zId, name: z.string().trim().min(3, 'Wer hat unterschrieben?').max(120), date: zDate, decision: z.enum(['approved', 'rejected']), comment: z.string().trim().max(2000).optional() }, async (c, i) => {
    requireStaff(c.user)
    const a = loadApproval(c, i.id)
    if (!c.can(`${a.area}:write`)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    if (i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
    c.db.tx(() => {
      record(c.db, a.id, { userId: c.user.id, name: i.name, email: '', decision: i.decision, method: 'paper', comment: [`Unterschrift vom ${formatDate(i.date)}, erfasst von ${c.user.name}.`, i.comment].filter(Boolean).join(' ') })
      c.audit('paper', 'approval', a.id, i)
    })
    await writeProof(c.db, a.id)
    return true
  }),
  verifyApprovals: client('stammdaten:read', {}, (c) => verifyApprovals(c.db, c.clientId)),
}

/** Tells everybody again who may answer and has not yet. Returns how many. */
function remind(db: Db, a: ApprovalRow): number {
  const done = new Set(db.all<{ userId: number }>('SELECT userId FROM approvalAnswers WHERE approvalId = ?', [a.id]).map((r) => r.userId))
  const people = approvers(db, a.clientId, a.area).filter((id) => !done.has(id))
  for (const userId of people) notify(db, { userId, clientId: a.clientId, title: `Erinnerung: ${a.title}${a.due ? `, bitte bis ${formatDate(a.due)}` : ''}`, href: `/m/${a.clientId}/freigaben/${a.id}` })
  db.update('approvals', a.id, { remindedAt: new Date().toISOString() })
  return people.length
}

/** Three days before the date and then once a week. */
export function remindApprovals(db: Db): void {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const due = db.all<ApprovalRow>(
    "SELECT * FROM approvals WHERE status = 'open' AND due IS NOT NULL AND date(due, '-3 days') <= $today AND (remindedAt < $week OR (remindedAt IS NULL AND requestedAt < $day))",
    { today: today(), week: ago(7), day: ago(1) },
  )
  for (const a of due) remind(db, a)
}
