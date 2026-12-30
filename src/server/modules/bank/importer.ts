import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import type { CsvMapping } from '../../../core/bank/csv.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { lineSum, type Statement, type StatementLine } from '../../../core/bank/statement.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { type BankAccount, bankAccounts, freeLedgerAccounts, getBankAccount, startAt } from './accounts.ts'
import { type Head, Known } from './known.ts'
import type { Question, Seen, Tables } from './look.ts'
import { takeBack } from './rejects.ts'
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
  | ({ state: 'mapping' } & Question)
  | { state: 'error'; error: string }
)
export interface ImportOptions {
  accountId?: number | null
  userId?: number | null
  source?: 'upload' | 'ebics' | 'demo'
  /** Import of an archive: lines before this day are only kept, not offered for booking. */
  archiveBefore?: string
}

/** What a table is read with: our accounts and what was learned from the files before. */
export const tablesFor = (db: Db, client: Client, o: Pick<ImportOptions, 'accountId'> & { mapping?: CsvMapping | null }): Tables => ({
  accounts: bankAccounts(db, client.id).filter((a) => a.active),
  chosen: o.accountId ? getBankAccount(db, client.id, o.accountId) : null,
  mapping: o.mapping ?? null,
  learned: new Map(db.all<{ signature: string; mapping: string }>('SELECT signature, mapping FROM bankCsvMappings').map((m) => [m.signature, JSON.parse(m.mapping) as CsvMapping])),
})

/** Stores one file completely or not at all. */
export function storeFile(db: Db, client: Client, file: Seen, options: ImportOptions = {}): ImportResult {
  try {
    return { file: file.name, ...db.tx(() => storeOne(db, client, file, options)) }
  } catch (error) {
    if (error instanceof AppError) return { file: file.name, state: 'error', error: error.message }
    throw error
  }
}

type Rest<T> = T extends { file: string } ? Omit<T, 'file'> : never

function storeOne(db: Db, client: Client, file: Seen, o: ImportOptions): Rest<ImportResult> {
  const { content } = file
  if ('error' in content) return { state: 'error', error: content.error }
  if ('report' in content) return { state: 'done', statements: [], message: takeBack(db, client.id, content.report) }
  if ('question' in content) return { state: 'mapping', ...content.question }
  if (!('statements' in content)) throw new AppError('Dieses Format lässt sich hier nicht einlesen.')
  const { statements, table } = content
  if (table) {
    db.run('INSERT INTO bankCsvMappings (signature, mapping, usedAt) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET mapping = excluded.mapping, usedAt = excluded.usedAt', [table.signature, JSON.stringify(table.mapping), new Date().toISOString()])
    return { state: 'done', statements: storeStatements(db, client, file, statements, [getBankAccount(db, client.id, table.accountId)], o) }
  }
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

const mimeOf = (name: string) => (/\.xml$/i.test(name) ? 'application/xml' : /\.csv$/i.test(name) ? 'text/csv' : 'text/plain')

export function storeStatements(db: Db, client: Client, file: Seen, statements: Statement[], targets: BankAccount[], o: ImportOptions): ImportedStatement[] {
  const before = db.one<{ createdAt: string }>('SELECT createdAt FROM bankStatements WHERE clientId = ? AND sha = ? LIMIT 1', [client.id, file.sha])
  // The bank sends files again as long as one of them could not be stored.
  if (before && (o.source === 'ebics' || o.archiveBefore)) return []
  if (before) throw new AppError(`Diese Datei ist am ${formatDate(before.createdAt.slice(0, 10))} schon eingelesen worden.`)
  let documentId: number | null = null
  const document = (s: Statement, a: BankAccount) =>
    (documentId ??= saveDocument(db, {
      clientId: client.id, name: file.name, mime: mimeOf(file.name), bytes: file.bytes, kind: 'bank', status: 'filed', folder: 'Kontoauszüge', number: s.number, date: s.to, source: o.source ?? 'upload', userId: o.userId,
      title: `Kontoauszug ${a.name}${s.number ? ` Nr. ${s.number}` : ''}${s.to ? ` vom ${formatDate(s.to)}` : ''}`,
    }))
  const known = new Map([...Map.groupBy(statements, (_, i) => targets[i]!.id)].map(([id, list]) => [id, new Known(db, id, list)]))
  const stored = statements.map((s, i) => storeStatement(db, s, targets[i]!, file.sha, known.get(targets[i]!.id)!, document, o))
  // An archive is checked once, at its end.
  if (o.archiveBefore) return stored.map(({ fresh: _, ...s }) => s)
  const news = new Set(stored.flatMap((s) => (s.fresh ? s.id : [])))
  const chain = new Map([...known.keys()].map((id) => [id, checkChain(db, id).filter((c) => c.gap)]))
  return stored.map(({ fresh, ...s }) => {
    if (!fresh) return s
    // A statement that fills a hole can show that the one behind it lacks a line.
    const gaps = chain.get(s.accountId)!.flatMap((c) => (c.id === s.id ? c.gap! : c.short && !news.has(c.id) && c.fromDate! <= s.to! && c.toDate! >= s.from! ? `Auszug ${Number(c.number) > 0 ? c.number : `vom ${formatDate(c.toDate!)}`}: ${c.gap}` : []))
    return { ...s, problems: [...s.problems, ...gaps] }
  })
}

/** Saves a statement. Lines that came with another file before are counted, not added again. */
function storeStatement(db: Db, s: Statement, a: BankAccount, sha: string, known: Known, document: (s: Statement, a: BankAccount) => number, o: ImportOptions): ImportedStatement & { fresh: boolean } {
  if (s.currency !== a.currency) throw new AppError(`Der Auszug ist in ${s.currency}, das Bankkonto ${a.name} wird in ${a.currency} geführt.`)
  const isOld = (date: string | null | undefined) => Boolean(o.archiveBefore && date && date < o.archiveBefore)
  const problems: string[] = []
  const sum = lineSum(s.lines)
  if (s.opening !== null && s.closing !== null && s.opening + sum !== s.closing) problems.push(`Anfangsbestand und Umsätze ergeben ${formatCents(s.opening + sum)}, der Auszug nennt ${formatCents(s.closing)}.`)
  for (const [currency, count] of Object.entries(s.other ?? {})) problems.push(`${count} ${count === 1 ? 'Zeile' : 'Zeilen'} in ${currency} gehören nicht auf dieses Konto und sind ausgelassen.`)
  const result = { accountId: a.id, account: a.name, number: s.number, from: s.from, to: s.to, pending: s.pending, problems }
  const row = { format: s.format, number: s.number, fromDate: s.from, toDate: s.to, opening: s.opening, closing: s.closing, lineSum: sum, lineCount: s.lines.length }
  const same = s.format === 'camt.054' ? undefined : known.same(row)
  if (same) return { ...result, id: same, added: 0, duplicates: s.lines.length, fresh: false }

  const id = db.insert('bankStatements', { clientId: a.clientId, bankAccountId: a.id, ...row, documentId: document(s, a), sha, source: o.source ?? 'upload', archived: isOld(s.to ?? s.lines.at(-1)?.date), createdAt: new Date().toISOString(), createdBy: o.userId })
  const twins = known.match({ id, ...row }, s.lines)
  known.addStatement({ id, ...row })
  let added = 0
  for (const [i, line] of s.lines.entries()) {
    const twin = twins[i]!
    if (twin !== null) {
      db.run('INSERT INTO bankRepeats (transactionId, statementId) VALUES (?, ?)', [twin, id])
      known.repeat(twin, id)
      // A notification brings the single payments of a sum that is already here.
      if (line.parts.length) db.run("UPDATE bankTransactions SET parts = ? WHERE id = ? AND parts = '[]'", [JSON.stringify(line.parts), twin])
      continue
    }
    const hash = known.hashes.get(line)!
    const { id: stored } = db.run(insertLine, [a.clientId, a.id, id, hash, isOld(line.date), JSON.stringify(line.parts), ...lineColumns.map((c) => line[c])])
    known.addLine({ ...line, id: stored, hash }, [id])
    if (line.returned && !isOld(line.date)) noteReturn(db, stored)
    added++
  }
  if (!o.archiveBefore && s.opening !== null && s.from) startAt(db, a.id, s.from, s.opening)
  return { ...result, id, added, duplicates: s.lines.length - added, fresh: true }
}
const lineColumns = ['date', 'valueDate', 'amount', 'name', 'iban', 'bic', 'text', 'type', 'code', 'endToEndId', 'mandateRef', 'creditorId', 'bankRef', 'batchId', 'fee', 'returned', 'reason', 'fxCurrency', 'fxAmount'] as const satisfies (keyof StatementLine)[]
/** A year has tens of thousands of lines: one prepared statement for all of them. */
const insertLine = `INSERT INTO bankTransactions (clientId, bankAccountId, statementId, hash, archived, parts, ${lineColumns.join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ${lineColumns.map(() => '?').join(', ')})`

export interface StatementRow extends Head {
  documentId: number | null
  source: string
  archived: number
  createdAt: string
  /** What does not fit to the statement before. */
  gap: string | null
  /** The balances go on, but the account has fewer lines than the statements. */
  short: boolean
}
type ChainRow = Omit<StatementRow, 'gap' | 'short'> & { count: number; sum: number }

/** Every statement must start where the one before ended, the numbers must follow each other, and the stored lines must lead from one balance to the next. */
export function checkChain(db: Db, accountId: number): StatementRow[] {
  const rows = db.all<ChainRow>(
    `SELECT id, format, number, fromDate, toDate, opening, closing, lineSum, lineCount, documentId, source, archived, createdAt, own.count, own.sum
     FROM bankStatements s, (SELECT s2.id AS ownId, COUNT(t.id) AS count, COALESCE(SUM(t.amount), 0) AS sum FROM bankStatements s2 LEFT JOIN bankTransactions t ON t.statementId = s2.id WHERE s2.bankAccountId = $id GROUP BY s2.id) own
     WHERE s.bankAccountId = $id AND own.ownId = s.id ORDER BY toDate, fromDate, id`,
    { id: accountId },
  )
  const repeats = Map.groupBy(db.all<{ statementId: number; id: number; amount: number; owner: number }>('SELECT r.statementId, t.id, t.amount, t.statementId AS owner FROM bankStatements s JOIN bankRepeats r ON r.statementId = s.id JOIN bankTransactions t ON t.id = r.transactionId WHERE s.bankAccountId = ?', [accountId]), (r) => r.statementId)
  let last: ChainRow | null = null
  /** Statements without a hole between them, and what is stored of them. */
  const start = () => ({ ids: new Set<number>(), lines: new Set<number>(), ahead: new Map<number, { count: number; sum: number }>() })
  let run = start()
  return inOrder(rows).map(({ count, sum, ...row }) => {
    let gap: string | null = null
    let short = false
    const follows = last !== null && (row.fromDate ?? '') >= (last.toDate ?? '')
    if (row.opening !== null && row.closing !== null && row.opening + row.lineSum !== row.closing) gap = `Umsätze und Endbestand gehen um ${formatCents(row.closing - row.opening - row.lineSum)} nicht auf.`
    else if (last !== null && follows) {
      const [a, b] = [Number(last.number), Number(row.number)]
      const missing = a > 0 && b > a + 1 && row.toDate?.slice(0, 4) === last.toDate?.slice(0, 4) ? (b - a === 2 ? `Auszug ${a + 1} fehlt.` : `Auszüge ${a + 1} bis ${b - 1} fehlen.`) : ''
      const jump = row.opening === null ? 0 : row.opening - last.closing!
      if (missing || jump) gap = [missing || 'Dazwischen fehlt ein Auszug.', jump ? `Der Bestand springt um ${formatCents(jump)}.` : ''].filter(Boolean).join(' ')
    }
    if (row.opening !== null && row.closing !== null) {
      if (!follows || row.opening !== last!.closing) run = start()
      const counted = run.ahead.get(row.id)
      let [found, amount] = [count - (counted?.count ?? 0), sum - (counted?.sum ?? 0)]
      for (const l of repeats.get(row.id) ?? []) {
        if (run.ids.has(l.owner) || run.lines.has(l.id)) continue
        const ahead = run.ahead.get(l.owner)
        run.lines.add(l.id)
        run.ahead.set(l.owner, { count: (ahead?.count ?? 0) + 1, sum: (ahead?.sum ?? 0) + l.amount })
        found++
        amount += l.amount
      }
      run.ids.add(row.id)
      const [missing, off] = [row.lineCount - found, amount - row.lineSum]
      if (missing > 0 && off !== 0 && !gap) {
        short = true
        gap = `Anfangsbestand und gespeicherte Umsätze ergeben ${formatCents(row.closing + off)}, der Auszug nennt ${formatCents(row.closing)}. Dem Konto ${missing === 1 ? 'fehlt ein Umsatz' : `fehlen ${missing} Umsätze`}. Bitte diesen Auszug löschen und noch einmal einlesen.`
      }
    }
    if (row.closing !== null) last = { ...row, count, sum }
    return { ...row, gap, short }
  })
}
/** Several statements of one day follow each other by their balances, whatever came in first. */
function inOrder(rows: ChainRow[]): ChainRow[] {
  const result: ChainRow[] = []
  let closing: number | null = null
  for (const day of Map.groupBy(rows, (r) => `${r.toDate}|${r.fromDate}`).values()) {
    const rest = [...day]
    const many = rest.length > 50
    while (rest.length) {
      const next = many || rest.length === 1 ? 0 : [rest.findIndex((r) => r.opening !== null && r.opening === closing), rest.findIndex((r) => r.opening !== null && !rest.some((o) => o !== r && o.closing === r.opening)), 0].find((n) => n >= 0)!
      const [row] = rest.splice(next, 1)
      closing = row!.closing ?? closing
      result.push(row!)
    }
  }
  return result
}
