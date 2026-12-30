import { addDays, today, year } from '../../../core/dates.ts'
import { isWorkday, type Place } from '../../../core/tax/deadlines.ts'
import type { CalendarEvent } from '../../../core/practice/ics.ts'
import type { Db } from '../../db.ts'
import type { User } from '../../module.ts'
import { type contactRoles, type DeadlineKind, deadlineKinds, type EngagementKind } from './kinds.ts'
import { placeOf } from './place.ts'

export { type DeadlineKind, deadlineKinds }

export interface DeadlineInput {
  clientId: number | null
  kind: DeadlineKind
  title: string
  due: string
  /** Statutory deadlines that cannot be extended (objections, court) need a second look before they are ticked off. */
  strict?: boolean
  /** Unique key of the source: "ustva:7:2026-11". The same ref updates the deadline instead of adding one. */
  ref: string
  userId?: number | null
}

export interface DeadlineRow {
  id: number
  clientId: number | null
  kind: DeadlineKind
  title: string
  /** Day the period started: receipt of an assessment, for instance. */
  received: string | null
  due: string
  /** Vorfrist. */
  notice: string
  strict: number
  ref: string | null
  source: 'manual' | 'plan' | 'module' | 'post'
  /** What the source last asked for; a day moved by hand survives as long as the source repeats itself. */
  sourceDue: string | null
  userId: number | null
  /** check: done, but the second look is missing. void: struck off with a reason. */
  status: 'open' | 'check' | 'done' | 'void'
  doneAt: string | null
  doneBy: number | null
  checkedAt: string | null
  checkedBy: number | null
  extensionUntil: string | null
  extensionState: 'requested' | 'granted' | 'rejected' | null
  extensionPostId: number | null
  note: string | null
  createdAt: string
  createdBy: number | null
}

/** Days between Vorfrist and deadline. */
const noticeDays: Record<DeadlineKind, number> = { ustva: 3, zm: 3, oss: 5, lsta: 3, sv: 3, payroll: 3, return: 28, accounts: 28, publication: 28, objection: 7, payment: 5, court: 7, other: 7 }

/** Falls on a day somebody is in the office, at the latest the usual number of days before. */
export function noticeFor(kind: DeadlineKind, due: string, place: Place): string {
  let day = addDays(due, -noticeDays[kind])
  while (!isWorkday(day, place)) day = addDays(day, -1)
  return day
}

export function logDeadline(db: Db, deadlineId: number, action: string, userId: number | null, reason: string | null = null, data?: unknown): void {
  db.insert('deadlineLog', { deadlineId, at: new Date().toISOString(), userId, action, reason, data: data === undefined ? null : JSON.stringify(data) })
}

const engagementOf: Partial<Record<DeadlineKind, EngagementKind>> = {
  ustva: 'bookkeeping', zm: 'bookkeeping', oss: 'bookkeeping', lsta: 'payroll', sv: 'payroll', payroll: 'payroll', accounts: 'accounts', publication: 'accounts', return: 'returns', payment: 'returns', objection: 'returns',
}

/** Who looks after this kind of work for the client. */
export function responsibleFor(db: Db, clientId: number | null, kind: DeadlineKind, inYear: number): number | null {
  if (clientId === null) return null
  return db.value<number>('SELECT userId FROM engagements WHERE clientId = $clientId AND userId IS NOT NULL ORDER BY kind = $kind DESC, abs(year - $year), id LIMIT 1', { clientId, kind: engagementOf[kind] ?? '', year: inYear })
}

export function addDeadline(db: Db, d: DeadlineInput & { source: DeadlineRow['source']; received?: string | null; notice?: string; note?: string | null; createdBy?: number | null }): number {
  const id = db.insert('deadlines', {
    clientId: d.clientId, kind: d.kind, title: d.title, received: d.received, due: d.due, notice: d.notice ?? noticeFor(d.kind, d.due, placeOf(db, d.clientId)), strict: d.strict ?? false, ref: d.ref || null, source: d.source, sourceDue: d.due,
    userId: d.userId === undefined ? responsibleFor(db, d.clientId, d.kind, year(d.due)) : d.userId, note: d.note, createdAt: new Date().toISOString(), createdBy: d.createdBy ?? null,
  })
  logDeadline(db, id, 'created', d.createdBy ?? null, null, { due: d.due })
  applyDemand(db, id, d)
  return id
}
/** An order of the tax office counts for every return of that year, also for one that enters the book later (§ 149 Abs. 4 Satz 7 AO). */
function applyDemand(db: Db, id: number, d: DeadlineInput): void {
  const [, taxYear] = /^return:\d+:(?:est|kst|gewst|ust|fest):(\d{4})$/.exec(d.ref ?? '') ?? []
  const due = taxYear && db.value<string>('SELECT due FROM returnDemands WHERE clientId = ? AND taxYear = ? AND removedAt IS NULL', [d.clientId, Number(taxYear)])
  if (!due || due >= d.due) return
  db.update('deadlines', id, { due, notice: noticeFor(d.kind, due, placeOf(db, d.clientId)) })
  logDeadline(db, id, 'moved', null, 'Vorab angefordert (§ 149 Abs. 4 AO)', { from: d.due, to: due })
}

/** The day that counts now, after orders, extensions and moves by hand. */
export const dueInBook = (db: Db, ref: string): string | null => db.value<string>("SELECT due FROM deadlines WHERE ref = ? AND status <> 'void'", [ref])

/** An assessment can reach the book twice, by post and with the taxes. It stays one deadline. */
export const sameObjection = (db: Db, clientId: number | null, title: string, due: string) => db.one<DeadlineRow>("SELECT * FROM deadlines WHERE clientId IS ? AND kind = 'objection' AND title = ? AND due = ? AND status <> 'void'", [clientId, title, due])
function adopt(db: Db, d: DeadlineInput): DeadlineRow | null {
  const twin = d.kind === 'objection' ? sameObjection(db, d.clientId, d.title, d.due) : null
  if (!twin || twin.source !== 'post') return null
  db.update('deadlines', twin.id, { ref: d.ref, source: 'module', sourceDue: d.due })
  return db.one<DeadlineRow>('SELECT * FROM deadlines WHERE id = ?', [twin.id])
}

/** Enters a deadline in the firm's deadline book or moves it. */
export function setDeadline(db: Db, deadline: DeadlineInput): number {
  const row = db.one<DeadlineRow>('SELECT * FROM deadlines WHERE ref = ?', [deadline.ref]) ?? adopt(db, deadline)
  if (!row) return addDeadline(db, { ...deadline, source: 'module' })
  // Done and struck off entries are history.
  if (row.status !== 'open') return row.id
  const moved = deadline.due !== (row.sourceDue ?? row.due)
  db.update('deadlines', row.id, {
    title: deadline.title, kind: deadline.kind, strict: deadline.strict ?? Boolean(row.strict), userId: deadline.userId === undefined ? row.userId : deadline.userId, source: 'module',
    ...(moved ? { due: deadline.due, sourceDue: deadline.due, notice: noticeFor(deadline.kind, deadline.due, placeOf(db, row.clientId)) } : {}),
  })
  if (moved) logDeadline(db, row.id, 'moved', null, 'Neu berechnet', { from: row.due, to: deadline.due })
  return row.id
}

/** Marks the deadline with this ref as done, e.g. after a return was filed. Unknown refs are ignored. */
export function finishDeadline(db: Db, ref: string, userId: number | null = null): void {
  const row = db.one<DeadlineRow>("SELECT * FROM deadlines WHERE ref = ? AND status = 'open'", [ref])
  if (!row) return
  db.update('deadlines', row.id, { status: row.strict ? 'check' : 'done', doneAt: new Date().toISOString(), doneBy: userId })
  logDeadline(db, row.id, 'done', userId, null, { on: today() })
}

export interface FeedRequest {
  user: User
  /** Clients the person may see. */
  clientIds: number[]
  /** The whole firm or only what the person looks after. */
  all: boolean
  /** Without it no names of clients or parties may leave the firm. */
  names: boolean
}
const sources: ((db: Db, r: FeedRequest) => CalendarEvent[])[] = []
/** Adds dates of another module, such as hearings, to everybody's calendar subscription. What is in the deadline book is there already. */
export const deadlineFeed = (source: (typeof sources)[number]): void => void sources.push(source)
export const feedEvents = (db: Db, r: FeedRequest): CalendarEvent[] => sources.flatMap((source) => source(db, r))

export interface NewContact {
  clientId: number
  role: keyof typeof contactRoles
  name: string
  share?: number | null
  email?: string | null
  phone?: string | null
  birthday?: string | null
  street?: string | null
  zip?: string | null
  city?: string | null
  beneficial?: boolean
}
/** A person around the client, e.g. from the form a new client fills in. */
export const addContact = (db: Db, contact: NewContact): number => db.insert('clientContacts', { ...contact, createdAt: new Date().toISOString() })
