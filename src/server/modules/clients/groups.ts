import { z } from 'zod'
import { type Db, json } from '../../db.ts'
import { AppError, type Ctx, type Permissions, siteAdmin, zId } from '../../module.ts'
import { zPerms } from '../system/people.ts'

/** Groups of clients. Who is entered at a group has its rights at all of its clients, also at those added later. */
export interface ClientGroup {
  id: number
  name: string
  siteId: number | null
  clients: { id: number; number: number; name: string }[]
  people: { id: number; name: string; perms: Permissions }[]
}

/** An administrator of a site knows only the groups made for it. */
const groupHere = (c: Ctx, id: number) => c.db.one<{ id: number; name: string; siteId: number | null }>('SELECT id, name, siteId FROM clientGroups WHERE id = $id AND ($site IS NULL OR siteId = $site)', { id, site: c.user.siteId })
const listOf = (db: Db, g: { id: number; name: string; siteId: number | null }): ClientGroup => ({
  ...g,
  clients: db.all<ClientGroup['clients'][number]>('SELECT c.id, c.number, c.name FROM clientGroupMembers m JOIN clients c ON c.id = m.clientId WHERE m.groupId = ? ORDER BY c.number', [g.id]),
  people: db.all<{ id: number; name: string; perms: string }>('SELECT u.id, u.name, a.perms FROM clientGroupAccess a JOIN users u ON u.id = a.userId WHERE a.groupId = ? AND u.active = 1 ORDER BY u.name', [g.id]).map((p) => ({ ...p, perms: json<Permissions>(p.perms, {}) })),
})

export const groupApi = {
  groups: siteAdmin({}, (c) => c.db.all<{ id: number; name: string; siteId: number | null }>('SELECT id, name, siteId FROM clientGroups WHERE $site IS NULL OR siteId = $site ORDER BY name', { site: c.user.siteId }).map((g) => listOf(c.db, g))),
  saveGroup: siteAdmin({ id: zId.optional(), name: z.string().trim().min(2, 'Name fehlt').max(80), clientIds: z.array(zId).min(1, 'Bitte mindestens einen Mandanten wählen').max(5000), people: z.array(z.object({ userId: zId, perms: zPerms })).max(500) }, (c, i) => {
    const before = i.id ? groupHere(c, i.id) : null
    if (i.id && !before) throw new AppError('Diese Gruppe gibt es nicht.', undefined, 404)
    if (c.db.value('SELECT 1 FROM clientGroups WHERE name = ? AND id IS NOT ?', [i.name, i.id])) throw new AppError('Eine Gruppe mit diesem Namen gibt es schon.', 'name')
    const site = before ? before.siteId : c.user.siteId
    for (const id of i.clientIds) if (!c.db.value('SELECT 1 FROM clients WHERE id = $id AND ($site IS NULL OR siteId = $site)', { id, site })) throw new AppError('Diesen Mandanten gibt es nicht.', 'clientIds', 404)
    for (const p of i.people) if (!c.db.value("SELECT 1 FROM users WHERE id = $id AND kind = 'staff' AND ($site IS NULL OR siteId = $site)", { id: p.userId, site })) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', 'people', 404)
    const old = before && listOf(c.db, before)
    const id = i.id ? (c.db.update('clientGroups', i.id, { name: i.name }), i.id) : c.db.insert('clientGroups', { name: i.name, siteId: site, createdAt: new Date().toISOString() })
    c.db.run('DELETE FROM clientGroupMembers WHERE groupId = ?', [id])
    c.db.run('DELETE FROM clientGroupAccess WHERE groupId = ?', [id])
    for (const clientId of new Set(i.clientIds)) c.db.insert('clientGroupMembers', { groupId: id, clientId })
    for (const p of i.people) c.db.run('INSERT OR REPLACE INTO clientGroupAccess (groupId, userId, perms) VALUES (?, ?, ?)', [id, p.userId, JSON.stringify(p.perms)])
    c.audit(i.id ? 'update' : 'create', 'clientGroup', id, { before: old && { name: old.name, clientIds: old.clients.map((x) => x.id), people: old.people.map((p) => ({ userId: p.id, perms: p.perms })) }, after: { name: i.name, clientIds: i.clientIds, people: i.people } })
    return { id }
  }),
  removeGroup: siteAdmin({ id: zId }, (c, i) => {
    const group = groupHere(c, i.id)
    if (!group) throw new AppError('Diese Gruppe gibt es nicht.', undefined, 404)
    const { clients, people } = listOf(c.db, group)
    c.audit('delete', 'clientGroup', i.id, { name: group.name, clientIds: clients.map((x) => x.id), people: people.map((p) => ({ userId: p.id, perms: p.perms })) })
    return c.db.remove('clientGroups', i.id) > 0
  }),
}
