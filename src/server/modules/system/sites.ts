import { z } from 'zod'
import type { Db } from '../../db.ts'
import { admin, AppError, firm, zId } from '../../module.ts'

/**
 * Sites (Standorte): people and clients with a site are closed off from those of every other one. The rule itself stands in access.ts;
 * here is only who belongs where. Clients without a site are seen by whoever works for the whole firm.
 */
const mustExist = (db: Db, id: number): string => {
  const name = db.value<string>('SELECT name FROM sites WHERE id = ?', [id])
  if (name === null) throw new AppError('Diesen Standort gibt es nicht.', 'siteId', 404)
  return name
}

export function putAtSite(db: Db, clientId: number, siteId: number | null): void {
  if (siteId !== null) mustExist(db, siteId)
  db.update('clients', clientId, { siteId })
  // A group of one site has no clients of another.
  db.run('DELETE FROM clientGroupMembers WHERE clientId = ? AND groupId IN (SELECT id FROM clientGroups WHERE siteId IS NOT NULL AND siteId IS NOT ?)', [clientId, siteId])
}

/** A municipality files one VAT return with its businesses and books in their ledgers, so they stay at one site: the businesses come along, none moves alone. */
function together(db: Db, clientIds: number[], siteId: number | null): number[] {
  const ids = JSON.stringify(clientIds)
  const all = JSON.stringify([...new Set([...clientIds, ...db.all<{ id: number }>('SELECT booksId AS id FROM publicActivities WHERE booksId IS NOT NULL AND clientId IN (SELECT value FROM json_each(?))', [ids]).map((r) => r.id)])])
  const torn = db.one<{ business: string; town: string }>(
    `SELECT b.name AS business, t.name AS town FROM publicActivities a JOIN clients b ON b.id = a.booksId JOIN clients t ON t.id = a.clientId
     WHERE b.id IN (SELECT value FROM json_each($all)) AND t.id NOT IN (SELECT value FROM json_each($all)) AND t.siteId IS NOT $siteId`, { all, siteId })
  if (torn) throw new AppError(`${torn.business} ist ein Betrieb von ${torn.town} und bleibt am selben Standort. Bitte ordnen Sie die Gemeinde zu, ihre Betriebe kommen mit.`, 'clientIds')
  return JSON.parse(all) as number[]
}

export const siteApi = {
  /** All of them for whoever works for the whole firm, otherwise the own one. */
  sites: firm('stammdaten:read', {}, (c) =>
    c.db.all<{ id: number; name: string; clients: number; people: number }>(
      `SELECT id, name, (SELECT COUNT(*) FROM clients WHERE siteId = s.id) AS clients, (SELECT COUNT(*) FROM users WHERE siteId = s.id AND active = 1) AS people FROM sites s WHERE $own IS NULL OR id = $own ORDER BY name`,
      { own: c.user.siteId })),
  /** Which client and which person of the firm belongs where. */
  sitePlaces: admin({}, (c) => ({
    clients: c.db.all<{ id: number; number: number; name: string; siteId: number | null }>('SELECT id, number, name, siteId FROM clients WHERE archived = 0 ORDER BY number'),
    people: c.db.all<{ id: number; name: string; role: string; siteId: number | null }>("SELECT id, name, role, siteId FROM users WHERE kind = 'staff' AND active = 1 ORDER BY name"),
  })),
  saveSite: admin({ id: zId.optional(), name: z.string().trim().min(2, 'Name fehlt').max(60) }, (c, i) => {
    if (c.db.value('SELECT 1 FROM sites WHERE name = ? AND id IS NOT ?', [i.name, i.id])) throw new AppError('Einen Standort mit diesem Namen gibt es schon.', 'name')
    if (i.id) mustExist(c.db, i.id)
    const id = i.id ? (c.db.update('sites', i.id, { name: i.name }), i.id) : c.db.insert('sites', { name: i.name, createdAt: new Date().toISOString() })
    c.audit(i.id ? 'update' : 'create', 'site', id, { name: i.name })
    return { id }
  }),
  /** Moves clients and people of the firm to a site; null puts them back to the whole firm. */
  assignSite: admin({ siteId: zId.nullable(), clientIds: z.array(zId).max(5000).default([]), userIds: z.array(zId).max(500).default([]) }, (c, i) => {
    if (i.siteId !== null) mustExist(c.db, i.siteId)
    if (i.siteId !== null && i.userIds.includes(c.user.id)) throw new AppError('Sie verwalten die gesamte Kanzlei. Den eigenen Zugang kann nur eine andere Administration einem Standort zuordnen.', 'userIds')
    if (i.clientIds.some((id) => !c.db.value('SELECT 1 FROM clients WHERE id = ?', [id]))) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
    for (const id of together(c.db, i.clientIds, i.siteId)) {
      putAtSite(c.db, id, i.siteId)
      c.audit('assignSite', 'client', id, { siteId: i.siteId })
    }
    for (const id of i.userIds) {
      if (!c.db.run("UPDATE users SET siteId = ? WHERE id = ? AND kind = 'staff'", [i.siteId, id]).changes) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', undefined, 404)
      c.db.run('DELETE FROM clientGroupAccess WHERE userId = ? AND groupId IN (SELECT id FROM clientGroups WHERE siteId IS NOT NULL AND siteId IS NOT ?)', [id, i.siteId])
      c.audit('assignSite', 'user', id, { siteId: i.siteId })
    }
    return true
  }),
  removeSite: admin({ id: zId }, (c, i) => {
    const name = mustExist(c.db, i.id)
    const used = c.db.value<number>('SELECT (SELECT COUNT(*) FROM clients WHERE siteId = $id) + (SELECT COUNT(*) FROM users WHERE siteId = $id)', { id: i.id }) ?? 0
    if (used > 0) throw new AppError(`Zu ${name} gehören noch Mandanten oder Personen. Bitte zuerst anders zuordnen.`)
    c.db.run('UPDATE intakes SET siteId = NULL WHERE siteId = ?', [i.id])
    c.db.run('DELETE FROM clientGroups WHERE siteId = ?', [i.id])
    c.audit('delete', 'site', i.id, { name })
    return c.db.remove('sites', i.id) > 0
  }),
}
