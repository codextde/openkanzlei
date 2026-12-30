import { today } from '../../../../core/dates.ts'
import { z } from 'zod'
import { type ConnectScope, connectScopeNames, connectScopes } from '../../../../core/exchange/connect.ts'
import { getClient, loadUser, makeCtx } from '../../../access.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, client, type ClientCtx, zId } from '../../../module.ts'
import { hashToken, newToken } from '../../system/auth.ts'
import { confirmPerson } from '../../system/security.ts'

/** Keys for shops, tills and other programs. Each opens one client, does what it was made for, and never more than the person who made it may do at that moment. */

interface Row {
  id: number
  clientId: number
  name: string
  scopes: string
  userId: number
  lastUsed: string | null
  endedAt: string | null
}
export interface ConnectCtx extends ClientCtx {
  connection: { id: number; name: string; scopes: ConnectScope[] }
}

const ownName = 'Bitte einen Namen angeben, an dem Sie das Programm erkennen.'
export const connectionApi = {
  connections: client('stammdaten:read', {}, (c) =>
    c.db.all<Row & { hint: string; createdAt: string; person: string | null; active: number | null }>('SELECT x.*, u.name AS person, u.active FROM exchangeConnections x LEFT JOIN users u ON u.id = x.userId WHERE x.clientId = ? ORDER BY x.endedAt IS NOT NULL, x.id DESC', [c.clientId])
      .map((r) => ({ id: r.id, name: r.name, hint: r.hint, scopes: json<ConnectScope[]>(r.scopes, []), createdAt: r.createdAt, lastUsed: r.lastUsed, person: r.person, ended: r.endedAt !== null, asleep: !r.active }))),
  /** The key works without a second factor, so it takes the password or a code to make one. */
  addConnection: client('stammdaten:write', { name: z.string().trim().min(1, ownName).max(80), scopes: z.array(z.enum(connectScopeNames)).min(1, 'Bitte wählen, was das Programm darf.'), password: z.string().max(200).optional(), code: z.string().max(20).optional() }, async (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei einrichten.', undefined, 403)
    const missing = i.scopes.find((s) => !c.can(connectScopes[s].permission))
    if (missing) throw new AppError(`Für „${connectScopes[missing].label}“ fehlt Ihnen selbst das Recht.`, 'scopes', 403)
    await confirmPerson(c, i, { field: 'name', text: i.name })
    const token = `okc_${newToken()}`
    return c.db.tx(() => {
      const id = c.db.insert('exchangeConnections', { clientId: c.clientId, name: i.name, tokenHash: hashToken(token), hint: token.slice(-4), scopes: JSON.stringify([...new Set(i.scopes)]), userId: c.user.id, createdAt: new Date().toISOString() })
      c.audit('create', 'exchangeConnection', id, { name: i.name, scopes: i.scopes })
      return { id, token }
    })
  }),
  endConnection: client('stammdaten:write', { id: zId }, (c, i) => {
    if (!c.db.run('UPDATE exchangeConnections SET endedAt = ?, endedBy = ? WHERE id = ? AND clientId = ? AND endedAt IS NULL', [new Date().toISOString(), c.user.id, i.id, c.clientId]).changes) throw new AppError('Diese Verbindung gibt es nicht.', undefined, 404)
    c.audit('end', 'exchangeConnection', i.id)
    return true
  }),
}

/** Who calls. Only the key counts: a browser session opens nothing here. */
export function callerOf(db: Db, req: Request): ConnectCtx {
  const token = req.headers.get('authorization')?.match(/^Bearer (okc_[\w-]{20,100})$/)?.[1]
  const row = token ? db.one<Row>('SELECT * FROM exchangeConnections WHERE tokenHash = ? AND endedAt IS NULL', [hashToken(token)]) : null
  const user = row && loadUser(db, row.userId)
  if (!row || user?.kind !== 'staff') throw new AppError('Der Schlüssel fehlt oder gilt nicht mehr.', undefined, 401)
  const day = today()
  if (row.lastUsed !== day) db.update('exchangeConnections', row.id, { lastUsed: day })
  const base = makeCtx(db, user, row.clientId)
  return { ...base, client: getClient(db, row.clientId), clientId: row.clientId, connection: { id: row.id, name: row.name, scopes: json(row.scopes, []) }, audit: (action, entity, id, data) => base.audit(action, entity, id, { ...(data as object), connection: row.name }) }
}
export function requireScope(c: ConnectCtx, scope: ConnectScope): void {
  if (!c.connection.scopes.includes(scope)) throw new AppError(`Dieser Schlüssel gilt nicht für „${connectScopes[scope].label}“.`, undefined, 403)
  if (!c.can(connectScopes[scope].permission)) throw new AppError(`Der Person hinter diesem Schlüssel fehlt das Recht für „${connectScopes[scope].label}“.`, undefined, 403)
}

export const perMinute = 300
const windows = new WeakMap<Db, Map<number, { count: number; until: number }>>()
/** Seconds to wait when the calls of this minute are used up, otherwise 0. */
export function overLimit(db: Db, connectionId: number): number {
  const all = windows.get(db) ?? windows.set(db, new Map()).get(db)!
  const now = Date.now()
  const entry = all.get(connectionId)
  if (!entry || entry.until <= now) all.set(connectionId, { count: 1, until: now + 60_000 })
  else if (++entry.count > perMinute) return Math.ceil((entry.until - now) / 1000)
  return 0
}

/** What this connection brought. With a number of its own the sender finds it again, and the same thing is not taken twice. */
export function delivered(c: ConnectCtx, entity: string, externalId: string | undefined): number | null {
  return externalId ? c.db.value<number>('SELECT refId FROM exchangeDeliveries WHERE connectionId = ? AND entity = ? AND externalId = ?', [c.connection.id, entity, externalId]) : null
}
export function noteDelivery(c: ConnectCtx, entity: string, refId: number, externalId?: string): void {
  c.db.insert('exchangeDeliveries', { connectionId: c.connection.id, clientId: c.clientId, entity, refId, externalId, createdAt: new Date().toISOString() })
}
export const broughtBy = (c: ConnectCtx, entity: string, refId: number): boolean => c.db.value('SELECT 1 FROM exchangeDeliveries WHERE connectionId = ? AND entity = ? AND refId = ? LIMIT 1', [c.connection.id, entity, refId]) !== null

/** Answers for repeated calls are kept for a month. */
export const forgetCalls = (db: Db): void => void db.run('DELETE FROM exchangeCalls WHERE at < ?', [new Date(Date.now() - 30 * 86_400_000).toISOString()])
