import { AsyncLocalStorage } from 'node:async_hooks'
import { formatDate, formatMonth, localDay } from '../core/dates.ts'
import { AppError } from './module.ts'

/** Names of the rows a page could not read; set while a procedure only reads. */
export const unreadable = new AsyncLocalStorage<Set<string>>()

const dated = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d(-\d\d(T[\d:.]+Z)?)?$/.test(value) || Number.isNaN(Date.parse(value))) return null
  return value.length === 7 ? ` von ${formatMonth(value)}` : ` vom ${formatDate(value.length > 10 ? localDay(value) : value)}`
}

/**
 * Reads the rows of a list one by one. A page goes on without a broken row and names it as „nicht lesbar“;
 * whatever writes, transmits or makes a file stops there, because the row would be missing in it.
 */
export function readRows<R extends object, T>(what: string, rows: R[], read: (row: R) => T): T[] {
  const list: T[] = []
  for (const row of rows) {
    try {
      list.push(read(row))
    } catch (error) {
      if (error instanceof AppError) throw error
      const name = `${what}${Object.values(row).map(dated).find(Boolean) ?? ''}${'id' in row ? `, Nummer ${row.id}` : ''}`
      const seen = unreadable.getStore()
      if (!seen) throw new AppError(`Nicht lesbar: ${name}. Ohne diesen Eintrag geht es hier nicht weiter. Eine ältere Datensicherung kann ihn noch enthalten.`, undefined, 409)
      console.error('Nicht lesbar:', name, (error as Error).message)
      seen.add(name)
    }
  }
  return list
}

/** SQL for a value inside of a JSON column. Without it one broken row fails the whole query; `broken` stands for the value then. */
export const jsonAt = (column: string, path: string, broken = 'NULL'): string => `CASE WHEN json_valid(${column}) THEN json_extract(${column}, '${path}') ELSE ${broken} END`
