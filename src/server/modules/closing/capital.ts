import { shareResult } from '../../../core/closing/capital.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { accountOf, balancesAt, legalGroup, previousYear, type ReportBook } from '../reports/data.ts'
import { fullName, type Shareholder, shareholders, terms } from './shareholders.ts'

export interface CapitalLine {
  nr: string
  name: string
  opening: Cents
  deposits: Cents
  withdrawals: Cents
  /** Between capital accounts. */
  transfers: Cents
}
export interface CapitalRow {
  shareholder: Shareholder | null
  name: string
  lines: CapitalLine[]
  /** Profit for the partner's work, interest on capital and the rest of the result. */
  share: { advance: Cents; interest: Cents; rest: Cents; total: Cents }
  opening: Cents
  deposits: Cents
  withdrawals: Cents
  transfers: Cents
  closing: Cents
}

const isCapital = (chart: Chart, nr: string, group: ReturnType<typeof legalGroup>) => {
  const a = accountOf(chart, nr)
  return (a.hgbLegal?.[group] ?? a.hgb)?.startsWith('passiva.A.') ?? false
}

/** Movements of the capital accounts of a year; amounts credit minus debit. */
export function capitalLines(db: Db, client: Client, fy: FiscalYear, book: ReportBook = 'hgb'): CapitalLine[] {
  const chart = getChart(db, client)
  const group = legalGroup(client)
  const { opening } = balancesAt(db, client, fy, fy.end, book)
  const lines = new Map<string, CapitalLine>()
  const line = (nr: string) => {
    if (!lines.has(nr)) lines.set(nr, { nr, name: accountOf(chart, nr).name, opening: 0, deposits: 0, withdrawals: 0, transfers: 0 })
    return lines.get(nr)!
  }
  for (const [nr, amount] of opening) if (isCapital(chart, nr, group)) line(nr).opening -= amount
  const rows = db.all<{ entryId: number; account: string; amount: Cents }>(
    "SELECT entryId, account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND book IN ('all', ?) GROUP BY entryId, account", [client.id, fy.id, book])
  const entries = new Map<number, typeof rows>()
  for (const row of rows) entries.set(row.entryId, [...(entries.get(row.entryId) ?? []), row])
  for (const entry of entries.values()) {
    const own = entry.filter((r) => isCapital(chart, r.account, group))
    const inside = own.length === entry.length && own.length > 1
    for (const row of own) {
      const target = line(row.account)
      const { eur, eurAlt } = accountOf(chart, row.account)
      if (inside) target.transfers += row.amount
      else if (eur === 'priv.122' || (eur !== 'priv.123' && !eurAlt && row.amount < 0)) target.withdrawals -= row.amount
      else target.deposits += row.amount
    }
  }
  return [...lines.values()].filter((l) => l.opening || l.deposits || l.withdrawals || l.transfers).sort((a, b) => a.nr.localeCompare(b.nr))
}

const total = (lines: CapitalLine[], share: Cents) => {
  const of = (field: 'opening' | 'deposits' | 'withdrawals' | 'transfers') => sum(lines.map((l) => l[field]))
  return { opening: of('opening'), deposits: of('deposits'), withdrawals: of('withdrawals'), transfers: of('transfers'), closing: of('opening') + of('deposits') - of('withdrawals') + of('transfers') + share }
}

/** What each owner ended last year with, result included, while that year is not carried forward yet. */
function lastClosing(db: Db, client: Client, fy: FiscalYear, book: ReportBook): Map<number, Cents> | null {
  const before = previousYear(db, fy)
  if (!before || balancesAt(db, client, fy, fy.end, book).state !== 'carried') return null
  const result = -sum(balancesAt(db, client, before, before.end, book).list.filter((a) => a.account.hgb?.startsWith('guv.') && !a.account.hgb.startsWith('guv.verwendung')).map((a) => a.amount))
  return new Map(capitalDevelopment(db, client, before, result, book).flatMap((r) => (r.shareholder ? [[r.shareholder.id, r.closing]] : [])))
}

/** Until then the whole result stands on one account; each owner gets their part of it. */
function shareOpening(lines: CapitalLine[], people: Shareholder[], last: Map<number, Cents>, chart: Chart, common: string): CapitalLine[] {
  const result = new Map(lines.map((l) => [l.nr, { ...l }]))
  const line = (nr: string) => result.get(nr) ?? result.set(nr, { nr, name: accountOf(chart, nr).name, opening: 0, deposits: 0, withdrawals: 0, transfers: 0 }).get(nr)!
  const parts = people.filter((p) => p.capitalAccount && last.has(p.id)).map((p) => {
    const had = sum(lines.filter((l) => l.nr === p.capitalAccount || p.privateAccounts.includes(l.nr)).map((l) => l.opening))
    return { nr: p.capitalAccount!, amount: last.get(p.id)! - had }
  })
  for (const { nr, amount } of parts) line(nr).opening += amount
  line(common).opening -= sum(parts.map((p) => p.amount))
  return [...result.values()].filter((l) => l.opening || l.deposits || l.withdrawals || l.transfers).sort((a, b) => a.nr.localeCompare(b.nr))
}

/** Development of the capital accounts per owner (Kapitalkontenentwicklung). */
export function capitalDevelopment(db: Db, client: Client, fy: FiscalYear, result: Cents, book: ReportBook = 'hgb'): CapitalRow[] {
  const booked = capitalLines(db, client, fy, book)
  const people = shareholders(db, client.id, fy.end)
  if (legalGroup(client) === 'einzel') {
    const share = { advance: 0, interest: 0, rest: result, total: result }
    return [{ shareholder: people[0] ?? null, name: people[0] ? fullName(people[0]) : client.name, lines: booked, share, ...total(booked, result) }]
  }
  const last = lastClosing(db, client, fy, book)
  const chart = getChart(db, client)
  const lines = last ? shareOpening(booked, people, last, chart, chart.std(client.chart === 'skr03' ? '0880' : '2010')) : booked
  const owned = people.map((p) => lines.filter((l) => l.nr === p.capitalAccount || p.privateAccounts.includes(l.nr)))
  const shares = people.length ? shareResult(result, people.map((p, i) => terms(p, sum(owned[i]!.map((l) => l.opening))))) : []
  const rows = people.map((p, i) => {
    const { advance, interest, rest, total: all } = shares[i]!
    return { shareholder: p, name: fullName(p), lines: owned[i]!, share: { advance, interest, rest, total: all }, ...total(owned[i]!, all) }
  })
  const loose = lines.filter((l) => !owned.some((o) => o.includes(l)))
  return loose.length ? [...rows, { shareholder: null, name: 'Niemandem zugeordnet', lines: loose, share: { advance: 0, interest: 0, rest: 0, total: 0 }, ...total(loose, 0) }] : rows
}
