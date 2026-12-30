import { endOfMonth, formatMonth } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { computeCustom, type CustomColumn, type CustomDefinition, type CustomTable } from '../../../core/reports/custom.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { type Balance, balances } from '../ledger/service.ts'
import { accountOf, balancesAt, monthsOf, previousYear } from './data.ts'

export interface TrialRow {
  nr: string
  name: string
  kind: 'ledger' | 'collective' | 'customer' | 'supplier'
  /** Opening balance and balance, debit positive. */
  opening: number
  debit: number
  credit: number
  yearDebit: number
  yearCredit: number
  balance: number
}
export interface TrialSums {
  openingDebit: number
  openingCredit: number
  debit: number
  credit: number
  yearDebit: number
  yearCredit: number
  balanceDebit: number
  balanceCredit: number
}
export interface TrialBalance {
  from: string
  to: string
  ledger: TrialRow[]
  customers: TrialRow[]
  suppliers: TrialRow[]
  sums: { ledger: TrialSums; customers: TrialSums; suppliers: TrialSums }
  /** Debit equals credit everywhere, and the collective lines equal the personal accounts. */
  agrees: boolean
}

const sumUp = (rows: TrialRow[]): TrialSums => {
  const of = (value: (r: TrialRow) => number) => sum(rows.map(value))
  return {
    openingDebit: of((r) => Math.max(0, r.opening)), openingCredit: of((r) => Math.max(0, -r.opening)), debit: of((r) => r.debit), credit: of((r) => r.credit),
    yearDebit: of((r) => r.yearDebit), yearCredit: of((r) => r.yearCredit), balanceDebit: of((r) => Math.max(0, r.balance)), balanceCredit: of((r) => Math.max(0, -r.balance)),
  }
}

/** Summen- und Saldenliste: every account that moved, for one month and the year so far, or for the whole year. */
export function trialBalance(db: Db, client: Client, fy: FiscalYear, month: string | null): TrialBalance {
  const chart = getChart(db, client)
  const from = month ? [`${month}-01`, fy.start].sort()[1]! : fy.start
  const to = month ? [endOfMonth(`${month}-01`), fy.end].sort()[0]! : fy.end
  const year = balances(db, client.id, fy, { to })
  const period = month ? balances(db, client.id, fy, { from, to }) : year
  const row = (nr: string, name: string, kind: TrialRow['kind'], y: Balance[], p: Balance[]): TrialRow => ({
    nr, name, kind, opening: sum(y.map((b) => b.opening)), debit: sum(p.map((b) => b.debit)), credit: sum(p.map((b) => b.credit)), yearDebit: sum(y.map((b) => b.debit)), yearCredit: sum(y.map((b) => b.credit)), balance: sum(y.map((b) => b.balance)),
  })
  const ledger: TrialRow[] = []
  const people = { customer: [] as string[], supplier: [] as string[] }
  for (const nr of year.keys()) {
    const account = accountOf(chart, nr)
    if (account.kind === 'customer' || account.kind === 'supplier') people[account.kind].push(nr)
    else ledger.push(row(nr, account.name, 'ledger', [year.get(nr)!], [period.get(nr)!]))
  }
  const personal = (kind: 'customer' | 'supplier') => people[kind].sort().map((nr) => row(nr, accountOf(chart, nr).name, kind, [year.get(nr)!], [period.get(nr)!]))
  for (const kind of ['customer', 'supplier'] as const) {
    if (people[kind].length) ledger.push(row(chart.std(chart.collectiveAccount(kind)), kind === 'customer' ? 'Summe der Debitoren' : 'Summe der Kreditoren', 'collective', people[kind].map((nr) => year.get(nr)!), people[kind].map((nr) => period.get(nr)!)))
  }
  ledger.sort((a, b) => a.nr.localeCompare(b.nr))
  const [customers, suppliers] = [personal('customer'), personal('supplier')]
  const s = { ledger: sumUp(ledger), customers: sumUp(customers), suppliers: sumUp(suppliers) }
  const net = (nr: string) => ledger.find((r) => r.kind === 'collective' && r.nr === nr)?.balance ?? 0
  return {
    from, to, ledger, customers, suppliers, sums: s,
    agrees: s.ledger.debit === s.ledger.credit && s.ledger.yearDebit === s.ledger.yearCredit && sum(ledger.map((r) => r.opening)) === 0 && sum(ledger.map((r) => r.balance)) === 0
      && net(chart.std(chart.collectiveAccount('customer'))) === sum(customers.map((r) => r.balance)) && net(chart.std(chart.collectiveAccount('supplier'))) === sum(suppliers.map((r) => r.balance)),
  }
}

/** Figures of a report somebody built, for one month of one client. */
export function customTable(db: Db, client: Client, fy: FiscalYear, month: string, definition: CustomDefinition): CustomTable {
  const chart = getChart(db, client)
  const months = monthsOf(fy)
  const before = previousYear(db, fy)
  const back = (m: string, by: number) => {
    const index = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 - by
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
  }
  const lastDay = (m: string) => endOfMonth(`${m}-01`)
  const turnover = (year: FiscalYear | null, from: string, to: string, c: CustomColumn): Map<string, number> => {
    if (!year || to < year.start) return new Map()
    const rows = balances(db, client.id, year, { from: from < year.start ? year.start : from, to: to > year.end ? year.end : to, cost1: c.cost1 || undefined, cost2: c.cost2 || undefined })
    return new Map([...rows].map(([nr, b]) => [nr, b.debit - b.credit]))
  }
  const yearOf = (m: string) => (m >= months[0]! ? fy : before)
  const single = (m: string, c: CustomColumn) => turnover(yearOf(m), `${m}-01`, lastDay(m), c)
  return computeCustom(definition, {
    accountLength: client.accountLength,
    months: months.length,
    name: (nr) => accountOf(chart, nr).name,
    amounts(c, index) {
      switch (c.kind) {
        case 'month': return single(month, c)
        case 'previousMonth': return single(back(month, 1), c)
        case 'monthLastYear': return single(back(month, 12), c)
        case 'months': return single(months[index!]!, c)
        case 'year': return turnover(fy, fy.start, lastDay(month), c)
        case 'yearLastYear': return before ? turnover(before, before.start, lastDay(back(month, 12)), c) : new Map()
        case 'fullLastYear': return before ? turnover(before, before.start, before.end, c) : new Map()
        case 'balance': return new Map(balancesAt(db, client, fy, lastDay(month) > fy.end ? fy.end : lastDay(month)).list.map((b) => [b.account.nr, b.amount]))
        default: return new Map()
      }
    },
    label(c, index) {
      const cost = [c.cost1, c.cost2].filter(Boolean).join('/')
      const text = {
        month: formatMonth(month), previousMonth: formatMonth(back(month, 1)), monthLastYear: formatMonth(back(month, 12)), months: index === undefined ? '' : formatMonth(months[index]!).slice(0, 3), year: `${fy.name} bis ${month.slice(5)}`,
        yearLastYear: `${before?.name ?? 'Vorjahr'} bis ${month.slice(5)}`, fullLastYear: before?.name ?? 'Vorjahr', balance: 'Saldo', difference: 'Abweichung', differencePercent: 'Abw. %',
      }[c.kind]
      return cost ? `${text}, KSt ${cost}` : text
    },
  })
}
