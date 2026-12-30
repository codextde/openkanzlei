import { formatMonth, monthNames } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type Bwa, bwaRow, costParts } from '../../../core/reports/bwa.ts'
import type { PdfChart } from '../../charts.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { monthly } from '../ledger/service.ts'
import { accountOf, balancesAt, monthsOf, previousYear } from './data.ts'

const short = (month: string) => monthNames[Number(month.slice(5)) - 1]!.slice(0, 3)
const years = (b: Pick<Bwa, 'months'>): [now: string, before: string] => {
  const [from, to] = [b.months[0]!.slice(0, 4), b.months.at(-1)!.slice(0, 4)]
  const name = (shift: number) => (from === to ? String(Number(from) - shift) : `${Number(from) - shift}/${String(Number(to) - shift).slice(2)}`)
  return [name(0), name(1)]
}
const until = (b: Pick<Bwa, 'months' | 'month'>, values: number[]) => values.map((v, i) => (b.months[i]! <= b.month ? v : null))

/** One row of the BWA over the months, last year in grey beside it. */
export function monthsChart(b: Bwa, id: string, title: string): PdfChart {
  const row = bwaRow(b, id)
  const [now, before] = years(b)
  return {
    title, kind: 'columns', labels: b.months.map(short),
    series: [{ label: now, values: until(b, row.months) }, ...(row.previousMonths.some((v) => v !== 0) ? [{ label: before, values: row.previousMonths, tone: 'compare' as const }] : [])],
  }
}
export const turnoverChart = (b: Bwa) => monthsChart(b, 'umsatz', 'Umsatz je Monat')
export const resultChart = (b: Bwa) => monthsChart(b, 'vorl_ergebnis', 'Ergebnis je Monat')

/** The biggest kinds of cost of the year so far; the small ones become one bar. */
export function costChart(b: Bwa, limit = 7): PdfChart {
  const costs = costParts.map((id) => bwaRow(b, id)).map((r) => ({ label: r.label.replace(/ \(.*$/, ''), now: r.cumulated, before: r.previousCumulated })).filter((r) => r.now || r.before).sort((x, y) => y.now - x.now || y.before - x.before)
  const rest = costs.length > limit ? costs.splice(limit - 1) : []
  if (rest.length) costs.push({ label: 'Übrige Kosten', now: sum(rest.map((r) => r.now)), before: sum(rest.map((r) => r.before)) })
  const [now, before] = years(b)
  return {
    title: `Kosten bis ${formatMonth(b.month)}`, kind: 'bars', labels: costs.map((c) => c.label),
    series: [{ label: now, values: costs.map((c) => c.now) }, ...(costs.some((c) => c.before) ? [{ label: before, values: costs.map((c) => c.before), tone: 'compare' as const }] : [])],
  }
}

/** Result of every month against the plan. */
export function planChart(b: Bwa, plan: Record<string, Record<string, number>>, id = 'vorl_ergebnis', title = 'Ergebnis und Plan je Monat'): PdfChart {
  return { title, kind: 'columns', labels: b.months.map(short), series: [{ label: 'Ist', values: until(b, bwaRow(b, id).months) }, { label: 'Plan', values: b.months.map((m) => plan[id]?.[m] ?? 0), tone: 'compare' }] }
}

/** Cash and bank at the end of every month of a year. */
export function moneyMonths(db: Db, client: Client, fy: FiscalYear): number[] {
  const chart = getChart(db, client)
  const isMoney = (nr: string) => Boolean(accountOf(chart, nr).bank || accountOf(chart, nr).cash)
  let balance = sum([...balancesAt(db, client, fy, fy.start).opening].filter(([nr]) => isMoney(nr)).map(([, v]) => v))
  const moved = monthly(db, client.id, fy).filter((m) => isMoney(m.account))
  return monthsOf(fy).map((month) => (balance += sum(moved.filter((m) => m.month === month).map((m) => m.amount))))
}
export function moneyChart(db: Db, client: Client, fy: FiscalYear, b: Pick<Bwa, 'months' | 'month'>): PdfChart {
  const [now, before] = years(b)
  const last = previousYear(db, fy)
  const old = last && monthsOf(last).length === b.months.length ? moneyMonths(db, client, last) : null
  return { title: 'Kasse und Bank am Monatsende', kind: 'line', labels: b.months.map(short), series: [{ label: now, values: until(b, moneyMonths(db, client, fy)) }, ...(old?.some((v) => v !== 0) ? [{ label: before, values: old, tone: 'compare' as const }] : [])] }
}
