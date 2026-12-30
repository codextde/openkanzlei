import { z } from 'zod'
import { isChief } from '../../access.ts'
import { json } from '../../db.ts'
import { qrSvg } from '../../../core/qr.ts'
import { AppError, self } from '../../module.ts'
import { checkTotp, hashToken, newToken, newTotpSecret } from './auth.ts'
import { confirmPerson, dropUnusedRecovery, endSessions, hasSecondFactor, needsTwoFactor, newRecoveryCodes, requireSession } from './security.ts'
import { type FirmProfile, getSetting } from './settings.ts'

const zPassword = z.string().min(10, 'mindestens 10 Zeichen').max(200)

/** Secret for an authenticator app, as text, link and QR code. */
export function twoFactorOffer(email: string) {
  const secret = newTotpSecret()
  const uri = `otpauth://totp/${encodeURIComponent(`OpenKanzlei:${email}`)}?secret=${secret}&issuer=OpenKanzlei`
  return { secret, uri, qr: qrSvg(uri) }
}

export const accountApi = {
  me: self({}, (c) => {
    return {
      ...c.user,
      /** Name of the own site; null for whoever works for the whole firm. */
      site: c.user.siteId === null ? null : c.db.value<string>('SELECT name FROM sites WHERE id = ?', [c.user.siteId]),
      chief: isChief(c.user),
      twoFactor: hasSecondFactor(c.db, c.user.id),
      firm: getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' }),
      demo: getSetting<boolean>(c.db, 'demo', false),
      legal: getSetting(c.db, 'legal', { enabled: false }).enabled,
      /** Reads the books of one client for a tax audit, see exchange/auditors.ts. */
      auditor: c.user.kind === 'client' && c.db.value('SELECT 1 FROM exchangeAuditors WHERE userId = ? AND endedAt IS NULL LIMIT 1', [c.user.id]) !== null,
      /** Enters own times on projects of the employer, see invoicing/projectsApi.ts. */
      projects: c.user.kind === 'employee' && c.db.value('SELECT 1 FROM salesWorkers w JOIN employees e ON e.id = w.employeeId WHERE e.userId = ? AND w.active = 1 LIMIT 1', [c.user.id]) !== null,
    }
  }),
  logout: self({}, (c) => {
    if (c.user.sessionId) c.db.remove('sessions', c.user.sessionId)
    return true
  }),

  account: self({}, (c) => {
    const row = c.db.one<{ mailLanguage: 'de' | 'en'; mailNotices: 'soon' | 'daily' | 'never'; totp: number; passkeys: number; recovery: string | null; createdAt: string }>(
      'SELECT mailLanguage, mailNotices, totpSecret IS NOT NULL AS totp, (SELECT COUNT(*) FROM passkeys k WHERE k.userId = users.id) AS passkeys, recovery, createdAt FROM users WHERE id = ?', [c.user.id])!
    return { ...row, totp: Boolean(row.totp), recovery: json<string[]>(row.recovery, []).length, forced: needsTwoFactor(c.db, c.user.kind) }
  }),
  saveAccount: self({ name: z.string().trim().min(2).max(120).optional(), mailLanguage: z.enum(['de', 'en']).optional(), mailNotices: z.enum(['soon', 'daily', 'never']).optional() }, (c, i) => {
    c.db.update('users', c.user.id, i)
    c.audit('update', 'account', c.user.id, i)
    return true
  }),
  changeEmail: self({ email: z.email(), password: z.string() }, async (c, i) => {
    await confirmPerson(c, { password: i.password })
    const email = i.email.trim().toLowerCase()
    if (c.db.value('SELECT id FROM users WHERE email = ? AND id <> ?', [email, c.user.id])) throw new AppError('Diese Adresse geht nicht. Bitte wenden Sie sich an die Kanzlei.', 'email')
    c.db.tx(() => {
      c.db.update('users', c.user.id, { email })
      c.audit('changeEmail', 'user', c.user.id, { before: c.user.email, after: email })
    })
    return true
  }),

  changePassword: self({ current: z.string(), next: zPassword, /** Removes the API tokens as well. */ tokens: z.boolean().default(false) }, async (c, i) => {
    const session = requireSession(c)
    await confirmPerson(c, { password: i.current }).catch((error: unknown) => {
      throw error instanceof AppError && error.field === 'password' ? new AppError('Das jetzige Passwort stimmt nicht.', 'current') : error
    })
    const passwordHash = await Bun.password.hash(i.next)
    return c.db.tx(() => {
      c.db.update('users', c.user.id, { passwordHash, inviteHash: null, inviteExpires: null })
      const ended = endSessions(c.db, c.user.id, session)
      if (i.tokens) c.db.run('DELETE FROM apiTokens WHERE userId = ?', [c.user.id])
      c.audit('changePassword', 'user', c.user.id, { ended })
      return { ended }
    })
  }),

  startTwoFactor: self({}, (c) => {
    requireSession(c)
    return twoFactorOffer(c.user.email)
  }),
  enableTwoFactor: self({ secret: z.string().regex(/^[A-Z2-7]{32}$/), code: z.string() }, (c, i) => {
    requireSession(c)
    if (c.db.value('SELECT totpSecret FROM users WHERE id = ?', [c.user.id])) throw new AppError('Die Zwei-Faktor-Anmeldung ist schon eingerichtet.')
    const step = checkTotp(i.secret, i.code)
    if (step === null) throw new AppError('Der Code stimmt nicht.', 'code')
    c.db.update('users', c.user.id, { totpSecret: i.secret, totpStep: step })
    c.audit('enableTwoFactor', 'user', c.user.id)
    return { recovery: newRecoveryCodes(c.db, c.user.id) }
  }),
  renewRecovery: self({ password: z.string() }, async (c, i) => {
    await confirmPerson(c, { password: i.password })
    return c.db.tx(() => {
      if (!hasSecondFactor(c.db, c.user.id)) throw new AppError('Die Zwei-Faktor-Anmeldung ist nicht eingerichtet.')
      c.audit('renewRecovery', 'user', c.user.id)
      return { recovery: newRecoveryCodes(c.db, c.user.id) }
    })
  }),
  /** Switches off the authenticator app; passkeys stay a second factor. */
  disableTwoFactor: self({ password: z.string() }, async (c, i) => {
    await confirmPerson(c, { password: i.password })
    c.db.tx(() => {
      c.db.update('users', c.user.id, { totpSecret: null, totpStep: 0 })
      if (needsTwoFactor(c.db, c.user.kind) && !hasSecondFactor(c.db, c.user.id)) throw new AppError('Die Kanzlei verlangt die Zwei-Faktor-Anmeldung.')
      dropUnusedRecovery(c.db, c.user.id)
      c.audit('disableTwoFactor', 'user', c.user.id)
    })
    return true
  }),

  sessions: self({}, (c) =>
    c.db
      .all<{ id: number; createdAt: string; lastSeen: string | null; agent: string | null }>('SELECT id, createdAt, lastSeen, agent FROM sessions WHERE userId = ? AND expiresAt > ? ORDER BY COALESCE(lastSeen, createdAt) DESC', [c.user.id, new Date().toISOString()])
      .map((s) => ({ ...s, current: s.id === c.user.sessionId })),
  ),
  /** Signs out one device, or all others. */
  endSessions: self({ id: z.number().optional() }, (c, i) => {
    const session = requireSession(c)
    const ended = i.id ? c.db.run('DELETE FROM sessions WHERE id = ? AND userId = ?', [i.id, c.user.id]).changes : endSessions(c.db, c.user.id, session)
    c.audit('endSessions', 'user', c.user.id, { ended })
    return { ended }
  }),

  tokens: self({}, (c) => c.db.all<{ id: number; name: string; createdAt: string; lastUsed: string | null }>('SELECT id, name, createdAt, lastUsed FROM apiTokens WHERE userId = ? ORDER BY id DESC', [c.user.id])),
  /** A key works without a second factor, so it takes the password or a code to make one. */
  createToken: self({ name: z.string().trim().min(1).max(80), password: z.string().max(200).optional(), code: z.string().max(20).optional() }, async (c, i) => {
    await confirmPerson(c, i, { field: 'name', text: i.name })
    const token = `ok_${newToken()}`
    return c.db.tx(() => {
      const id = c.db.insert('apiTokens', { tokenHash: hashToken(token), userId: c.user.id, name: i.name, createdAt: new Date().toISOString() })
      c.audit('createToken', 'apiToken', id, { name: i.name })
      return { id, token }
    })
  }),
  deleteToken: self({ id: z.number() }, (c, i) => {
    const removed = c.db.run('DELETE FROM apiTokens WHERE id = ? AND userId = ?', [i.id, c.user.id]).changes > 0
    if (removed) c.audit('deleteToken', 'apiToken', i.id)
    return removed
  }),
}
