import { z } from 'zod'
import { encryptPush, type KeyPair, newKeyPair, validTarget, vapid } from '../../../core/webpush.ts'
import type { Db } from '../../db.ts'
import { AppError, type Job, self, type User } from '../../module.ts'
import { seal, unseal } from '../../secrets.ts'
import { takeTry } from './limits.ts'
import { checkTarget, postOutside } from './outside.ts'
import { requireSession } from './security.ts'
import { type FirmProfile, getSetting, setSetting } from './settings.ts'

const maxDevices = 10
/** What is older has been seen elsewhere or is no longer news. */
const maxAge = 24 * 3_600_000
const atOnce = 50

/** Keys of this installation, made on first use. Browsers bind their subscription to the public one. */
function storedKeys(db: Db): { publicKey: string; sealed: string } {
  const stored = getSetting<{ publicKey: string; sealed: string } | null>(db, 'push.keys', null)
  if (stored) return stored
  const { publicKey, privateKey } = newKeyPair()
  const keys = { publicKey, sealed: seal(db, privateKey) }
  setSetting(db, 'push.keys', keys)
  return keys
}

/** What stands on the lock screen: the kind of notice, never a name, a client or a subject (§ 57 StBerG, § 203 StGB). */
const words: Record<string, { outside: string; staff: string }> = {
  nachrichten: { outside: 'Neue Nachricht von Ihrer Kanzlei', staff: 'Neue Nachricht' },
  freigaben: { outside: 'Eine Freigabe wartet auf Sie', staff: 'Neues zu einer Freigabe' },
  anfragen: { outside: 'Ihre Kanzlei braucht etwas von Ihnen', staff: 'Neues zu einer Anfrage' },
  austausch: { outside: 'Neues Dokument von Ihrer Kanzlei', staff: 'Neues Dokument' },
  belege: { outside: 'Neues zu einem Beleg', staff: 'Neues zu einem Beleg' },
}
export function pushText(kind: User['kind'], count: number, href: string | null): { title: string; href: string } {
  if (count > 1) return { title: `${count} neue Mitteilungen`, href: '/ich/mitteilungen' }
  const word = words[href?.match(/^\/m\/\d+\/([a-z-]+)/)?.[1] ?? '']
  return { title: word?.[kind === 'staff' ? 'staff' : 'outside'] ?? 'Neue Mitteilung', href: href ?? '/ich/mitteilungen' }
}

type Send = (url: URL, body: Uint8Array, headers: Record<string, string>) => Promise<number>
interface Device {
  endpoint: string
  p256dh: string
  auth: string
}

/** Sends one message to several devices. A device the push service does not know any more is forgotten; other failures come back with their reason. */
function sender(db: Db, send: Send): (device: Device, message: { title: string; href: string }) => Promise<'sent' | 'gone'> {
  const { publicKey, sealed } = storedKeys(db)
  const keys: KeyPair = { publicKey, privateKey: unseal(db, sealed) }
  const url = getSetting<string | null>(db, 'url', null)
  const { email } = getSetting<Partial<FirmProfile>>(db, 'firm', {})
  const contact = url?.startsWith('https:') ? url : email ? `mailto:${email}` : null
  return async (device, message) => {
    const status = await send(checkTarget(device.endpoint), encryptPush(Buffer.from(JSON.stringify(message)), device), {
      'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: String(maxAge / 1000), Urgency: 'normal', Authorization: vapid(device.endpoint, keys, contact, Date.now()),
    })
    if (status >= 200 && status < 300) return 'sent'
    if (status !== 404 && status !== 410) throw new Error(`Antwort ${status}`)
    db.run('DELETE FROM pushSubscriptions WHERE endpoint = ?', [device.endpoint])
    return 'gone'
  }
}

/** Push services that did not answer get a pause that doubles up to an hour. */
const pauses = new WeakMap<Db, Map<string, { tries: number; until: number }>>()

interface Due extends Device {
  id: number
  lastSent: string | null
  kind: User['kind']
  count: number
  href: string | null
}

/** Rings the devices of everybody whose inbox got a line since the last run. The inbox is the queue: a line that was rolled back or read meanwhile rings nowhere. */
export async function sendPushes(db: Db, send: Send = postOutside): Promise<number> {
  const now = Date.now()
  const at = new Date(now).toISOString()
  const waits = pauses.get(db) ?? pauses.set(db, new Map()).get(db)!
  const due = db
    .all<Due>(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.lastSent, u.kind, COUNT(*) AS count, MAX(n.id) AS latest, n.href
       FROM pushSubscriptions s JOIN sessions x ON x.id = s.sessionId JOIN users u ON u.id = s.userId JOIN notices n ON n.userId = s.userId
       WHERE u.active = 1 AND x.expiresAt > $at AND n.readAt IS NULL AND n.createdAt >= MAX(COALESCE(s.lastSent, s.createdAt), $oldest) AND n.createdAt < $at GROUP BY s.id`,
      { at, oldest: new Date(now - maxAge).toISOString() },
    )
    .filter((d) => (waits.get(d.endpoint)?.until ?? 0) <= now)
  if (due.length === 0) return 0
  const ring = sender(db, send)
  // Noted before sending, so that a second run or one after a crash does not ring twice.
  db.tx(() => due.forEach((d) => db.update('pushSubscriptions', d.id, { lastSent: at })))
  const failures: string[] = []
  let sent = 0
  for (let i = 0; i < due.length; i += atOnce) {
    await Promise.all(due.slice(i, i + atOnce).map(async (d) => {
      try {
        if ((await ring(d, pushText(d.kind, d.count, d.href))) === 'sent') sent++
        waits.delete(d.endpoint)
      } catch (error) {
        const tries = (waits.get(d.endpoint)?.tries ?? 0) + 1
        waits.set(d.endpoint, { tries, until: now + Math.min(60, 2 ** (tries - 1)) * 60_000 })
        db.run('UPDATE pushSubscriptions SET lastSent = ? WHERE endpoint = ? AND lastSent = ?', [d.lastSent, d.endpoint, at])
        failures.push(`${new URL(d.endpoint).host}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }))
  }
  if (failures.length) throw new Error(`${failures.length} von ${due.length} Geräten sind nicht erreicht. ${failures[0]}`)
  return sent
}

export const pushJobs: Job[] = [{ name: 'push', every: 0.5, run: async (db) => void (await sendPushes(db)) }]

const deviceOf = (db: Db, sessionId: number) => db.one<Device>('SELECT endpoint, p256dh, auth FROM pushSubscriptions WHERE sessionId = ?', [sessionId])

export const pushApi = {
  /** Whether this browser gets notices, and the key it needs to ask its push service. */
  push: self({}, (c) => ({ key: storedKeys(c.db).publicKey, on: c.user.sessionId !== undefined && deviceOf(c.db, c.user.sessionId) !== null })),

  /** Ties the browser to this session; whatever ends the session ends the notices with it. */
  savePush: self({ endpoint: z.string().max(1000), p256dh: z.string().regex(/^[\w-]{87}=?$/), auth: z.string().regex(/^[\w-]{22}(==)?$/) }, (c, i) => {
    const sessionId = requireSession(c)
    checkTarget(i.endpoint)
    if (!validTarget(i)) throw new AppError('Die Schlüssel dieses Browsers stimmen nicht.')
    const known = c.db.one<{ id: number; userId: number }>('SELECT id, userId FROM pushSubscriptions WHERE endpoint = ?', [i.endpoint])
    if (known && known.userId !== c.user.id) throw new AppError('Dieses Gerät gehört noch zu einem anderen Zugang.', 'endpoint', 409)
    // One browser has one address; a former one of the same session is dead.
    c.db.run('DELETE FROM pushSubscriptions WHERE sessionId = ? AND endpoint <> ?', [sessionId, i.endpoint])
    if (known) return c.db.update('pushSubscriptions', known.id, { sessionId, p256dh: i.p256dh, auth: i.auth }) > 0
    const id = c.db.insert('pushSubscriptions', { ...i, userId: c.user.id, sessionId, createdAt: new Date().toISOString() })
    c.db.run('DELETE FROM pushSubscriptions WHERE userId = $userId AND id NOT IN (SELECT id FROM pushSubscriptions WHERE userId = $userId ORDER BY createdAt DESC, id DESC LIMIT $maxDevices)', { userId: c.user.id, maxDevices })
    c.audit('create', 'pushDevice', id)
    return true
  }),
  removePush: self({}, (c) => {
    const removed = c.db.run('DELETE FROM pushSubscriptions WHERE sessionId = ?', [requireSession(c)]).changes > 0
    if (removed) c.audit('delete', 'pushDevice', null)
    return removed
  }),
  /** Rings this device once, so that the person sees whether the phone lets it through. */
  testPush: self({}, async (c) => {
    takeTry(c.db, { [`push:${c.user.id}`]: 10 })
    const device = deviceOf(c.db, requireSession(c))
    const answer = device && (await sender(c.db, postOutside)(device, { title: 'So sieht eine Mitteilung aus', href: '/ich/zugang' }).catch(() => 'failed' as const))
    if (answer === 'failed') throw new AppError('Der Dienst des Browsers hat die Mitteilung nicht angenommen. Bitte später noch einmal versuchen.')
    if (answer !== 'sent') throw new AppError('Dieses Gerät nimmt keine Mitteilungen mehr an. Bitte aus- und wieder einschalten.')
    return true
  }),
}
