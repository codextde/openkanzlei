import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from './db.ts'

/** Key for bank logins, certificates' PINs and mail passwords: OPENKANZLEI_KEY, or a file beside the database. */
function masterKey(db: Db): Buffer {
  const env = process.env.OPENKANZLEI_KEY
  if (env) return createHash('sha256').update(env).digest()
  mkdirSync(db.dir, { recursive: true, mode: 0o700 })
  const file = join(db.dir, 'secret.key')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 })
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'hex')
}

/** Encrypted text for a database column. */
export function seal(db: Db, plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', masterKey(db), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`
}

export function unseal(db: Db, sealed: string): string {
  const data = Buffer.from(sealed.slice(3), 'base64')
  const decipher = createDecipheriv('aes-256-gcm', masterKey(db), data.subarray(0, 12))
  decipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
}
