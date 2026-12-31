import { z } from 'zod'
import { json } from '../../db.ts'
import { AppError, client, type ClientCtx, type Permissions, zId } from '../../module.ts'
import { leastRights, writeAccess } from '../system/admission.ts'
import { zPerms } from '../system/people.ts'
import { type Access, colleague, manager, within } from './rights.ts'

interface PeopleGroup {
  id: number
  name: string
  perms: Permissions
  approve: boolean
}
const read = (row: { id: number; name: string; perms: string; approve: number }): PeopleGroup => ({ id: row.id, name: row.name, perms: json<Permissions>(row.perms, {}), approve: Boolean(row.approve) })
const inReach = (g: PeopleGroup, own: Access) => within(g.perms, own.perms) && (own.approve || !g.approve)
const membersOf = (c: ClientCtx, id: number): number[] => c.db.all<{ userId: number }>('SELECT a.userId FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.groupId = ? ORDER BY u.name', [id]).map((r) => r.userId)

/** Groups of this client; one with more rights than the person has can be seen but not used. */
export const groupsFor = (c: ClientCtx, own: Access | null) =>
  c.db.all<{ id: number; name: string; perms: string; approve: number }>('SELECT id, name, perms, approve FROM peopleGroups WHERE clientId = ? ORDER BY name', [c.clientId]).map(read).map((g) => ({ ...g, members: membersOf(c, g.id), editable: own !== null && inReach(g, own) }))
export function groupHere(c: ClientCtx, own: Access, id: number): PeopleGroup {
  const row = c.db.one<{ id: number; name: string; perms: string; approve: number }>('SELECT id, name, perms, approve FROM peopleGroups WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diese Gruppe gibt es nicht.', undefined, 404)
  const group = read(row)
  if (!inReach(group, own)) throw new AppError(`Die Gruppe „${group.name}“ hat mehr Rechte als Sie. Ändern und vergeben kann sie nur Ihre Kanzlei.`, undefined, 403)
  return group
}
const leave = (c: ClientCtx, userIds: number[]) => {
  for (const userId of userIds) writeAccess(c.db, userId, { clientId: c.clientId, ...leastRights, groupId: null })
}

export const peopleGroupApi = {
  /** A group with its people. Whoever is left out loses the rights that came from it. */
  saveGroup: client('stammdaten:read', { id: zId.optional(), name: z.string().trim().min(2, 'Name fehlt').max(60), perms: zPerms, approve: z.boolean().default(false), userIds: z.array(zId).max(500) }, (c, i) => {
    const own = manager(c)
    if (i.id) groupHere(c, own, i.id)
    if (!within(i.perms, own.perms)) throw new AppError('Mehr Rechte, als Sie selbst haben, können Sie nicht vergeben.', 'perms', 403)
    if (i.approve && !own.approve) throw new AppError('Freigeben dürfen Sie selbst nicht, also auch nicht vergeben.', 'approve', 403)
    for (const userId of i.userIds) colleague(c, own, userId)
    if (c.db.value('SELECT 1 FROM peopleGroups WHERE clientId = ? AND name = ? AND id IS NOT ?', [c.clientId, i.name, i.id])) throw new AppError('Eine Gruppe mit diesem Namen gibt es schon.', 'name')
    const values = { name: i.name, perms: JSON.stringify(i.perms), approve: i.approve }
    return c.db.tx(() => {
      const before = i.id ? membersOf(c, i.id) : []
      const id = i.id ?? c.db.insert('peopleGroups', { clientId: c.clientId, ...values, createdAt: new Date().toISOString(), createdBy: c.user.id })
      if (i.id) c.db.update('peopleGroups', id, values)
      leave(c, before.filter((userId) => !i.userIds.includes(userId)))
      for (const userId of i.userIds) writeAccess(c.db, userId, { clientId: c.clientId, perms: i.perms, groupId: id })
      c.audit('save', 'peopleGroup', id, { name: i.name, perms: i.perms, approve: i.approve, people: i.userIds })
      return { id }
    })
  }),
  removeGroup: client('stammdaten:read', { id: zId }, (c, i) => {
    const group = groupHere(c, manager(c), i.id)
    c.db.tx(() => {
      const people = membersOf(c, group.id)
      leave(c, people)
      c.db.remove('peopleGroups', group.id)
      c.audit('delete', 'peopleGroup', group.id, { ...group, people })
    })
    return true
  }),
}
