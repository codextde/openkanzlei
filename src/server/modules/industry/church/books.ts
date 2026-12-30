import { churchNr } from '../../../../core/industry/church/accounts.ts'
import type { AccountBalance } from '../../../../core/reports/statements.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, reverseEntry } from '../../ledger/service.ts'
import { balancesAt, legalGroup } from '../../reports/data.ts'

/** Where a balance stands in the balance sheet; "guv" for the result of the year. */
export function placeOf(c: Client, { account, amount }: AccountBalance): string {
  const usual = account.hgbLegal?.[legalGroup(c)] ?? account.hgb ?? ''
  const wrong = usual.startsWith('aktiva') ? amount < 0 : usual.startsWith('passiva') && amount > 0
  return wrong && account.hgbAlt ? account.hgbAlt : usual
}

/** Balances of a day as the calculations of a foundation need them; equity and debts positive. */
export function booksAt(db: Db, c: Client, fy: FiscalYear, to: string) {
  const list = balancesAt(db, c, fy, to).list.map((b) => ({ ...b, place: placeOf(c, b) }))
  const chart = getChart(db, c)
  const of = (...n: number[]) => {
    const numbers = new Set(n.map((x) => chart.std(churchNr(c.chart, x))))
    return -sum(list.filter((b) => numbers.has(b.account.nr)).map((b) => b.amount))
  }
  const at = (test: (place: string) => boolean) => sum(list.filter((b) => test(b.place)).map((b) => b.amount))
  return {
    list, of,
    /** Capital booked on the standard account, before the pack was there. */
    standard: -sum(list.filter((b) => b.account.nr === chart.std(c.chart === 'skr03' ? '0800' : '2900')).map((b) => b.amount)),
    equity: -at((p) => p.startsWith('passiva.A') || p.startsWith('guv')),
    result: -at((p) => p.startsWith('guv') && !p.startsWith('guv.verwendung')),
    debts: -at((p) => /^passiva\.(B|C|D|E|SP)/.test(p)),
    assets: at((p) => p.startsWith('aktiva')),
  }
}

/** Entries this pack made for one thing, without those taken back. */
export const entriesFrom = (db: Db, clientId: number, origin: string): number[] =>
  db.all<{ id: number }>('SELECT id FROM entries e WHERE clientId = ? AND origin = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [clientId, origin]).map((e) => e.id)

export function takeBack(db: Db, clientId: number, origin: string, userId: number | null): void {
  for (const id of entriesFrom(db, clientId, origin)) {
    if (getEntry(db, clientId, id).journalNo === null) deleteEntry(db, clientId, id, userId)
    else reverseEntry(db, clientId, id, { userId })
  }
}
