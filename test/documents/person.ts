import { createHash } from 'node:crypto'
import type { Permissions } from '../../src/server/module.ts'
import type { World } from '../helpers.ts'

/** Somebody with a session and rights for one client. */
export function person(world: World, kind: 'staff' | 'client', access: [number, Permissions][]) {
  const email = `${crypto.randomUUID()}@test.example`
  const id = world.db.insert('users', { email, name: email.slice(0, 4), kind, role: kind, passwordHash: 'x', createdAt: '2026-01-01' })
  for (const [clientId, perms] of access) world.db.insert('clientAccess', { userId: id, clientId, perms: JSON.stringify(perms) })
  const token = crypto.randomUUID()
  world.db.insert('sessions', { userId: id, tokenHash: createHash('sha256').update(token).digest('hex'), createdAt: new Date().toISOString(), expiresAt: '2099-01-01T00:00:00.000Z', lastSeen: new Date().toISOString() })
  const cookie = `ok_session=${token}`
  return {
    id,
    cookie,
    async call(name: string, input: unknown): Promise<any> {
      const response = await world.fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
      const body = (await response.json()) as { error: string }
      if (!response.ok) throw new Error(body.error)
      return body
    },
  }
}
