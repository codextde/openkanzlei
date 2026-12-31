import { addMonths, endOfMonth, formatMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { bwaRow } from '../../../core/reports/bwa.ts'
import { explainBwa } from '../../../core/reports/explain.ts'
import { type State } from '../../../core/tax/est.ts'
import { type Period, vatReturn } from '../../../core/tax/deadlines.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client, User } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { bankBalance } from '../bank/service.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type FilingStatus, filings } from '../elster/service.ts'
import { openItems } from '../opos/service.ts'
import { monthsOf, previousYear } from './data.ts'
import { bwa } from './service.ts'

export type VatState = 'none' | 'missing' | 'prepared' | 'sent' | 'failed'
export interface ClientStatus {
  id: number
  number: number
  name: string
  profitMethod: Client['profitMethod']
  /** Last month with bookings, and the last one where everything is locked. */
  booked: string | null
  locked: string | null
  /** The month before last month's bookkeeping is still to come. */
  behind: boolean
  documents: number
  /** Findings of the last check that nobody has settled. */
  warnings: number
  vat: { state: VatState; period: string | null; label: string; due: string | null; overdue: boolean }
}

const lastMonthOf = (day: string) => addMonths(`${day.slice(0, 7)}-01`, -1).slice(0, 7)

/** The VAT return that is due next or was due last: the last period that has ended. */
export function vatStatus(db: Db, client: Client, day = today()): ClientStatus['vat'] {
  if (client.vatMethod === 'none' || client.vatPeriod === 'none' || client.vatPeriod === 'year') return { state: 'none', period: null, label: '', due: null, overdue: false }
  const last = lastMonthOf(day)
  const [y, m] = [Number(last.slice(0, 4)), Number(last.slice(5))]
  const quarter = Math.floor(m / 3)
  const period: Period = client.vatPeriod === 'month' ? { year: y, rhythm: 'month', number: m } : quarter > 0 ? { year: y, rhythm: 'quarter', number: quarter } : { year: y - 1, rhythm: 'quarter', number: 4 }
  const key = period.rhythm === 'month' ? last : `${period.year}-Q${period.number}`
  const due = vatReturn(period, client.state as State, Boolean(client.vatExtension)).due
  const status = filings(db, client.id, { type: 'UStVA', period: key }).at(0)?.status
  const states: Record<FilingStatus, VatState> = { draft: 'prepared', checked: 'prepared', approved: 'prepared', sent: 'sent', accepted: 'sent', manual: 'sent', failed: 'failed' }
  const state = status ? states[status] : 'missing'
  return { state, period: key, label: period.rhythm === 'month' ? formatMonth(last) : `${period.number}. Quartal ${period.year}`, due, overdue: state !== 'sent' && due < day }
}

/** Where every client stands: bookkeeping, locked months, documents, VAT return. */
export function clientStatuses(db: Db, user: User, day = today()): ClientStatus[] {
  const ids = visibleClients(db, user, 'rewe:read')
  const byClient = <T extends { clientId: number }>(rows: T[]) => new Map(rows.map((r) => [r.clientId, r]))
  const booked = byClient(db.all<{ clientId: number; month: string }>("SELECT clientId, MAX(substr(date, 1, 7)) AS month FROM entries WHERE phase = 'run' GROUP BY clientId"))
  const batches = byClient(db.all<{ clientId: number; locked: string | null; firstOpen: string | null }>(
    `SELECT b.clientId, MAX(CASE WHEN b.status = 'committed' THEN substr(b.start, 1, 7) END) AS locked,
       MIN(CASE WHEN b.status = 'open' AND EXISTS (SELECT 1 FROM entries e WHERE e.batchId = b.id AND e.phase = 'run') THEN substr(b.start, 1, 7) END) AS firstOpen FROM batches b GROUP BY b.clientId`))
  const documents = byClient(db.all<{ clientId: number; count: number }>("SELECT clientId, COUNT(*) AS count FROM documents WHERE clientId IS NOT NULL AND deletedAt IS NULL AND status IN ('new','checked','approval','approved') AND kind IN ('invoice_in','invoice_out','receipt','cash','bank') GROUP BY clientId"))
  const warnings = byClient(readRows('Prüfung der Kennzahlen', db.all<{ clientId: number; month: string; findings: string }>('SELECT clientId, month, findings FROM reportChecks r WHERE doneAt IS NULL AND month = (SELECT MAX(month) FROM reportChecks WHERE clientId = r.clientId)').filter((r) => ids.includes(r.clientId)), (r) => ({ clientId: r.clientId, count: (JSON.parse(r.findings) as unknown[]).length })))
  const expected = lastMonthOf(day)
  return db.all<Client>('SELECT * FROM clients WHERE archived = 0 ORDER BY number').filter((c) => ids.includes(c.id)).map((c) => {
    const last = booked.get(c.id)?.month ?? null
    const { locked = null, firstOpen = null } = batches.get(c.id) ?? {}
    const before = firstOpen && lastMonthOf(`${firstOpen}-01`)
    return {
      id: c.id, number: c.number, name: c.name, profitMethod: c.profitMethod, booked: last,
      locked: locked && before && before < locked ? before : locked,
      behind: c.legalForm !== 'privat' && (last === null || last < expected),
      documents: documents.get(c.id)?.count ?? 0,
      warnings: warnings.get(c.id)?.count ?? 0,
      vat: c.legalForm === 'privat' ? { state: 'none', period: null, label: '', due: null, overdue: false } : vatStatus(db, c, day),
    }
  })
}

export interface Figure {
  value: number
  previous: number | null
}
export interface ClientOverview {
  month: string
  /** Day of the bank balance and the open items: the end of the period in view, today at the latest. */
  day: string
  title: string
  turnover: Figure
  result: Figure
  yearTurnover: Figure
  yearResult: Figure
  /** From the statements, which can be of different days; null without an account. */
  bank: { value: number; from: string; to: string } | null
  receivables: { open: number; overdue: number }
  payables: { open: number; overdue: number }
  chart: { months: string[]; turnover: (number | null)[]; result: (number | null)[]; turnoverBefore: number[]; resultBefore: number[] }
}

/** The figures of a month for the first page of a client. */
export function clientOverview(db: Db, client: Client, fy: FiscalYear, month?: string): ClientOverview {
  const b = bwa(db, client.id, fy, { month })
  const [turnover, result] = [bwaRow(b, 'umsatz'), bwaRow(b, 'vorl_ergebnis')]
  const before = previousYear(db, fy)
  const hasBefore = before !== null && turnover.previousMonths.some((v) => v !== 0)
  const end = month ? endOfMonth(`${month}-01`) : fy.end
  const now = today()
  const day = end < now || fy.start > now ? end : now
  const bank = bankBalance(db, client, day)
  const days = bank.accounts.map((a) => a.date).sort()
  const months = monthsOf(fy)
  const index = months.indexOf(b.month)
  const open = (kind: 'customer' | 'supplier') => {
    const items = openItems(db, client.id, { kind, asOf: day })
    return { open: sum(items.map((i) => i.open)), overdue: sum(items.filter((i) => i.open > 0 && i.dueDate < day).map((i) => i.open)) }
  }
  const figure = (value: number, previous: number): Figure => ({ value, previous: hasBefore ? previous : null })
  return {
    month: b.month, day, title: explainBwa(b).title,
    turnover: figure(turnover.month, turnover.previousMonth), result: figure(result.month, result.previousMonth),
    yearTurnover: figure(turnover.cumulated, turnover.previousCumulated), yearResult: figure(result.cumulated, result.previousCumulated),
    bank: days.length > 0 ? { value: bank.balance, from: days[0]!, to: days.at(-1)! } : null,
    receivables: open('customer'), payables: open('supplier'),
    chart: { months, turnover: turnover.months.map((v, i) => (i <= index ? v : null)), result: result.months.map((v, i) => (i <= index ? v : null)), turnoverBefore: turnover.previousMonths, resultBefore: result.previousMonths },
  }
}

export interface FirmFigures {
  id: number
  number: number
  name: string
  hasYear: boolean
  turnover: number
  result: number
  yearTurnover: number
  yearResult: number
  previousTurnover: number
  previousResult: number
  /** Last package filed for this month. */
  run: { id: number; documentId: number; sentAt: string | null; publishedAt: string | null } | null
}
