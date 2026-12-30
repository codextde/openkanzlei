import { createApp } from '../src/server/app.ts'
import { getClient } from '../src/server/access.ts'
import { Db } from '../src/server/db.ts'
import type { Client } from '../src/server/module.ts'
import { today } from '../src/core/dates.ts'
import { addFiscalYear, createClient } from '../src/server/modules/clients/index.ts'
import { modules } from '../src/server/modules/index.ts'

export interface World {
  db: Db
  /** Calls a procedure over HTTP as the signed-in admin; throws the error text. */
  call<T = any>(name: string, input?: unknown): Promise<T>
  /** Same with another cookie, returns the raw response. */
  fetch(path: string, init?: RequestInit): Promise<Response>
  cookie: string
}

/** Empty firm with one admin, in memory. */
export async function world(): Promise<World> {
  const db = new Db(':memory:')
  const app = createApp({ db, modules })
  const post = (path: string, input: unknown, cookie = '') => app(new Request(`http://localhost/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(input ?? {}) }))
  const setup = await post('system.setup', { firmName: 'Testkanzlei', name: 'Test Admin', email: 'admin@test.example', password: 'sehr-geheim-1' })
  const cookie = setup.headers.get('set-cookie')!.split(';')[0]!
  return {
    db,
    cookie,
    fetch: (path, init = {}) => app(new Request(`http://localhost/api/${path}`, { ...init, headers: { cookie, ...init.headers } })),
    async call(name, input) {
      const response = await post(name, input, cookie)
      const body = await response.json()
      if (!response.ok) throw new Error((body as { error: string }).error)
      return body as never
    },
  }
}

let number = 1000
/** A GmbH with SKR03 and the fiscal year 2026; override what the test needs. */
export function testClient(db: Db, overrides: Partial<Parameters<typeof createClient>[1]> = {}): Client {
  const id = createClient(db, { number: ++number, name: 'Test GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: '2026-01-01', state: 'BW', ...overrides })
  return getClient(db, id)
}
/** The same with every year up to today's, for tests that book today. */
export function currentClient(db: Db, overrides: Parameters<typeof testClient>[1] = {}): Client {
  const client = testClient(db, overrides)
  for (let y = 2027; y <= Number(today().slice(0, 4)); y++) addFiscalYear(db, client.id, `${y}-01-01`)
  return client
}
