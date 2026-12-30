import { z } from 'zod'
import { type Db, json } from '../../db.ts'
import { mailReady } from '../../mail.ts'
import { known } from '../../access.ts'
import { admin, AppError, areas, type Ctx, firm, type Permissions, siteAdmin, zId } from '../../module.ts'
import { admit, writeAccess } from './admission.ts'
import { mailAccess } from './invites.ts'
import { dropUnusedRecovery, emptyAccount, endSessions, hasSecondFactor, needsTwoFactor, newInvite, secondFactorSql, securitySettings } from './security.ts'
import { getSetting, setSetting } from './settings.ts'

export const zPerms = z.partialRecord(z.enum(Object.keys(areas) as [keyof typeof areas]), z.enum(['none', 'read', 'write', 'commit']))
const roles = { staff: ['admin', 'partner', 'staff'], client: ['client'], employee: ['employee'] } as const
const zAccess = { clientId: z.number().int(), perms: zPerms, approve: z.boolean().default(true), manage: z.boolean().default(false) }

interface Access {
  clientId: number
  number: number
  name: string
  perms: Permissions
  approve: boolean
  manage: boolean
}

interface PersonRow {
  id: number
  name: string
  email: string
  kind: 'staff' | 'client' | 'employee'
  active: number
  siteId: number | null
  mailConfirmedAt: string | null
}
/** Clients at which an account opens something, or is about to. */
const reach = (user: string) => `SELECT clientId FROM clientAccess WHERE userId = ${user} UNION SELECT clientId FROM waitingAccess WHERE userId = ${user} UNION SELECT clientId FROM employees WHERE userId = ${user} UNION SELECT clientId FROM exchangeAuditors WHERE userId = ${user} AND endedAt IS NULL`
/** SQL: people the administrator of `$site` meets: the own staff, and those of the own clients. */
const metAt = `($site IS NULL OR u.siteId = $site OR (u.kind <> 'staff' AND EXISTS (SELECT 1 FROM clients r WHERE r.siteId = $site AND r.id IN (${reach('u.id')}))))`
/** SQL: the account also opens clients of other sites, so that one site alone may not change it. */
const elsewhere = `($site IS NOT NULL AND EXISTS (SELECT 1 FROM clients r WHERE r.siteId IS NOT $site AND r.id IN (${reach('u.id')})))`

/** A person the administrator may see; with `whole` also one whose account belongs to nobody else. */
function existing(c: Ctx, id: number, whole = true): PersonRow & { shared: boolean } {
  const row = c.db.one<PersonRow & { shared: number }>(`SELECT u.id, u.name, u.email, u.kind, u.active, u.siteId, u.mailConfirmedAt, ${elsewhere} AS shared FROM users u WHERE u.id = $id AND ${metAt}`, { id, site: c.user.siteId })
  if (!row) throw new AppError('Diesen Zugang gibt es nicht.', undefined, 404)
  if (whole && row.kind !== 'staff' && row.shared) throw new AppError('Diese Person hat auch bei einem anderen Standort Zugang. Ändern kann sie nur die Administration der gesamten Kanzlei.', undefined, 403)
  return { ...row, shared: Boolean(row.shared) }
}
/** An administrator of a site gives access to its clients only. */
function mustBeHere(c: Ctx, clientId: number): void {
  if (!c.db.value('SELECT 1 FROM clients WHERE id = $clientId AND ($site IS NULL OR siteId = $site)', { clientId, site: c.user.siteId })) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
}

/** Address of this installation as the browser shows it; mails need it for their links. */
export const zOrigin = z.url({ protocol: /^https?$/ }).transform((u) => new URL(u).origin)

const hasRights = (db: Db, userId: number, clientId: number) => db.value('SELECT 1 FROM clientAccess WHERE userId = ? AND clientId = ?', [userId, clientId]) !== null

export const peopleApi = {
  staff: firm('kanzlei:read', {}, (c) => c.db.all<{ id: number; name: string; email: string; role: string; initials: string | null }>(`SELECT id, name, email, role, initials FROM users WHERE kind = 'staff' AND active = 1 AND ${known(c.user)} ORDER BY name`)),

  users: siteAdmin({}, (c) =>
    c.db
      .all<{ id: number; email: string; name: string; initials: string | null; kind: 'staff' | 'client' | 'employee'; role: string; allClients: number; perms: string; active: number; createdAt: string; lastLogin: string | null; twoFactor: number; invited: number; inviteOpen: number; sessions: number; clients: string | null; waiting: string; mailConfirmed: number; siteId: number | null; shared: number }>(
        `SELECT u.id, email, u.name, initials, kind, role, allClients, u.perms, active, u.createdAt, lastLogin, ${secondFactorSql('u')} AS twoFactor, passwordHash IS NULL AS invited, mailConfirmedAt IS NOT NULL AS mailConfirmed, u.siteId, ${elsewhere} AS shared,
           (SELECT json_group_array(json_object('clientId', c.id, 'name', c.name)) FROM waitingAccess t JOIN clients c ON c.id = t.clientId WHERE t.userId = u.id AND t.kind = 'client' AND ($site IS NULL OR c.siteId = $site)) AS waiting,
           COALESCE(inviteExpires > $now, 0) AS inviteOpen, (SELECT COUNT(*) FROM sessions s WHERE s.userId = u.id AND s.expiresAt > $now) AS sessions,
           (SELECT json_group_array(json_object('clientId', a.clientId, 'number', c.number, 'name', c.name, 'perms', json(a.perms), 'approve', a.approve, 'manage', a.manage)) FROM clientAccess a JOIN clients c ON c.id = a.clientId WHERE a.userId = u.id AND ($site IS NULL OR c.siteId = $site)) AS clients
         FROM users u WHERE ${metAt} ORDER BY active DESC, kind, u.name`,
        { now: new Date().toISOString(), site: c.user.siteId },
      )
      .map((u) => ({
        ...u, allClients: Boolean(u.allClients), active: Boolean(u.active), twoFactor: Boolean(u.twoFactor), invited: Boolean(u.invited), inviteOpen: Boolean(u.inviteOpen), mailConfirmed: Boolean(u.mailConfirmed), shared: u.kind !== 'staff' && Boolean(u.shared), waiting: json<{ clientId: number; name: string }[]>(u.waiting, []), perms: json<Permissions>(u.perms, {}),
        clients: json<(Omit<Access, 'approve' | 'manage'> & { approve: number; manage: number })[]>(u.clients, []).map((a): Access => ({ ...a, approve: Boolean(a.approve), manage: Boolean(a.manage) })),
      })),
  ),
  saveUser: siteAdmin(
    {
      id: z.number().optional(),
      email: z.email(),
      name: z.string().trim().min(2).max(120),
      initials: z.string().trim().max(4).nullable().optional(),
      kind: z.enum(['staff', 'client', 'employee']),
      role: z.enum(['admin', 'partner', 'staff', 'client', 'employee']),
      allClients: z.boolean().default(false),
      perms: zPerms.default({}),
      active: z.boolean().default(true),
      clients: z.array(z.object(zAccess)).default([]),
      /** Site of somebody who works in the firm; null: for all of them. Missing: stays as it is. */
      siteId: zId.nullable().optional(),
    },
    async (c, i) => {
      if (!(roles[i.kind] as readonly string[]).includes(i.role)) throw new AppError('Diese Rolle passt nicht zur Art des Zugangs.', 'role')
      if (i.id === c.user.id && (i.role !== 'admin' || !i.active)) throw new AppError('Den eigenen Zugang kann man nicht herabstufen.')
      const staff = i.kind === 'staff'
      const siteId = !staff ? null : c.user.siteId ?? i.siteId
      if (i.id === c.user.id && c.user.siteId === null && siteId) throw new AppError('Sie verwalten die gesamte Kanzlei. Den eigenen Zugang kann nur eine andere Administration einem Standort zuordnen.', 'siteId')
      if (siteId && !c.db.value('SELECT 1 FROM sites WHERE id = ?', [siteId])) throw new AppError('Diesen Standort gibt es nicht.', 'siteId')
      if (c.user.siteId !== null && !staff && !i.clients.length) throw new AppError(i.kind === 'employee' ? 'Zugänge für Beschäftigte entstehen beim Mandanten unter „Lohn und Personal“.' : 'Bitte mindestens ein Unternehmen wählen.', 'clients')
      for (const access of i.clients) mustBeHere(c, access.clientId)
      const row = { email: i.email.trim().toLowerCase(), name: i.name, initials: i.initials, kind: i.kind, role: i.role, allClients: staff && i.allClients, perms: JSON.stringify(staff ? i.perms : {}), active: i.active, siteId }
      if (c.db.value('SELECT id FROM users WHERE email = ? AND id IS NOT ?', [row.email, i.id ?? null])) throw new AppError('Diese E-Mail hat schon einen Zugang.', 'email')
      const log = (id: number) => c.audit(i.id ? 'update' : 'create', 'user', id, { ...row, clients: i.clients })
      if (!i.id) {
        const id = c.db.insert('users', { ...row, createdAt: new Date().toISOString() })
        for (const access of i.clients) writeAccess(c.db, id, access)
        log(id)
        return { id, invite: newInvite(c.db, id, 14 * 24), waiting: false }
      }
      const id = i.id
      const before = existing(c, id)
      c.db.update('users', id, row)
      if (!i.active || before.kind !== i.kind) endSessions(c.db, id)
      let invite: string | null = null
      // What somebody else may have registered must not become an account of the firm.
      if (staff && before.kind !== 'staff' && !c.db.value('SELECT mailConfirmedAt FROM users WHERE id = ?', [id])) {
        emptyAccount(c.db, id)
        invite = newInvite(c.db, id, 14 * 24)
      }
      c.db.run('DELETE FROM clientAccess WHERE userId = ? AND clientId NOT IN (SELECT value FROM json_each(?))', [id, JSON.stringify(i.clients.map((a) => a.clientId))])
      const further = i.clients.filter((a) => !staff && !hasRights(c.db, id, a.clientId))
      for (const access of i.clients) if (!further.includes(access)) writeAccess(c.db, id, access)
      log(id)
      if (!further.length) return { id, invite, waiting: false }
      const admission = admit(c.db, id, further.map(({ clientId, ...data }) => ({ kind: 'client', clientId, data })), { by: c.user.id, admin: true })
      await admission.send()
      return { id, invite: admission.token, waiting: !admission.open }
    },
  ),
  /** Rights of one person for one client; null takes the access away, also one that still waits. */
  setAccess: siteAdmin({ userId: z.number(), clientId: z.number(), access: z.object({ perms: zPerms, approve: z.boolean().default(true), manage: z.boolean().default(false) }).nullable() }, async (c, i) => {
    const { userId, clientId, access } = i
    mustBeHere(c, clientId)
    const user = existing(c, userId, false)
    c.audit('access', 'user', userId, { clientId, access })
    if (access && user.kind !== 'staff' && !hasRights(c.db, userId, clientId)) {
      const admission = admit(c.db, userId, [{ kind: 'client', clientId, data: access }], { by: c.user.id, admin: !user.shared })
      await admission.send()
      return { invite: admission.token, waiting: !admission.open }
    }
    if (access) writeAccess(c.db, userId, { clientId, ...access })
    else {
      c.db.run('DELETE FROM clientAccess WHERE userId = ? AND clientId = ?', [userId, clientId])
      c.db.run("DELETE FROM waitingAccess WHERE userId = ? AND clientId = ? AND kind = 'client'", [userId, clientId])
    }
    return { invite: null, waiting: false }
  }),

  /** New link for a password. `block` is for a break-in: it also ends the old password, all sessions, API tokens and passkeys at once. */
  renewInvite: siteAdmin({ id: z.number(), block: z.boolean().default(false) }, (c, i) => {
    const user = existing(c, i.id)
    if (!user.active) throw new AppError('Dieser Zugang ist gesperrt.')
    if (i.block) {
      if (i.id === c.user.id) throw new AppError('Das eigene Passwort ändern Sie unter „Mein Zugang“.')
      c.db.update('users', i.id, { passwordHash: null, mailConfirmedAt: null })
      endSessions(c.db, i.id)
      c.db.run('DELETE FROM apiTokens WHERE userId = ?', [i.id])
      c.db.run('DELETE FROM passkeys WHERE userId = ?', [i.id])
      dropUnusedRecovery(c.db, i.id)
    }
    c.audit(i.block ? 'blockPassword' : 'renewInvite', 'user', i.id)
    return { invite: newInvite(c.db, i.id, 14 * 24) }
  }),
  /** Mails the link. It is made new, an older one stops working. */
  mailInvite: siteAdmin({ id: z.number(), origin: zOrigin }, async (c, i) => {
    const user = existing(c, i.id)
    if (!user.active) throw new AppError('Dieser Zugang ist gesperrt.')
    if (!mailReady(c.db)) throw new AppError('Es ist noch kein Postausgang eingerichtet (Verwaltung, E-Mail).')
    const fresh = c.db.value('SELECT passwordHash FROM users WHERE id = ?', [i.id]) === null
    const base = getSetting<string>(c.db, 'url', i.origin)
    await mailAccess(c.db, i.id, base, newInvite(c.db, i.id, 14 * 24, true), fresh ? 'invite' : 'reset')
    c.db.tx(() => c.audit('mailInvite', 'user', i.id, { to: user.email }))
    return { to: user.email }
  }),
  resetTwoFactor: siteAdmin({ id: z.number() }, (c, i) => {
    existing(c, i.id)
    if (i.id === c.user.id) throw new AppError('Den eigenen zweiten Faktor ändern Sie unter „Mein Zugang“.')
    c.db.update('users', i.id, { totpSecret: null, totpStep: 0, recovery: null })
    c.db.run('DELETE FROM passkeys WHERE userId = ?', [i.id])
    endSessions(c.db, i.id)
    c.audit('resetTwoFactor', 'user', i.id)
    return true
  }),
  signOutUser: siteAdmin({ id: z.number() }, (c, i) => {
    existing(c, i.id)
    const ended = endSessions(c.db, i.id, i.id === c.user.id ? c.user.sessionId : null)
    c.audit('endSessions', 'user', i.id, { ended })
    return { ended }
  }),

  security: admin({}, (c) => securitySettings(c.db)),
  saveSecurity: admin({ force: z.enum(['none', 'staff', 'all']) }, (c, i) => {
    if (i.force !== 'none' && !hasSecondFactor(c.db, c.user.id)) throw new AppError('Bitte zuerst den eigenen zweiten Faktor einrichten (Mein Zugang), sonst sperren Sie sich aus.')
    setSetting(c.db, 'security', { force: i.force })
    // Whoever has none is asked for it at the next sign-in.
    for (const u of c.db.all<{ id: number; kind: 'staff' | 'client' | 'employee' }>(`SELECT id, kind FROM users WHERE NOT ${secondFactorSql()}`)) if (needsTwoFactor(c.db, u.kind)) endSessions(c.db, u.id)
    c.audit('update', 'security', null, i)
    return true
  }),
}

