import { z } from 'zod'
import { today, year as yearOf } from '../../src/core/dates.ts'
import { getClient, loadUser, makeCtx } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import type { Module, Proc, RouteCtx, User } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'

type Schema = { type?: string | string[]; enum?: unknown[]; const?: unknown; anyOf?: Schema[]; oneOf?: Schema[]; default?: unknown; items?: Schema; properties?: Record<string, Schema>; required?: string[]; minItems?: number; pattern?: string; format?: string; minimum?: number }
/** The smallest input a procedure takes; `n` stands for every id. */
function sample(s: Schema, name: string, n: number): unknown {
  if (s.const !== undefined) return s.const
  if (s.enum) return s.enum[0]
  const choice = s.anyOf ?? s.oneOf
  if (choice) return sample(choice.find((x) => x.type !== 'null') ?? choice[0]!, name, n)
  switch (Array.isArray(s.type) ? s.type[0] : s.type) {
    case 'object': return Object.fromEntries((s.required ?? []).map((k) => [k, sample(s.properties?.[k] ?? {}, k, n)]))
    case 'array': return s.minItems ? Array.from({ length: s.minItems }, () => sample(s.items ?? {}, name, n)) : []
    case 'boolean': return true
    case 'integer': case 'number': return /year/i.test(name) ? yearOf(today()) - 1 : /month/i.test(name) ? 3 : n
    case 'string': return s.pattern?.startsWith('^\\d{4}-\\d\\d-\\d\\d') ? (/to|end|until/i.test(name) ? '2027-12-31' : '2025-01-01') : s.pattern?.startsWith('^\\d{4}-(0[1-9]') ? '2026-03' : s.format === 'email' ? 'x@test.example' : 'xxx'
    default: return null
  }
}

export interface Leak {
  proc: string
  who: string
  found: string[]
}

const year = yearOf(today())
/** Questions the smallest input does not ask well: a span of time that is allowed, a search that finds something. */
const better: Record<string, object[]> = {
  'practice.places': [{ from: `${year}-12-01`, to: `${year}-12-31` }, { from: `${year}-06-01`, to: `${year}-06-30` }],
  'documents.searchAll': [{ text: 'rechnung' }, { text: '' }],
  'practice.team': [{ year }], 'practice.firmStats': [{ year }], 'practice.vacation': [{ year }], 'practice.capacity': [{ from: `${year}-10`, months: 6 }],
}

/**
 * Calls everything that is not bound to one client (procedures and files) as `userIds`, read only, and names the answers that contain one of `secrets`;
 * with `clientIds` everything that is bound to one, for these clients.
 * Numbers in the input run from 1 to `ids`, so that single records are tried as well.
 */
export async function sweep(db: Db, userIds: number[], secrets: string[], ids: number, clientIds: number[] = []): Promise<{ leaks: Leak[]; answered: Set<string> }> {
  const leaks = new Map<string, Leak>()
  const answered = new Set<string>()
  const look = (proc: string, user: User, text: string) => {
    answered.add(proc)
    const found = secrets.filter((s) => text.includes(s))
    if (found.length) leaks.set(`${proc} ${user.id}`, { proc, who: user.name, found: [...new Set([...(leaks.get(`${proc} ${user.id}`)?.found ?? []), ...found])] })
  }
  const { tx } = db
  db.tx = (fn) => fn()
  db.run('PRAGMA query_only = ON')
  try {
    for (const user of userIds.map((id) => loadUser(db, id)!)) {
      const ctx = { ...makeCtx(db, user), origin: null }
      for (const clientId of clientIds) {
        const fiscalYearId = db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start DESC LIMIT 1', [clientId])
        for (const [moduleName, module] of Object.entries(modules as Record<string, Module>)) for (const [name, proc] of Object.entries(module.api) as [string, Proc][]) {
          if (proc.access !== 'client' || !ctx.can(proc.permission!, clientId)) continue
          const shape = z.toJSONSchema(proc.input, { unrepresentable: 'any', io: 'input' }) as Schema
          const input = proc.input.safeParse({ ...(sample(shape, '', 1) as object), clientId, ...(shape.properties?.fiscalYearId && { fiscalYearId }) })
          if (!input.success) continue
          try {
            const answer = await (proc.run as (c: unknown, i: unknown) => unknown)({ ...makeCtx(db, user, clientId), origin: null, client: getClient(db, clientId), clientId }, input.data)
            if (answer !== null && answer !== undefined) look(`${moduleName}.${name}`, user, JSON.stringify(answer))
          } catch {}
        }
      }
      if (clientIds.length) continue
      for (const [moduleName, module] of Object.entries(modules as Record<string, Module>)) {
        for (const [name, proc] of Object.entries(module.api) as [string, Proc][]) {
          if (!['user', 'firm', 'siteAdmin'].includes(proc.access) || (proc.access === 'siteAdmin' && !user.siteAdmin)) continue
          const shape = z.toJSONSchema(proc.input, { unrepresentable: 'any', io: 'input' }) as Schema
          const numbered = JSON.stringify(sample(shape, '', 7_654)).includes('7654')
          const questions = [...Array.from({ length: numbered ? ids : 1 }, (_, n) => sample(shape, '', n + 1)), ...(better[`${moduleName}.${name}`] ?? [])]
          for (const question of questions) {
            const input = proc.input.safeParse(question)
            if (!input.success) continue
            try {
              const answer = await (proc.run as (c: unknown, i: unknown) => unknown)(ctx, input.data)
              if (answer !== null && answer !== undefined) look(`${moduleName}.${name}`, user, JSON.stringify(answer))
            } catch {}
          }
        }
        for (const [pattern, run] of Object.entries(module.routes ?? {})) {
          if (!pattern.startsWith('GET') || pattern.includes('lientId')) continue
          for (let n = 1; n <= (pattern.includes(':') ? ids : 1); n++) {
            const params = new Proxy({}, { get: () => String(n) })
            const url = new URL(`http://localhost/?${new URLSearchParams({ ids: String(n), year: String(yearOf(today()) - 1), day: '2026-03-02', from: '2025-01-01', to: '2027-12-31' })}`)
            const c = { ...ctx, params, url, req: new Request(url), requireClient: (id: number, p: never) => { if (!ctx.can(p, id)) throw new Error('403'); return { id } } } as unknown as RouteCtx
            try {
              const response = await run(c)
              if (response.status === 200) look(pattern, user, await response.text())
            } catch {}
          }
        }
      }
    }
  } finally {
    db.tx = tx
    db.run('PRAGMA query_only = OFF')
  }
  return { leaks: [...leaks.values()], answered }
}
