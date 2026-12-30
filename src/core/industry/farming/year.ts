import { addDays, addMonths, formatDate, makeDate, monthsBetween, year } from '../../dates.ts'
import { allocate, type Cents, sum } from '../../money.ts'

/** Fiscal years a farm may have: § 4a Abs. 1 Nr. 1 EStG and § 8c EStDV. */
export const farmYears = {
  july: { label: '1. Juli bis 30. Juni', month: 7, who: 'Die Regel für Land- und Forstwirte', law: '§ 4a Abs. 1 Nr. 1 EStG' },
  may: { label: '1. Mai bis 30. April', month: 5, who: 'Futterbau auf mindestens 80 % der Fläche', law: '§ 8c Abs. 1 Nr. 1 EStDV' },
  october: { label: '1. Oktober bis 30. September', month: 10, who: 'Reine Forstwirtschaft', law: '§ 8c Abs. 1 Nr. 2 EStDV' },
  september: { label: '1. September bis 31. August', month: 9, who: 'Reiner Weinbau', law: '§ 8c Abs. 1 Nr. 3 EStDV' },
  calendar: { label: 'Kalenderjahr', month: 1, who: 'Alle Betriebe, nach eigener Wahl', law: '§ 8c Abs. 2 EStDV' },
} as const
export type FarmYear = keyof typeof farmYears

/** What the profit of a fiscal year is taken from. */
export const profitMethods = { books: 'Ganze Buchführung', alone: 'Nur Konten der Landwirtschaft', average: 'Durchschnittssätze nach § 13a EStG', manual: 'Eigener Wert' } as const
export type ProfitMethod = keyof typeof profitMethods

export interface Span {
  start: string
  end: string
}
export interface YearShare {
  year: number
  /** Parts of the current profits that fall into this calendar year. */
  parts: (Span & { months: number; of: number; amount: Cents })[]
  current: Cents
  /** Gains from selling the farm or part of it, § 14 EStG. */
  gains: Cents
  total: Cents
}

/** Splits the profits by months between the calendar years; sales of the business count where they arose (§ 4a Abs. 2 Nr. 1 EStG). */
export function splitProfit(years: (Span & { profit: Cents })[], gains: { date: string; amount: Cents }[]): YearShare[] {
  const rows = new Map<number, YearShare>()
  const row = (y: number) => rows.get(y) ?? rows.set(y, { year: y, parts: [], current: 0, gains: 0, total: 0 }).get(y)!
  for (const fy of years) {
    const own = gains.filter((g) => g.date >= fy.start && g.date <= fy.end)
    const calendar = Array.from({ length: year(fy.end) - year(fy.start) + 1 }, (_, i) => year(fy.start) + i)
    const months = calendar.map((y) => monthsBetween([fy.start, makeDate(y, 1, 1)].sort()[1]!, [fy.end, makeDate(y, 12, 31)].sort()[0]!) + 1)
    const amounts = allocate(fy.profit - sum(own.map((g) => g.amount)), months)
    calendar.forEach((y, i) => row(y).parts.push({ start: fy.start, end: fy.end, months: months[i]!, of: sum(months), amount: amounts[i]! }))
    for (const g of own) row(year(g.date)).gains += g.amount
  }
  return [...rows.values()].sort((a, b) => a.year - b.year).map((r) => {
    const current = sum(r.parts.map((p) => p.amount))
    return { ...r, current, total: current + r.gains }
  })
}

export interface YearStep extends Span {
  /** short: Rumpfwirtschaftsjahr. rest: months that still belong to the year before them. */
  kind: 'full' | 'short' | 'rest'
}
export interface YearPlan {
  from: string
  steps: YearStep[]
  /** Fiscal years that make room; they must be without entries from `from` on. */
  replaces: number[]
  problem: string | null
}

const twelve = (start: string) => addDays(addMonths(start, 12), -1)

/** What has to change so that the new fiscal year starts in `startYear`. */
export function planYear(existing: (Span & { id: number })[], target: FarmYear, startYear: number): YearPlan {
  const from = makeDate(startYear, farmYears[target].month, 1)
  const years = [...existing].sort((a, b) => a.start.localeCompare(b.start))
  const last = years.at(-1)!
  const none = (problem: string): YearPlan => ({ from, steps: [], replaces: [], problem })
  if (years.some((y) => y.start === from && y.end === twelve(from))) return none('Dieses Wirtschaftsjahr gibt es schon.')
  if (from <= years[0]!.start) return none('Der Beginn liegt vor dem ersten Jahr der Buchführung.')
  const cut = years.find((y) => y.start < from && y.end >= from)
  const before = cut ? { start: cut.start, end: addDays(from, -1) } : from > last.end ? { start: addDays(last.end, 1), end: addDays(from, -1) } : null
  const gap = before && before.start <= before.end ? before : null
  if (gap && twelve(gap.start) < gap.end) return none(`Zwischen dem ${formatDate(last.end)} und dem neuen Beginn liegen mehr als zwölf Monate. Bitte einen früheren Beginn wählen.`)
  // A change to the calendar year or to the wine year lengthens the year before instead of leaving a short one.
  const longer = target === 'calendar' || target === 'september'
  const steps: YearStep[] = [
    ...(gap ? [{ ...gap, kind: twelve(gap.start) === gap.end ? ('full' as const) : longer ? ('rest' as const) : ('short' as const) }] : []),
    { start: from, end: twelve(from), kind: 'full' },
  ]
  return { from, steps, replaces: years.filter((y) => y.end >= from).map((y) => y.id), problem: null }
}
