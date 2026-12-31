import { decodeText } from '../../../../core/bank/csv.ts'
import { isClear, readPaper } from '../../../../core/bank/paper/read.ts'
import { StatementError } from '../../../../core/bank/statement.ts'
import { today } from '../../../../core/dates.ts'
import { FormatError, fromBytes, guessSeparator, readCsv } from '../../../../core/exchange/text.ts'
import { readSettlements } from '../../../../core/industry/retail/read.ts'
import { SettlementError } from '../../../../core/industry/retail/types.ts'
import { type Places, readChart } from '../../../../core/ledger/chartTable.ts'
import type { Account } from '../../../../core/ledger/types.ts'
import { ImportError, readMovements, readPeople } from '../../../../core/payroll/imports.ts'
import { openMasterFile } from '../../../../core/payroll/masterFile.ts'
import { readAnswers } from '../../../../core/payroll/svAnswers.ts'
import { MessageError } from '../../../../core/payroll/transport/cms.ts'
import { readFrame } from '../../../../core/public/frameTables.ts'
import { readMunicipalRates } from '../../../../core/tax/property/municipal.ts'
import { readSellers } from '../../../../core/tax/reliefs/platform.ts'
import { readWorkbook } from '../../../../core/xlsxRead.ts'
import { isZip, ZipError } from '../../../../core/zip.ts'
import { type Content, look, readStatement, type Seen, type Upload } from '../../bank/look.ts'
import { type Incoming, type Looked, lookThrough } from '../../exchange/look.ts'
import { type Openers, openSealed, readReply } from '../../payroll/transport/sealed.ts'
import { layout } from './layout.ts'
import { type Extract, ReadError } from './types.ts'

type Sheets = { name: string; rows: string[][] }[]
/** More lines than any list of people, movements or accounts has. */
const mostRows = 200_000
const mostColumns = 16_384

function sheetsOf(bytes: Uint8Array, wanted?: number): Sheets {
  if (isZip(bytes)) return readWorkbook(bytes, wanted) ?? fail('Diese Datei ist keine Arbeitsmappe von Excel.')
  const text = fromBytes(bytes)
  const rows = readCsv(text, guessSeparator(text))
  return [{ name: '', rows: rows.some((r) => r.length > mostColumns) ? fail('Die Datei hat mehr als 16.384 Spalten. Bitte als Excel-Datei speichern.') : rows }]
}
const fail = (text: string): never => {
  throw new ReadError(text)
}
const first = (bytes: Uint8Array): string[][] => counted(sheetsOf(bytes, 1)[0]!.rows)
function counted<T>(rows: T[]): T[] {
  return rows.length > mostRows ? fail('Die Datei hat mehr als 200.000 Zeilen. Bitte teilen.') : rows
}

/** Lists people keep in Excel or export from another program, each with what the program makes of it. */
export const lists = {
  rates: (bytes: Uint8Array) => readMunicipalRates(first(bytes)),
  sellers: (bytes: Uint8Array) => readSellers(first(bytes)),
  chart: (bytes: Uint8Array, { base, places }: { base: Account[]; places: Places }) => readChart(first(bytes), base, places),
  frame: (bytes: Uint8Array) => readFrame(sheetsOf(bytes).map((s) => ({ ...s, rows: counted(s.rows) }))),
  movements: (bytes: Uint8Array, month: string) => { const file = readMovements(decodeText(bytes), month); return { ...file, rows: counted(file.rows) } },
  people: (bytes: Uint8Array, insurers: { id: string; name: string }[]) => { const file = readPeople(decodeText(bytes), insurers); return { ...file, rows: counted(file.rows) } },
  settlements: (bytes: Uint8Array) => readSettlements(decodeText(bytes)),
  answers: (bytes: Uint8Array) => readAnswers(bytes),
  insurers: (bytes: Uint8Array) => openMasterFile(bytes),
  sealed: (bytes: Uint8Array, o: Openers) => openSealed(bytes, o),
  reply: (bytes: Uint8Array, type: string) => readReply(bytes, type),
  statement: (bytes: Uint8Array) => readStatement(bytes) ?? [],
}
export type ListKind = keyof typeof lists
export type ListInput<K extends ListKind> = Parameters<(typeof lists)[K]>[1]
export type ListResult<K extends ListKind> = ReturnType<(typeof lists)[K]>

const told = [MessageError, FormatError, ZipError, ImportError, SettlementError, StatementError]
/** The readers answer a wrong file with a sentence in an error. */
function saying<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    throw error instanceof Error && (error.constructor === Error || told.some((kind) => error instanceof kind)) ? new ReadError(error.message) : error
  }
}
export const readList = <K extends ListKind>(bytes: Uint8Array, { kind, input }: { kind: K; input: ListInput<K> }): ListResult<K> =>
  saying(() => (lists[kind] as (bytes: Uint8Array, input: ListInput<K>) => ListResult<K>)(bytes, input))
export const readUpload = (files: Incoming[]): Looked => saying(() => lookThrough(files))

export interface Portion {
  files: Seen[]
  more: boolean
  /** Time this took, without the time it waited. */
  ms: number
  /** The thread was stopped since the last portion and does not know the upload any more. */
  lost?: true
}
/** One upload of statements, a portion at a time; several take turns. */
export interface Wish {
  id: number
  /** The first time, and again after the thread was stopped. */
  upload?: Upload
  /** Files that came with portions before. */
  skip?: number
  /** Only one file: with the ones before it, reading failed. */
  one?: boolean
  /** Nobody waits for the rest. */
  end?: boolean
}
type ReadPdf = (bytes: Uint8Array, recognise: boolean) => Promise<Extract>
/** The statements in a PDF. In an archive nobody can be asked, so only what is clear counts there, and scans stay papers. */
async function paperIn({ sha, bytes }: Seen, tables: Upload['tables'], readPdf: ReadPdf): Promise<Content> {
  if (tables?.paper?.sha === sha) return { statements: tables.paper.statements, accountIds: tables.paper.accountIds }
  try {
    // The reader keeps the bytes it gets.
    const { pages, ocr } = await readPdf(bytes.slice(), tables !== null)
    const papers = readPaper(layout(pages).rows, { today: tables?.today ?? today(), accounts: tables?.accounts })
    if (!tables) return papers.length && papers.every((p) => isClear(p) && p.statement.iban) ? { statements: papers.map((p) => p.statement) } : { pdf: true }
    return papers.length ? { papers } : { error: ocr ? 'Auf dem Scan ist kein Kontoauszug zu erkennen. Mit einer schärferen Vorlage geht es vielleicht, sonst mit CAMT oder CSV aus dem Online-Banking.' : 'In dieser PDF-Datei steht kein Kontoauszug mit Umsätzen.' }
  } catch (error) {
    if (!tables) return { pdf: true }
    if (error instanceof ReadError) return { error: error.message }
    return { error: (error as Error).name === 'PasswordException' ? 'Die PDF-Datei ist mit einem Kennwort geschützt. Bitte ohne Kennwort speichern.' : 'Die PDF-Datei ist beschädigt und lässt sich nicht öffnen.' }
  }
}
const opened = new Map<number, { files: Generator<Seen>; tables: Upload['tables'] }>()
/** Statements come a few megabytes at a time, papers for a second or two: then it is the turn of the next upload. */
export async function readStatements({ id, upload, skip, one, end }: Wish, readPdf: ReadPdf): Promise<Portion> {
  const start = performance.now()
  if (upload) opened.set(id, { files: look(upload, skip), tables: upload.tables })
  const files: Seen[] = []
  const portion = (more: boolean): Portion => {
    if (!more) opened.delete(id)
    return { files, more, ms: performance.now() - start }
  }
  const open = opened.get(id)
  if (end || !open) return end ? portion(false) : { ...portion(true), lost: true }
  for (let [bytes, lines] = [0, 0]; files.length < (one ? 1 : 200) && bytes < 8 * 1024 * 1024 && lines < 20_000 && performance.now() - start < 1500; ) {
    const next = open.files.next()
    if (next.done) return portion(false)
    const file = 'pdf' in next.value.content ? { ...next.value, content: await paperIn(next.value, open.tables, readPdf) } : next.value
    files.push(file)
    bytes += file.bytes.length
    if ('statements' in file.content) for (const s of file.content.statements) lines += s.lines.length
  }
  return portion(true)
}
