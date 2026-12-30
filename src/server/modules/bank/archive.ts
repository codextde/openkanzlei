import { createHash } from 'node:crypto'
import { z } from 'zod'
import { nameAccount, nameDate } from '../../../core/bank/archive.ts'
import { decodeText } from '../../../core/bank/csv.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { type Statement, StatementError } from '../../../core/bank/statement.ts'
import { addDays, formatDate } from '../../../core/dates.ts'
import { zipBudget } from '../../../core/zip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type RouteCtx, zDate } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { type BankAccount, bankAccounts, freeLedgerAccounts, saveBankAccount, startAt } from './accounts.ts'
import { type Input, parseStatements, storeStatements, unpacked } from './importer.ts'

const zPlan = z.object({
  /** From this day on lines are offered for booking, older ones are only kept. */
  from: zDate,
  create: z.array(z.object({ iban: z.string().max(42), currency: z.string().regex(/^[A-Z]{3}$/), name: z.string().trim().min(2).max(60), account: z.string().regex(/^\d{4,9}$/), kind: z.enum(['giro', 'savings', 'loan', 'card', 'wallet']) })).max(200),
})
export type ArchivePlan = z.output<typeof zPlan>

export interface ArchiveOverview {
  accounts: { iban: string; currency: string; bankName: string | null; knownId: number | null; name: string | null; statements: number; lines: number; from: string | null; to: string | null; suggestion: string | null }[]
  /** Statements on paper, as PDF. */
  documents: number
  problems: { file: string; error: string }[]
}
export interface ArchiveResult {
  accounts: { id: number; name: string; statements: number; lines: number; archived: number }[]
  documents: number
  /** Statements of accounts nobody wanted. */
  skipped: number
  problems: ArchiveOverview['problems']
}

type Content = { statements: Statement[] } | { pdf: true }
function contentOf(file: Input): Content {
  if (/\.pdf$/i.test(file.name)) return { pdf: true }
  if (!/\.(xml|sta|mta|mt940|940|txt|csv|c5[234])$|^[^.]+$/i.test(file.name)) throw new AppError('Dieses Format lässt sich hier nicht einlesen.')
  const statements = parseStatements(decodeText(file.bytes))
  if (!statements) throw new AppError('Tabellen bitte einzeln einlesen, weil ihre Spalten zugeordnet werden.')
  if (statements.some((s) => !s.iban)) throw new AppError('Das Konto hat keine IBAN. Bitte einzeln einlesen und das Konto dabei wählen.')
  return { statements }
}

/** Goes through all files, one after the other, and lets other requests in between. */
async function each(files: Input[], run: (file: Input, content: Content) => void): Promise<ArchiveOverview['problems']> {
  const problems: ArchiveOverview['problems'] = []
  const budget = zipBudget(500, 10_000)
  for (const upload of files) {
    for (const file of unpacked(upload, budget)) {
      try {
        run(file, contentOf(file))
      } catch (error) {
        if (!(error instanceof StatementError || error instanceof AppError)) throw error
        problems.push({ file: file.name, error: error.message })
      }
      await Bun.sleep(0)
    }
  }
  return problems.sort((a, b) => a.file.localeCompare(b.file))
}
const isFor = (s: Statement) => (a: Pick<BankAccount, 'iban' | 'currency'>) => a.iban === s.iban && a.currency === s.currency

export async function readArchive(db: Db, client: Client, files: Input[]): Promise<ArchiveOverview> {
  const known = bankAccounts(db, client.id)
  const accounts = new Map<string, ArchiveOverview['accounts'][number]>()
  let documents = 0
  const problems = await each(files, (_, content) => {
    if ('pdf' in content) return void documents++
    for (const s of content.statements) {
      const key = `${s.iban}${s.currency}`
      const account = known.find(isFor(s))
      const row = accounts.get(key) ?? { iban: s.iban!, currency: s.currency, bankName: bankOf(s.iban)?.name ?? null, knownId: account?.id ?? null, name: account?.name ?? null, statements: 0, lines: 0, from: null, to: null, suggestion: null }
      row.statements++
      row.lines += s.lines.length
      if (s.from && (!row.from || s.from < row.from)) row.from = s.from
      if (s.to && (!row.to || s.to > row.to)) row.to = s.to
      accounts.set(key, row)
    }
  })
  const free = freeLedgerAccounts(db, client).map((a) => a.nr)
  const list = [...accounts.values()].sort((a, b) => b.lines - a.lines || b.statements - a.statements || (b.to ?? '').localeCompare(a.to ?? ''))
  for (const row of list) if (!row.knownId) row.suggestion = free.shift() ?? null
  return { accounts: list, documents, problems }
}

export async function importArchive(db: Db, client: Client, files: Input[], plan: ArchivePlan, userId: number): Promise<ArchiveResult> {
  db.tx(() => {
    for (const { currency, ...a } of plan.create) saveBankAccount(db, client, { ...a, currency })
  })
  const accounts = bankAccounts(db, client.id)
  const done = new Map<number, ArchiveResult['accounts'][number]>()
  let documents = 0
  let skipped = 0
  const problems = await each(files, (file, content) => {
    if ('pdf' in content) {
      if (filePdf(db, client, file, accounts, userId)) documents++
      return
    }
    const wanted = content.statements.filter((s) => accounts.some(isFor(s)))
    skipped += content.statements.length - wanted.length
    const targets = wanted.map((s) => accounts.find(isFor(s))!)
    for (const [i, s] of db.tx(() => storeStatements(db, client, file, wanted, targets, { userId, archiveBefore: plan.from })).entries()) {
      const row = done.get(s.accountId) ?? { id: s.accountId, name: s.account, statements: 0, lines: 0, archived: 0 }
      row.statements++
      row.lines += s.added
      row.archived += s.added ? wanted[i]!.lines.filter((l) => l.date < plan.from).length : 0
      done.set(s.accountId, row)
    }
  })
  for (const id of done.keys()) setStart(db, id, plan.from)
  return { accounts: [...done.values()].sort((a, b) => a.id - b.id), documents, skipped, problems }
}

/** Statements as PDF are kept as documents, named after their account and day where the file name says so. */
function filePdf(db: Db, client: Client, file: Input, accounts: BankAccount[], userId: number): boolean {
  const sha = createHash('sha256').update(file.bytes).digest('hex')
  if (db.value('SELECT 1 FROM documents WHERE clientId = ? AND sha = ? AND deletedAt IS NULL', [client.id, sha])) return false
  const account = nameAccount(file.name, accounts)
  const date = nameDate(file.name)
  const title = account ? `Kontoauszug ${account.name}${date ? ` vom ${formatDate(date)}` : ''}` : file.name.replace(/\.pdf$/i, '')
  saveDocument(db, { clientId: client.id, name: file.name, mime: 'application/pdf', bytes: file.bytes, kind: 'bank', status: 'filed', folder: 'Kontoauszüge', title, date, source: 'upload', userId })
  return true
}

/** The comparison of bank and books starts on the chosen day; for an account that ends before, after its last statement. */
function setStart(db: Db, accountId: number, from: string): void {
  const list = db.all<{ id: number; fromDate: string; toDate: string; opening: number | null; closing: number | null }>('SELECT id, fromDate, toDate, opening, closing FROM bankStatements WHERE bankAccountId = ? AND fromDate IS NOT NULL AND toDate IS NOT NULL ORDER BY toDate, fromDate, id', [accountId])
  const first = list.find((s) => s.toDate >= from && s.opening !== null)
  if (first) {
    const startDate = first.fromDate > from ? first.fromDate : from
    const before = db.value<number>('SELECT COALESCE(SUM(amount), 0) FROM bankTransactions WHERE statementId = ? AND date < ?', [first.id, startDate])!
    startAt(db, accountId, startDate, first.opening! + before)
    return
  }
  const last = list.findLast((s) => s.closing !== null)
  if (last && db.value('SELECT startBalance FROM bankAccounts WHERE id = ?', [accountId]) === null) startAt(db, accountId, addDays(last.toDate, 1), last.closing!)
}

export const archiveRoutes = {
  /** Without a plan it only says what is in there; with one it stores. */
  'POST /bank/:clientId/archive': async (c: RouteCtx) => {
    const client = c.requireClient(Number(c.params.clientId), 'bank:write')
    const form = await c.req.formData()
    const files = form.getAll('file').filter((f): f is File => f instanceof File)
    if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
    const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
    const text = form.get('plan')
    if (typeof text !== 'string') return Response.json(await readArchive(c.db, client, loaded))
    const plan = zPlan.safeParse(safeJson(text))
    if (!plan.success) throw new AppError('Bitte Konten und Tag noch einmal prüfen.')
    const result = await importArchive(c.db, client, loaded, plan.data, c.user.id)
    c.audit('import', 'bankArchive', null, { files: files.map((f) => f.name), accounts: result.accounts, documents: result.documents })
    return Response.json(result)
  },
}
const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
