import { randomUUID } from 'node:crypto'
import { isDate } from '../../../core/dates.ts'
import type { CsvSheet } from '../../../core/exchange/csvTable.ts'
import { type DatevFile, type Header, readDatev } from '../../../core/exchange/datevFile.ts'
import { isTableKind, type Mapping, signature, tableKinds } from '../../../core/exchange/tableWords.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { readBytes, saveBytes } from '../files/service.ts'
import type { Described } from './importSet.ts'
import { type Looked, sheetIn } from './look.ts'

/** In the order they have to come in: master data first, then postings, then the balances they are compared with, files last. */
export const importKinds = {
  terms: 'Zahlungsbedingungen', accounts: 'Kontenbeschriftungen', csvAccounts: 'Kontenbeschriftungen aus einer Tabelle', partners: 'Debitoren und Kreditoren', csvPartners: 'Debitoren und Kreditoren aus einer Tabelle', texts: 'Buchungstexte', bookings: 'Buchungsstapel', csvBookings: 'Buchungen aus einer Tabelle',
  recurring: 'Wiederkehrende Buchungen', balances: 'Summen und Salden', documents: 'Belege', unknown: 'Nicht übernommen',
} as const
export type ImportKind = keyof typeof importKinds
const order = Object.keys(importKinds) as ImportKind[]

export interface ImportInfo {
  header?: Pick<Header, 'title' | 'from' | 'to' | 'yearStart' | 'accountLength' | 'chart' | 'consultant' | 'client' | 'locked' | 'sign' | 'version' | 'kind'>
  rows?: number
  columns?: string[]
  /** First rows of a table, for the mapping. */
  examples?: string[][]
  files?: number
  why?: string
  /** A table out of a data set with an index.xml. */
  gobd?: Described
  /** documents: the table that says what each file is. */
  list?: { sha: string; name: string; gobd?: Described; sheet?: string }
  /** The sheet of a workbook. */
  sheet?: string
}
export interface AccountRule {
  /** Another account of ours. */
  map?: string
  /** Create it with the properties of this one. */
  like?: string
  name?: string
}
export interface ImportOptions {
  accounts: Record<string, AccountRule>
  keys: Record<string, string>
  leaveOut: number[]
  skipDuplicates: boolean
  commit: boolean
  mapping: Mapping<string> | null
  /** csvBookings: a row is a whole booking, or one account of it; null: decided by the numbers. */
  layout: 'pairs' | 'lines' | null
  /** partners: keep what is here, or take the file. accounts: rename standard accounts too. */
  overwrite: boolean
  /** balances: opening balance, turnover of a month, or only for the comparison. */
  purpose: 'opening' | 'turnover' | 'control'
  date: string | null
}
export const defaultOptions: ImportOptions = { accounts: {}, keys: {}, leaveOut: [], skipDuplicates: true, commit: false, mapping: null, layout: null, overwrite: true, purpose: 'control', date: null }

export interface ImportRow {
  id: number
  clientId: number
  package: string
  position: number
  kind: ImportKind
  name: string
  sha: string
  info: ImportInfo
  options: ImportOptions
  status: 'new' | 'running' | 'done' | 'failed' | 'undone'
  done: number
  total: number
  result: Record<string, unknown> | null
  error: string | null
  createdAt: string
  createdBy: number | null
  finishedAt: string | null
  undoneAt: string | null
}
type Raw = Omit<ImportRow, 'info' | 'options' | 'result'> & { info: string; options: string; result: string | null }
const parse = (r: Raw): ImportRow =>
  readRow('Eingelesene Datei', r, () => ({ ...r, info: json(r.info, {}), options: { ...defaultOptions, ...json<Partial<ImportOptions>>(r.options, {}) }, result: json(r.result, null) }))
const columns = 'id, clientId, package, position, kind, name, sha, info, options, status, done, total, result, error, createdAt, createdBy, finishedAt, undoneAt'

export function getImport(db: Db, clientId: number, id: number): ImportRow {
  const row = db.one<Raw>(`SELECT ${columns} FROM exchangeImports WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Import gibt es nicht.', undefined, 404)
  return parse(row)
}
export const listImports = (db: Db, clientId: number, limit = 200): ImportRow[] => readRows('Import', db.all<Raw>(`SELECT ${columns} FROM exchangeImports WHERE clientId = ? ORDER BY id DESC LIMIT ?`, [clientId, limit]), parse)
export const importsOf = (db: Db, clientId: number, pack: string): ImportRow[] => readRows('Import', db.all<Raw>(`SELECT ${columns} FROM exchangeImports WHERE clientId = ? AND package = ? ORDER BY position, id`, [clientId, pack]), parse)

/** Keeps what was found in an upload; one package holds everything that came together. */
export function receive(db: Db, client: Client, { found, files }: Looked, userId: number | null): { package: string; ids: number[] } {
  for (const bytes of files.values()) saveBytes(db, bytes)
  if (found.length === 0) throw new AppError('In dem Archiv ist nichts, was sich einlesen lässt.')
  found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.sort.localeCompare(b.sort) || a.name.localeCompare(b.name))
  const pack = randomUUID()
  const ids = found.map((f, position) => {
    const options = { ...startOptions(db, client, f.kind, f.info, f.mapping), ...(f.kind === 'balances' ? { date: f.info.gobd?.to ?? dateIn(f.name) } : {}) }
    return db.insert('exchangeImports', { clientId: client.id, package: pack, position, kind: f.kind, name: f.name, sha: f.sha, info: JSON.stringify(f.info), options: JSON.stringify(options), total: f.info.rows ?? f.info.files ?? 0, createdAt: new Date().toISOString(), createdBy: userId })
  })
  return { package: pack, ids }
}

/** "Summen_und_Salden_2026-12-31.csv", "SuSa 31.12.2026.csv" */
export function dateIn(name: string): string | null {
  const iso = name.match(/(20\d\d)[-_]?([01]\d)[-_]?([0-3]\d)(?!\d)/)
  const german = name.match(/(?<!\d)([0-3]\d)[._-]([01]\d)[._-](20\d\d)/)
  const date = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : german ? `${german[3]}-${german[2]}-${german[1]}` : ''
  return isDate(date) ? date : null
}
/** Columns the user assigned for the same table before win over the guess; so do account rules. */
export function startOptions(db: Db, client: Client, kind: ImportKind, info: ImportInfo, guessed?: Mapping<string>): Partial<ImportOptions> {
  const remembered = (purpose: string, key: string) => json<Record<string, never> | null>(db.value<string>('SELECT mapping FROM exchangeMappings WHERE clientId = ? AND purpose = ? AND signature = ?', [client.id, purpose, key]), null)
  const rules = { accounts: remembered('accounts', '') ?? {}, keys: remembered('keys', '') ?? {} }
  if (!info.columns || !isTableKind(kind)) return rules
  return { ...rules, mapping: remembered(kind, signature(info.columns)) ?? guessed ?? tableKinds[kind].guess(info.columns) }
}
export function remember(db: Db, clientId: number, purpose: string, key: string, mapping: unknown): void {
  db.run('INSERT INTO exchangeMappings (clientId, purpose, signature, mapping, usedAt) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET mapping = excluded.mapping, usedAt = excluded.usedAt', [clientId, purpose, key, JSON.stringify(mapping), new Date().toISOString()])
}

/** The two files looked at last stay parsed, because every change of a rule checks them again. */
const parsed = new Map<string, DatevFile | CsvSheet>()
function cached<T extends DatevFile | CsvSheet>(sha: string, load: () => T): T {
  const hit = parsed.get(sha) as T | undefined
  if (hit) return hit
  const value = load()
  if (parsed.size >= 2) parsed.delete(parsed.keys().next().value!)
  parsed.set(sha, value)
  return value
}
export const datevOf = (db: Db, i: ImportRow): DatevFile => cached(i.sha, () => readDatev(readBytes(db, i.sha)))
/** The table behind an import or its list of documents. */
export function sheetOf(db: Db, i: { sha: string; info: ImportInfo }): CsvSheet {
  const { sha, gobd, sheet } = i.info.list ?? { sha: i.sha, gobd: i.info.gobd, sheet: i.info.sheet }
  return cached(gobd ? `${gobd.index}:${gobd.url}:${sha}` : `${sha}:${sheet ?? ''}`, () => sheetIn((sha) => readBytes(db, sha), i))
}
