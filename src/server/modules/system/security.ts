import { randomBytes } from 'node:crypto'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Ctx, type PublicCtx, type User } from '../../module.ts'
import { checkTotp, createSession, hashToken, newToken } from './auth.ts'
import { giveBack, takeTry } from './limits.ts'
import { getSetting } from './settings.ts'

/** Setting "security": who must sign in with a second factor. */
export interface SecuritySettings {
  force: 'none' | 'staff' | 'all'
}
export const securitySettings = (db: Db): SecuritySettings => getSetting<SecuritySettings>(db, 'security', { force: 'none' })
export function needsTwoFactor(db: Db, kind: User['kind']): boolean {
  const { force } = securitySettings(db)
  return force === 'all' || (force === 'staff' && kind === 'staff')
}

/** SQL: whether the person in `users` (or its alias) has a second factor, the authenticator app or a passkey. */
export const secondFactorSql = (users = 'users') => `(${users}.totpSecret IS NOT NULL OR EXISTS (SELECT 1 FROM passkeys k WHERE k.userId = ${users}.id))`
export const hasSecondFactor = (db: Db, userId: number): boolean => db.value(`SELECT 1 FROM users WHERE id = ? AND ${secondFactorSql()}`, [userId]) !== null

interface Factors {
  passwordHash: string | null
  totpSecret: string | null
  totpStep: number
  recovery: string | null
}
const factors = (db: Db, userId: number) => db.one<Factors>('SELECT passwordHash, totpSecret, totpStep, recovery FROM users WHERE id = ?', [userId])!

/** A code of the app, or one of the recovery codes; each works once. */
export function useCode(db: Db, userId: number, code: string): boolean {
  const row = factors(db, userId)
  const typed = code.replace(/[\s-]/g, '').toLowerCase()
  const codes = json<string[]>(row.recovery, [])
  const hash = hashToken(typed)
  if (codes.includes(hash)) {
    db.update('users', userId, { recovery: JSON.stringify(codes.filter((c) => c !== hash)) })
    return true
  }
  if (!row.totpSecret || !/^\d{6}$/.test(typed)) return false
  const step = checkTotp(row.totpSecret, typed, row.totpStep)
  if (step === null) return false
  db.update('users', userId, { totpStep: step })
  return true
}

export function newRecoveryCodes(db: Db, userId: number): string[] {
  const codes = Array.from({ length: 8 }, () => randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'))
  db.update('users', userId, { recovery: JSON.stringify(codes.map((c) => hashToken(c.replace('-', '')))) })
  return codes
}

/** The recovery codes go with the last second factor. */
export const dropUnusedRecovery = (db: Db, userId: number): void => void db.run(`UPDATE users SET recovery = NULL WHERE id = ? AND NOT ${secondFactorSql()}`, [userId])

/** Asks again who sits in front of the screen. Password, or a code when 2FA is on; returns which one it was. `beside`: a text from the same form, which must not hold the password by mistake. */
export async function confirmPerson(c: Ctx, given: { password?: string; code?: string }, beside?: { field: string; text?: string }): Promise<'password' | 'totp'> {
  requireSession(c)
  const key = `confirm:${c.user.id}`
  takeTry(c.db, { [key]: 8 })
  const code = given.code?.trim()
  const { passwordHash } = factors(c.db, c.user.id)
  const misplaced = () => new AppError('Hier steht Ihr Passwort. Bitte löschen Sie es aus diesem Feld.', beside?.field)
  if (beside?.text && passwordHash && (await Bun.password.verify(beside.text, passwordHash))) throw misplaced()
  const ok = code ? useCode(c.db, c.user.id, code) : Boolean(given.password && passwordHash && (await Bun.password.verify(given.password, passwordHash)))
  if (!ok) throw new AppError(code ? 'Der Code stimmt nicht.' : 'Das Passwort stimmt nicht.', code ? 'code' : 'password')
  if (!code && beside?.text?.includes(given.password!)) throw misplaced()
  giveBack(c.db, [key])
  return code ? 'totp' : 'password'
}

/** Access data changes only in the browser, never with an API token. */
export function requireSession(c: Ctx): number {
  if (c.user.sessionId === undefined) throw new AppError('Das geht nur nach der Anmeldung im Browser.', undefined, 403)
  return c.user.sessionId
}

/** Signs in on this device, after everything was checked. */
export function openSession(c: PublicCtx, userId: number, how?: { passkey: string }): void {
  c.db.update('users', userId, { lastLogin: new Date().toISOString() })
  c.setCookie(createSession(c.db, userId, c.agent))
  writeAudit(c.db, userId, null, 'login', 'user', userId, how)
}

/** Ends all sessions of a person, except the one given. */
export const endSessions = (db: Db, userId: number, except: number | null = null): number => db.run('DELETE FROM sessions WHERE userId = ? AND id IS NOT ?', [userId, except]).changes

/** Takes away everything that opens an account, for example because somebody else may have set it up. */
export function emptyAccount(db: Db, userId: number): void {
  db.update('users', userId, { passwordHash: null, mailConfirmedAt: null, inviteHash: null, inviteExpires: null, totpSecret: null, totpStep: 0, recovery: null })
  endSessions(db, userId)
  for (const table of ['apiTokens', 'passkeys', 'pushSubscriptions']) db.run(`DELETE FROM ${table} WHERE userId = ?`, [userId])
}

/** Single use, valid for a while; only its hash is stored. `mailed`: goes to the address of the person and is shown to nobody. */
export function newInvite(db: Db, userId: number, hours: number, mailed = false): string {
  const token = newToken()
  db.update('users', userId, { inviteHash: hashToken(token), inviteExpires: new Date(Date.now() + hours * 3_600_000).toISOString(), inviteMailed: mailed })
  return token
}
export const inviteLink = (base: string, token: string): string => `${base.replace(/\/+$/, '')}/?einladung=${token}`
