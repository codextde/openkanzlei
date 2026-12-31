import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'

const windowMs = 15 * 60_000
interface Entry {
  count: number
  until: number
}
const attempts = new WeakMap<Db, Map<string, Entry>>()
const of = (db: Db): Map<string, Entry> => attempts.get(db) ?? attempts.set(db, new Map()).get(db)!

/**
 * Takes one try from every key, or refuses when one of them has used up those of the last 15 minutes, or of `ms`.
 * Call it before anything is checked, never after: requests that come at once must not all see the same count.
 */
export function takeTry(db: Db, limits: Record<string, number>, ms = windowMs): void {
  const now = Date.now()
  const all = of(db)
  const live = (key: string) => {
    const entry = all.get(key)
    return entry && entry.until > now ? entry : null
  }
  for (const [key, limit] of Object.entries(limits)) if ((live(key)?.count ?? 0) >= limit) throw new AppError(ms === windowMs ? 'Zu viele Versuche. Bitte in 15 Minuten noch einmal.' : 'Zu viele Versuche. Bitte morgen noch einmal.', undefined, 429)
  for (const key of Object.keys(limits)) all.set(key, { count: (live(key)?.count ?? 0) + 1, until: now + ms })
  if (all.size > 10_000) for (const [key, entry] of all) if (entry.until <= now) all.delete(key)
}

/** After everything was right: forgets the tries of `keys`, and takes as many off those keys that others share. */
export function giveBack(db: Db, keys: string[], shared: string[] = []): void {
  const all = of(db)
  const used = Math.max(0, ...keys.slice(0, 1).map((k) => all.get(k)?.count ?? 0))
  for (const key of keys) all.delete(key)
  for (const key of shared) {
    const entry = all.get(key)
    if (entry) entry.count = Math.max(0, entry.count - used)
  }
}
