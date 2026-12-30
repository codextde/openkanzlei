import { round, splitGross, sum } from '../../../core/money.ts'
import { allowanceAccounts } from '../../../core/opos/accounts.ts'
import { overdueDays } from '../../../core/opos/aging.ts'
import { adjustment, allowanceOf, suggestedPercent } from '../../../core/opos/allowance.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { balancesAt, previousYear } from '../reports/data.ts'
import { taxParts } from './clearing.ts'
import { settingsOf } from './engine.ts'
import { type Item, items } from './service.ts'

export interface AllowanceRow {
  id: number
  account: string
  name: string
  doc1: string | null
  dueDate: string
  days: number
  level: number
  open: number
  /** Without VAT: that part comes back when the claim is lost (§ 17 UStG). */
  net: number
  percent: number
  suggested: number
  reason: string | null
  amount: number
}
interface Target {
  target: number
  current: number
  change: number
  account: string
}

function netOf(db: Db, item: Item): number {
  const parts = taxParts(db, item)
  const gross = sum(parts.map((p) => p.gross))
  if (gross === 0) return item.open
  const net = sum(parts.map((p) => (vatRules[p.code].direction === 'out' ? splitGross(p.gross, vatRules[p.code].rate).net : p.gross)))
  return round((item.open * net) / gross)
}

/** Single and general allowances for the receivables at the end of the year (§ 252 Abs. 1 Nr. 4, § 253 Abs. 4 HGB). */
export function allowances(db: Db, client: Client, year: FiscalYear) {
  if (client.profitMethod !== 'bilanz') throw new AppError('Wertberichtigungen gibt es nur bei Bilanzierung. Bei der Einnahmenüberschussrechnung zählt erst die Zahlung.')
  const before = previousYear(db, year)
  // What was decided last year stays until somebody changes it.
  const chosen = new Map([before, year].flatMap((y) => (y ? db.all<{ itemId: number; percent: number; reason: string | null }>('SELECT itemId, percent, reason FROM opAllowances WHERE fiscalYearId = ? AND clientId = ?', [y.id, client.id]) : [])).map((r) => [r.itemId, r]))
  const all = items(db, client.id, { kind: 'customer', asOf: year.end }).map((i) => ({ item: i, net: netOf(db, i) }))
  const rows = all.filter(({ item: i }) => i.open > 0 && i.dueDate < year.end).map(({ item: i, net }): AllowanceRow => {
    const days = overdueDays(i.dueDate, year.end)
    const suggested = suggestedPercent(days, i.dunningLevel, i.collectionAt !== null)
    const percent = chosen.get(i.id)?.percent ?? 0
    return { id: i.id, account: i.account, name: i.name, doc1: i.doc1, dueDate: i.dueDate, days, level: i.dunningLevel, open: i.open, net, percent, suggested, reason: chosen.get(i.id)?.reason ?? null, amount: allowanceOf(net, percent) }
  })
  const single = new Set(rows.filter((r) => r.percent > 0).map((r) => r.id))
  const base = Math.max(0, sum(all.filter(({ item }) => !single.has(item.id)).map((r) => r.net)))
  const { generalPercent } = settingsOf(client)
  const chart = getChart(db, client)
  // Reads last year's balance too while the opening of the year is not booked.
  const { list, state } = balancesAt(db, client, year, year.end)
  const sums = new Map(list.map((b) => [b.account.nr, b.amount]))
  const target = (kind: 'single' | 'general', amount: number): Target => {
    const account = chart.std(allowanceAccounts[client.chart][kind].balance)
    const current = 0 - (sums.get(account) ?? 0)
    return { target: amount, current, change: adjustment(amount, current), account }
  }
  return { rows: rows.sort((a, b) => b.days - a.days), base, generalPercent, single: target('single', sum(rows.map((r) => r.amount))), general: target('general', allowanceOf(base, generalPercent)), carriedFrom: state === 'carried' ? before!.name : null }
}

export function saveAllowance(db: Db, clientId: number, yearId: number, itemId: number, percent: number, reason: string | null): void {
  db.run('INSERT INTO opAllowances (clientId, fiscalYearId, itemId, percent, reason) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET percent = excluded.percent, reason = COALESCE(excluded.reason, reason)', [clientId, yearId, itemId, percent, reason])
}

/** Books what is missing to the targets, or releases what is too much. */
export function bookAllowances(db: Db, client: Client, year: FiscalYear, book: 'all' | 'hgb', userId: number | null): number[] {
  const state = allowances(db, client, year)
  const chart = getChart(db, client)
  const entries = (['single', 'general'] as const).flatMap((kind): EntryInput[] => {
    const { change } = state[kind]
    if (change === 0) return []
    const accounts = allowanceAccounts[client.chart][kind]
    const name = kind === 'single' ? 'Einzelwertberichtigung' : 'Pauschalwertberichtigung'
    return [{
      date: year.end, amount: Math.abs(change), side: change > 0 ? 'S' : 'H', account: chart.std(change > 0 ? accounts.add : accounts.release), contra: chart.std(accounts.balance),
      text: change > 0 ? name : `Auflösung ${name}`, phase: 'close', book, origin: `opos:allowance:${year.id}`,
    }]
  })
  if (entries.length === 0) throw new AppError('Die Wertberichtigungen stimmen schon mit dem Vorschlag überein.')
  return db.tx(() => {
    for (const r of state.rows) if (r.percent > 0) saveAllowance(db, client.id, year.id, r.id, r.percent, r.reason)
    return post(db, client.id, entries, { userId, origin: 'closing' })
  })
}
