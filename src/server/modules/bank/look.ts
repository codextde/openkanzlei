import { createHash } from 'node:crypto'
import { parseCamt } from '../../../core/bank/camt.ts'
import { type CsvMapping, csvSignature, decodeText, guessMapping, parseCsv, readCsv } from '../../../core/bank/csv.ts'
import { parseMt940 } from '../../../core/bank/mt940.ts'
import { type Statement, StatementError } from '../../../core/bank/statement.ts'
import { isStatusReport, parseStatusReport, type StatusReport } from '../../../core/bank/statusReport.ts'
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
}
export type Content =
  | { statements: Statement[]; table?: { accountId: number; mapping: CsvMapping; signature: string } }
  | { report: StatusReport }
  | { question: Question }
  | { pdf: true }
  | { error: string }
export interface Seen extends Input {
  sha: string
  content: Content
}

const mb = 1024 * 1024
/** These are ZIP archives too, but files to people. */
const office = /\.(docx|xlsx|pptx|od[tsp])$/i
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

function readTable(text: string, { accounts, chosen, mapping: typed, learned }: Tables): Content {
  const table = readCsv(text)
  const signature = csvSignature(table.header)
  // Our own IBAN stands above the table or in every row; in a single row it is a transfer between our accounts.
  const above = text.slice(0, Math.max(0, text.indexOf(table.header.find(Boolean)!))).replace(/\s/g, '')
  const rows = table.rows.map((r) => r.join(' ').replace(/\s/g, ''))
  const account = accounts.find((a) => a.iban && (above.includes(a.iban) || (rows.length > 1 && rows.every((r) => r.includes(a.iban!))))) ?? chosen
  const mapping = typed ?? learned.get(signature) ?? null
  if (!mapping || !account) {
    const guess = guessMapping(table)
    return { question: { header: table.header, rows: table.rows.slice(0, 6), mapping: mapping ?? guess.mapping, preset: guess.preset, accountId: account?.id ?? (accounts.length === 1 ? accounts[0]!.id : null), signature } }
  }
  const missing = Object.values(mapping).flat().filter((v) => typeof v === 'string' && v.length > 1 && !['dmy', 'ymd', 'mdy'].includes(v) && !table.header.includes(v))
  if (missing.length) throw new StatementError(`Die Spalte „${missing[0]}“ fehlt in der Datei.`)
  return { statements: [parseCsv(table, mapping, account)], table: { accountId: account.id, mapping, signature } }
}

function contentOf({ name, bytes }: Input, tables: Tables | null): Content {
  if (!tables && /\.pdf$/i.test(name)) return { pdf: true }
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
  return readTable(text, tables)
}

/** One file after the other, so that an archive never lies unpacked in memory as a whole. What is wrong with one stays with it. */
export function* look({ files, tables }: Upload): Generator<Seen> {
  const budget = tables ? zipBudget(100, 2000) : zipBudget(500, 10_000)
  const told = (error: unknown): Content => {
    if (error instanceof StatementError) return { error: error.message }
    throw error
  }
  for (const upload of files) {
    try {
      for (const file of unpacked(upload, budget)) {
        let content: Content
        try {
          content = contentOf(file, tables)
        } catch (error) {
          content = told(error)
        }
        yield { ...file, sha: createHash('sha256').update(file.bytes).digest('hex'), content }
      }
    } catch (error) {
      yield { name: upload.name, bytes: new Uint8Array(), sha: '', content: told(error) }
    }
  }
}
