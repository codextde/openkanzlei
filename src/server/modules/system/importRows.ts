import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { type Around, columns, isPerson, refs, texts } from './importRules.ts'

export type Cell = string | number | null
export type Row = Record<string, Cell>
export interface Column {
  name: string
  type: 'INTEGER' | 'REAL' | 'TEXT'
  required: boolean
  /** Table of the foreign key. */
  parent: string | null
  /** Text the column has by itself. */
  empty: string | null
}

/** Refuses an export for what stands in one of its rows; `n` counts them from 0. */
export const wrongRow = (table: string, row: Row, n: number, why: string): AppError =>
  new AppError(`Die Tabelle „${table}“ im Auszug stimmt nicht: In der Zeile ${row.id ? `mit der Nummer ${row.id}` : n + 1} ${why}. Es wird nichts eingelesen.`, 'file')

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`
export function columnsOf(db: Db, table: string): Column[] {
  const parents = new Map(db.all<{ table: string; from: string }>(`PRAGMA foreign_key_list(${quoted(table)})`).map((k) => [k.from, k.table]))
  return db
    .all<{ name: string; type: string; notnull: number; pk: number; dflt_value: string | null }>(`PRAGMA table_info(${quoted(table)})`)
    .map((c) => ({ name: c.name, type: /INT/i.test(c.type) ? 'INTEGER' : /REAL|NUM|FLOA|DOUB/i.test(c.type) ? 'REAL' : 'TEXT', required: c.notnull === 1 || (c.pk > 0 && !/INT/i.test(c.type)), parent: parents.get(c.name) ?? null, empty: /^'(.*)'$/s.exec(c.dflt_value ?? '')?.[1] ?? null }))
}

/** The table a column's number belongs to, for `id` its own; "users" for people; null when it is no reference. */
export function targetOf(table: string, c: Column): string | null {
  if (c.parent) return c.parent
  if (c.type !== 'INTEGER') return null
  if (c.name === 'id') return table
  const rule = columns[`${table}.${c.name}`]
  if (typeof rule === 'string') return rule
  return isPerson(c.name) ? 'users' : (refs[c.name] ?? null)
}

const compiled = new Map<string, { tables: string[]; regex: RegExp }>()
function compile(pattern: string) {
  const known = compiled.get(pattern)
  if (known) return known
  const tables: string[] = []
  const source = pattern
    .replace(/[.\\/+?^$()[\]|]/g, '\\$&')
    .replace(/\{(\w+)\}|\*/g, (_, table: string | undefined, at: number, all: string) => (table ? (tables.push(table), '(\\d+)') : at === all.length - 1 ? '.*' : '[^:]*'))
  const made = { tables, regex: new RegExp(`^${source}$`, 'sd') }
  compiled.set(pattern, made)
  return made
}

/** Puts the new numbers into a text like "filing:88". What cannot be followed must not point to a stranger by accident. */
export function rewriteText(patterns: string[], text: string, find: Around['find'], unknown: Around['unknown'] = (t) => (/\d/.test(t) && !t.startsWith('fremd:') ? `fremd:${t}` : t)): string {
  for (const pattern of patterns) {
    const { tables, regex } = compile(pattern)
    const hit = regex.exec(text)
    if (!hit) continue
    let result = text
    for (let n = tables.length; n > 0; n--) {
      // 0 stands for no row.
      const id = Number(hit[n]) === 0 ? 0 : find(tables[n - 1]!, Number(hit[n]))
      if (id === null) return `fremd:${text}`
      const [from, to] = hit.indices![n]!
      result = result.slice(0, from) + id + result.slice(to)
    }
    return result
  }
  return unknown(text)
}

/** The table the number under a JSON key belongs to; "users" for people. */
export function tableOfKey(place: string, key: string): string | undefined {
  const rule = columns[`${place}:${key}`] ?? (key === '' ? columns[place] : undefined)
  return typeof rule === 'string' ? rule : key === '' ? refs[place.split('.')[1]!] : isPerson(key) ? 'users' : refs[key]
}

/** The same in a JSON, at any depth. Returns the value itself when nothing changes. */
function rewriteJson(place: string, key: string, value: unknown, around: Pick<Around, 'find' | 'unknown'>): unknown {
  const { find } = around
  if (Array.isArray(value)) {
    const list = value.map((v) => rewriteJson(place, key, v, around))
    const kept = list.filter((v, i) => v !== null || value[i] === null)
    return kept.length === value.length && kept.every((v, i) => v === value[i]) ? value : kept
  }
  if (value !== null && typeof value === 'object') {
    let changed = false
    const numbered = columns[`${place}:${key}{}`]
    const next = Object.fromEntries(Object.entries(value).flatMap(([k, v]) => {
      const now = rewriteJson(place, k, v, around)
      const name = typeof numbered === 'string' ? find(numbered, Number(k)) : k
      changed ||= now !== v || name !== k
      return name === null ? [] : [[name, now]]
    }))
    return changed ? next : value
  }
  if (typeof value === 'string' && texts[`${place}:${key}`]) return rewriteText(texts[`${place}:${key}`]!, value, find, around.unknown)
  const id = typeof value === 'string' && value.trim() ? Number(value) : value
  if (id !== true && (!Number.isSafeInteger(id) || (id as number) <= 0)) return value
  const table = tableOfKey(place, key)
  // The program may read such a field with Number(). Text and `true` would become a number there that nobody has followed.
  return !table ? value : id === true ? null : find(table, id as number)
}

export const isJson = (value: unknown): value is string => typeof value === 'string' && /^\s*[[{]/.test(value)
function parsed(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return null
  }
}

/** A row with the numbers of its new place. A reference that leads nowhere becomes null. */
export function translate(table: string, info: Column[], around: Around): Row {
  const { row, find } = around
  const next: Row = {}
  for (const c of info) {
    const value = row[c.name] as Cell | undefined
    if (value === undefined) continue
    const place = `${table}.${c.name}`
    const rule = columns[place]
    const target = targetOf(table, c)
    if (value === null) next[c.name] = null
    else if (typeof rule === 'function') next[c.name] = rule(value, around) as Cell
    else if (texts[place]) next[c.name] = rewriteText(texts[place], String(value), find, around.unknown)
    // 0 is no row but "none", e.g. the base price among price lists.
    else if (target) next[c.name] = value === 0 ? 0 : find(target, value as number)
    else if (c.type === 'TEXT' && isJson(value)) {
      const found = parsed(value)
      const after = found && rewriteJson(place, '', found.value, around)
      next[c.name] = found && after !== found.value ? JSON.stringify(after) : value
    } else next[c.name] = value
  }
  return next
}
