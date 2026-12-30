import { createHash } from 'node:crypto'
import { fileColumn, fileFinder } from '../../../core/exchange/csvMaster.ts'
import { type CsvSheet, readSheet } from '../../../core/exchange/csvTable.ts'
import { isDatev, readDatev } from '../../../core/exchange/datevFile.ts'
import { isIndex, readIndex, readTable } from '../../../core/exchange/gdpduRead.ts'
import { isTextTable } from '../../../core/exchange/postingTexts.ts'
import { kindOfTable, type Mapping, tableKinds } from '../../../core/exchange/tableWords.ts'
import { FormatError, fromBytes } from '../../../core/exchange/text.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'
import type { ImportInfo, ImportKind } from './importFile.ts'
import { readSet } from './importSet.ts'

/** Looks through an upload without the database: it runs in the thread for files from strangers. */
const categories: Record<number, ImportKind> = { 16: 'partners', 20: 'accounts', 21: 'bookings', 44: 'texts', 46: 'terms', 65: 'recurring', 67: 'texts' }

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

/** Where the files of an upload lie until the server keeps them, by their SHA-256. */
export class Shelf {
  readonly files = new Map<string, Uint8Array>()
  save(bytes: Uint8Array): string {
    const sha = createHash('sha256').update(bytes).digest('hex')
    this.files.set(sha, bytes)
    return sha
  }
}

export type Found = { name: string; sha: string; kind: ImportKind; info: ImportInfo; sort: string; mapping?: Mapping<string> }

/** Looks into an archive and the archives in it. Tables are stored one by one; of documents only the names are read here. */
function lookInto(shelf: Shelf, file: Incoming, budget: ZipBudget, depth = 0): Found[] {
  const content = openZip(file.bytes, { budget, perFile: tableLimit })
  const find = fileFinder(content.map((f) => f.name))
  const taken = new Set<string>()
  let tables: Found[] = content.filter((f) => isIndex(f.name)).flatMap((f) => readSet(shelf, content, f, taken))
  const nested: Found[] = []
  for (const f of content) {
    if (taken.has(f.name) || isIndex(f.name)) continue
    if (isTable(f.name)) tables.push(store(shelf, { name: f.name, bytes: f.bytes() }))
    else if (/\.zip$/i.test(f.name) && depth < 2) nested.push(...lookInto(shelf, { name: f.name.split('/').at(-1)!, bytes: f.bytes() }, budget, depth + 1))
  }
  // An archive medium: one of the tables says what the files are.
  let list: { table: Found; file: number; names: Set<string> } | null = null
  for (const table of tables) {
    if (list || !table.info.columns || (table.info.gobd && table.kind !== 'unknown')) continue
    const sheet = sheetIn((sha) => shelf.files.get(sha)!, table)
    const column = fileColumn(sheet, find)
    if (column !== null) list = { table, file: column, names: new Set(sheet.rows.flatMap((r) => find(r[column] ?? '') ?? [])) }
  }
  const documents = content.filter((f) => list?.names.has(f.name) || (isDocument(f.name) && !isIndex(f.name) && !/(^|\/)document\.xml$|_Buchung\.xml$/.test(f.name)))
  if (!documents.length) return [...tables, ...nested]
  const found: Found = { name: file.name, sha: shelf.save(file.bytes), kind: 'documents', info: { files: documents.length }, sort: '' }
  if (list) {
    const { table, file, names } = list
    tables = tables.filter((t) => t !== table && !names.has(t.name))
    const mapping: Mapping<string> = tableKinds.documents.guess(table.info.columns!)
    for (const key of Object.keys(mapping)) if (mapping[key] === file) delete mapping[key]
    Object.assign(found, { info: { ...found.info, columns: table.info.columns, list: { sha: table.sha, name: table.name, gobd: table.info.gobd } }, mapping: { ...mapping, file } })
  }
  return [...tables, ...nested, found]
}
const store = (shelf: Shelf, file: Incoming): Found => ({ name: file.name.split('/').at(-1)!.slice(0, 200), sha: shelf.save(file.bytes), ...recognise(file) })

/** The table of a file, of a data set with an index.xml, or the list that came with documents. */
export function sheetIn(read: (sha: string) => Uint8Array, i: { sha: string; info: ImportInfo }): CsvSheet {
  const { sha, gobd } = i.info.list ?? { sha: i.sha, gobd: i.info.gobd }
  return gobd ? readTable(readIndex(read(gobd.index)).tables.find((t) => t.url === gobd.url)!, read(sha)) : readSheet(fromBytes(read(sha)))!
}

export interface Looked {
  found: Found[]
  files: Map<string, Uint8Array>
}
/** What is in the files of an upload; ZIP files are taken apart. */
export function lookThrough(upload: Incoming[]): Looked {
  const found: Found[] = []
  const shelf = new Shelf()
  const budget = zipBudget(250)
  for (const file of upload) {
    if (isZip(file.bytes) && !/\.(xlsx|docx|ods)$/i.test(file.name)) {
      try {
        found.push(...lookInto(shelf, file, budget))
      } catch (error) {
        throw error instanceof ZipError ? new FormatError(`${file.name}: ${error.message}`) : error
      }
    } else if (/\.(pdf|jpe?g|png|tiff?)$/i.test(file.name)) throw new FormatError('Einzelne Belege gehören in die Belegablage. Hier geht ein ZIP mit allen Belegen.')
    else found.push(store(shelf, file))
  }
  return { found, files: shelf.files }
}
