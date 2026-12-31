import { z } from 'zod'
import { allowed, colleague, isChief, known, loadUser, visibleClients, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Ctx, firm, self, zId } from '../../module.ts'
import { checkJson, jsonText } from '../../rows.ts'
import { notify } from '../portal/service.ts'
import { mayRead, readDoc, requireStaff } from './access.ts'
import type { Doc } from './store.ts'

export interface Named {
  id: number
  name: string
}
/** The few who may see a limited document; null when everybody with the right may. */
export interface Limit {
  people: Named[]
  groups: Named[]
}
export function limitOf(db: Db, doc: Pick<Doc, 'id' | 'limited'>): Limit | null {
  if (!doc.limited) return null
  return {
    people: db.all("SELECT u.id, u.name FROM documentAccess a JOIN users u ON u.id = a.refId WHERE a.documentId = ? AND a.kind = 'user' ORDER BY u.name", [doc.id]),
    groups: db.all("SELECT g.id, g.name FROM documentAccess a JOIN documentGroups g ON g.id = a.refId WHERE a.documentId = ? AND a.kind = 'group' ORDER BY g.name", [doc.id]),
  }
}

export const membersOf = (db: Db, groupId: number): number[] => db.all<{ userId: number }>('SELECT m.userId FROM documentGroupMembers m JOIN users u ON u.id = m.userId WHERE m.groupId = ? AND u.active = 1', [groupId]).map((r) => r.userId)

/** Limits a document to people and groups; without any it is open again to everybody with the right. */
function limit(c: Ctx, doc: Doc, people: number[], groups: number[]): void {
  c.db.run('DELETE FROM documentAccess WHERE documentId = ?', [doc.id])
  for (const id of new Set(people)) c.db.insert('documentAccess', { documentId: doc.id, kind: 'user', refId: id })
  for (const id of new Set(groups)) c.db.insert('documentAccess', { documentId: doc.id, kind: 'group', refId: id })
  const limited = people.length + groups.length > 0
  c.db.update('documents', doc.id, { limited })
  // Whoever does not see the document must be told now, not when it is too late to help.
  const all = [...new Set([...people, ...groups.flatMap((g) => membersOf(c.db, g))])]
  if (limited && !all.some((id) => mayRead(c.db, id, doc))) throw new AppError('Von diesen Personen darf niemand die Dokumente dieses Mandanten sehen. Bitte mindestens eine Person mit dem Recht dazu wählen.', 'people')
}

export const sharingApi = {
  /** Who can be named: people who may see documents of this client at all. */
  limitChoices: client('belege:read', {}, (c) => {
    requireStaff(c)
    const people = c.db.all<Named & { kind: string }>("SELECT id, name, kind FROM users WHERE active = 1 AND kind IN ('staff','client') ORDER BY name").filter((u) => {
      const user = loadUser(c.db, u.id)!
      return user.kind === 'staff' ? allowed(c.db, user, 'belege:read', c.clientId) : hasAccess(c.db, u.id, c.clientId)
    })
    return { people: people.map(({ kind, ...p }) => ({ ...p, side: kind === 'client' ? ('client' as const) : ('firm' as const) })), groups: groupsOf(c) }
  }),
  setLimit: client('belege:write', { ids: z.array(zId).min(1).max(500), people: z.array(zId).max(50), groups: z.array(zId).max(20) }, (c, i) => {
    requireStaff(c)
    if (i.people.some((id) => !loadUser(c.db, id)) || i.groups.some((id) => !c.db.value('SELECT 1 FROM documentGroups WHERE id = ?', [id]))) throw new AppError('Diese Person oder Gruppe gibt es nicht mehr.', 'people')
    for (const id of i.ids) {
      const doc = readDoc(c, id)
      limit(c, doc, i.people, i.groups)
      c.audit('limit', 'document', id, { people: i.people, groups: i.groups })
    }
    return i.ids.length
  }),

  documentGroups: self({}, (c) => (c.user.kind === 'staff' ? groupsOf(c) : [])),
  /** Staff who can be a member. */
  colleagues: self({}, (c) => (c.user.kind === 'staff' ? c.db.all<Named>(`SELECT id, name FROM users WHERE active = 1 AND kind = 'staff' AND ${known(c.user)} ORDER BY name`) : [])),
  saveDocumentGroup: firm('kanzlei:write', { id: zId.nullable().default(null), name: z.string().trim().min(2, 'Name fehlt').max(60), people: z.array(zId).min(1, 'Bitte mindestens eine Person wählen').max(200) }, (c, i) => {
    if ((i.id && !groupsOf(c).some((g) => g.id === i.id)) || i.people.some((id) => !c.db.value(`SELECT 1 FROM users WHERE id = ? AND kind = 'staff' AND ${colleague(c.user)}`, [id]))) throw new AppError('Diese Person oder Gruppe gibt es nicht.', undefined, 404)
    if (c.db.value('SELECT 1 FROM documentGroups WHERE name = ? AND id IS NOT ?', [i.name, i.id])) throw new AppError('Eine Gruppe mit diesem Namen gibt es schon.', 'name')
    // A group opens limited papers: nobody may let themselves in this way.
    if (i.id && !isChief(c.user) && c.db.value("SELECT 1 FROM documentAccess WHERE kind = 'group' AND refId = ? LIMIT 1", [i.id]) && !membersOf(c.db, i.id).includes(c.user.id)) throw new AppError('Diese Gruppe schützt Dokumente. Ändern können sie ihre Mitglieder und die Kanzleileitung.', undefined, 403)
    const before = i.id ? membersOf(c.db, i.id) : []
    const id = i.id ?? c.db.insert('documentGroups', { name: i.name, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (i.id) c.db.update('documentGroups', id, { name: i.name })
    c.db.run('DELETE FROM documentGroupMembers WHERE groupId = ?', [id])
    for (const userId of new Set(i.people)) c.db.insert('documentGroupMembers', { groupId: id, userId })
    c.audit('save', 'documentGroup', id, { name: i.name, people: i.people, before })
    if (i.id && c.db.value("SELECT 1 FROM documentAccess WHERE kind = 'group' AND refId = ? LIMIT 1", [id])) for (const userId of before) notify(c.db, { userId, title: `${c.user.name} hat die Gruppe „${i.name}“ geändert`, text: 'Sie schützt beschränkte Dokumente.', href: '/dokumente?bereich=zugriff', except: c.user.id })
    return id
  }),
  removeDocumentGroup: firm('kanzlei:write', { id: zId }, (c, i) => {
    if (!groupsOf(c).some((g) => g.id === i.id)) throw new AppError('Diese Gruppe gibt es nicht.', undefined, 404)
    const used = c.db.value<number>("SELECT COUNT(*) FROM documentAccess WHERE kind = 'group' AND refId = ?", [i.id]) ?? 0
    if (used > 0) throw new AppError(`Diese Gruppe schützt ${used === 1 ? 'ein Dokument' : `${used} Dokumente`}. Bitte dort zuerst andere Personen eintragen.`)
    checkJson(c.db, 'Umlauf', 'documentFlows', 'stages', 'archived = 0')
    const flows = c.db.all<{ name: string }>("SELECT f.name FROM documentFlows f WHERE f.archived = 0 AND EXISTS (SELECT 1 FROM json_each(f.stages) s, json_each(json_extract(s.value, '$.groups')) g WHERE g.value = ?)", [i.id])
    // Also for a paper on its way, whose next steps still name the group. A later group could get the same number.
    checkJson(c.db, 'Umlauf', 'documentRunSteps', 'groups', "status = 'waiting'")
    flows.push(...c.db.all<{ name: string }>(`SELECT r.name FROM documentRunSteps s JOIN documentRuns r ON r.id = s.runId, json_each(${jsonText('s.groups', '[]')}) g WHERE s.status = 'waiting' AND r.status = 'open' AND g.value = ?`, [i.id]))
    if (flows.length > 0) throw new AppError(`Der Umlauf „${flows[0]!.name}“ braucht diese Gruppe noch.`)
    c.audit('delete', 'documentGroup', i.id)
    return c.db.remove('documentGroups', i.id) > 0
  }),

  /** Limited papers whose people have all left, or all others for the head of the firm: only that they exist, not what they are. */
  limitedDocuments: self({}, (c) => {
    if (!isChief(c.user)) return []
    return c.db
      .all<{ id: number; clientId: number; clientName: string; createdAt: string; limited: number }>('SELECT d.id, d.clientId, m.name AS clientName, d.createdAt, d.limited FROM documents d JOIN clients m ON m.id = d.clientId WHERE d.limited = 1 AND d.deletedAt IS NULL AND d.clientId IN (SELECT value FROM json_each(?)) ORDER BY d.id DESC LIMIT 500', [JSON.stringify(visibleClients(c.db, c.user, 'belege:read'))])
      .map((d) => {
        const { people, groups } = limitOf(c.db, d)!
        const able = [...new Set([...people.map((p) => p.id), ...groups.flatMap((g) => membersOf(c.db, g.id))])].filter((id) => mayRead(c.db, id, d))
        return { id: d.id, clientId: d.clientId, clientName: d.clientName, createdAt: d.createdAt, people: people.map((p) => p.name), groups: groups.map((g) => g.name), mine: able.includes(c.user.id), orphan: able.length === 0 }
      })
  }),
  /** The head of the firm lets themselves in, e.g. when somebody left. It is written down and everybody concerned hears of it. */
  takeAccess: firm('belege:write', { id: zId, reason: z.string().trim().min(5, 'Bitte den Grund nennen').max(300) }, (c, i) => {
    if (!isChief(c.user)) throw new AppError('Das kann nur die Kanzleileitung.', undefined, 403)
    const doc = c.db.one<Doc>('SELECT * FROM documents WHERE id = ? AND limited = 1 AND clientId IS NOT NULL', [i.id])
    if (!doc || !c.can('belege:read', doc.clientId!)) throw new AppError('Dieses Dokument ist nicht beschränkt.')
    const { people, groups } = limitOf(c.db, doc)!
    c.db.run("INSERT OR IGNORE INTO documentAccess (documentId, kind, refId) VALUES (?, 'user', ?)", [doc.id, c.user.id])
    writeAudit(c.db, c.user.id, doc.clientId, 'takeAccess', 'document', doc.id, { reason: i.reason })
    for (const userId of new Set([...people.map((p) => p.id), ...groups.flatMap((g) => membersOf(c.db, g.id))])) notify(c.db, { userId, clientId: doc.clientId, title: `${c.user.name} hat Zugriff auf ein beschränktes Dokument genommen`, text: `${doc.title ?? doc.name}. Grund: ${i.reason}`, href: `/m/${doc.clientId}/dokumente?dokument=${doc.id}`, except: c.user.id })
    return { clientId: doc.clientId! }
  }),
}

const hasAccess = (db: Db, userId: number, clientId: number) => db.value('SELECT 1 FROM clientAccess WHERE userId = ? AND clientId = ?', [userId, clientId]) !== null

export interface DocumentGroup extends Named {
  people: Named[]
}
/** A group with people this site does not know is none of its business. */
export const groupsOf = ({ db, user }: Pick<Ctx, 'db' | 'user'>): DocumentGroup[] =>
  db.all<Named>(`SELECT id, name FROM documentGroups g WHERE NOT EXISTS (SELECT 1 FROM documentGroupMembers m JOIN users u ON u.id = m.userId WHERE m.groupId = g.id AND NOT ${known(user, 'u')}) ORDER BY name`).map((g) => ({ ...g, people: db.all<Named>('SELECT u.id, u.name FROM documentGroupMembers m JOIN users u ON u.id = m.userId WHERE m.groupId = ? AND u.active = 1 ORDER BY u.name', [g.id]) }))
