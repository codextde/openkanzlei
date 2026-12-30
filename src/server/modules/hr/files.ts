import type { Db } from '../../db.ts'
import { AppError, type User } from '../../module.ts'
import { openTo } from '../files/service.ts'
import { type EmployeeDocument, employeeDocuments, employeeFolders } from '../payroll/service.ts'

export const fileFolders = [...employeeFolders.slice(0, 1), 'Zeugnisse und Schulungen', 'Abmahnungen', 'Gespräche und Ziele', ...employeeFolders.slice(1, 5), 'Arbeitszeit', 'Sonstiges'] as const

/** Who opened what in a personnel file; cannot be changed. */
export function logAccess(db: Db, clientId: number, employeeId: number, user: Pick<User, 'id' | 'name'>, action: string, doc: { id: number; title: string | null; name: string } | null): void {
  db.insert('hrFileAccess', { clientId, employeeId, documentId: doc?.id, name: doc?.title ?? doc?.name ?? 'Personalakte', action, userId: user.id, userName: user.name, at: new Date().toISOString() })
}
/** Papers limited to named people this person is not one of. */
export const closedTo = (db: Db, clientId: number, userId: number): Set<number> => new Set(db.all<{ id: number }>(`SELECT d.id FROM documents d WHERE d.clientId = ? AND d.limited = 1 AND NOT ${openTo(userId)}`, [clientId]).map((r) => r.id))
export function accessLog(db: Db, clientId: number, employeeId: number, userId: number) {
  const closed = closedTo(db, clientId, userId)
  return db
    .all<{ id: number; documentId: number | null; name: string; action: string; userName: string; at: string }>('SELECT id, documentId, name, action, userName, at FROM hrFileAccess WHERE clientId = ? AND employeeId = ? ORDER BY id DESC LIMIT 300', [clientId, employeeId])
    .map(({ documentId, ...r }) => (documentId && closed.has(documentId) ? { ...r, name: 'Beschränktes Dokument' } : r))
}

export function fileOf(db: Db, clientId: number, employeeId: number, documentId: number): EmployeeDocument {
  const doc = employeeDocuments(db, clientId, employeeId).find((d) => d.id === documentId)
  if (!doc) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
  return doc
}
export function changeFile(db: Db, clientId: number, employeeId: number, documentId: number, change: { folder: string; title: string; visible: boolean; expires: string | null }): void {
  fileOf(db, clientId, employeeId, documentId)
  db.run('UPDATE employeeDocuments SET folder = ?, visible = ?, expires = ? WHERE clientId = ? AND employeeId = ? AND documentId = ?', [change.folder, change.visible, change.expires, clientId, employeeId, documentId])
  db.update('documents', documentId, { title: change.title })
}
