import { allowed, loadUser } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, type Permission, type User } from '../../module.ts'
import { type DocumentKind, getDocument } from '../files/service.ts'
import { substitutesOf } from '../system/service.ts'

export interface ApprovalInput {
  clientId: number
  title: string
  /** What the client reads before deciding. */
  message?: string
  /** PDF to approve. */
  documentId?: number | null
  /** Unique key of the source: "filing:88", "accounts:7:2026". A new request with the same ref replaces an open one. */
  ref: string
  due?: string | null
  userId?: number | null
  /** Who may see it; taken from the document or the ref when missing. */
  area?: Area
  /** How many people must release it; one by default, or what the client's settings say. */
  needed?: number
}
export interface Approval {
  id: number
  clientId: number
  ref: string
  title: string
  status: 'open' | 'approved' | 'rejected' | 'withdrawn'
  answeredBy: string | null
  answeredAt: string | null
  comment: string | null
}

const kindAreas: Partial<Record<DocumentKind, Area>> = { payroll: 'lohn', tax: 'steuern', assessment: 'steuern', report: 'rewe', bank: 'bank' }
const refAreas: Record<string, Area> = { filing: 'steuern', tax: 'steuern', return: 'steuern', accounts: 'abschluss', closing: 'abschluss', payment: 'bank', payments: 'bank', payroll: 'lohn', letter: 'stammdaten', document: 'belege' }
export const areaOfKind = (kind: DocumentKind): Area => kindAreas[kind] ?? 'belege'

/** Asks the client to release something (tax return, annual accounts, payment run). */
export function requestApproval(db: Db, r: ApprovalInput): number {
  return db.tx(() => {
    const doc = r.documentId ? getDocument(db, r.clientId, r.documentId) : null
    const area = r.area ?? refAreas[r.ref.split(':')[0]!] ?? (doc ? areaOfKind(doc.kind) : 'steuern')
    withdrawApproval(db, r.ref)
    const settings = db.value<number>("SELECT json_extract(settings, '$.portal.approvers') FROM clients WHERE id = ?", [r.clientId])
    const id = db.insert('approvals', {
      clientId: r.clientId, ref: r.ref, area, title: r.title, message: r.message, documentId: doc?.id, sha: doc?.sha, due: r.due,
      needed: Math.max(1, r.needed ?? settings ?? 1), requestedBy: r.userId, requestedAt: new Date().toISOString(),
    })
    for (const userId of approvers(db, r.clientId, area)) addNotice(db, userId, { clientId: r.clientId, title: `Bitte freigeben: ${r.title}`, href: `/m/${r.clientId}/freigaben/${id}` })
    return id
  })
}

/** Takes back an open request, e.g. because the return changed. Unknown refs are ignored. */
export function withdrawApproval(db: Db, ref: string): void {
  db.run("UPDATE approvals SET status = 'withdrawn' WHERE ref = ? AND status = 'open'", [ref])
}

const approvalSql = `SELECT a.id, a.clientId, a.ref, a.title, a.status, w.name AS answeredBy, w.at AS answeredAt, w.comment FROM approvals a
  LEFT JOIN approvalAnswers w ON w.id = (SELECT MAX(id) FROM approvalAnswers WHERE approvalId = a.id)`

/** The latest request with this ref. */
export function approvalFor(db: Db, ref: string): Approval | null {
  return db.one<Approval>(`${approvalSql} WHERE a.ref = ? ORDER BY a.id DESC LIMIT 1`, [ref])
}
export function approvalById(db: Db, id: number): Approval {
  return db.one<Approval>(`${approvalSql} WHERE a.id = ?`, [id])!
}

/** People of the client who may release something in this area. */
export const approvers = (db: Db, clientId: number, area: Area): number[] =>
  db
    .all<{ userId: number }>("SELECT a.userId FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.clientId = ? AND a.approve = 1 AND u.kind = 'client' AND u.active = 1", [clientId])
    .map((r) => r.userId)
    .filter((id) => mayRead(db, id, clientId, `${area}:read`))

type Listener = (db: Db, approval: Approval) => void
export const answered: Listener[] = []
/** Called inside the transaction when the client answered. */
export const onApprovalAnswered = (fn: Listener) => void answered.push(fn)

/** A line in the client's or a colleague's inbox. */
export interface NoticeInput {
  /** One person, or everybody with access to the client. */
  userId?: number | null
  clientId?: number | null
  title: string
  text?: string
  /** Path in the app: "/m/7/belege". */
  href?: string
  /** With clientId: only the people of the client, or only those of the firm who look after it. */
  to?: 'client' | 'firm'
  /** With clientId: only people with this right. */
  permission?: Permission
  /** Who caused it; gets no line. */
  except?: number | null
}
export function notify(db: Db, n: NoticeInput): void {
  const people = n.userId ? [n.userId] : n.clientId ? peopleOf(db, n.clientId, n.to, n.permission) : []
  for (const userId of new Set(people)) if (userId !== n.except) addNotice(db, userId, n)
}

/** A line for each person, and for whoever stands in for them today. */
export function tell(db: Db, people: number[], line: { clientId: number; title: string; text?: string; href: string }, able: (userId: number) => boolean = () => true): void {
  for (const userId of people) {
    notify(db, { ...line, userId })
    const name = db.value<string>('SELECT name FROM users WHERE id = ?', [userId])
    for (const other of substitutesOf(db, userId)) if (!people.includes(other) && able(other)) notify(db, { ...line, userId: other, title: `${line.title} (für ${name})` })
  }
}

function addNotice(db: Db, userId: number, n: Pick<NoticeInput, 'clientId' | 'title' | 'text' | 'href'>) {
  // The same unread line once is enough.
  if (db.value('SELECT id FROM notices WHERE userId = ? AND readAt IS NULL AND title = ? AND href IS ?', [userId, n.title, n.href ?? null])) return
  db.insert('notices', { userId, clientId: n.clientId, title: n.title, text: n.text, href: n.href, createdAt: new Date().toISOString() })
}

export const mayRead = (db: Db, userId: number, clientId: number, permission: Permission): boolean => {
  const user = loadUser(db, userId)
  return user !== null && allowed(db, user, permission, clientId)
}

/** The people of the client, and those of the firm who look after it: assigned ones, otherwise everybody who works on all clients. For somebody who does that, a group only adds rights. */
export function peopleOf(db: Db, clientId: number, side?: 'client' | 'firm', permission: Permission = 'stammdaten:read'): number[] {
  const rows = db.all<{ id: number; kind: User['kind']; assigned: number }>(
    `SELECT u.id, u.kind, a.userId IS NOT NULL OR (u.allClients = 0 AND EXISTS (SELECT 1 FROM clientGroupMembers m JOIN clientGroupAccess g ON g.groupId = m.groupId WHERE m.clientId = $clientId AND g.userId = u.id)) AS assigned
     FROM users u LEFT JOIN clientAccess a ON a.userId = u.id AND a.clientId = $clientId WHERE u.active = 1 AND (u.kind = 'staff' OR (u.kind = 'client' AND a.userId IS NOT NULL))`,
    { clientId },
  ).filter((r) => mayRead(db, r.id, clientId, permission))
  const staff = rows.filter((r) => r.kind === 'staff')
  const assigned = staff.filter((r) => r.assigned)
  const firm = assigned.length ? assigned : staff
  return [...(side === 'firm' ? [] : rows.filter((r) => r.kind === 'client')), ...(side === 'client' ? [] : firm)].map((r) => r.id)
}

export interface ClientRequest {
  clientId: number
  /** question: answered with text. document: answered with files. */
  kind: 'question' | 'document'
  title: string
  text?: string | null
  due?: string | null
  area?: Area
  /** Unique key of the source: "entry:812". An open request with the same ref is updated. */
  ref?: string | null
  userId?: number | null
}

/** Puts a question or a missing document on the client's list ("Offen für Sie"). */
export function askClient(db: Db, r: ClientRequest): number {
  const area = r.area ?? 'belege'
  const open = r.ref ? db.value<number>("SELECT id FROM portalRequests WHERE ref = ? AND status = 'open'", [r.ref]) : null
  if (open) {
    db.update('portalRequests', open, { title: r.title, text: r.text, due: r.due })
    return open
  }
  const id = db.insert('portalRequests', { clientId: r.clientId, area, kind: r.kind, title: r.title, text: r.text, ref: r.ref, due: r.due, createdBy: r.userId, createdAt: new Date().toISOString() })
  notify(db, { clientId: r.clientId, to: 'client', permission: `${area}:read`, title: r.kind === 'question' ? 'Ihre Kanzlei hat eine Frage' : 'Ihre Kanzlei braucht Unterlagen', href: `/m/${r.clientId}/anfragen`, except: r.userId })
  return id
}

/** Ticks off a request of askClient, e.g. when the receipt arrived another way. */
export function finishRequest(db: Db, ref: string): void {
  db.run("UPDATE portalRequests SET status = 'done' WHERE ref = ? AND status IN ('open','answered')", [ref])
}

export interface ShareInput {
  clientId: number
  documentId: number
  folder?: string
  note?: string | null
  userId?: number | null
}

/** Shows a stored document to the client (report, assessment, letter) under "Dokumente" and tells them. */
export function shareWithClient(db: Db, s: ShareInput): number {
  const doc = getDocument(db, s.clientId, s.documentId)
  const area = areaOfKind(doc.kind)
  const existing = db.value<number>('SELECT id FROM portalShares WHERE documentId = ?', [doc.id])
  if (existing) return existing
  const id = db.insert('portalShares', { clientId: s.clientId, documentId: doc.id, area, folder: s.folder ?? folderOfKind[doc.kind] ?? 'Sonstiges', side: 'firm', note: s.note, createdBy: s.userId, createdAt: new Date().toISOString() })
  notify(db, { clientId: s.clientId, to: 'client', permission: `${area}:read`, title: `Neues Dokument: ${doc.title ?? doc.name}`, href: `/m/${s.clientId}/austausch`, except: s.userId })
  return id
}
export const folderOfKind: Partial<Record<DocumentKind, string>> = { report: 'Auswertungen', tax: 'Steuern', assessment: 'Steuern', payroll: 'Lohn', contract: 'Verträge', letter: 'Schriftverkehr', bank: 'Bank' }

export function requireStaff(user: User): void {
  if (user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei.', undefined, 403)
}

/** Ids of the people who released a request; for a signature on paper the person of the firm who recorded it. */
export const releasedBy = (db: Db, id: number): number[] => db.all<{ userId: number }>("SELECT userId FROM approvalAnswers WHERE approvalId = ? AND decision = 'approved'", [id]).map((r) => r.userId)

/** Takes back an open request of askClient, because its reason is gone. */
export function withdrawRequest(db: Db, ref: string): void {
  db.run("UPDATE portalRequests SET status = 'withdrawn' WHERE ref = ? AND status = 'open'", [ref])
}
/** Accepts the answer to one request. */
export function settleRequest(db: Db, clientId: number, id: number): void {
  db.run("UPDATE portalRequests SET status = 'done' WHERE id = ? AND clientId = ?", [id, clientId])
}
/** Asks the same thing again and says why. */
export function reopenRequest(db: Db, clientId: number, id: number, text: string): void {
  const r = db.one<{ title: string; area: Area }>('SELECT title, area FROM portalRequests WHERE id = ? AND clientId = ?', [id, clientId])
  if (!r) throw new AppError('Diese Anfrage gibt es nicht.', undefined, 404)
  db.update('portalRequests', id, { status: 'open', text })
  notify(db, { clientId, to: 'client', permission: `${r.area}:read`, title: `Rückfrage: ${r.title}`, href: `/m/${clientId}/anfragen` })
}
