import { addDays, addMonths, endOfMonth, type IsoDate, makeDate, monthsBetween, startOfMonth, year } from '../dates.ts'

/** A fiscal year in whole months; a short one has fewer than twelve (§ 8b EStDV). */
export interface FiscalPeriod {
  /** Calendar year it starts in. A second one that starts in the same calendar year gets a decimal: 2026, 2026.1, 2027. */
  year: number
  name: string
  from: IsoDate
  to: IsoDate
  months: number
  /** Counts the years; only differences mean something. */
  index: number
}
export interface FiscalCalendar {
  at(date: IsoDate): FiscalPeriod
  /** The year n years later, or earlier. */
  shift(period: FiscalPeriod, n: number): FiscalPeriod
}

const yearLater = (from: IsoDate): IsoDate => addDays(addMonths(from, 12), -1)

/** The fiscal years of a business. Before the first and after the last known one it goes on with twelve months each. */
export function fiscalCalendar(known: readonly { start: IsoDate; end: IsoDate }[]): FiscalCalendar {
  const open = known.map((y) => ({ from: startOfMonth(y.start), to: endOfMonth(y.end) })).sort((a, b) => a.from.localeCompare(b.from))
  const later: FiscalPeriod[] = []
  const earlier: FiscalPeriod[] = []
  const period = (from: IsoDate, to: IsoDate, number: number, index: number): FiscalPeriod =>
    ({ year: number, name: year(from) === year(to) ? String(year(from)) : `${year(from)}/${to.slice(2, 4)}`, from, to, months: monthsBetween(from, to) + 1, index })
  const grow = () => {
    const last = later.at(-1)
    const from = last ? addDays(last.to, 1) : open[0]!.from
    while (open[0] && open[0].to < from) open.shift()
    const next = open[0]
    const fits = next !== undefined && next.from <= from
    const to = fits ? next.to : [yearLater(from), ...(next ? [addDays(next.from, -1)] : [])].sort()[0]!
    if (fits) open.shift()
    later.push(period(from, to, last && Math.floor(last.year) === year(from) ? Math.round(last.year * 10 + 1) / 10 : year(from), later.length))
  }
  const byIndex = (index: number): FiscalPeriod => {
    while (later.length <= index) grow()
    while (earlier.length < -index) {
      const from = addMonths((earlier.at(-1) ?? later[0]!).from, -12)
      earlier.push(period(from, yearLater(from), year(from), -earlier.length - 1))
    }
    return index < 0 ? earlier[-index - 1]! : later[index]!
  }
  grow()
  return {
    at(date) {
      let p = later[0]!
      while (date > p.to) p = byIndex(p.index + 1)
      while (date < p.from) p = byIndex(p.index - 1)
      return p
    },
    shift: (p, n) => byIndex(p.index + n),
  }
}

/** Twelve months each from the same month on. */
export const regularCalendar = (startMonth = 1): FiscalCalendar => fiscalCalendar([{ start: makeDate(2020, startMonth, 1), end: yearLater(makeDate(2020, startMonth, 1)) }])
