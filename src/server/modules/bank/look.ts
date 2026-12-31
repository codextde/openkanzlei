import { createHash } from 'node:crypto'
import { parseCamt } from '../../../core/bank/camt.ts'
import { type CsvMapping, type CsvTable, csvSignature, decodeText, guessMapping, parseCsv, readCsv, tableIn } from '../../../core/bank/csv.ts'
import { parseMt940 } from '../../../core/bank/mt940.ts'
import type { PaperStatement } from '../../../core/bank/paper/read.ts'
import { type Statement, StatementError } from '../../../core/bank/statement.ts'
import { isStatusReport, parseStatusReport, type StatusReport } from '../../../core/bank/statusReport.ts'
import { FormatError } from '../../../core/exchange/text.ts'
import { type Notation, readWorkbook } from '../../../core/xlsxRead.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'

/** Looks into the files of banks without the database: it runs in the thread for files from strangers. */
export interface Input {
  name: string
  bytes: Uint8Array
}
interface Account {
  id: number
  iban: string | null
  currency: string
}
/** What the columns of a table are read with. */
export interface Tables {
  accounts: Account[]
  /** For a file that does not name its account. */
  chosen: Account | null
  /** As the person typed it; otherwise the one learned for this header. */
  mapping: CsvMapping | null
  learned: Map<string, CsvMapping>
  /** Of a workbook with several. */
  sheet: string | null
  /** What a person made of a paper that was not clear, for the file with this hash. */
  paper: { sha: string; statements: Statement[]; accountIds: (number | null)[] } | null
  /** Days after it are read wrong. */
  today: string
}
export interface Upload {
  files: Input[]
  /** Null for an archive of old statements: there nobody can be asked about columns, and paper is welcome. */
  tables: Tables | null
}
export interface Question {
  header: string[]
  rows: string[][]
  mapping: CsvMapping | null
  preset: string | null
  accountId: number | null
  signature: string
  /** The sheets of a workbook when it has several, and the one shown here. */
  sheets: string[] | null
  sheet: string | null
}
export type Content =
  /** `accountIds`: what a person chose for a paper that does not say it. */
  | { statements: Statement[]; accountIds?: (number | null)[]; table?: { accountId: number; mapping: CsvMapping; signature: string } }
  | { report: StatusReport }
  | { question: Question }
  /** Read off a PDF, with what is not clear in it. */
  | { papers: PaperStatement[] }
  /** Not looked into yet, or not to be read without a person. */
  | { pdf: true }
  | { error: string }
export interface Seen extends Input {
  sha: string
  content: Content
}

const mb = 1024 * 1024
/** These are ZIP archives too, but files to people. */
const office = /\.(docx|xls[xm]|pptx|od[tsp])$/i
/** A year of statements of a busy account has a few MB. Tables take many times their size in memory. */
const maxSize = (name: string) => (/\.csv$/i.test(name) ? 10 * mb : 20 * mb)
/** Four hundred a day, all year. */
const maxLines = 100_000
const maxStatements = 20_000

/** Files of a ZIP as banks deliver them; anything else is a file by itself. One budget holds for everything in an upload. */
export function* unpacked(file: Input, budget: ZipBudget, level = 0): Generator<Input> {
  if (!isZip(file.bytes) || office.test(file.name)) return yield file
  if (level === 2) throw new StatementError(`${file.name}: Zu viele Archive ineinander. Bitte vorher auspacken.`)
  try {
    for (const f of openZip(file.bytes, { budget, perFile: maxSize })) yield* unpacked({ name: f.name.split('/').at(-1)!, bytes: f.bytes() }, budget, level + 1)
  } catch (error) {
    throw error instanceof ZipError ? new StatementError(level ? `${file.name}: ${error.message}` : error.message) : error
  }
}

function textOf(bytes: Uint8Array): string {
  if (bytes.length > 20 * mb) throw new StatementError('Die Datei ist größer als 20 MB. Bitte in kürzeren Zeiträumen abrufen.')
  return decodeText(bytes)
}
/** CAMT or MT940; null for a table, which needs its columns explained. */
export const readStatement = (bytes: Uint8Array): Statement[] | null => statementsIn(textOf(bytes))
function statementsIn(text: string): Statement[] | null {
  const statements = /^\s*(\uFEFF)?\s*</.test(text) ? parseCamt(text) : /^(\{|:|\s)*:?20:/m.test(text.slice(0, 2000)) ? parseMt940(text) : null
  if (statements && statements.length > maxStatements) throw new StatementError('Die Datei enthält mehr als 20.000 Auszüge. Bitte in kürzeren Zeiträumen abrufen.')
  if (statements && statements.reduce((n, s) => n + s.lines.length, 0) > maxLines) throw new StatementError('Die Datei enthält mehr als 100.000 Umsätze. Bitte in kürzeren Zeiträumen abrufen.')
  return statements
}

/** Our own IBAN stands above the table or in every row; in a single row it is a transfer between our accounts. */
const accountIn = (above: string, rows: string[], accounts: Account[]) => accounts.find((a) => a.iban && (above.includes(a.iban) || (rows.length > 1 && rows.every((r) => r.includes(a.iban!)))))
interface Source {
  table: CsvTable
  above: string
  sheets: string[] | null
  sheet: string | null
  /** The same table with numbers and days written as the mapping reads them. */
  as?: (notation: Notation) => CsvTable
}
function csvSource(text: string): Source {
  const table = readCsv(text)
  return { table, above: text.slice(0, Math.max(0, text.indexOf(table.header.find(Boolean)!))), sheets: null, sheet: null }
}
function excelSource(bytes: Uint8Array, { sheet: wanted }: Tables): Source {
  const read = (notation: Notation) => (readWorkbook(bytes, undefined, notation) ?? fail('Diese Datei ist keine Arbeitsmappe von Excel.')).map((s) => ({ ...s, rows: s.rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean)) })).filter((s) => s.rows.length)
  const tableOf = (rows: string[][]) => {
    try {
      return tableIn([rows])
    } catch (error) {
      if (error instanceof StatementError) return null
      throw error
    }
  }
  const sheets = read({ decimal: ',', date: 'dmy' })
  if (wanted && !sheets.some((s) => s.name === wanted)) fail(`Das Tabellenblatt „${wanted}“ gibt es in der Datei nicht.`)
  const found = sheets.flatMap((s) => { const table = tableOf(s.rows); return table ? [{ ...s, table }] : [] })
  const { name, rows, table } = (wanted ? found.find((s) => s.name === wanted) : (found.find((s) => guessMapping(s.table).mapping) ?? found.toSorted((a, b) => b.rows.length - a.rows.length)[0])) ?? fail('In der Datei ist keine Tabelle mit Umsätzen.')
  if (table.rows.length > maxLines) fail('Die Tabelle hat mehr als 100.000 Zeilen. Bitte in kürzeren Zeiträumen abrufen.')
  return { table, above: rows.slice(0, rows.indexOf(table.header)).flat().join(' '), sheets: found.length > 1 ? found.map((s) => s.name) : null, sheet: name, as: (notation) => tableOf(read(notation).find((s) => s.name === name)!.rows)! }
}
const fail = (text: string): never => {
  throw new StatementError(text)
}

function readTable(source: Source, { accounts, chosen, mapping: typed, learned, sheet }: Tables): Content {
  const { table } = source
  const signature = csvSignature(table.header)
  const account = accountIn(source.above.replace(/\s/g, ''), table.rows.map((r) => r.join(' ').replace(/\s/g, '')), accounts) ?? chosen
  const mapping = typed ?? learned.get(signature) ?? null
  if (!mapping || !account || (source.sheets && !sheet)) {
    const guess = guessMapping(table)
    return { question: { header: table.header, rows: table.rows.slice(0, 6), mapping: mapping ?? guess.mapping, preset: guess.preset, accountId: account?.id ?? (accounts.length === 1 ? accounts[0]!.id : null), signature, sheets: source.sheets, sheet: source.sheet } }
  }
  const missing = Object.values(mapping).flat().filter((v) => typeof v === 'string' && v.length > 1 && !['dmy', 'ymd', 'mdy'].includes(v) && !table.header.includes(v))
  if (missing.length) throw new StatementError(`Die Spalte „${missing[0]}“ fehlt in der Datei.`)
  const written = source.as && (mapping.decimal !== ',' || mapping.dateFormat !== 'dmy') ? source.as({ decimal: mapping.decimal, date: mapping.dateFormat }) : table
  return { statements: [parseCsv(written, mapping, account)], table: { accountId: account.id, mapping, signature } }
}

const isPdf = ({ name, bytes }: Input) => /\.pdf$/i.test(name) || new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-'

function contentOf(file: Input, tables: Tables | null): Content {
  const { name, bytes } = file
  if (isPdf(file)) return { pdf: true }
  if (tables && /\.xls[xm]$/i.test(name)) return readTable(excelSource(bytes, tables), tables)
  if (tables && /\.(xls|xlsb|ods)$/i.test(name)) throw new StatementError('Dieses Format von Tabellen lässt sich hier nicht lesen. Bitte in Excel als .xlsx speichern.')
  if (!tables && !/\.(xml|sta|mta|mt940|940|txt|csv|c5[234])$|^[^.]+$/i.test(name)) throw new StatementError('Dieses Format lässt sich hier nicht einlesen.')
  const text = textOf(bytes)
  if (tables && isStatusReport(text)) return { report: parseStatusReport(text) }
  const statements = statementsIn(text)
  if (statements) {
    if (!tables && statements.some((s) => !s.iban)) throw new StatementError('Das Konto hat keine IBAN. Bitte einzeln einlesen und das Konto dabei wählen.')
    return { statements }
  }
  if (!tables) throw new StatementError('Tabellen bitte einzeln einlesen, weil ihre Spalten zugeordnet werden.')
  if (bytes.length > 10 * mb) throw new StatementError('Die Tabelle ist größer als 10 MB. Bitte in kürzeren Zeiträumen abrufen.')
  return readTable(csvSource(text), tables)
}

/** One file after the other, so that an archive never lies unpacked in memory as a whole. What is wrong with one stays with it. */
export function* look({ files, tables }: Upload, skip = 0): Generator<Seen> {
  let at = 0
  const budget = tables ? zipBudget(100, 2000) : zipBudget(500, 10_000)
  const told = (error: unknown): Content => {
    if (error instanceof StatementError || error instanceof FormatError || error instanceof ZipError) return { error: error.message }
    throw error
  }
  for (const upload of files) {
    try {
      for (const file of unpacked(upload, budget)) {
        if (at++ < skip) continue
        let content: Content
        try {
          content = contentOf(file, tables)
        } catch (error) {
          content = told(error)
        }
        yield { ...file, sha: createHash('sha256').update(file.bytes).digest('hex'), content }
      }
    } catch (error) {
      if (at++ >= skip) yield { name: upload.name, bytes: new Uint8Array(), sha: '', content: told(error) }
    }
  }
}
