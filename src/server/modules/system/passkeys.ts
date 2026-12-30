import { z } from 'zod'
import { algorithms, type Assertion, counterGrows, verifyAssertion, verifyRegistration, WebauthnError } from '../../../core/webauthn.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, open, self, zId } from '../../module.ts'
import { hashToken, newToken } from './auth.ts'
import { giveBack, takeTry } from './limits.ts'
import { confirmPerson, dropUnusedRecovery, hasSecondFactor, needsTwoFactor, newRecoveryCodes, openSession, requireSession } from './security.ts'
import { type FirmProfile, getSetting } from './settings.ts'

const lifetime = 5 * 60_000
const b64 = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9_-]+$/)
export const zAssertion = z.object({ id: b64(1400), clientDataJSON: b64(8000), authenticatorData: b64(8000), signature: b64(1400), userHandle: b64(100).nullish() })
const zConfirm = { password: z.string().max(200).optional(), passkey: zAssertion.optional() }
const zName = z.string().trim().min(1, 'Name fehlt').max(80)

interface Here {
  db: Db
  origin?: string | null
}
/** What a challenge is for: a new passkey, signing in without a password, the second factor after it, or the question who sits there. */
type Use = 'register' | 'login' | 'second' | 'confirm'
/** Whose challenge it is; empty for signing in, because nobody is known then. */
interface Holder {
  userId?: number
  sessionId?: number
}

/** Passkeys belong to one address: the one in the settings, else the page this call comes from. */
const ownAddress = (c: Here): string | null => getSetting<string | null>(c.db, 'url', null) ?? c.origin ?? null
function address(c: Here): { origin: string; rpId: string } {
  const origin = ownAddress(c)
  if (!origin) throw new AppError('Für Passkeys muss die Adresse dieser Installation eingetragen sein (Verwaltung, Kanzleidaten).')
  return { origin, rpId: new URL(origin).hostname }
}

const challengeHash = (use: Use, holder: Holder, challenge: string) => hashToken([use, holder.userId, holder.sessionId, challenge].join(':'))
function newChallenge(db: Db, use: Use, holder: Holder): string {
  const challenge = newToken()
  db.run('DELETE FROM passkeyChallenges WHERE expires <= ?', [Date.now()])
  db.insert('passkeyChallenges', { hash: challengeHash(use, holder, challenge), purpose: use === 'register' ? 'register' : 'login', userId: holder.userId, expires: Date.now() + lifetime })
  return challenge
}
const useChallenge = (db: Db, use: Use, holder: Holder) => (challenge: string) => db.run('DELETE FROM passkeyChallenges WHERE hash = ? AND expires > ?', [challengeHash(use, holder, challenge), Date.now()]).changes === 1

const credentials = (db: Db, userId: number) => db.all<{ id: string }>('SELECT credentialId AS id FROM passkeys WHERE userId = ?', [userId]).map(({ id }) => ({ type: 'public-key' as const, id }))
/** The name of a person towards the authenticator: always the same, and says nothing about them. */
const handleOf = (userId: number, createdAt: string) => Buffer.from(hashToken(`passkey:${userId}:${createdAt}`), 'hex').toString('base64url')

/** Options for navigator.credentials.get(). */
function request(c: Here, use: Exclude<Use, 'register'>, holder: Holder) {
  const { rpId } = address(c)
  return { challenge: newChallenge(c.db, use, holder), rpId, timeout: lifetime, userVerification: 'required' as const, allowCredentials: holder.userId === undefined ? [] : credentials(c.db, holder.userId) }
}
/** The passkeys of a person as second factor, if there are any. */
export function secondFactorRequest(c: Here, userId: number): ReturnType<typeof request> | undefined {
  return ownAddress(c) && credentials(c.db, userId).length ? request(c, 'second', { userId }) : undefined
}

// Unknown passkeys take the same way as known ones. This is the public key of a test vector (W3C WebAuthn Level 3, 16.2).
const nobodysKey = 'pQECAyYgASFYIK_voW-XypstI-uGzLZAmNINuQhWBi6yScM6m2cvJt9hIlggkwpWuHovymYzSwNFir-HlxfBLMaO1zKQry4mZHlrkiA'

/**
 * Checks the answer of a passkey and says whose it is. Without a person in `holder` the passkey itself names them.
 * Call it in an async procedure only: there the used challenge and the line in the log stay when this throws.
 */
export function usePasskey(c: Here, use: Exclude<Use, 'register'>, given: Assertion & { id: string; userHandle?: string | null }, holder: Holder = {}): { userId: number; name: string } {
  const refuse = (text = 'Das hat mit dem Passkey nicht geklappt. Bitte noch einmal versuchen.') => new AppError(text, 'passkey', use === 'confirm' ? 400 : 401)
  const row = c.db.one<{ id: number; userId: number; name: string; publicKey: string; counter: number; createdAt: string }>(
    `SELECT p.id, p.userId, p.name, p.publicKey, p.counter, u.createdAt FROM passkeys p JOIN users u ON u.id = p.userId
     WHERE p.credentialId = $credentialId AND u.active = 1 AND u.passwordHash IS NOT NULL AND ($userId IS NULL OR u.id = $userId)`,
    { credentialId: given.id, userId: holder.userId })
  let counter: number
  try {
    counter = verifyAssertion(given, row?.publicKey ?? nobodysKey, { ...address(c), userVerification: true, challenge: useChallenge(c.db, use, holder) })
  } catch (error) {
    throw error instanceof WebauthnError ? refuse() : error
  }
  if (!row || (given.userHandle ? given.userHandle !== handleOf(row.userId, row.createdAt) : holder.userId === undefined)) throw refuse()
  if (!counterGrows(row.counter, counter)) {
    writeAudit(c.db, row.userId, null, 'passkeyCounter', 'user', row.userId, { passkey: row.name, stored: row.counter, given: counter })
    throw refuse('Von diesem Passkey gibt es vielleicht eine Kopie. Bitte melden Sie sich anders an, entfernen Sie ihn und legen Sie ihn neu an.')
  }
  c.db.update('passkeys', row.id, { counter, lastUsed: new Date().toISOString() })
  return { userId: row.userId, name: row.name }
}

/** Password, or one of the own passkeys. */
async function confirm(c: Ctx, given: { password?: string; passkey?: z.output<typeof zAssertion>; name?: string }): Promise<void> {
  if (!given.passkey) return void (await confirmPerson(c, { password: given.password }, { field: 'name', text: given.name }))
  const holder = { userId: c.user.id, sessionId: requireSession(c) }
  const key = `confirm:${c.user.id}`
  takeTry(c.db, { [key]: 8 })
  usePasskey(c, 'confirm', given.passkey, holder)
  giveBack(c.db, [key])
}

const missing = () => new AppError('Diesen Passkey gibt es nicht.', undefined, 404)

export const passkeyApi = {
  passkeys: self({}, (c) => c.db.all<{ id: number; name: string; createdAt: string; lastUsed: string | null }>('SELECT id, name, createdAt, lastUsed FROM passkeys WHERE userId = ? ORDER BY id DESC', [c.user.id])),
  /** Options for navigator.credentials.create(). */
  startPasskey: self({ ...zConfirm, name: zName.optional() }, async (c, i) => {
    const sessionId = requireSession(c)
    const { rpId } = address(c)
    await confirm(c, i)
    const { createdAt } = c.db.one<{ createdAt: string }>('SELECT createdAt FROM users WHERE id = ?', [c.user.id])!
    return {
      challenge: newChallenge(c.db, 'register', { userId: c.user.id, sessionId }),
      rp: { id: rpId, name: getSetting<FirmProfile>(c.db, 'firm', { name: 'OpenKanzlei' }).name },
      user: { id: handleOf(c.user.id, createdAt), name: c.user.email, displayName: c.user.name },
      pubKeyCredParams: algorithms.map((alg) => ({ type: 'public-key' as const, alg })),
      excludeCredentials: credentials(c.db, c.user.id),
      authenticatorSelection: { residentKey: 'required' as const, requireResidentKey: true, userVerification: 'required' as const },
      attestation: 'none' as const,
      timeout: lifetime,
    }
  }),
  /** The challenge is only given out after the password, so it stands for it here. */
  addPasskey: self({ name: zName, credential: z.object({ clientDataJSON: b64(8000), attestationObject: b64(64_000) }) }, async (c, i) => {
    const holder = { userId: c.user.id, sessionId: requireSession(c) }
    const { id: credentialId, publicKey, counter } = (() => {
      try {
        return verifyRegistration(i.credential, { ...address(c), userVerification: true, challenge: useChallenge(c.db, 'register', holder) })
      } catch (error) {
        throw error instanceof WebauthnError ? new AppError('Der Passkey ließ sich nicht anlegen. Bitte noch einmal versuchen.', 'passkey') : error
      }
    })()
    return c.db.tx(() => {
      if (c.db.value('SELECT 1 FROM passkeys WHERE credentialId = ?', [credentialId])) throw new AppError('Diesen Passkey gibt es schon.', 'passkey')
      const first = !hasSecondFactor(c.db, c.user.id)
      const id = c.db.insert('passkeys', { userId: c.user.id, credentialId, publicKey, counter, name: i.name, createdAt: new Date().toISOString() })
      c.audit('addPasskey', 'user', c.user.id, { passkey: i.name })
      /** Shown once, when this is the first second factor of the person. */
      return { id, recovery: first ? newRecoveryCodes(c.db, c.user.id) : undefined }
    })
  }),
  /** Options for navigator.credentials.get(), to add or remove a passkey without the password. */
  askPasskey: self({}, (c) => request(c, 'confirm', { userId: c.user.id, sessionId: requireSession(c) })),
  renamePasskey: self({ id: zId, name: zName }, (c, i) => {
    requireSession(c)
    if (!c.db.run('UPDATE passkeys SET name = ? WHERE id = ? AND userId = ?', [i.name, i.id, c.user.id]).changes) throw missing()
    c.audit('renamePasskey', 'user', c.user.id, { passkey: i.name })
    return true
  }),
  removePasskey: self({ id: zId, ...zConfirm }, async (c, i) => {
    requireSession(c)
    const find = () => {
      const row = c.db.one<{ name: string }>('SELECT name FROM passkeys WHERE id = ? AND userId = ?', [i.id, c.user.id])
      if (!row) throw missing()
      return row
    }
    find()
    await confirm(c, i)
    c.db.tx(() => {
      const { name } = find()
      c.db.remove('passkeys', i.id)
      if (needsTwoFactor(c.db, c.user.kind) && !hasSecondFactor(c.db, c.user.id)) throw new AppError('Die Kanzlei verlangt einen zweiten Faktor. Bitte richten Sie zuerst einen anderen ein.')
      dropUnusedRecovery(c.db, c.user.id)
      c.audit('removePasskey', 'user', c.user.id, { passkey: name })
    })
    return true
  }),

  /** The same answer for everybody: which passkeys there are is known to the device alone. */
  startPasskeyLogin: open({}, (c) => {
    takeTry(c.db, { [`askPasskey:${c.ip}`]: 60 })
    return request(c, 'login', {})
  }),
  passkeyLogin: open({ passkey: zAssertion }, async (c, i) => {
    const own = `passkey:${i.passkey.id}:${c.ip}`
    takeTry(c.db, { [own]: 8, [`ip:${c.ip}`]: 60 })
    const { userId, name } = usePasskey(c, 'login', i.passkey)
    giveBack(c.db, [own], [`ip:${c.ip}`, `askPasskey:${c.ip}`])
    openSession(c, userId, { passkey: name })
    return true
  }),
}
