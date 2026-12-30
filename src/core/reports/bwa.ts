import type { ChartName } from '../ledger/types.ts'
import { type Cents, round, sum } from '../money.ts'
import { inside } from './custom.ts'
import { type BwaScheme, countedIn, rangesOf, standardScheme } from './scheme.ts'
import type { ReportAccount } from './statements.ts'

/** Turnover of an account per month of the fiscal year, debit minus credit. */
export interface AccountMonths {
  account: ReportAccount
  months: Cents[]
  previousMonths: Cents[]
}

export interface BwaFigures {
  month: Cents
  cumulated: Cents
  previousMonth: Cents
  previousCumulated: Cents
}
export interface BwaShares {
  /** Percent of Gesamtleistung, Gesamtkosten and Personalkosten. */
  output: number | null
  costs: number | null
  personnel: number | null
  /** Percent on top of the goods used; only for the two gross profits. */
  markup: number | null
}
export interface BwaAccount extends BwaFigures {
  nr: string
  name: string
  months: Cents[]
  previousMonths: Cents[]
}
export interface BwaRow extends BwaFigures {
  id: string
  label: string
  sum: boolean
  heading: boolean
  /** cost: an increase lowers the result. */
  cost: boolean
  /** The figure asked for: the month, or the year so far with `cumulative`. */
  amount: Cents
  previous: Cents
  share: { month: BwaShares; cumulated: BwaShares }
  months: Cents[]
  previousMonths: Cents[]
  accounts: BwaAccount[]
}
export interface Bwa {
  /** "2026-01"… of the fiscal year. */
  months: string[]
  /** The month in view. */
  month: string
  rows: BwaRow[]
  /** Accounts with a result that no row of the scheme shows. */
  unassigned: BwaAccount[]
  /** How far the result of the scheme is from the one of the books, year so far. */
  gap: Cents
}

/** Goods and all running costs, in the order of the BWA. */
export const costParts = ['material', ...standardScheme.rows.find((r) => r.id === 'gesamtkosten')!.parts!.map((p) => p.row)]

const upTo = (values: Cents[], index: number) => sum(values.slice(0, index + 1))
const figures = (months: Cents[], previousMonths: Cents[], index: number): BwaFigures => ({
  month: months[index] ?? 0, cumulated: upTo(months, index), previousMonth: previousMonths[index] ?? 0, previousCumulated: upTo(previousMonths, index),
})
const percent = (part: Cents, whole: Cents) => (whole === 0 ? null : round((part / whole) * 100, 2))

export interface BwaView {
  /** Year so far instead of the month in `amount` and `previous`. */
  cumulative?: boolean
  scheme?: BwaScheme
  chart?: ChartName
  /** Digits of the ledger accounts. */
  length?: number
}

/** Short-term profit and loss of a month and the year so far, with last year beside it. */
export function buildBwa(accounts: AccountMonths[], months: string[], month: string, { cumulative = false, scheme = standardScheme, chart = 'skr03', length = 4 }: BwaView = {}): Bwa {
  const { rows, base } = scheme
  const index = Math.max(0, months.indexOf(month))
  const empty = () => months.map(() => 0)
  const ranges = rows.flatMap((r) => (r.kind === 'accounts' && r.ranges ? [{ id: r.id, list: rangesOf(r, chart) }] : []))
  const takenBy = new Map(rows.flatMap((r) => (r.takes ?? []).map((id) => [id, r.id] as const)))
  const sideOf = new Map(rows.map((r) => [r.id, r.side === 'H' ? -1 : 1]))
  const byRow = new Map<string | undefined, BwaAccount[]>()
  let profit = 0
  for (const { account, months: raw, previousMonths: rawBefore } of accounts) {
    if (!account.bwa || (raw.every((v) => v === 0) && rawBefore.every((v) => v === 0))) continue
    const home = ranges.find((r) => inside(account.nr, r.list, length))?.id ?? takenBy.get(account.bwa)
    const factor = sideOf.get(home ?? '') ?? 1
    const now = months.map((_, i) => factor * (raw[i] ?? 0) || 0)
    const before = months.map((_, i) => factor * (rawBefore[i] ?? 0) || 0)
    byRow.set(home, [...(byRow.get(home) ?? []), { nr: account.nr, name: account.name, months: now, previousMonths: before, ...figures(now, before, index) }])
    profit -= upTo(raw, index)
  }

  const values = new Map<string, { months: Cents[]; previousMonths: Cents[] }>()
  for (const row of rows) {
    const total = { months: empty(), previousMonths: empty() }
    const add = (part: { months: Cents[]; previousMonths: Cents[] }, sign: number) => {
      for (const key of ['months', 'previousMonths'] as const) part[key].forEach((v, i) => (total[key][i]! += sign * v))
    }
    for (const p of row.parts ?? []) add(values.get(p.row)!, p.sign)
    for (const a of byRow.get(row.id) ?? []) add(a, 1)
    values.set(row.id, total)
  }

  const none: BwaFigures = { month: 0, cumulated: 0, previousMonth: 0, previousCumulated: 0 }
  const at = (id: string | undefined) => (id ? figures(values.get(id)!.months, values.get(id)!.previousMonths, index) : none)
  const [output, costs, personnel, goods] = [base.output, base.costs, base.personnel, base.goods].map(at) as [BwaFigures, BwaFigures, BwaFigures, BwaFigures]
  const running = countedIn(scheme, base.costs)
  /** A sum after goods and before the running costs is a gross profit. */
  const isGross = (id: string) => {
    const counted = countedIn(scheme, id)
    return [...countedIn(scheme, base.goods).keys()].some((g) => (counted.get(g) ?? 0) < 0) && ![...running.keys()].some((r) => counted.has(r))
  }
  const partOfCosts = new Set([base.costs, ...running.keys()])
  const gross = new Set(rows.filter((r) => r.kind === 'sum' && isGross(r.id)).map((r) => r.id))
  const shares = (id: string, value: BwaFigures, key: 'month' | 'cumulated'): BwaShares => ({
    output: percent(value[key], output[key]),
    costs: partOfCosts.has(id) ? percent(value[key], costs[key]) : null,
    personnel: percent(value[key], personnel[key]),
    markup: gross.has(id) ? percent(value[key], goods[key]) : null,
  })
  const sorted = (id: string | undefined) => (byRow.get(id) ?? []).sort((a, b) => a.nr.localeCompare(b.nr))
  return {
    months,
    month: months[index]!,
    rows: rows.map((row) => {
      const value = at(row.id)
      return {
        id: row.id, label: row.label, sum: row.kind === 'sum', heading: row.kind === 'heading', cost: row.kind === 'sum' ? Boolean(row.cost) : row.side === 'S', ...value,
        amount: cumulative ? value.cumulated : value.month, previous: cumulative ? value.previousCumulated : value.previousMonth,
        share: { month: shares(row.id, value, 'month'), cumulated: shares(row.id, value, 'cumulated') },
        ...values.get(row.id)!,
        accounts: sorted(row.id),
      }
    }),
    unassigned: sorted(undefined),
    gap: at(base.result).cumulated - profit,
  }
}

export const bwaRow = (b: Bwa, id: string): BwaRow => b.rows.find((r) => r.id === id)!
