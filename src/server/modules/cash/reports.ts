import { z } from 'zod'
import { type CaseType, accountFor, caseKey, caseTypes, cashOf, type Payment, type PaymentType, paymentTypes, reportDifference, reportSplits, type SalesCase, salesCase } from '../../../core/cash/report.ts'
import { missingNumbers, ownerProblem, type TillClosing, type TillExport } from '../../../core/cash/export.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client, corporations, zCents, zDate } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { settingsOf } from '../invoicing/settings.ts'
import { getChart } from '../ledger/chart.ts'
import { type Book, cardAccountOf } from './books.ts'
import { checkSplits, insertEntry, requireCash, requireOpenDay } from './entries.ts'

export interface ReportRow {
  id: number
  register: string
  number: string
  date: string
  source: 'typed' | TillExport['format']
  cases: SalesCase[]
  payments: Payment[]
  total: number
  documentId: number | null
  entryId: number
  cancelled: number
}
type Stored = Omit<ReportRow, 'cases' | 'payments'> & { cases: string; payments: string }
export const reportsOf = (db: Db, book: Book, from: string, to: string): ReportRow[] =>
  readRows('Kassenbericht', db.all<Stored>('SELECT * FROM cashReports WHERE bookId = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC', [book.id, from, to]), (r) => ({ ...r, cases: json(r.cases, []), payments: json(r.payments, []) }))

/** Gaps in the numbers of each till since the book began. */
export function gapsOf(db: Db, book: Book): { register: string; missing: string[] }[] {
  const rows = db.all<{ register: string; number: string }>('SELECT register, number FROM cashReports WHERE bookId = ? AND cancelled = 0', [book.id])
  return [...Map.groupBy(rows, (r) => r.register)].map(([register, list]) => ({ register, missing: missingNumbers(list.map((r) => r.number)) })).filter((g) => g.missing.length)
}

const caseNames = Object.keys(caseTypes) as [CaseType]
export const zAssigned = z.object({ account: z.string().max(9).nullable(), taxKey: z.string().max(4).nullable() })
export type Assigned = z.output<typeof zAssigned>
export const zReport = z.object({
  register: z.string().trim().max(50).default(''), number: z.string().trim().min(1, 'Die Nummer des Z-Berichts fehlt.').max(50), date: zDate,
  cases: z.array(z.object({ type: z.enum(caseNames), rate: z.number().min(0).max(30), gross: zCents })).min(1), payments: z.array(z.object({ type: z.enum(Object.keys(paymentTypes) as [PaymentType]), name: z.string().trim().max(60), amount: zCents })),
})

const proposal = (db: Db, client: Client, book: Book) => {
  const small = settingsOf(client).smallBusiness
  return (c: SalesCase): Assigned => {
    const known = book.mapping[caseKey(c)]
    if (known) return known
    // A corporation has no private accounts: whoever took the money has to be found first.
    if (corporations.includes(client.legalForm) && (c.type === 'Privateinlage' || c.type === 'Privatentnahme')) return { account: null, taxKey: null }
    const nr = accountFor(c, client.chart, small)
    return { account: nr && getChart(db, client).std(nr), taxKey: null }
  }
}

interface NewReport {
  register: string
  number: string
  date: string
  cases: SalesCase[]
  payments: Payment[]
}
function record(db: Db, client: Client, book: Book, r: NewReport, source: ReportRow['source'], of: (c: SalesCase) => Assigned, documentId: number | null, userId: number | null): number {
  requireOpenDay(db, book, r.date)
  if (db.value('SELECT id FROM cashReports WHERE bookId = ? AND register = ? AND number = ? AND cancelled = 0', [book.id, r.register, r.number])) throw new AppError(`Der Z-Bericht ${r.number} ist schon erfasst.`, 'number')
  const opening = r.cases.filter((c) => c.type === 'Anfangsbestand').reduce((n, c) => n + c.gross, 0)
  const amount = cashOf(r.payments) - opening
  const cards = r.payments.some((p) => p.type !== 'Bar' && p.amount !== 0) ? cardAccountOf(db, client, book) : ''
  const text = `Z-Bericht ${r.number}${r.register ? `, ${r.register}` : ''}`
  const base = { date: r.date, amount, text, receipt: `Z${r.number}`.slice(0, 36), splits: reportSplits(r.cases, r.payments, { of, cards }), costCenter: null, documentId }
  const entryId = insertEntry(db, book, { ...base, kind: 'report', splits: checkSplits(db, client, book, base) }, userId)
  db.insert('cashReports', {
    clientId: client.id, bookId: book.id, register: r.register, number: r.number, date: r.date, source, cases: JSON.stringify(r.cases), payments: JSON.stringify(r.payments), total: r.cases.reduce((n, c) => n + (c.type === 'Anfangsbestand' ? 0 : c.gross), 0),
    documentId, entryId, createdAt: new Date().toISOString(), createdBy: userId,
  })
  return entryId
}

/** Z report typed from the paper strip. */
export function saveReport(db: Db, client: Client, book: Book, input: z.output<typeof zReport>, documentId: number | null, userId: number | null): number {
  const cases = input.cases.filter((c) => c.gross !== 0).map((c) => salesCase(c.type, c.gross, c.rate))
  const payments = input.payments.filter((p) => p.amount !== 0)
  if (!cases.length) throw new AppError('Bitte mindestens einen Umsatz eintragen.', 'cases')
  const difference = reportDifference(cases, payments)
  if (difference) throw new AppError(`Umsätze und Zahlungen gehen nicht auf: Bei den Zahlungen ${difference < 0 ? 'fehlen' : 'sind'} ${formatEuro(Math.abs(difference))}${difference < 0 ? '' : ' zu viel'}.`, 'payments')
  return db.tx(() => {
    const id = record(db, client, book, { ...input, cases, payments }, 'typed', proposal(db, client, book), documentId, userId)
    requireCash(db, book)
    return id
  })
}

/** Which closings are new to the cash book and where their amounts would go. Without a book nothing is posted. */
export function previewImport(db: Db, client: Client, book: Book | null, closings: TillClosing[]) {
  const of = book && proposal(db, client, book)
  const known = new Set(!book ? [] : db.all<{ key: string }>("SELECT register || char(10) || number AS key FROM cashReports WHERE bookId = ? AND cancelled = 0", [book.id]).map((r) => r.key))
  const cases = new Map<string, { key: string; type: CaseType; name: string | null; rate: number; amount: number; account: string | null; taxKey: string | null; ask: boolean }>()
  for (const c of of ? closings.flatMap((x) => x.cases) : []) {
    if (caseTypes[c.type].to === 'nothing' || c.gross === 0) continue
    const key = caseKey(c)
    const row = cases.get(key) ?? { key, type: c.type, name: c.name, rate: c.rate, amount: 0, ...of!(c), ask: 'ask' in caseTypes[c.type] || c.key === 7 }
    cases.set(key, { ...row, amount: row.amount + c.gross })
  }
  return {
    cases: [...cases.values()],
    closings: closings.map((c) => ({ register: c.register, number: c.number, date: c.date, total: c.total, cash: c.cash, cards: c.payments.filter((p) => p.type !== 'Bar').reduce((n, p) => n + p.amount, 0), known: known.has(`${c.register}\n${c.number}`), problems: [...c.problems, ownerProblem(c, client)].filter((p) => p !== null) })),
  }
}

/** Books the closings that are not in the cash book yet. Call inside a transaction, after the file was saved. */
export function importClosings(db: Db, client: Client, book: Book, exports: TillExport[], mapping: Record<string, Assigned>, documentId: number, userId: number | null): { imported: number; skipped: number } {
  db.update('cashBooks', book.id, { mapping: JSON.stringify({ ...book.mapping, ...mapping }), kind: 'till' })
  const mapped = { ...book, mapping: { ...book.mapping, ...mapping } }
  const closings = exports.flatMap((e) => e.closings.map((closing) => ({ closing, format: e.format })))
  let imported = 0
  for (const { closing: c, format } of closings) {
    if (db.value('SELECT id FROM cashReports WHERE bookId = ? AND register = ? AND number = ? AND cancelled = 0', [book.id, c.register, c.number])) continue
    record(db, client, mapped, c, format, proposal(db, client, mapped), documentId, userId)
    imported++
  }
  if (!imported) throw new AppError(`Der Abschluss ${closings[0]!.closing.number} und alle anderen in dieser Datei sind schon erfasst.`)
  requireCash(db, book)
  return { imported, skipped: closings.length - imported }
}
