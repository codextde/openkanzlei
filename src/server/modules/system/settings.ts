import type { Db } from '../../db.ts'

/** Letterhead and identity of the tax firm. */
export interface FirmProfile {
  name: string
  owner?: string
  street?: string
  zip?: string
  city?: string
  phone?: string
  email?: string
  website?: string
  taxNumber?: string
  vatId?: string
  iban?: string
  bic?: string
  bank?: string
  /** Tax consultant number for exports. */
  consultantNumber?: number
  chamber?: string
  registerCourt?: string
  registerNumber?: string
  state?: string
}

/** Firm-wide settings as JSON. Keys start with the module name: "elster.eric". Secrets go through secrets.ts. */
export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const text = db.value<string>('SELECT value FROM settings WHERE key = ?', [key])
  return text === null ? fallback : (JSON.parse(text) as T)
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)])
}
