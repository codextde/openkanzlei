import { addDays, addMonths, diffDays, year, type IsoDate } from '../dates.ts'
import { round, type Cents } from '../money.ts'
import abroad from '../../data/reisekosten.json' with { type: 'json' }
import payroll from '../../data/lohn/params.json' with { type: 'json' }
import { minutesBetween, type LocalTime } from './worktime.ts'

type Row = [place: string, full: number, part: number, night: number]
const years = abroad.jahre as unknown as Record<string, { quelle: { name: string }; laender: Record<string, Row[]> }>
const same = abroad.meta.gleichgestellt as unknown as Record<string, [string, string]>
const home = payroll.jahre as unknown as Record<string, { reisekosten: { ganzerTag: number; anUndAbreise: number; ueber8Stunden: number; kuerzungFruehstueck: number; pkwJeKm: number; andereKfzJeKm: number; uebernachtungPauschale: number } }>

const newest = (all: Record<string, unknown>, y: number) => (all[y] ? String(y) : Object.keys(all).sort().filter((k) => Number(k) <= y).at(-1) ?? Object.keys(all).sort()[0]!)

export interface Rate {
  full: Cents
  part: Cents
  night: Cents
  /** Letter the rate comes from; null for Germany (law). */
  source: string | null
  /** The rates of the year are not published here yet; those of the year before are used. */
  provisional: boolean
}
export const germany = 'Deutschland'

/** Countries with their places, for the choice in a form. */
export function countries(y: number): { country: string; places: string[] }[] {
  const list = years[newest(years, y)]!.laender
  return [
    { country: germany, places: [] },
    ...Object.entries(list).map(([country, rows]) => ({ country, places: rows.map((r) => r[0]).filter(Boolean) })),
    ...Object.keys(same).map((country) => ({ country, places: [] })),
  ].sort((a, b) => (a.country === germany ? -1 : b.country === germany ? 1 : a.country.localeCompare(b.country, 'de')))
}

export function rateFor(date: IsoDate, country: string, place = ''): Rate {
  const y = year(date)
  if (country === germany) {
    const r = home[newest(home, y)]!.reisekosten
    return { full: r.ganzerTag, part: r.anUndAbreise, night: r.uebernachtungPauschale, source: null, provisional: !home[y] }
  }
  const data = years[newest(years, y)]!
  const [name, at] = same[country] ?? [country, place]
  const rows = data.laender[name] ?? data.laender[abroad.meta.andereLaender]!
  const row = rows.find((r) => r[0] === at) ?? rows.find((r) => r[0] === '')!
  return { full: row[1], part: row[2], night: row[3], source: data.quelle.name, provisional: !years[y] }
}
export const kmRate = (date: IsoDate, vehicle: 'car' | 'other'): Cents => {
  const r = home[newest(home, year(date))]!.reisekosten
  return vehicle === 'car' ? r.pkwJeKm : r.andereKfzJeKm
}

export interface TripDay {
  date: IsoDate
  /** Place reached before midnight; on the last day the last place of work. */
  country: string
  place?: string
  /** Meals the employer gave or paid. */
  breakfast?: boolean
  lunch?: boolean
  dinner?: boolean
  /** What the employee paid for these meals. */
  paidForMeals?: { breakfast?: Cents; lunch?: Cents; dinner?: Cents }
  /** Lodging of the night after this day: with a receipt, the lump sum, or free. */
  night?: 'receipt' | 'flat' | 'free'
}
export interface TripInput {
  start: LocalTime
  end: LocalTime
  days: TripDay[]
  /** false: worked through the night without a bed. */
  overnight?: boolean
  /** Days at the same place of work from which the three months are over. */
  expired?: ReadonlySet<IsoDate>
}
export interface AllowanceDay extends TripDay {
  kind: 'full' | 'part' | 'none'
  base: Cents
  cut: Cents
  amount: Cents
  nightAmount: Cents
  note: string | null
}

/** § 9 Abs. 4a EStG: allowances for meals and lump sums for the nights, day by day. */
export function allowances(trip: TripInput): AllowanceDay[] {
  const first = trip.start.slice(0, 10)
  const last = trip.end.slice(0, 10)
  const minutes = minutesBetween(trip.start, trip.end)
  const single = first === last || trip.overnight === false
  // Without a bed the hours of both days are added up and count for the day with the bigger part.
  const singleDay = first === last ? first : minutesBetween(trip.start, `${last}T00:00`) >= minutesBetween(`${last}T00:00`, trip.end) ? first : last
  return trip.days.filter((d) => d.date >= first && d.date <= last).map((d) => {
    const rate = rateFor(d.date, d.country, d.place)
    let kind: AllowanceDay['kind'] = single ? (d.date === singleDay && minutes > 480 ? 'part' : 'none') : d.date === first || d.date === last ? 'part' : 'full'
    let note: string | null = kind === 'none' && single && d.date === singleDay ? 'Nicht mehr als 8 Stunden unterwegs' : null
    if (kind !== 'none' && trip.expired?.has(d.date)) (kind = 'none', note = 'Dreimonatsfrist abgelaufen')
    const base = kind === 'full' ? rate.full : kind === 'part' ? rate.part : 0
    const meal = (given: boolean | undefined, percent: number, paid = 0) => (given ? Math.max(0, round((rate.full * percent) / 100) - paid) : 0)
    // The cut always starts from the rate for a whole day.
    const cut = Math.min(base, meal(d.breakfast, 20, d.paidForMeals?.breakfast) + meal(d.lunch, 40, d.paidForMeals?.lunch) + meal(d.dinner, 40, d.paidForMeals?.dinner))
    const nightAmount = d.night === 'flat' && d.date !== last ? rate.night : 0
    return { ...d, kind, base, cut, amount: base - cut, nightAmount, note }
  })
}

/**
 * § 9 Abs. 4a Satz 6, 7 EStG: after three months at the same place of work the allowance ends; four weeks away start it again.
 * The three months only begin once the place is visited on three days of a week.
 */
export function expiredDays(visits: IsoDate[]): Set<IsoDate> {
  const days = [...new Set(visits)].sort()
  const out = new Set<IsoDate>()
  let since: IsoDate | null = null
  let previous: IsoDate | null = null
  for (const d of days) {
    if (previous && diffDays(previous, d) > 28) since = null
    if (!since && days.filter((x) => x >= d && x < addDays(d, 7)).length >= 3) since = d
    if (since && d >= addMonths(since, 3)) out.add(d)
    previous = d
  }
  return out
}

/** Days from the first to the last, with what is known of the day before. */
export function tripDays(start: LocalTime, end: LocalTime, country = germany, place = ''): TripDay[] {
  const out: TripDay[] = []
  for (let d = start.slice(0, 10); d <= end.slice(0, 10); d = addDays(d, 1)) out.push({ date: d, country, place, night: d < end.slice(0, 10) ? 'receipt' : undefined })
  return out
}
