import { z } from 'zod'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, open, type PublicCtx, type User } from '../../module.ts'
import { checkTotp, createSession, hashToken, newToken } from './auth.ts'
import { twoFactorOffer } from './account.ts'
import { settleAddress } from './admission.ts'
import { mailAccess, mailBase } from './invites.ts'
import { giveBack, takeTry } from './limits.ts'
import { secondFactorRequest, usePasskey, zAssertion } from './passkeys.ts'
import { endSessions, hasSecondFactor, needsTwoFactor, newInvite, newRecoveryCodes, openSession, useCode } from './security.ts'
import { type FirmProfile, getSetting, setSetting } from './settings.ts'

export const zPassword = z.string().min(10, 'mindestens 10 Zeichen').max(200)
const dummyHash = Bun.password.hashSync(newToken())
const needsSetup = (db: Db) => (db.value<number>('SELECT COUNT(*) FROM users') ?? 0) === 0

interface LoginInput {
  email: string
  password: string
  code?: string
  secret?: string
  passkey?: z.output<typeof zAssertion>
}
interface LoginAnswer {
  /** The second factor is missing: a code, or an answer to `passkey`. */
  needsCode: boolean
  passkey?: ReturnType<typeof secondFactorRequest>
  /** The firm demands a second factor: set it up now and send `secret` and `code` with the next try. */
  enroll?: ReturnType<typeof twoFactorOffer>
  /** Shown once after the second factor was set up. */
  recovery?: string[]
}

async function login(c: PublicCtx, i: LoginInput): Promise<LoginAnswer> {
  const email = i.email.trim().toLowerCase()
  const own = `login:${email}:${c.ip}`
  // Few tries for one person at one place; more for an office behind one address, or somebody else could lock people out.
  takeTry(c.db, { [own]: 8, [`mail:${email}`]: 30, [`ip:${c.ip}`]: 60 })
  const find = () => c.db.one<{ id: number; kind: User['kind']; passwordHash: string | null; active: number }>('SELECT id, kind, passwordHash, active FROM users WHERE email = ?', [email])
  const checked = find()?.passwordHash ?? null
  const ok = await Bun.password.verify(i.password, checked ?? dummyHash)
  // Read again: while the password was checked, another request may have changed the person.
  const row = find()
  if (!row?.active || !checked || row.passwordHash !== checked || !ok) throw new AppError('E-Mail oder Passwort stimmt nicht.', 'password', 401)
  let recovery: string[] | undefined
  let how: { passkey: string } | undefined
  const wrongCode = () => new AppError('Der Code stimmt nicht.', 'code', 401)
  if (hasSecondFactor(c.db, row.id)) {
    if (i.passkey) how = { passkey: usePasskey(c, 'second', i.passkey, { userId: row.id }).name }
    else if (!i.code) return { needsCode: true, passkey: secondFactorRequest(c, row.id) }
    else if (!useCode(c.db, row.id, i.code)) throw wrongCode()
  } else if (needsTwoFactor(c.db, row.kind)) {
    if (!i.secret || !i.code) return { needsCode: false, enroll: twoFactorOffer(email) }
    const step = checkTotp(i.secret, i.code)
    if (step === null) throw wrongCode()
    c.db.update('users', row.id, { totpSecret: i.secret, totpStep: step })
    recovery = newRecoveryCodes(c.db, row.id)
    writeAudit(c.db, row.id, null, 'enableTwoFactor', 'user', row.id)
  }
  giveBack(c.db, [own, `mail:${email}`], [`ip:${c.ip}`])
  openSession(c, row.id, how)
  return { needsCode: false, recovery }
}

const invited = (db: Db, token: string) =>
  db.one<{ id: number; name: string; email: string; kind: User['kind']; inviteMailed: number }>('SELECT id, name, email, kind, inviteMailed FROM users WHERE inviteHash = ? AND inviteExpires > ? AND active = 1', [hashToken(token), new Date().toISOString()])

function checkInvite(c: PublicCtx, token: string) {
  const key = `invite:${c.ip}`
  takeTry(c.db, { [key]: 20 })
  const row = invited(c.db, token)
  if (row) {
    giveBack(c.db, [key])
    return row
  }
  throw new AppError('Dieser Link ist abgelaufen oder schon benutzt. Bitte einen neuen anfordern.')
}

export const loginApi = {
  status: open({}, (c) => ({
    needsSetup: needsSetup(c.db), demo: getSetting<boolean>(c.db, 'demo', false), firmName: getSetting<FirmProfile | null>(c.db, 'firm', null)?.name ?? null,
    /** People can have a link mailed when they forgot the password. */
    canReset: mailBase(c.db) !== null,
  })),

  setup: open({ firmName: z.string().min(2), name: z.string().min(2), email: z.email(), password: zPassword }, async (c, i) => {
    if (!needsSetup(c.db)) throw new AppError('OpenKanzlei ist schon eingerichtet.')
    const passwordHash = await Bun.password.hash(i.password)
    return c.db.tx(() => {
      if (!needsSetup(c.db)) throw new AppError('OpenKanzlei ist schon eingerichtet.')
      const id = c.db.insert('users', { email: i.email.toLowerCase(), name: i.name, kind: 'staff', role: 'admin', allClients: 1, passwordHash, createdAt: new Date().toISOString() })
      setSetting(c.db, 'firm', { name: i.firmName })
      c.setCookie(createSession(c.db, id, c.agent))
      writeAudit(c.db, id, null, 'setup', 'firm', null)
      return { id }
    })
  }),

  login: open({ email: z.string().max(200), password: z.string().max(200), code: z.string().max(20).optional(), secret: z.string().regex(/^[A-Z2-7]{32}$/).optional(), passkey: zAssertion.optional() }, login),
  /** Always the same answer, whether the address is known or not. */
  forgotPassword: open({ email: z.string().max(200) }, (c, i) => {
    const email = i.email.trim().toLowerCase()
    takeTry(c.db, { [`forgot:${email}`]: 3, [`forgot:${c.ip}`]: 10 })
    const url = mailBase(c.db)
    if (url) setTimeout(() => {
      const id = c.db.value<number>('SELECT id FROM users WHERE email = ? AND active = 1', [email])
      if (!id) return
      writeAudit(c.db, null, null, 'forgotPassword', 'user', id)
      mailAccess(c.db, id, url, newInvite(c.db, id, 1, true), 'reset').catch((error) => console.error('forgotPassword', error))
    }, 0)
    return true
  }),
  invite: open({ token: z.string().max(200) }, (c, i) => {
    const row = checkInvite(c, i.token)
    return { name: row.name, email: row.email }
  }),
  /** Sets the password; signs in directly unless a second factor is needed. */
  acceptInvite: open({ token: z.string().max(200), password: zPassword }, async (c, i) => {
    checkInvite(c, i.token)
    const passwordHash = await Bun.password.hash(i.password)
    return c.db.tx(() => {
      const row = checkInvite(c, i.token)
      c.db.update('users', row.id, { passwordHash, inviteHash: null, inviteExpires: null })
      const sessions = endSessions(c.db, row.id)
      const tokens = c.db.run('DELETE FROM apiTokens WHERE userId = ?', [row.id]).changes
      writeAudit(c.db, row.id, null, 'acceptInvite', 'user', row.id, { sessions, tokens })
      settleAddress(c.db, row.id, Boolean(row.inviteMailed))
      const signedIn = !hasSecondFactor(c.db, row.id) && !needsTwoFactor(c.db, row.kind)
      if (signedIn) {
        c.db.update('users', row.id, { lastLogin: new Date().toISOString() })
        c.setCookie(createSession(c.db, row.id, c.agent))
      }
      return { signedIn }
    })
  }),
}
