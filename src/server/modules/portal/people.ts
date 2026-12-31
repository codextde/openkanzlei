import { z } from 'zod'
import { json } from '../../db.ts'
import { AppError, type Area, client, type ClientCtx, levelRank, type Permissions, zId } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { admit, writeAccess } from '../system/admission.ts'
import { mailAccess, mailBase } from '../system/invites.ts'
import { takeTry } from '../system/limits.ts'
import { zPerms } from '../system/people.ts'
import { secondFactorSql } from '../system/security.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { notify, peopleOf } from './service.ts'

interface Access {
  perms: Permissions
  approve: boolean
  manage: boolean
}
function accessOf(c: ClientCtx, userId: number): Access | null {
  const row = c.db.one<{ perms: string; approve: number; manage: number }>("SELECT a.perms, a.approve, a.manage FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.userId = ? AND a.clientId = ? AND u.kind = 'client'", [userId, c.clientId])
  return row && { perms: json<Permissions>(row.perms, {}), approve: Boolean(row.approve), manage: Boolean(row.manage) }
}
const within = (perms: Permissions, limit: Permissions) => (Object.entries(perms) as [Area, keyof typeof levelRank][]).every(([area, level]) => levelRank[level] <= levelRank[limit[area] ?? 'none'])

/** Rights of the person who manages the access of their own company. */
function manager(c: ClientCtx): Access {
  const own = c.user.kind === 'client' ? accessOf(c, c.user.id) : null
  if (!own?.manage) throw new AppError('Zugänge verwaltet für dieses Unternehmen eine andere Person. Bitte fragen Sie Ihre Kanzlei.', undefined, 403)
  return own
}
/** Managers change only colleagues who may do no more than they themselves. */
function colleague(c: ClientCtx, own: Access, userId: number): Access {
  const other = userId === c.user.id ? null : accessOf(c, userId)
  if (!other) throw new AppError('Diese Person gibt es hier nicht.', undefined, 404)
  if (other.manage || !within(other.perms, own.perms)) throw new AppError('Diesen Zugang kann nur Ihre Kanzlei ändern.', undefined, 403)
  return other
}

const seatsOf = (c: ClientCtx): number => clientSetting(c.client, 'portal', { seats: 10 }).seats
/** People with access, and those whose access waits for their own confirmation. */
const usedSeats = (c: ClientCtx): number =>
  c.db.value<number>("SELECT COUNT(*) FROM (SELECT a.userId FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.clientId = $c AND u.kind = 'client' AND u.active = 1 UNION SELECT userId FROM waitingAccess WHERE clientId = $c AND kind = 'client')", { c: c.clientId }) ?? 0
function savePortal(c: ClientCtx, change: { approvers?: number; seats?: number }): void {
  c.db.run("UPDATE clients SET settings = json_set(settings, '$.portal', json_patch(COALESCE(json_extract(settings, '$.portal'), '{}'), json(?))) WHERE id = ?", [JSON.stringify(change), c.clientId])
  c.audit('setting', 'client', c.clientId, Object.fromEntries(Object.entries(change).map(([k, v]) => [`portal.${k}`, v])))
}

export const peopleApi = {
  /** Who of the client may sign in, and with which rights. */
  people: client('stammdaten:read', {}, (c) => {
    const own = c.user.kind === 'client' ? accessOf(c, c.user.id) : null
    if (c.user.kind === 'client' && !own?.manage) return { manage: false, own: own?.perms ?? {}, approve: false, rows: [], waiting: [], seats: 0, used: 0 }
    const rows = c.db
      .all<{ id: number; name: string; email: string; active: number; invited: number; lastLogin: string | null; twoFactor: number; perms: string; approve: number; manage: number }>(
        `SELECT u.id, u.name, u.email, u.active, u.passwordHash IS NULL AS invited, u.lastLogin, ${secondFactorSql('u')} AS twoFactor, a.perms, a.approve, a.manage FROM clientAccess a JOIN users u ON u.id = a.userId
         WHERE a.clientId = ? AND u.kind = 'client' ORDER BY u.name`, [c.clientId])
      .map((r) => {
        const perms = json<Permissions>(r.perms, {})
        return { ...r, perms, active: Boolean(r.active), invited: Boolean(r.invited), twoFactor: Boolean(r.twoFactor), approve: Boolean(r.approve), manage: Boolean(r.manage), editable: Boolean(own?.manage) && r.id !== c.user.id && !r.manage && within(perms, own!.perms) }
      })
    // Only the address: the name may be one the person uses elsewhere.
    const waiting = c.db.all<{ id: number; email: string }>("SELECT u.id, u.email FROM waitingAccess x JOIN users u ON u.id = x.userId WHERE x.clientId = ? AND x.kind = 'client' ORDER BY u.email", [c.clientId])
    return { manage: Boolean(own?.manage), own: own?.perms ?? {}, approve: Boolean(own?.approve), rows, waiting, seats: seatsOf(c), used: usedSeats(c) }
  }),
  savePerson: client('stammdaten:read', { userId: zId, perms: zPerms, approve: z.boolean() }, (c, i) => {
    const own = manager(c)
    colleague(c, own, i.userId)
    if (!within(i.perms, own.perms)) throw new AppError('Mehr Rechte, als Sie selbst haben, können Sie nicht vergeben.', 'perms', 403)
    if (i.approve && !own.approve) throw new AppError('Freigeben dürfen Sie selbst nicht, also auch nicht vergeben.', 'approve', 403)
    writeAccess(c.db, i.userId, { clientId: c.clientId, perms: i.perms, approve: i.approve })
    c.audit('access', 'user', i.userId, { perms: i.perms, approve: i.approve })
    return true
  }),
  /** Adds a person of the own company, within the rights of the administrator and the number the firm allows. */
  invitePerson: client('stammdaten:read', { name: z.string().trim().min(2, 'Name fehlt').max(120), email: z.email('Diese Adresse stimmt nicht'), perms: zPerms, approve: z.boolean().default(false) }, async (c, i) => {
    const own = manager(c)
    if (!within(i.perms, own.perms)) throw new AppError('Mehr Rechte, als Sie selbst haben, können Sie nicht vergeben.', 'perms', 403)
    if (i.approve && !own.approve) throw new AppError('Freigeben dürfen Sie selbst nicht, also auch nicht vergeben.', 'approve', 403)
    const seats = seatsOf(c)
    if (seats === 0) throw new AppError('Neue Personen lädt nur Ihre Kanzlei ein.')
    if (usedSeats(c) >= seats) throw new AppError(`Für Ihr Unternehmen sind ${seats} Zugänge vorgesehen, und alle sind vergeben. Ihre Kanzlei kann die Zahl erhöhen.`)
    takeTry(c.db, { [`invite:${c.user.id}`]: 20 })
    const email = i.email.trim().toLowerCase()
    const known = c.db.one<{ id: number; kind: string }>('SELECT id, kind FROM users WHERE email = ?', [email])
    if (known && known.kind !== 'client') throw new AppError('Diese Adresse können Sie nicht einladen. Bitte wenden Sie sich an Ihre Kanzlei.', 'email')
    if (known && c.db.value("SELECT 1 FROM clientAccess WHERE userId = $u AND clientId = $c UNION ALL SELECT 1 FROM waitingAccess WHERE userId = $u AND clientId = $c AND kind = 'client'", { u: known.id, c: c.clientId })) throw new AppError('Diese Person hat hier schon einen Zugang.', 'email')
    const userId = known?.id ?? c.db.insert('users', { email, name: i.name, kind: 'client', role: 'client', perms: '{}', createdAt: new Date().toISOString() })
    const base = mailBase(c.db)
    const admission = admit(c.db, userId, [{ kind: 'client', clientId: c.clientId, data: { perms: i.perms, approve: i.approve } }], { by: c.user.id, mail: base !== null })
    c.audit('invite', 'user', userId, { email, perms: i.perms, approve: i.approve })
    notify(c.db, { clientId: c.clientId, to: 'firm', title: `${c.user.name} hat ${i.name} eingeladen`, href: `/m/${c.clientId}/stammdaten`, except: c.user.id })
    await admission.send()
    // With a mail server the answer is the same whether or not the address was known.
    if (base && admission.token) await mailAccess(c.db, userId, base, admission.token, 'invite')
    return { email, link: base ? null : admission.token }
  }),
  /** How many people of the client may have access; 0: only the firm invites. */
  setSeats: client('stammdaten:write', { seats: z.number().int().min(0).max(500) }, (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Das legt Ihre Kanzlei fest.', undefined, 403)
    savePortal(c, { seats: i.seats })
    return true
  }),
  removePerson: client('stammdaten:read', { userId: zId }, (c, i) => {
    const own = manager(c)
    const waiting = c.db.run("DELETE FROM waitingAccess WHERE userId = ? AND clientId = ? AND kind = 'client'", [i.userId, c.clientId]).changes > 0
    if (!waiting) colleague(c, own, i.userId)
    c.db.run('DELETE FROM clientAccess WHERE userId = ? AND clientId = ?', [i.userId, c.clientId])
    c.audit('access', 'user', i.userId, { access: null })
    return true
  }),

  /** Who to call or write to. */
  contacts: client('stammdaten:read', {}, (c) => {
    const { name, owner, street, zip, city, phone, email, website } = getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' })
    const people = c.db
      .all<{ id: number; name: string; email: string; role: string; initials: string | null }>("SELECT id, name, email, role, initials FROM users WHERE id IN (SELECT value FROM json_each(?)) ORDER BY role = 'staff', name", [JSON.stringify(peopleOf(c.db, c.clientId, 'firm'))])
      .map(({ role, ...p }) => ({ ...p, lead: role === 'partner' || role === 'admin' }))
    return { firm: { name, owner, street, zip, city, phone, email, website }, people }
  }),
  /** How many people of the client must release something. */
  setApprovers: client('stammdaten:write', { needed: z.number().int().min(1).max(5) }, (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Das legt Ihre Kanzlei fest.', undefined, 403)
    savePortal(c, { approvers: i.needed })
    return true
  }),
}
