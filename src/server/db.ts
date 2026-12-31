import { Database, type SQLQueryBindings } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { refuseHalf } from './rows.ts'

export type Value = string | number | bigint | boolean | null | undefined | Uint8Array
export type Params = Record<string, Value> | Value[]

const clean = (v: Value): SQLQueryBindings => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v)
const bind = (params?: Params): SQLQueryBindings[] => {
  if (!params) return []
  if (Array.isArray(params)) return params.map(clean)
  return [Object.fromEntries(Object.entries(params).map(([k, v]) => [k, clean(v)])) as SQLQueryBindings]
}
const ident = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Bad identifier ${name}`)
  return `"${name}"`
}

// Bun keeps 20 compiled statements; posting one entry needs more, and compiling them again took two thirds of the time.
Object.assign(Database, { MAX_QUERY_CACHE_SIZE: 1000 })

/** Thin layer over bun:sqlite. Named parameters are written $name in SQL and name in the object. */
export class Db {
  readonly raw: Database
  readonly dir: string
  #depth = 0
  #memo = new Map<string, unknown>()
  #memoAt = -1

  constructor(dir: string | ':memory:') {
    this.dir = dir === ':memory:' ? join(process.env.TMPDIR ?? '/tmp', `openkanzlei-${process.pid}-${crypto.randomUUID()}`) : dir
    if (dir !== ':memory:') mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.raw = new Database(dir === ':memory:' ? ':memory:' : join(dir, 'openkanzlei.sqlite'), { create: true, strict: true })
    this.raw.run('PRAGMA journal_mode = WAL')
    this.raw.run('PRAGMA synchronous = NORMAL')
    this.raw.run('PRAGMA foreign_keys = ON')
    this.raw.run('PRAGMA busy_timeout = 5000')
  }

  all<T = Record<string, unknown>>(sql: string, params?: Params): T[] {
    return this.raw.query(sql).all(...(bind(params) as never[])) as T[]
  }

  one<T = Record<string, unknown>>(sql: string, params?: Params): T | null {
    return (this.raw.query(sql).get(...(bind(params) as never[])) as T | null) ?? null
  }

  /** First column of the first row. */
  value<T = number>(sql: string, params?: Params): T | null {
    const row = this.raw.query(sql).values(...(bind(params) as never[]))[0]
    return (row?.[0] as T) ?? null
  }

  /** Keeps the result of an expensive read until anything is written. Callers must not change it. */
  memo<T>(key: string, read: () => T): T {
    const at = this.value('SELECT total_changes()')!
    if (at !== this.#memoAt) this.#memo.clear()
    this.#memoAt = at
    if (!this.#memo.has(key)) this.#memo.set(key, read())
    return this.#memo.get(key) as T
  }

  run(sql: string, params?: Params): { changes: number; id: number } {
    const result = this.raw.query(sql).run(...(bind(params) as never[]))
    return { changes: result.changes, id: Number(result.lastInsertRowid) }
  }

  insert(table: string, row: Record<string, Value>): number {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined)
    return this.run(`INSERT INTO ${ident(table)} (${keys.map(ident).join(', ')}) VALUES (${keys.map((k) => `$${k}`).join(', ')})`, Object.fromEntries(keys.map((k) => [k, row[k]]))).id
  }

  update(table: string, id: number, row: Record<string, Value>): number {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined)
    if (keys.length === 0) return 0
    return this.run(`UPDATE ${ident(table)} SET ${keys.map((k) => `${ident(k)} = $${k}`).join(', ')} WHERE id = $rowId`, { ...Object.fromEntries(keys.map((k) => [k, row[k]])), rowId: id }).changes
  }

  remove(table: string, id: number): number {
    return this.run(`DELETE FROM ${ident(table)} WHERE id = ?`, [id]).changes
  }

  /** Synchronous, nestable. An async callback only keeps the part before its first await in the transaction. */
  tx<T>(fn: () => T): T {
    const depth = this.#depth
    const name = `s${depth}`
    this.raw.run(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`)
    this.#depth = depth + 1
    try {
      const before = depth === 0 ? this.value('SELECT total_changes()') : null
      const result = fn()
      if (depth === 0 && this.value('SELECT total_changes()') !== before) refuseHalf()
      this.raw.run(depth === 0 ? 'COMMIT' : `RELEASE ${name}`)
      return result
    } catch (error) {
      this.#memo.clear()
      // With a full disk and the like SQLite has rolled back already; another try would hide the reason.
      if (this.raw.inTransaction) {
        this.raw.run(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}`)
        if (depth > 0) this.raw.run(`RELEASE ${name}`)
      }
      throw error
    } finally {
      this.#depth = depth
    }
  }

  close() {
    this.raw.close()
  }
}

export const json = <T>(text: unknown, fallback: T): T => {
  if (typeof text !== 'string' || text === '') return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    // The words of SQLite, so that app.ts knows both.
    throw new SyntaxError('malformed JSON')
  }
}
