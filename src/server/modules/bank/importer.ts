import { createHash } from 'node:crypto'
import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { parseCamt } from '../../../core/bank/camt.ts'
import { type CsvMapping, csvSignature, decodeText, guessMapping, parseCsv, readCsv } from '../../../core/bank/csv.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { parseMt940 } from '../../../core/bank/mt940.ts'
import { lineKey, lineSum, type Statement, StatementError, type StatementLine } from '../../../core/bank/statement.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { type BankAccount, bankAccounts, freeLedgerAccounts, getBankAccount, startAt } from './accounts.ts'
import { readStatusReport } from './rejects.ts'
import { noteReturn } from './returns.ts'

export interface ImportedStatement {
  id: number
  accountId: number
  account: string
  number: string | null
  from: string | null
  to: string | null
  added: number
  duplicates: number
  pending: number
  problems: string[]
}
export type ImportResult = { file: string } & (
  | { state: 'done'; statements: ImportedStatement[]; message?: string }
  | { state: 'account'; iban: string | null; currency: string; bic: string | null; bankName: string | null; holderAccount: string | null; suggestion: string | null }
  | { state: 'mapping'; header: string[]; rows: string[][]; mapping: CsvMapping | null; preset: string | null; accountId: number | null; signature: string }
  | { state: 'error'; error: string }
)
export interface ImportOptions {
  accountId?: number | null
  mapping?: CsvMapping | null
  userId?: number | null
  source?: 'upload' | 'ebics' | 'demo'
  /** Import of an archive: lines before this day are only kept, not offered for booking. */
  archiveBefore?: string
  /** Shared by the archives of one upload. */
  budget?: ZipBudget
}
export interface Input {
  name: string
  bytes: Uint8Array
}

const mb = 1024 * 1024
/** A year of statements of a busy account has a few MB. Tables take many times their size in memory. */
/** These are ZIP archives too, but files to people. */
const office = /\.(docx|xlsx|pptx|od[tsp])$/i
const maxSize = (name: string) => (/\.csv$/i.test(name) ? 10 * mb : 20 * mb)

/** Files of a ZIP as banks deliver them; anything else is a file by itself. One budget holds for everything in an upload. */
export function* unpacked(file: Input, budget: ZipBudget, level = 0): Generator<Input> {
  if (!isZip(file.bytes) || office.test(file.name)) return yield file
  if (level === 2) throw new AppError(`${file.name}: Zu viele Archive ineinander. Bitte vorher auspacken.`)
  try {
    for (const f of openZip(file.bytes, { budget, perFile: maxSize })) yield* unpacked({ name: f.name.split('/').at(-1)!, bytes: f.bytes() }, budget, level + 1)
  } catch (error) {
    throw error instanceof ZipError ? new AppError(`${file.name}: ${error.message}`) : error
  }
}
export const unpack = (file: Input, budget: ZipBudget = zipBudget(100, 2000)): Input[] => [...unpacked(file, budget)]

/** Reads one file or ZIP. Each file is stored completely or not at all. */
export function importFile(db: Db, client: Client, file: Input, options: ImportOptions = {}): ImportResult[] {
  return unpack(file, options.budget).map((f) => {
    try {
      return { file: f.name, ...db.tx(() => importOne(db, client, f, options)) } as ImportResult
    } catch (error) {
      if (error instanceof StatementError || error instanceof AppError) return { file: f.name, state: 'error', error: error.message }
      throw error
    }
  })
}

/** CAMT or MT940; null for a table, which needs its columns explained. */
export function parseStatements(text: string): Statement[] | null {
  if (/^\s*(\uFEFF)?\s*</.test(text)) return parseCamt(text)
  return /^(\{|:|\s)*:?20:/m.test(text.slice(0, 2000)) ? parseMt940(text) : null
}

type Rest<T> = T extends { file: string } ? Omit<T, 'file'> : never

function importOne(db: Db, client: Client, file: Input, o: ImportOptions): Rest<ImportResult> {
  if (file.bytes.length > 20 * mb) throw new AppError('Die Datei ist größer als 20 MB. Bitte in kürzeren Zeiträumen abrufen.')
  const text = decodeText(file.bytes)
  if (/<(\w+:)?CstmrPmtStsRpt/.test(text)) return { state: 'done', statements: [], message: readStatusReport(db, client.id, text) }
  const statements = parseStatements(text)
  if (!statements) return importCsv(db, client, file, text, o)
  const chosen = o.accountId ? getBankAccount(db, client.id, o.accountId) : null
  const accounts = bankAccounts(db, client.id)
  const targets = statements.map((s) => accounts.find((a) => a.iban !== null && a.iban === s.iban && a.currency === s.currency) ?? (s.iban ? null : chosen))
  const unknown = statements[targets.indexOf(null)]
  if (unknown) {
    if (chosen && !chosen.iban) throw new AppError('Diese Datei gehört zu einem Konto mit IBAN. Bitte zuerst die IBAN beim Bankkonto eintragen.')
    const bank = bankOf(unknown.iban)
    return { state: 'account', iban: unknown.iban, currency: unknown.currency, bic: unknown.bic ?? bank?.bic ?? null, bankName: bank?.name ?? null, holderAccount: unknown.account, suggestion: freeLedgerAccounts(db, client)[0]?.nr ?? null }
  }
  return { state: 'done', statements: storeStatements(db, client, file, statements, targets as BankAccount[], o) }
}

function importCsv(db: Db, client: Client, file: Input, text: string, o: ImportOptions): Rest<ImportResult> {
  if (file.bytes.length > 10 * mb) throw new AppError('Die Tabelle ist größer als 10 MB. Bitte in kürzeren Zeiträumen abrufen.')
  const table = readCsv(text)
  const signature = csvSignature(table.header)
  const known = db.value<string>('SELECT mapping FROM bankCsvMappings WHERE signature = ?', [signature])
  const accounts = bankAccounts(db, client.id).filter((a) => a.active)
  // Our own IBAN stands above the table or in every row; in a single row it is a transfer between our accounts.
  const above = text.slice(0, Math.max(0, text.indexOf(table.header.find(Boolean)!))).replace(/\s/g, '')
  const rows = table.rows.map((r) => r.join(' ').replace(/\s/g, ''))
  const named = accounts.find((a) => a.iban && (above.includes(a.iban) || (rows.length > 1 && rows.every((r) => r.includes(a.iban!)))))
  const account = named ?? (o.accountId ? getBankAccount(db, client.id, o.accountId) : null)
  const mapping = o.mapping ?? (known ? (JSON.parse(known) as CsvMapping) : null)
  if (!mapping || !account) {
    const guess = guessMapping(table)
    return { state: 'mapping', header: table.header, rows: table.rows.slice(0, 6), mapping: mapping ?? guess.mapping, preset: guess.preset, accountId: account?.id ?? (accounts.length === 1 ? accounts[0]!.id : null), signature }
  }
  const missing = Object.values(mapping).flat().filter((v) => typeof v === 'string' && v.length > 1 && !['dmy', 'ymd', 'mdy'].includes(v) && !table.header.includes(v))
  if (missing.length) throw new AppError(`Die Spalte „${missing[0]}“ fehlt in der Datei.`)
  const statement = parseCsv(table, mapping, account)
  db.run('INSERT INTO bankCsvMappings (signature, mapping, usedAt) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET mapping = excluded.mapping, usedAt = excluded.usedAt', [signature, JSON.stringify(mapping), new Date().toISOString()])
  return { state: 'done', statements: storeStatements(db, client, file, [statement], [account], o) }
}

const mimeOf = (name: string) => (/\.xml$/i.test(name) ? 'application/xml' : /\.csv$/i.test(name) ? 'text/csv' : 'text/plain')

export function storeStatements(db: Db, client: Client, file: Input, statements: Statement[], targets: BankAccount[], o: ImportOptions): ImportedStatement[] {
  const sha = createHash('sha256').update(file.bytes).digest('hex')
  const before = db.one<{ createdAt: string }>('SELECT createdAt FROM bankStatements WHERE clientId = ? AND sha = ? LIMIT 1', [client.id, sha])
  // The bank sends files again as long as one of them could not be stored.
  if (before && (o.source === 'ebics' || o.archiveBefore)) return []
  if (before) throw new AppError(`Diese Datei ist am ${formatDate(before.createdAt.slice(0, 10))} schon eingelesen worden.`)
  let documentId: number | null = null
  const document = (s: Statement, a: BankAccount) =>
    (documentId ??= saveDocument(db, {
      clientId: client.id, name: file.name, mime: mimeOf(file.name), bytes: file.bytes, kind: 'bank', status: 'filed', folder: 'Kontoauszüge', number: s.number, date: s.to, source: o.source ?? 'upload', userId: o.userId,
      title: `Kontoauszug ${a.name}${s.number ? ` Nr. ${s.number}` : ''}${s.to ? ` vom ${formatDate(s.to)}` : ''}`,
    }))
  return statements.map((s, i) => storeStatement(db, s, targets[i]!, sha, document, o))
}

/** Saves a statement. Lines that came with another file before are counted, not added again. */
function storeStatement(db: Db, s: Statement, a: BankAccount, sha: string, document: (s: Statement, a: BankAccount) => number, o: ImportOptions): ImportedStatement {
  if (s.currency !== a.currency) throw new AppError(`Der Auszug ist in ${s.currency}, das Bankkonto ${a.name} wird in ${a.currency} geführt.`)
  const isOld = (date: string | null | undefined) => Boolean(o.archiveBefore && date && date < o.archiveBefore)
  const problems: string[] = []
  const sum = lineSum(s.lines)
  if (s.opening !== null && s.closing !== null && s.opening + sum !== s.closing) problems.push(`Anfangsbestand und Umsätze ergeben ${formatCents(s.opening + sum)}, der Auszug nennt ${formatCents(s.closing)}.`)
  for (const [currency, count] of Object.entries(s.other ?? {})) problems.push(`${count} ${count === 1 ? 'Zeile' : 'Zeilen'} in ${currency} gehören nicht auf dieses Konto und sind ausgelassen.`)
  const result = { accountId: a.id, account: a.name, number: s.number, from: s.from, to: s.to, pending: s.pending, problems }
  const same = s.format === 'camt.054' ? null : db.value<number>('SELECT id FROM bankStatements WHERE bankAccountId = ? AND number IS ? AND fromDate IS ? AND toDate IS ? AND opening IS ? AND closing IS ? AND lineSum = ? AND lineCount = ?', [a.id, s.number, s.from, s.to, s.opening, s.closing, sum, s.lines.length])
  if (same) return { ...result, id: same, added: 0, duplicates: s.lines.length }

  const id = db.insert('bankStatements', { clientId: a.clientId, bankAccountId: a.id, format: s.format, number: s.number, fromDate: s.from, toDate: s.to, opening: s.opening, closing: s.closing, lineSum: sum, lineCount: s.lines.length, documentId: document(s, a), sha, source: o.source ?? 'upload', archived: isOld(s.to ?? s.lines.at(-1)?.date), createdAt: new Date().toISOString(), createdBy: o.userId })
  const matched = new Set<number>()
  let added = 0
  for (const line of s.lines) {
    const known = findKnown(db, a.id, line, matched)
    if (known !== null) {
      matched.add(known)
      // A notification brings the single payments of a sum that is already here.
      if (line.parts.length) db.run("UPDATE bankTransactions SET parts = ? WHERE id = ? AND parts = '[]'", [JSON.stringify(line.parts), known])
      continue
    }
    const { parts, ...row } = line
    const stored = db.insert('bankTransactions', { ...row, parts: JSON.stringify(parts), clientId: a.clientId, bankAccountId: a.id, statementId: id, hash: lineKey(line), archived: isOld(line.date) })
    matched.add(stored)
    if (line.returned && !isOld(line.date)) noteReturn(db, stored)
    added++
  }
  if (!o.archiveBefore && s.opening !== null && s.from) startAt(db, a.id, s.from, s.opening)
  const gap = checkChain(db, a.id).find((c) => c.id === id)
  if (gap?.gap) problems.push(gap.gap)
  return { ...result, id, added, duplicates: s.lines.length - added }
}

/** Equal lines on one day are possible, so each stored line answers for one new line only. */
function findKnown(db: Db, accountId: number, line: StatementLine, matched: Set<number>): number | null {
  const byRef = line.bankRef ? db.all<{ id: number }>('SELECT id FROM bankTransactions WHERE bankAccountId = ? AND bankRef = ? AND amount = ? AND date = ?', [accountId, line.bankRef, line.amount, line.date]) : []
  const byText = db.all<{ id: number; bankRef: string | null }>('SELECT id, bankRef FROM bankTransactions WHERE bankAccountId = ? AND hash = ?', [accountId, lineKey(line)]).filter((r) => !r.bankRef || !line.bankRef || r.bankRef === line.bankRef)
  return [...byRef, ...byText].find((r) => !matched.has(r.id))?.id ?? null
}

export interface StatementRow {
  id: number
  format: string
  number: string | null
  fromDate: string | null
  toDate: string | null
  opening: number | null
  closing: number | null
  lineSum: number
  lineCount: number
  documentId: number | null
  source: string
  archived: number
  createdAt: string
  /** What does not fit to the statement before. */
  gap: string | null
}

/** Every statement must start where the one before ended, and the numbers must follow each other. */
export function checkChain(db: Db, accountId: number): StatementRow[] {
  const rows = db.all<Omit<StatementRow, 'gap'>>('SELECT id, format, number, fromDate, toDate, opening, closing, lineSum, lineCount, documentId, source, archived, createdAt FROM bankStatements WHERE bankAccountId = ? ORDER BY toDate, fromDate, id', [accountId])
  let last: Omit<StatementRow, 'gap'> | null = null
  return rows.map((row) => {
    let gap: string | null = null
    if (row.opening !== null && row.closing !== null && row.opening + row.lineSum !== row.closing) gap = `Umsätze und Endbestand gehen um ${formatCents(row.closing - row.opening - row.lineSum)} nicht auf.`
    else if (last !== null && (row.fromDate ?? '') >= (last.toDate ?? '')) {
      const [a, b] = [Number(last.number), Number(row.number)]
      const missing = a > 0 && b > a + 1 && row.toDate?.slice(0, 4) === last.toDate?.slice(0, 4) ? (b - a === 2 ? `Auszug ${a + 1} fehlt.` : `Auszüge ${a + 1} bis ${b - 1} fehlen.`) : ''
      const jump = row.opening === null ? 0 : row.opening - last.closing!
      if (missing || jump) gap = [missing || 'Dazwischen fehlt ein Auszug.', jump ? `Der Bestand springt um ${formatCents(jump)}.` : ''].filter(Boolean).join(' ')
    }
    if (row.closing !== null) last = row
    return { ...row, gap }
  })
}
