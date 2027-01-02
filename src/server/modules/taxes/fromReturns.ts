import { addDays, addMonths, diffDays, localDay, today, year as yearOf } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { nextWorkday, wageTaxReturn } from '../../../core/tax/deadlines.ts'
import { parsePeriod } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { payrollSettings } from '../payroll/settings.ts'
import { placeOf } from '../practice/place.ts'
import { settlementAccounts, vatDue, vatSettings } from '../vat/service.ts'
import type { DueRow } from './account.ts'
import { moved } from './posting.ts'
import { taxAccount } from './taxAccounts.ts'

interface Filed {
  id: number
  period: string
  amount: Cents
  filedAt: string
  note: string | null
}
type Taken = Pick<DueRow, 'tax' | 'year' | 'period' | 'due' | 'main' | 'note' | 'vatReturnId' | 'filingId'>

/** Every version of a return owes what it adds to the one before (Kz 83 less what was filed). */
const differences = (list: Filed[]): Filed[] => list.map((r, i) => {
  const before = list.slice(0, i).findLast((x) => x.period === r.period)
  return { ...r, amount: r.amount - (before?.amount ?? 0), note: before ? 'Aus der berichtigten Anmeldung' : null }
})

/** VAT and wage tax returns the tax office has, as amounts of the tax account. A refund has no fixed day, it follows the return. */
function filedReturns(db: Db, owner: Client): Taken[] {
  const place = placeOf(db, owner.id)
  const vat = (['ustva', 'sva', 'ust'] as const).flatMap((kind) =>
    differences(db.all<Filed>("SELECT id, period, payable AS amount, filedAt, NULL AS note FROM vatReturns WHERE clientId = ? AND kind = ? AND status = 'filed' ORDER BY id", [owner.id, kind])).map((r): Taken => {
      const day = localDay(r.filedAt)
      const due = r.amount < 0 ? day : kind === 'ust' ? nextWorkday(addMonths(day, 1), place) : kind === 'sva' ? nextWorkday(`${r.period}-02-10`, place) : vatDue(owner, r.period)
      return { tax: 'ust', year: Number(r.period.slice(0, 4)), period: kind === 'ust' ? null : kind === 'sva' ? `${r.period}-S` : r.period, due, main: r.amount, note: r.note, vatReturnId: r.id, filingId: null }
    }))
  const wages = differences(db.all<Filed>("SELECT id, period, COALESCE(amount, 0) AS amount, COALESCE(sentAt, createdAt) AS filedAt, NULL AS note FROM filings WHERE clientId = ? AND type = 'LStA' AND status IN ('accepted','manual') ORDER BY id", [owner.id]))
    .map((r): Taken => ({ tax: 'lsta', year: Number(r.period.slice(0, 4)), period: r.period.length === 4 ? null : r.period, due: r.amount < 0 ? localDay(r.filedAt) : wageTaxReturn(parsePeriod(r.period), place).due, main: r.amount, note: r.note, vatReturnId: null, filingId: r.id }))
  return [...vat, ...wages].filter((r) => r.main !== 0)
}

/** Puts filed returns on the tax account, those due since the start of last year. One typed in before is recognised. */
export function takeReturns(db: Db, owner: Client): void {
  const since = `${yearOf(today()) - 1}-01-01`
  for (const r of filedReturns(db, owner)) {
    if (r.due < since || db.value('SELECT id FROM taxDues WHERE vatReturnId = ? OR filingId = ?', [r.vatReturnId, r.filingId])) continue
    const typed = db.value<number>("SELECT id FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND period IS ? AND main = ? AND kind = 'assessment' AND vatReturnId IS NULL AND filingId IS NULL LIMIT 1", [owner.id, r.tax, r.year, r.period, r.main])
    if (typed) db.update('taxDues', typed, { due: r.due, vatReturnId: r.vatReturnId, filingId: r.filingId })
    else db.insert('taxDues', { clientId: owner.id, kind: 'assessment', ...r, createdAt: new Date().toISOString() })
  }
}

export interface Payment {
  id: number | null
  date: string
  amount: Cents
  note: string | null
}
export interface Elsewhere {
  /** Day of the transfer in the payment list, made by the VAT or payroll module. */
  orderedAt: string | null
  /** The tax office collects the money. */
  debit: boolean
  /** From the books, or marked as paid with the wages; missing when there is none. */
  payments?: Payment[]
}
type Open = Pick<DueRow, 'id' | 'clientId' | 'tax' | 'period' | 'year' | 'due' | 'main' | 'vatReturnId' | 'filingId'> & { vatKind: string | null; reportedOn: string | null }

/** Payments that fit exactly: first the ones around their due date, then late ones, so that equal amounts of several months find their own. */
function match(rows: Open[], booked: { id: number; date: string; amount: Cents }[]): Map<number, string> {
  const found = new Map<number, string>()
  const used = new Set<number>()
  const near = (r: Open) => (date: string) => Math.abs(diffDays(date, r.due)) <= 10
  const late = (r: Open) => (date: string) => date >= (r.reportedOn ?? r.due) && date <= addDays(r.due, 200)
  for (const fits of [near, late]) for (const r of rows) {
    if (found.has(r.id)) continue
    const hit = booked.filter((b) => !used.has(b.id) && b.amount === r.main && fits(r)(b.date)).sort((a, b) => Math.abs(diffDays(a.date, r.due)) - Math.abs(diffDays(b.date, r.due)))[0]
    if (hit) found.set(r.id, hit.date), used.add(hit.id)
  }
  return found
}

/** What other parts of the program know about the payment of VAT and wage tax. `typed`: rows with payments entered on the tax account; those count. */
export function elsewhere(db: Db, owner: Client, rows: Open[], typed: { has(id: number): boolean }): Map<number, Elsewhere> {
  const list = rows.filter((r) => r.tax === 'ust' || r.tax === 'lsta').sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id)
  if (!list.length) return new Map()
  const chart = getChart(db, owner)
  const accounts = { ust: settlementAccounts(chart).all, lsta: [taxAccount(owner, chart, 'wageTax')] }
  const debit = { ust: vatSettings(owner).pay === 'mandate', lsta: payrollSettings(owner).taxAccount.debit }
  const orders = new Map(db.all<{ ref: string; date: string }>("SELECT ref, date FROM bankPayments WHERE clientId = ? AND purpose = 'tax' AND ref IS NOT NULL", [owner.id]).map((p) => [p.ref, p.date]))
  const paid = new Map(db.all<{ ref: string; date: string }>('SELECT ref, date FROM payPaid WHERE clientId = ?', [owner.id]).map((p) => [p.ref, p.date]))
  return new Map((['ust', 'lsta'] as const).flatMap((tax) => {
    const own = list.filter((r) => r.tax === tax)
    const booked = own.length ? match(own.filter((r) => !typed.has(r.id)), moved(db, owner, { accounts: accounts[tax], from: addDays(own[0]!.due, -40), to: today() })) : new Map<number, string>()
    return own.map((r): [number, Elsewhere] => {
      const period = r.period ?? String(r.year)
      const ref = r.vatReturnId ? `vat:${r.vatKind}:${period.replace('-S', '')}:${r.vatReturnId}` : r.filingId ? `payroll:${owner.id}:lst:${period}` : ''
      const date = booked.get(r.id) ?? (typed.has(r.id) ? undefined : paid.get(ref))
      return [r.id, { orderedAt: orders.get(ref) ?? null, debit: debit[tax] && r.main > 0, ...(date && { payments: [{ id: null, date, amount: r.main, note: booked.has(r.id) ? 'Aus den Büchern' : 'Mit den Löhnen gezahlt' }] }) }]
    })
  }))
}
