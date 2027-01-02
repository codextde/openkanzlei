import { AsyncLocalStorage } from 'node:async_hooks'
import { formatDate, formatMonth } from '../core/dates.ts'
import type { Db } from './db.ts'
import { AppError } from './module.ts'

/** Names of the rows a page could not read; set while a procedure only reads. */
export const unreadable = new AsyncLocalStorage<Set<string>>()

const dated = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d(-\d\d(T[\d:.]+Z)?)?$/.test(value) || Number.isNaN(Date.parse(value))) return null
  return value.length === 7 ? ` von ${formatMonth(value)}` : ` vom ${formatDate(value)}`
}

const nameOf = (what: string, row: object) => `${what}${Object.values(row).map(dated).find(Boolean) ?? ''}${'id' in row ? `, Nummer ${row.id}` : ''}`
class NotReadable extends AppError {
  constructor(readonly row: string) {
    super(`Nicht lesbar: ${row}. Ohne diesen Eintrag geht es hier nicht weiter. Eine ältere Datensicherung kann ihn noch enthalten.`, undefined, 409)
  }
}

/** Reads the one record a page is about: without it there is nothing to show, so it is named and that is all. */
export function readRow<R extends object, T>(what: string, row: R, read: (row: R) => T): T {
  try {
    return read(row)
  } catch (error) {
    throw error instanceof AppError ? error : new NotReadable(nameOf(what, row))
  }
}

/**
 * Reads the rows of a list one by one. A page goes on without a broken row and names it as „nicht lesbar“;
 * whatever writes, transmits or makes a file stops there, because the row would be missing in it.
 */
export function readRows<R extends object, T>(what: string, rows: R[], read: (row: R) => T): T[] {
  const seen = unreadable.getStore()
  if (!seen) return rows.map((row) => readRow(what, row, read))
  const list: T[] = []
  for (const row of rows) {
    try {
      list.push(read(row))
    } catch (error) {
      if (error instanceof AppError && !(error instanceof NotReadable)) throw error
      const name = error instanceof NotReadable ? error.row : nameOf(what, row)
      console.error('Nicht lesbar:', name, (error as Error).message)
      seen.add(name)
    }
  }
  return list
}

/** Called before a transaction is kept that has changed something: what was worked out without a broken row is not saved, whatever right the procedure asks for. */
export function refuseHalf(): void {
  const [name] = unreadable.getStore() ?? []
  if (name) throw new NotReadable(name)
}

/** Before a query that passes over broken rows with jsonAt() or jsonText(): names them on a page, and stops what writes or makes a file. */
export function checkJson(db: Pick<Db, 'all'>, what: string, table: string, column: string, where: string, params?: Record<string, number | string>): void {
  readRows(what, db.all<Record<string, unknown>>(`SELECT * FROM ${table} WHERE NOT json_valid(${column}) AND (${where})`, params), () => {
    throw new SyntaxError('malformed JSON')
  })
}

/** SQL for a value inside of a JSON column. Without it one broken row fails the whole query; `broken` stands for the value then. Where the row must not be missing without a word, checkJson() goes first. */
export const jsonAt = (column: string, path: string, broken = 'NULL'): string => `CASE WHEN json_valid(${column}) THEN json_extract(${column}, '${path}') ELSE ${broken} END`
/** The same for json_each() and json_tree(): a broken column is empty there. */
export const jsonText = (column: string, broken = '{}'): string => `CASE WHEN json_valid(${column}) THEN ${column} ELSE '${broken}' END`

/** SQL for the day a stored moment falls on in Germany, the same as localDay(). */
export const berlinDay = (column: string): string => {
  const hour = `substr(${column}, 1, 13)`
  const sunday = (month: string) => `date(substr(${column}, 1, 4) || '-${month}-25', 'weekday 0') || 'T01'`
  return `CASE WHEN ${column} LIKE '%Z' AND substr(${column}, 12, 2) >= '22'
    THEN date(substr(${column}, 1, 19), CASE WHEN ${hour} >= ${sunday('03')} AND ${hour} < ${sunday('10')} THEN '+2 hours' ELSE '+1 hour' END) ELSE substr(${column}, 1, 10) END`
}
