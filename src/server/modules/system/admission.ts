import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Area, areas, type Permissions } from '../../module.ts'
import { mailAccess, mailBase } from './invites.ts'
import { takeTry } from './limits.ts'
import { emptyAccount, newInvite } from './security.ts'

export interface ClientRights {
  perms: Permissions
  approve?: boolean
  manage?: boolean
  /** Group of the client this person belongs to; its rights count then. */
  groupId?: number | null
}
/** What somebody gets at one client: rights in the portal, the books for a tax audit, or the own employee file. */
export type Grant =
  | { kind: 'client'; clientId: number; data: ClientRights }
  | { kind: 'auditor'; clientId: number; data: { office?: string | null; start: string; end: string; validFrom: string; validUntil: string; documents: boolean; note?: string | null } }
  | { kind: 'employee'; clientId: number; refId: number }

export interface Admission {
  /** The access is there now. Otherwise it waits until the person has used the mailed link. */
  open: boolean
  /** Rows of open auditor access. */
  ids: number[]
  /** For a link the caller may show or, with `mail`, sends. */
  token: string | null
  /** Mails the link to a person whose access waits. Call it after everything else; without the mail nothing keeps waiting. */
  send(): Promise<void>
}

const inviteHours = 14 * 24

/** Rights of somebody who left a group and has got no others yet. */
export const leastRights = { perms: { stammdaten: 'read' }, approve: false } satisfies ClientRights
const sameRights = (a: Permissions, b: Permissions) => (Object.keys(areas) as Area[]).every((area) => (a[area] ?? 'none') === (b[area] ?? 'none'))

/** Other rights than those of the group end the membership, so that what stands here is always what counts. */
export function writeAccess(db: Db, userId: number, a: { clientId: number } & ClientRights): void {
  if (!db.value('SELECT id FROM clients WHERE id = ?', [a.clientId])) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
  const manage = a.manage ?? false
  let rights = { perms: JSON.stringify(a.perms), approve: Boolean(a.approve ?? true), groupId: null as number | null }
  if (a.groupId && !manage) {
    const group = db.one<{ perms: string; approve: number }>('SELECT perms, approve FROM peopleGroups WHERE id = ? AND clientId = ?', [a.groupId, a.clientId])
    rights = group ? { perms: group.perms, approve: Boolean(group.approve), groupId: a.groupId } : { perms: JSON.stringify(leastRights.perms), approve: false, groupId: null }
  } else if (a.groupId === undefined && !manage) {
    const before = db.one<{ perms: string; approve: number; groupId: number | null }>('SELECT perms, approve, groupId FROM clientAccess WHERE userId = ? AND clientId = ?', [userId, a.clientId])
    if (before?.groupId && sameRights(json<Permissions>(before.perms, {}), a.perms) && Boolean(before.approve) === rights.approve) rights.groupId = before.groupId
  }
  db.run(
    `INSERT INTO clientAccess (userId, clientId, perms, approve, manage, groupId) VALUES ($userId, $clientId, $perms, $approve, $manage, $groupId)
     ON CONFLICT(userId, clientId) DO UPDATE SET perms = excluded.perms, approve = excluded.approve, manage = excluded.manage, groupId = excluded.groupId`,
    { userId, clientId: a.clientId, manage, ...rights },
  )
}

/** Whether the account opens something, or is about to, at a client other than `except`. */
export const hasAccess = (db: Db, userId: number, except = 0): boolean =>
  db.value(
    `SELECT 1 FROM clientAccess WHERE userId = $userId AND clientId <> $except UNION ALL SELECT 1 FROM exchangeAuditors WHERE userId = $userId AND clientId <> $except AND endedAt IS NULL
     UNION ALL SELECT 1 FROM employees WHERE userId = $userId AND clientId <> $except UNION ALL SELECT 1 FROM waitingAccess WHERE userId = $userId AND clientId <> $except LIMIT 1`,
    { userId, except },
  ) !== null

/** Staff of a client may see a link only for an account that nobody uses yet and that opens nothing elsewhere. */
export const mayShowLink = (db: Db, userId: number, clientId: number): boolean =>
  db.value('SELECT 1 FROM users WHERE id = ? AND passwordHash IS NULL', [userId]) !== null && !hasAccess(db, userId, clientId) && !db.value('SELECT 1 FROM clientAccess WHERE userId = ? LIMIT 1', [userId])

function give(db: Db, userId: number, g: Grant, by: number | null): number {
  if (g.kind === 'client') return writeAccess(db, userId, { clientId: g.clientId, ...g.data }), userId
  if (g.kind === 'auditor') return db.insert('exchangeAuditors', { ...g.data, clientId: g.clientId, userId, createdAt: new Date().toISOString(), createdBy: by })
  db.run('UPDATE employees SET userId = ? WHERE id = ? AND clientId = ? AND userId IS NULL', [userId, g.refId, g.clientId])
  return g.refId
}

/**
 * Lets a person in at a client. Anybody may have registered the address before its owner did, so an account that is in use only counts
 * as the owner's after a link mailed to the address has set its password. Until then further access waits.
 * `here`: the account has this kind of access at this client already. `admin`: may see the link of any account without a password.
 */
export function admit(db: Db, userId: number, grants: Grant[], o: { by: number; here?: boolean; admin?: boolean; mail?: boolean }): Admission {
  const clientId = grants[0]!.clientId
  const user = db.one<{ used: number; confirmed: number; active: number }>('SELECT passwordHash IS NOT NULL AS used, mailConfirmedAt IS NOT NULL AS confirmed, active FROM users WHERE id = ?', [userId])!
  if (!user.active && !o.admin) {
    if (hasAccess(db, userId)) throw new AppError('Diesen Zugang hat die Verwaltung gesperrt. Nur sie kann ihn wieder öffnen.', 'email')
    // Nobody gets back in with what was set up before the access ended.
    if (!user.confirmed) {
      emptyAccount(db, userId)
      db.run('DELETE FROM notices WHERE userId = ?', [userId])
      user.used = 0
    }
    db.update('users', userId, { active: 1 })
  }
  const showLink = !user.used && (o.admin || mayShowLink(db, userId, clientId))
  if (user.confirmed || showLink || (user.used && o.here)) return { open: true, ids: grants.map((g) => give(db, userId, g, o.by)), token: showLink ? newInvite(db, userId, inviteHours, o.mail) : null, send: async () => {} }

  const base = mailBase(db)
  if (!base) throw new AppError(`Zu dieser E-Mail gibt es schon einen Zugang. Bevor er auch hier gilt, muss die Person ihn über einen Link per E-Mail bestätigen. Dafür fehlt der Postausgang oder die Adresse dieser Anwendung (beides in der Verwaltung). ${o.admin ? 'Bitte dort eintragen oder zuerst das Passwort dieser Person sperren und den neuen Link selbst weitergeben.' : 'Bitte dort eintragen oder eine andere E-Mail nehmen.'}`, 'email')
  takeTry(db, { [`admit:${userId}`]: 5 })
  const waiting = grants.map((g) =>
    db.run('INSERT OR REPLACE INTO waitingAccess (userId, clientId, kind, refId, data, createdAt, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?)', [userId, g.clientId, g.kind, 'refId' in g ? g.refId : 0, 'data' in g ? JSON.stringify(g.data) : null, new Date().toISOString(), o.by]).id)
  const token = newInvite(db, userId, inviteHours, true)
  return {
    open: false, ids: [], token: null,
    send: () => mailAccess(db, userId, base, token, 'further').catch((error: unknown) => {
      for (const id of waiting) db.remove('waitingAccess', id)
      throw error
    }),
  }
}

/**
 * After a link has set a new password. Mailed to the address it proves that the account belongs to its owner, and what waited opens; shown to
 * somebody else it proves nothing. Passkeys and devices may be those of whoever had the account before, so they go. With passkeys and nothing
 * waiting all stays as it was: a forgotten password must not get rid of a second factor.
 */
export function settleAddress(db: Db, userId: number, mailed: boolean): void {
  if (!mailed) return void db.update('users', userId, { mailConfirmedAt: null })
  if (db.value('SELECT 1 FROM users WHERE id = ? AND mailConfirmedAt IS NOT NULL', [userId])) return
  const waiting = db.all<{ id: number; clientId: number; kind: Grant['kind']; refId: number; data: string | null; createdBy: number | null }>('SELECT id, clientId, kind, refId, data, createdBy FROM waitingAccess WHERE userId = ? ORDER BY id', [userId])
  if (!waiting.length && db.value('SELECT 1 FROM passkeys WHERE userId = ? LIMIT 1', [userId])) return
  db.run('DELETE FROM passkeys WHERE userId = ?', [userId])
  db.run('DELETE FROM pushSubscriptions WHERE userId = ?', [userId])
  db.update('users', userId, { mailConfirmedAt: new Date().toISOString() })
  for (const { id, clientId, kind, refId, data, createdBy } of waiting) {
    db.remove('waitingAccess', id)
    const row = give(db, userId, { kind, clientId, refId, data: json(data, {}) } as Grant, createdBy)
    writeAudit(db, userId, clientId, 'startAccess', kind === 'client' ? 'user' : kind, row)
  }
}
