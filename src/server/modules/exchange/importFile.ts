import { randomUUID } from 'node:crypto'
import { isDate } from '../../../core/dates.ts'
import { fileColumn, fileFinder } from '../../../core/exchange/csvMaster.ts'
import { type CsvSheet, readSheet } from '../../../core/exchange/csvTable.ts'
import { type DatevFile, type Header, isDatev, readDatev } from '../../../core/exchange/datevFile.ts'
import { isIndex, readIndex, readTable } from '../../../core/exchange/gdpduRead.ts'
import { isTextTable } from '../../../core/exchange/postingTexts.ts'
import { isTableKind, kindOfTable, type Mapping, signature, tableKinds } from '../../../core/exchange/tableWords.ts'
import { FormatError, fromBytes } from '../../../core/exchange/text.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readBytes, saveBytes } from '../files/service.ts'
import { type Described, readSet } from './importSet.ts'

/** In the order they have to come in: master data first, then postings, then the balances they are compared with, files last. */
export const importKinds = {
  terms: 'Zahlungsbedingungen', accounts: 'Kontenbeschriftungen', csvAccounts: 'Kontenbeschriftungen aus einer Tabelle', partners: 'Debitoren und Kreditoren', csvPartners: 'Debitoren und Kreditoren aus einer Tabelle', texts: 'Buchungstexte', bookings: 'Buchungsstapel', csvBookings: 'Buchungen aus einer Tabelle',
  recurring: 'Wiederkehrende Buchungen', balances: 'Summen und Salden', documents: 'Belege', unknown: 'Nicht übernommen',
} as const
export type ImportKind = keyof typeof importKinds
const order = Object.keys(importKinds) as ImportKind[]
const categories: Record<number, ImportKind> = { 16: 'partners', 20: 'accounts', 21: 'bookings', 44: 'texts', 46: 'terms', 65: 'recurring', 67: 'texts' }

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
  list?: { sha: string; name: string; gobd?: Described }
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
const parse = (r: Raw): ImportRow => ({ ...r, info: json(r.info, {}), options: { ...defaultOptions, ...json<Partial<ImportOptions>>(r.options, {}) }, result: json(r.result, null) })
const columns = 'id, clientId, package, position, kind, name, sha, info, options, status, done, total, result, error, createdAt, createdBy, finishedAt, undoneAt'

export function getImport(db: Db, clientId: number, id: number): ImportRow {
  const row = db.one<Raw>(`SELECT ${columns} FROM exchangeImports WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Import gibt es nicht.', undefined, 404)
  return parse(row)
}
export const listImports = (db: Db, clientId: number, limit = 200): ImportRow[] => db.all<Raw>(`SELECT ${columns} FROM exchangeImports WHERE clientId = ? ORDER BY id DESC LIMIT ?`, [clientId, limit]).map(parse)
export const importsOf = (db: Db, clientId: number, pack: string): ImportRow[] => db.all<Raw>(`SELECT ${columns} FROM exchangeImports WHERE clientId = ? AND package = ? ORDER BY position, id`, [clientId, pack]).map(parse)

export interface Incoming {
  name: string
  bytes: Uint8Array
}

/** Looks at one file: what is it, and can it be read? */
function recognise(file: Incoming): { kind: ImportKind; info: ImportInfo; sort: string } {
  if (isDatev(file.bytes)) {
    try {
      const { header, rows } = readDatev(file.bytes)
      let n = 0
      rows(() => n++)
      const { title, from, to, yearStart, accountLength, chart, consultant, client, locked, sign, version, kind } = header
      const info: ImportInfo = { rows: n, header: { title, from, to, yearStart, accountLength, chart, consultant, client, locked, sign, version, kind } }
      const known = categories[header.category]
      if (!known) return { kind: 'unknown', info: { ...info, why: `Die Kategorie ${header.category} (${header.name}) wird hier nicht gebraucht.` }, sort: '' }
      return { kind: known, info, sort: `${from ?? yearStart}` }
    } catch (error) {
      if (error instanceof FormatError) return { kind: 'unknown', info: { why: error.message }, sort: '' }
      throw error
    }
  }
  if (/\.(xlsx?|ods)$/i.test(file.name)) return { kind: 'unknown', info: { why: 'Excel-Dateien bitte als CSV speichern und dann hier einlesen.' }, sort: '' }
  let sheet: CsvSheet | null
  try {
    sheet = /\.(csv|txt|asc)$/i.test(file.name) ? readSheet(fromBytes(file.bytes)) : null
  } catch (error) {
    if (error instanceof FormatError) return { kind: 'unknown', info: { why: error.message }, sort: '' }
    throw error
  }
  if (!sheet) return { kind: 'unknown', info: { why: 'Diese Datei ist weder im DATEV-Format noch eine Tabelle (CSV) mit Überschriften.' }, sort: '' }
  return { kind: isTextTable(sheet.header) ? 'texts' : (kindOfTable(sheet.header) ?? 'csvBookings'), info: tableInfo(sheet), sort: '' }
}
export const tableInfo = (sheet: CsvSheet): ImportInfo => ({ rows: sheet.rows.length, columns: sheet.header, examples: sheet.rows.slice(0, 4) })

const isDocument = (name: string) => /\.(pdf|jpe?g|png|tiff?|xml)$/i.test(name)
const isTable = (name: string) => /\.(csv|txt|asc)$/i.test(name) && !/lies.?mich|readme/i.test(name)
const mb = 1024 * 1024
/** Tables are read into memory, so one may not be larger than this. */
const tableLimit = 80 * mb

export type Found = { name: string; sha: string; kind: ImportKind; info: ImportInfo; sort: string; mapping?: Mapping<string> }

/** Looks into an archive and the archives in it. Tables are stored one by one; of documents only the names are read here. */
function lookInto(db: Db, file: Incoming, budget: ZipBudget, depth = 0): Found[] {
  const content = openZip(file.bytes, { budget, perFile: tableLimit })
  const find = fileFinder(content.map((f) => f.name))
  const taken = new Set<string>()
  let tables: Found[] = content.filter((f) => isIndex(f.name)).flatMap((f) => readSet(db, content, f, taken))
  const nested: Found[] = []
  for (const f of content) {
    if (taken.has(f.name) || isIndex(f.name)) continue
    if (isTable(f.name)) tables.push(store(db, { name: f.name, bytes: f.bytes() }))
    else if (/\.zip$/i.test(f.name) && depth < 2) nested.push(...lookInto(db, { name: f.name.split('/').at(-1)!, bytes: f.bytes() }, budget, depth + 1))
  }
  // An archive medium: one of the tables says what the files are.
  let list: { table: Found; file: number; names: Set<string> } | null = null
  for (const table of tables) {
    if (list || !table.info.columns || (table.info.gobd && table.kind !== 'unknown')) continue
    const sheet = sheetOf(db, table)
    const column = fileColumn(sheet, find)
    if (column !== null) list = { table, file: column, names: new Set(sheet.rows.flatMap((r) => find(r[column] ?? '') ?? [])) }
  }
  const documents = content.filter((f) => list?.names.has(f.name) || (isDocument(f.name) && !isIndex(f.name) && !/(^|\/)document\.xml$|_Buchung\.xml$/.test(f.name)))
  if (!documents.length) return [...tables, ...nested]
  const found: Found = { name: file.name, sha: saveBytes(db, file.bytes), kind: 'documents', info: { files: documents.length }, sort: '' }
  if (list) {
    const { table, file, names } = list
    tables = tables.filter((t) => t !== table && !names.has(t.name))
    const mapping: Mapping<string> = tableKinds.documents.guess(table.info.columns!)
    for (const key of Object.keys(mapping)) if (mapping[key] === file) delete mapping[key]
    Object.assign(found, { info: { ...found.info, columns: table.info.columns, list: { sha: table.sha, name: table.name, gobd: table.info.gobd } }, mapping: { ...mapping, file } })
  }
  return [...tables, ...nested, found]
}
const store = (db: Db, file: Incoming): Found => ({ name: file.name.split('/').at(-1)!.slice(0, 200), sha: saveBytes(db, file.bytes), ...recognise(file) })

/** Stores uploads and splits ZIP files; one package holds everything that came together. */
export function receive(db: Db, client: Client, files: Incoming[], userId: number | null): { package: string; ids: number[] } {
  const found: Found[] = []
  const budget = zipBudget(250)
  for (const file of files) {
    if (isZip(file.bytes) && !/\.(xlsx|docx|ods)$/i.test(file.name)) {
      try {
        found.push(...lookInto(db, file, budget))
      } catch (error) {
        throw error instanceof ZipError ? new AppError(`${file.name}: ${error.message}`) : error
      }
    } else if (/\.(pdf|jpe?g|png|tiff?)$/i.test(file.name)) throw new AppError('Einzelne Belege gehören in die Belegablage. Hier geht ein ZIP mit allen Belegen.')
    else found.push(store(db, file))
  }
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
/** The table of a file, of a data set with an index.xml, or the list that came with documents. */
export function sheetOf(db: Db, i: { sha: string; info: ImportInfo }): CsvSheet {
  const { sha, gobd } = i.info.list ?? { sha: i.sha, gobd: i.info.gobd }
  if (!gobd) return cached(sha, () => readSheet(fromBytes(readBytes(db, sha)))!)
  return cached(`${gobd.index}:${gobd.url}:${sha}`, () => readTable(readIndex(readBytes(db, gobd.index)).tables.find((t) => t.url === gobd.url)!, readBytes(db, sha)))
}
