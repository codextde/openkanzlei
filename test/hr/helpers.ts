import type { RecordInput } from '../../src/core/payroll/record.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import type { Client } from '../../src/server/module.ts'
import { createEmployee, linkUser } from '../../src/server/modules/payroll/service.ts'
import { type World } from '../helpers.ts'

let number = 0
export const staffMember = (w: World, client: Client, r: Partial<RecordInput> = {}): number =>
  createEmployee(w.db, client.id, { firstName: 'Lea', lastName: `Test${++number}`, birthDate: '1992-04-03', start: '2025-01-01', kind: 'employee', salary: 300000, week: [8, 8, 8, 8, 8, 0, 0], vacationDays: 30, ...r } as RecordInput)

/** A new person with a session, and its calls. */
export function signIn(w: World, kind: 'employee' | 'client', link: { employeeId?: number; client: Client; perms?: Record<string, string> }) {
  const email = `p${++number}@test.example`
  const userId = w.db.insert('users', { email, name: `Person ${number}`, kind, role: kind, createdAt: new Date().toISOString() })
  if (link.employeeId) linkUser(w.db, link.client.id, link.employeeId, userId)
  if (kind === 'client') w.db.insert('clientAccess', { userId, clientId: link.client.id, perms: JSON.stringify(link.perms ?? {}) })
  const cookie = `ok_session=${createSession(w.db, userId)}`
  const fetch = (path: string, init: RequestInit = {}) => w.fetch(path, { ...init, headers: { ...init.headers, cookie } })
  return {
    userId, email, fetch,
    async call<T = any>(name: string, input: unknown = {}): Promise<T> {
      const r = await fetch(name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
      const body = await r.json()
      if (!r.ok) throw new Error((body as { error: string }).error)
      return body as T
    },
  }
}
