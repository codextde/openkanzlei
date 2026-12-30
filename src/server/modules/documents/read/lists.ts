import { decodeText } from '../../../../core/bank/csv.ts'
import { StatementError } from '../../../../core/bank/statement.ts'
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
import { look, readStatement, type Seen, type Upload } from '../../bank/look.ts'
import { type Incoming, type Looked, lookThrough } from '../../exchange/look.ts'
import { type Openers, openSealed, readReply } from '../../payroll/transport/sealed.ts'
import { ReadError } from './types.ts'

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
}
let open: Generator<Seen> | null = null
/** Statements come a few megabytes at a time. Null goes on with the upload before. */
export function readStatements(upload: Upload | null): Portion {
  if (upload) open = look(upload)
  if (!open) throw new ReadError('Das Lesen ist abgebrochen. Bitte noch einmal versuchen.')
  const files: Seen[] = []
  for (let [bytes, lines] = [0, 0]; files.length < 200 && bytes < 8 * 1024 * 1024 && lines < 20_000; ) {
    const next = open.next()
    if (next.done) {
      open = null
      return { files, more: false }
    }
    files.push(next.value)
    bytes += next.value.bytes.length
    if ('statements' in next.value.content) for (const s of next.value.content.statements) lines += s.lines.length
  }
  return { files, more: true }
}
