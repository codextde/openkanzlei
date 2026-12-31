import type { z } from 'zod'
import type { Book, EntryInput } from '../../../../core/ledger/types.ts'
import type { Cents } from '../../../../core/money.ts'
import { writeAudit } from '../../../access.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client, withOlderDays } from '../../../module.ts'
import { readRow } from '../../../rows.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { type Chart, getChart } from '../../ledger/chart.ts'
import { balances, deleteEntry, post } from '../../ledger/service.ts'
import { balancesAt } from '../../reports/data.ts'
import { logClosing } from '../store.ts'

/** An entry a helper proposes: debit account to credit account; a negative amount turns it round. */
export interface Draft {
  /** Stable within the helper, so that a second run changes the same entry. */
  key: string
  debit: string
  credit: string
  amount: Cents
  text: string
  book?: Exclude<Book, 'calc'>
  /** Let the automatic account work out its VAT; the amount is then gross. */
  vat?: boolean
  /** Last day of the year when missing. */
  date?: string
}
/** A line of the calculation. */
export interface Step {
  label: string
  amount?: Cents
  text?: string
  strong?: boolean
  law?: string
}
export interface Plan {
  steps: Step[]
  drafts: Draft[]
  notes: string[]
  /** What a person has to enter before everything can be calculated. */
  missing?: string
}
export interface HelperScope {
  db: Db
  client: Client
  fy: FiscalYear
  chart: Chart
  /** Closing balances of last year while the opening of this year is not booked, as the reports show them; empty after that. */
  carried: (book: 'hgb' | 'tax') => Map<string, Cents>
}
export interface Helper<I = unknown> {
  title: string
  /** A function where it depends on the legal form. */
  law: string | ((client: Client) => string)
  applies: (client: Client) => boolean
  input: z.ZodType<I, any>
  plan: (s: HelperScope, input: I) => Plan
}

export function scopeOf(db: Db, client: Client, fy: FiscalYear): HelperScope {
  const known: Partial<Record<'hgb' | 'tax', Map<string, Cents>>> = {}
  const read = (book: 'hgb' | 'tax') => {
    const { opening, state } = balancesAt(db, client, fy, fy.end, book)
    return state === 'carried' ? opening : new Map<string, Cents>()
  }
  return { db, client, fy, chart: getChart(db, client), carried: (book) => (known[book] ??= read(book)) }
}
const originOf = (helper: string, key: string) => `closing:${helper}:${key}`

interface Booked {
  key: string
  ids: number[]
  /** Entries that can still be changed. */
  open: number[]
  debit: string
  credit: string
  book: Book
  /** The automatic account worked out VAT. */
  vat: boolean
  /** On the debit account, reversals taken off. */
  amount: Cents
}

/** Entries a helper made in a year, one line per key and pair of accounts. */
export function bookedDrafts(db: Db, fy: FiscalYear, helper: string): Booked[] {
  const rows = db.all<{ id: number; origin: string; account: string; contra: string; side: 'S' | 'H'; book: Book; taxKey: string | null; journalNo: number | null; posted: Cents }>(
    `SELECT e.id, COALESCE(e.origin, o.origin) AS origin, e.account, e.contra, e.side, e.book, e.taxKey, e.journalNo, SUM(p.debit - p.credit) AS posted
     FROM entries e LEFT JOIN entries o ON o.id = e.reversalOf JOIN postings p ON p.entryId = e.id AND p.account = e.account
     WHERE e.fiscalYearId = $year AND e.id IN (
       SELECT id FROM entries WHERE clientId = $clientId AND origin >= $from AND origin < $to
       UNION SELECT r.id FROM entries o JOIN entries r ON r.reversalOf = o.id WHERE o.clientId = $clientId AND o.origin >= $from AND o.origin < $to)
     GROUP BY e.id ORDER BY e.id`,
    { clientId: fy.clientId, year: fy.id, from: `closing:${helper}:`, to: `closing:${helper};` },
  )
  const result = new Map<string, Booked>()
  for (const r of rows) {
    const key = r.origin.slice(`closing:${helper}:`.length)
    // Entries are written with the debit account first; a turned entry has a negative amount there.
    const id = `${key}|${r.account}|${r.contra}|${r.book}`
    const line = result.get(id) ?? { key, ids: [], open: [], debit: r.account, credit: r.contra, book: r.book, vat: r.taxKey !== '40', amount: 0 }
    line.ids.push(r.id)
    if (r.journalNo === null) line.open.push(r.id)
    line.amount += r.posted
    result.set(id, line)
  }
  return [...result.values()]
}

export interface DraftState extends Draft {
  debitName: string
  creditName: string
  booked: Cents
  state: 'open' | 'booked' | 'changed'
}
export interface HelperState {
  steps: Step[]
  notes: string[]
  drafts: DraftState[]
  /** Booked earlier, no longer part of the calculation: taken out with the next run. */
  obsolete: { debit: string; credit: string; amount: Cents }[]
  missing?: string
  state: 'none' | 'open' | 'booked' | 'changed'
}

const same = (b: Booked, d: Draft) => b.key === d.key && b.debit === d.debit && b.credit === d.credit && b.book === (d.book ?? 'all')

export function helperState(s: HelperScope, helper: string, plan: Plan): HelperState {
  const booked = bookedDrafts(s.db, s.fy, helper)
  const name = (nr: string) => s.chart.get(nr)?.name ?? nr
  const wanted = plan.drafts.filter((d) => d.amount !== 0)
  const drafts = wanted.map((d): DraftState => {
    const amount = booked.find((b) => same(b, d))?.amount ?? 0
    return { ...d, debitName: name(d.debit), creditName: name(d.credit), booked: amount, state: amount === d.amount ? 'booked' : amount === 0 ? 'open' : 'changed' }
  })
  const obsolete = booked.filter((b) => b.amount !== 0 && !wanted.some((d) => same(b, d))).map(({ debit, credit, amount }) => ({ debit, credit, amount }))
  const done = drafts.filter((d) => d.state === 'booked').length
  const state = plan.missing && done === drafts.length && obsolete.length === 0 ? 'open' : drafts.length === 0 && obsolete.length === 0 ? 'none' : done === drafts.length && obsolete.length === 0 ? 'booked' : done === 0 && drafts.every((d) => d.state === 'open') && obsolete.length === 0 ? 'open' : 'changed'
  return { steps: plan.steps, notes: plan.notes, missing: plan.missing, drafts, obsolete, state }
}

export function requireOpenYear(fy: FiscalYear): void {
  if (fy.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.`)
}

/** Brings the entries of a helper in line with its plan: open ones are replaced, locked ones corrected with the difference. Returns the number of changes. */
export function bookDrafts(s: HelperScope, helper: string, plan: Plan, userId: number | null): number {
  requireOpenYear(s.fy)
  return s.db.tx(() => {
    const wanted = plan.drafts.filter((d) => d.amount !== 0)
    const fresh: EntryInput[] = []
    let changes = 0
    const add = (d: Pick<Draft, 'key' | 'debit' | 'credit' | 'text' | 'vat' | 'date'>, book: Book, amount: Cents) => {
      if (amount) fresh.push({ date: d.date ?? s.fy.end, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: d.debit, contra: d.credit, taxKey: d.vat ? null : '40', book, phase: 'close', origin: originOf(helper, d.key), text: d.text.slice(0, 60) })
    }
    for (const b of bookedDrafts(s.db, s.fy, helper)) {
      if (wanted.find((d) => same(b, d))?.amount === b.amount) continue
      for (const id of b.open) (deleteEntry(s.db, s.client.id, id, userId), changes++)
    }
    const left = bookedDrafts(s.db, s.fy, helper)
    for (const b of left) if (!wanted.some((d) => same(b, d))) add({ ...b, text: 'Korrektur Abschlussbuchung' }, b.book, -b.amount)
    for (const d of wanted) add(d, d.book ?? 'all', d.amount - (left.find((b) => same(b, d))?.amount ?? 0))
    post(s.db, s.client.id, fresh, { userId, origin: 'closing', batchName: `Abschlussbuchungen ${s.fy.name}` })
    changes += fresh.length
    if (changes) {
      writeAudit(s.db, userId, s.client.id, 'book', 'closing', s.fy.id, { helper, changes })
      logClosing(s.db, s.fy, userId, `helper:${helper}`)
    }
    return changes
  })
}
export function workInput<I>(db: Db, fy: FiscalYear, helper: string, schema: z.ZodType<I, any>): I {
  const row = db.one<{ input: string }>('SELECT input FROM closingWork WHERE fiscalYearId = ? AND helper = ?', [fy.id, helper])
  const stored = row ? readRow(`Eingaben einer Abschlusshilfe, ${fy.name}`, row, (r) => json<unknown>(r.input, {})) : {}
  const parsed = withOlderDays(() => schema.safeParse(stored))
  return parsed.success ? parsed.data : schema.parse({})
}
export function saveWorkInput(db: Db, fy: FiscalYear, helper: string, input: unknown, userId: number | null): void {
  requireOpenYear(fy)
  db.run(
    'INSERT INTO closingWork (clientId, fiscalYearId, helper, input, updatedAt, updatedBy) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (fiscalYearId, helper) DO UPDATE SET input = excluded.input, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy',
    [fy.clientId, fy.id, helper, JSON.stringify(input), new Date().toISOString(), userId],
  )
}

/** Opening and closing balance of every account, debit minus credit. */
export function yearBalances(s: HelperScope, book: 'hgb' | 'tax' = 'hgb'): Map<string, { opening: Cents; balance: Cents }> {
  const result = new Map([...balances(s.db, s.client.id, s.fy, { book })].map(([nr, { opening, balance }]) => [nr, { opening, balance }]))
  for (const [nr, amount] of s.carried(book)) {
    const own = result.get(nr)
    result.set(nr, { opening: (own?.opening ?? 0) + amount, balance: (own?.balance ?? 0) + amount })
  }
  return result
}

/** Balance of an account without what a helper itself booked on it, debit minus credit. */
export function balanceWithout(s: HelperScope, helper: string, nr: string, book: 'hgb' | 'tax' = 'hgb'): Cents {
  return (s.carried(book).get(nr) ?? 0) + s.db.value<number>(
    `SELECT COALESCE(SUM(p.debit - p.credit), 0) FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN entries o ON o.id = e.reversalOf
     WHERE p.clientId = $clientId AND p.fiscalYearId = $year AND p.account = $nr AND p.book IN ('all', $book) AND COALESCE(e.origin, o.origin, '') NOT LIKE $prefix`,
    { clientId: s.client.id, year: s.fy.id, nr, book, prefix: `closing:${helper}:%` },
  )!
}
