import { z } from 'zod'
import { isChief } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type User, zId } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { readDoc, requireStaff } from './access.ts'
import type { Doc } from './store.ts'

const nameOf = (db: Db, id: number | null) => (id ? (db.value<string>('SELECT name FROM users WHERE id = ?', [id]) ?? 'Jemand') : 'Jemand')

export interface Lock {
  name: string
  at: string
  note: string | null
  mine: boolean
}
export const lockOf = (db: Db, doc: Doc, userId: number): Lock | null => (doc.lockedBy ? { name: nameOf(db, doc.lockedBy), at: doc.lockedAt!, note: doc.lockNote, mine: doc.lockedBy === userId } : null)
export const finalOf = (db: Db, doc: Pick<Doc, 'finalAt' | 'finalBy'>): { name: string; at: string } | null => (doc.finalAt ? { name: nameOf(db, doc.finalBy), at: doc.finalAt } : null)

/** Checked out by somebody else: read, but do not touch. */
export function requireUnlocked(db: Db, doc: Doc, userId: number): void {
  if (doc.lockedBy && doc.lockedBy !== userId) throw new AppError(`${nameOf(db, doc.lockedBy)} hat das Dokument ausgecheckt und arbeitet daran.`)
}
export function requireOpenVersion(doc: Pick<Doc, 'finalAt'>): void {
  if (doc.finalAt) throw new AppError('Diese Fassung ist festgeschrieben. Für Änderungen bitte eine neue Fassung hochladen.')
}
const free = { lockedBy: null, lockedAt: null, lockNote: null }
/** The new version is in: the lock goes, unless the person goes on working. */
export const releaseLock = (db: Db, id: number): void => void db.update('documents', id, free)

function mayFree(user: User, doc: Doc): boolean {
  return doc.lockedBy === user.id || isChief(user)
}

export const versionApi = {
  checkOut: client('belege:write', { id: zId, note: z.string().trim().max(200).nullable().default(null) }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    requireUnlocked(c.db, doc, c.user.id)
    if (['booked', 'approval', 'approved'].includes(doc.status)) throw new AppError(doc.status === 'booked' ? 'Zu diesem Beleg gibt es eine Buchung. Die Datei bleibt, wie sie ist.' : 'Dieser Beleg ist in der Freigabe. Bitte erst zurücknehmen.')
    c.db.update('documents', doc.id, { lockedBy: c.user.id, lockedAt: new Date().toISOString(), lockNote: i.note || null })
    c.audit('checkOut', 'document', doc.id, { reason: i.note })
    return true
  }),
  /** Back without a new version. The head of the firm can free what somebody left behind. */
  checkIn: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    if (!doc.lockedBy) throw new AppError('Dieses Dokument ist nicht ausgecheckt.')
    if (!mayFree(c.user, doc)) requireUnlocked(c.db, doc, c.user.id)
    releaseLock(c.db, doc.id)
    c.audit('checkIn', 'document', doc.id, { from: doc.lockedBy })
    if (doc.lockedBy !== c.user.id) notify(c.db, { userId: doc.lockedBy, clientId: c.clientId, title: `${c.user.name} hat „${doc.title ?? doc.name}“ zurückgegeben`, text: 'Das Dokument ist nicht mehr für Sie ausgecheckt.', href: `/m/${c.clientId}/dokumente?dokument=${doc.id}` })
    return true
  }),
  /** Fixes file and data of the current version for good. */
  finalise: client('belege:commit', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    requireStaff(c)
    for (const id of i.ids) {
      const doc = readDoc(c, id)
      const about = `„${doc.title ?? doc.name}“`
      if (doc.finalAt) throw new AppError(`${about} ist schon festgeschrieben.`)
      if (doc.lockedBy) throw new AppError(`${about} ist ausgecheckt. Bitte zuerst zurückgeben.`)
      if (doc.readState === 'waiting') throw new AppError(`${about} wird gerade noch gelesen.`)
      if (doc.status === 'approval') throw new AppError(`${about} ist in der Freigabe.`)
      c.db.update('documents', id, { finalAt: new Date().toISOString(), finalBy: c.user.id })
      c.audit('finalise', 'document', id, { version: doc.version, sha: doc.sha })
    }
    return i.ids.length
  }),
}
