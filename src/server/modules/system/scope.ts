import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from '../../db.ts'
import type { Module } from '../../module.ts'

export interface ScopedTable {
  table: string
  module: string
  /** SQL condition for the rows of one client; the client's id is $clientId. */
  where: string
  /** Steps away from a table with a clientId; children are deleted first. */
  depth: number
  columns: string[]
  /** SQL in place of a column. */
  values?: Record<string, string>
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Table → module that made it. */
export async function owners(): Promise<Map<string, string>> {
  const { modules } = (await import('../index.ts')) as { modules: Record<string, Module> }
  const found = new Map<string, string>()
  for (const [name, module] of Object.entries(modules)) {
    for (const sql of module.migrations ?? []) for (const [, table] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?/g)) found.set(table!, name)
  }
  return found
}

/** All tables with data of a client: those with a clientId, and those that hang on them by a foreign key. New modules are covered without further work. */
export async function clientTables(db: Db): Promise<ScopedTable[]> {
  const module = await owners()
  // Search indexes over other tables follow by their own triggers.
  const names = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE '%content=%' ORDER BY name").map((r) => r.name)
  const columns = new Map(names.map((t) => [t, db.all<{ name: string }>(`PRAGMA table_info(${quoted(t)})`).map((c) => c.name)]))
  const result = new Map<string, ScopedTable>()
  const add = (table: string, where: string, depth: number) => result.set(table, { table, module: module.get(table) ?? '', where, depth, columns: columns.get(table)! })
  for (const table of names) {
    if (table === 'clients') add(table, 'id = $clientId', 0)
    else if (columns.get(table)!.includes('clientId')) add(table, '"clientId" = $clientId', 1)
  }
  for (let depth = 2; ; depth++) {
    const found = names.flatMap((table) => {
      if (result.has(table)) return []
      const links = db.all<{ table: string; from: string; to: string | null }>(`PRAGMA foreign_key_list(${quoted(table)})`).filter((k) => result.has(k.table))
      return links.length ? [[table, links.map((k) => `${quoted(k.from)} IN (SELECT ${quoted(k.to ?? 'id')} FROM ${quoted(k.table)} WHERE ${result.get(k.table)!.where})`).join(' OR ')] as const] : []
    })
    if (found.length === 0) break
    for (const [table, where] of found) add(table, where, depth)
  }
  return [...result.values()]
}

/** How many migration steps each module has done: two installations with the same levels have the same tables. */
export const migrationLevels = (db: Db): Record<string, number> => Object.fromEntries(db.all<{ module: string; n: number }>('SELECT module, COUNT(*) AS n FROM migrations GROUP BY module ORDER BY module').map((r) => [r.module, r.n]))

/** Where the bytes with this SHA-256 lie. */
export const storedPath = (db: Db, sha: string): string => join(db.dir, 'files', sha.slice(0, 2), sha)

/** Every stored file of a client, also old versions of documents, logos and handed-over packages. */
export function storedFiles(db: Db, tables: ScopedTable[], clientId: number): string[] {
  const named = tables.filter((t) => t.columns.includes('sha')).map((t) => `SELECT sha FROM ${quoted(t.table)} WHERE sha IS NOT NULL AND (${t.where})`)
  const found = new Set(db.all<{ sha: string }>(named.join(' UNION '), { clientId }).map((r) => r.sha))
  for (const [sha] of (db.value<string>('SELECT settings FROM clients WHERE id = ?', [clientId]) ?? '').matchAll(/\b[0-9a-f]{64}\b/g)) found.add(sha)
  return [...found].filter((sha) => /^[0-9a-f]{64}$/.test(sha) && existsSync(storedPath(db, sha))).sort()
}

/** Of these files, the ones no row of the installation names any more. */
export function unusedFiles(db: Db, shas: string[]): string[] {
  const tables = db.all<{ name: string }>("SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) c WHERE c.name = 'sha')").map((r) => r.name)
  return shas.filter((sha) => tables.every((t) => db.value(`SELECT 1 FROM ${quoted(t)} WHERE sha = ? LIMIT 1`, [sha]) === null) && db.value("SELECT 1 FROM clients WHERE settings LIKE '%' || ? || '%' LIMIT 1", [sha]) === null)
}

/**
 * Runs without the triggers that refuse a change of locked rows, and puts them back. For rows that move as they are.
 * Call it inside a transaction: when something fails, the triggers are back as well.
 */
export function withoutLocks<T>(db: Db, tables: string[], event: 'INSERT' | 'UPDATE', run: () => T): T {
  const locks = db.all<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%RAISE(%' AND sql LIKE '%BEFORE ' || $event || '%' AND tbl_name IN (SELECT value FROM json_each($tables))`, { event, tables: JSON.stringify(tables) })
  for (const t of locks) db.raw.run(`DROP TRIGGER ${quoted(t.name)}`)
  const result = run()
  for (const t of locks) db.raw.run(t.sql)
  return result
}
