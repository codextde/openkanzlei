import { getClient, makeCtx } from '../../src/server/access.ts'
import { createApp } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { demoYear, seedDemo } from '../../src/server/demo.ts'
import type { Client, Proc, RouteCtx, User } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'
import type { FiscalYear } from '../../src/server/modules/clients/index.ts'
import { verifyChain } from '../../src/server/modules/ledger/service.ts'
import { trialBalance } from '../../src/server/modules/reports/tables.ts'
import { exportRoute } from '../../src/server/modules/system/export.ts'

/**
 * The demo firm with a number range of its own for every table (7,001,000,000, 7,002,000,000 …),
 * so that a reference nobody followed is found wherever it stands, without asking the rules of the import.
 */
export async function numberedFirm(): Promise<{ db: Db; tableOf: (id: number) => string | undefined; numbered: (table: string) => boolean }> {
  const db = new Db(':memory:')
  createApp({ db, modules })
  const first = new Map<string, number>()
  const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master m WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'id' AND type = 'INTEGER') ORDER BY name")
  for (const [i, { name }] of tables.entries()) first.set(name, 7_000_000_000 + (i + 1) * 1_000_000)
  const run = db.run.bind(db)
  db.run = (sql, params) => {
    const [, table, names] = /^\s*INSERT INTO "?(\w+)"? \(([^)]*)\)\s+(?:VALUES|SELECT)/.exec(sql) ?? []
    const start = table && !/\bid\b/.test(names!) && db.value(`SELECT 1 FROM "${table}" LIMIT 1`) === null ? first.get(table) : undefined
    return run(start ? sql.replace('(', '(id, ').replace(/(VALUES\s*\(|SELECT\s)/, `$1${start}, `) : sql, params)
  }
  await seedDemo(db, modules)
  return { db, tableOf: (id) => [...first].find(([, start]) => id >= start && id < start + 1_000_000)?.[0], numbered: (table) => first.has(table) }
}
export const numbers = /(?<![\da-f])7\d{9}(?![\da-f])/g

export async function exported(db: Db, user: User, client: Client): Promise<Uint8Array> {
  const response = await exportRoute({ ...makeCtx(db, user, client.id), params: { clientId: String(client.id) }, url: new URL('http://localhost/?part=1'), requireClient: () => client } as unknown as RouteCtx)
  return new Uint8Array(await response.arrayBuffer())
}

/** Everything about the books that must be the same before and after: totals, open items, chain, trial balance. */
export function books(db: Db, clientId: number) {
  return {
    totals: db.all('SELECT f.start, p.account, p.phase, p.book, SUM(p.debit) AS debit, SUM(p.credit) AS credit, COUNT(*) AS n FROM postings p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = ? GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4', [clientId]),
    items: db.all('SELECT account, COUNT(*) AS n, SUM(rest) AS rest FROM opItems WHERE clientId = ? GROUP BY account ORDER BY account', [clientId]),
    years: db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? ORDER BY start', [clientId]).map((y) => [verifyChain(db, clientId, y.id), trialBalance(db, getClient(db, clientId), y, null)]),
  }
}

/** Opens every page that only reads, and says what came of it. Some of them prepare their year, so this comes last. */
export async function pages(db: Db, user: User, clientId: number): Promise<Record<string, string>> {
  const y = db.all<{ id: number }>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start', [clientId]).at(-1)!
  const answer = async (proc: Proc) => {
    const input = proc.input.safeParse({ clientId, fiscalYearId: y.id, month: `${demoYear()}-03`, year: demoYear(), from: `${demoYear()}-01-01`, to: `${demoYear()}-12-31`, account: '1200' })
    if (!input.success) return 'needs more'
    try {
      await (proc.run as (c: object, i: unknown) => unknown)({ db, user, client: getClient(db, clientId), clientId, can: () => true, audit: () => {} }, input.data)
      return 'opens'
    } catch (error) {
      return (error as Error).message
    }
  }
  const found: Record<string, string> = {}
  for (const [name, module] of Object.entries(modules)) for (const [key, proc] of Object.entries(module.api as Record<string, Proc>)) if (proc.access === 'client' && proc.permission?.endsWith(':read')) found[`${name}.${key}`] = await answer(proc)
  return found
}
