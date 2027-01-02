import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')

const sessionDays = 30

export function createSession(db: Db, userId: number, agent = ''): string {
  const token = newToken()
  const now = Date.now()
  db.insert('sessions', { id: undefined, tokenHash: hashToken(token), userId, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + sessionDays * 86_400_000).toISOString(), agent: agent.slice(0, 200) })
  return token
}

export function findSession(db: Db, token: string): { id: number; userId: number } | null {
  const now = new Date().toISOString()
  const row = db.one<{ id: number; userId: number; lastSeen: string | null }>('SELECT id, userId, lastSeen FROM sessions WHERE tokenHash = ? AND expiresAt > ?', [hashToken(token), now])
  if (!row) return null
  if (row.lastSeen?.slice(0, 13) !== now.slice(0, 13)) db.update('sessions', row.id, { lastSeen: now })
  return { id: row.id, userId: row.userId }
}

export function tokenUser(db: Db, token: string): number | null {
  const row = db.one<{ id: number; userId: number; lastUsed: string | null }>('SELECT id, userId, lastUsed FROM apiTokens WHERE tokenHash = ?', [hashToken(token)])
  if (!row) return null
  const now = today()
  if (row.lastUsed !== now) db.update('apiTokens', row.id, { lastUsed: now })
  return row.userId
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function newTotpSecret(): string {
  return Array.from(randomBytes(32), (b) => alphabet[b % 32]).join('')
}

function base32(secret: string): Buffer {
  let bits = ''
  for (const char of secret) bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)))
}

export function totp(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', base32(secret)).update(counter).digest()
  const offset = mac[19]! & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Returns the time step that matched, so the caller can refuse a code used before. */
export function checkTotp(secret: string, code: string, lastStep = 0): number | null {
  const now = Math.floor(Date.now() / 30_000)
  const given = Buffer.from(code.replace(/\s/g, '').padStart(6, '0').slice(0, 6))
  for (const step of [now, now - 1, now + 1]) {
    if (step > lastStep && timingSafeEqual(given, Buffer.from(totp(secret, step)))) return step
  }
  return null
}
