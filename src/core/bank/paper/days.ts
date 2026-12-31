import { addDays, daysInMonth, diffDays, formatDate, type IsoDate, isDate, makeDate, monthNames, year } from '../../dates.ts'
import type { Balance, Entry } from './rows.ts'
import { type Day, dayIn, type PaperRow } from './tokens.ts'

/** The time a statement is about. */
export interface Period {
  from: IsoDate | null
  to: IsoDate | null
  /** Neither the period nor the balances have a year: the days are counted back from here, and that is only assumed. */
  assumed: IsoDate | null
  today: IsoDate
  unclear: string[]
}
type Printed = Pick<Day, 'y' | 'm' | 'd'>

const isoOf = (day: Printed, y: number): IsoDate => makeDate(day.y ?? y, day.m, day.d)
/** The same day of several years, as far as there is one. */
const each = (day: Printed, years: number[]) => [...new Set(years.map((y) => isoOf(day, y)))].filter(isDate)
/** The last such day that is not after the given one, and the first that is not before it. */
const before = (day: Printed, limit: IsoDate): IsoDate => each(day, Array.from({ length: 9 }, (_, i) => year(limit) - i)).find((d) => d <= limit || day.y !== null) ?? limit
const after = (day: Printed, limit: IsoDate): IsoDate => each(day, Array.from({ length: 9 }, (_, i) => year(limit) + i)).find((d) => d >= limit || day.y !== null) ?? limit
const near = (day: Printed, to: IsoDate): IsoDate => each(day, [year(to), year(to) - 1, year(to) + 1]).toSorted((a, b) => Math.abs(diffDays(a, to)) - Math.abs(diffDays(b, to)))[0] ?? to

const date = String.raw`(\d{1,2}\.\s?\d{1,2}\.\s?(?:\d{4}|\d\d)?|\d{1,2}\.\s?[A-Za-zä]{3,9}\s\d{4}|20\d\d-\d\d-\d\d)`
const period = new RegExp(String.raw`${date}\s*(?:-|–|bis(?: zum)?)\s*${date}`, 'i')

/** From what stands above the bookings and from the days of the balances. Small print names other days. */
export function periodOf(head: PaperRow[], [first, last]: (Balance | null)[], inYear: number | null, today: IsoDate): Period {
  const text = head.map((r) => r.text.replace(/\s+/g, ' ')).join('\n')
  const day = (word: string | undefined) => (word ? dayIn(word.replace(/\.\s/g, '.')) : null)
  const range = period.exec(text)
  const [start, end] = [day(range?.[1]), day(range?.[2])]
  const named = monthNames.findIndex((m) => new RegExp(`(?:auszug|abrechnung|zeitraum|monat)[^\\n]{0,30}${m}\\s20\\d\\d`, 'i').test(text))
  const monthYear = named >= 0 ? Number(new RegExp(`${monthNames[named]}\\s(20\\d\\d)`, 'i').exec(text)![1]) : null
  let to = end?.y != null ? isoOf(end, 0) : monthYear ? makeDate(monthYear, named + 1, daysInMonth(monthYear, named + 1)) : null
  let from = start && to ? before(start, to) : monthYear ? makeDate(monthYear, named + 1, 1) : null
  const [old, now] = [first?.day ?? null, last?.day ?? null]
  const [oldDay, newDay] = [old?.y ? isoOf(old, 0) : null, now?.y ? isoOf(now, 0) : null]
  const unclear: string[] = []
  if (from && to && ((newDay && (newDay < from || newDay > addDays(to, 7))) || (oldDay && (oldDay > to || diffDays(oldDay, from) > 366)))) {
    unclear.push(`Der Zeitraum ${formatDate(from)} bis ${formatDate(to)} passt nicht zu den Tagen der Bestände.`)
    from = to = null
  }
  to ??= newDay ?? (now && oldDay ? after(now, oldDay) : null)
  from ??= oldDay ?? (old && to ? before(old, to) : null)
  if (from && to && from > to) unclear.push(`Der Endbestand ist vom ${formatDate(to)}, der Anfangsbestand vom ${formatDate(from)}.`)
  const others = text.split(/\s/).flatMap((w) => dayIn(w) ?? []).flatMap((d) => (d.y === null ? [] : [isoOf(d, 0)])).filter((d) => d <= addDays(today, 31)).sort()
  const assumed = from || to ? null : (others.at(-1) ?? (inYear ? [makeDate(inYear, 12, 31), today].sort()[0]! : today))
  // Balances with a day but no year.
  if (assumed) [from, to] = [old && before(old, assumed), now && before(now, assumed)]
  return { from, to, assumed, today, unclear }
}

interface Dates {
  dates: [date: IsoDate, valueDate: IsoDate][]
  doubts: (string | null)[]
  /** Null when all are of one day. */
  newestFirst: boolean | null
}
/** Booking and value days with their year. */
export function datesOf(entries: Entry[], { from, to, assumed, today }: Period): Dates {
  const doubts = entries.map((): string | null => null)
  const booked = entries.map((e) => e.heading ?? e.days[0]!)
  const dates = entries.map((e, i): [IsoDate, IsoDate] => {
    const day = booked[i]!
    const inside = (d: IsoDate) => (!from || d >= from) && (!to || d <= to)
    let date: IsoDate
    if (assumed) {
      date = before(day, to ?? assumed)
      if (day.y === null) doubts[i] = 'Das Jahr steht nicht im Auszug.'
    } else {
      const fits = day.y === null && from && to ? each(day, Array.from({ length: Math.min(9, year(to) - year(from) + 1) }, (_, n) => year(from) + n)).filter(inside) : []
      date = fits[0] ?? (day.y !== null ? isoOf(day, 0) : to ? [before(day, to), from ? after(day, from) : null].filter((d) => d !== null).toSorted((a, b) => off(a) - off(b))[0]! : after(day, from!))
      if (fits.length > 1) doubts[i] = `Das Jahr ist nicht eindeutig: ${fits.map(formatDate).join(' oder ')}.`
    }
    if (!doubts[i] && !inside(date)) doubts[i] = from && to ? `Der Tag liegt nicht zwischen ${formatDate(from)} und ${formatDate(to)}.` : from ? `Der Tag liegt vor dem ${formatDate(from)}, dem Tag des Anfangsbestands.` : `Der Tag liegt nach dem ${formatDate(to)}, dem Tag des Endbestands.`
    if (!doubts[i] && date > addDays(today, 31)) doubts[i] = 'Der Tag liegt in der Zukunft.'
    if (!doubts[i] && Math.min(...e.days.map((d) => d.sure), day.sure) < 0.8) doubts[i] = 'Der Tag ist schlecht lesbar.'
    const other = e.days.find((d) => d !== day)
    return [date, other ? near(other, date) : date]
  })
  function off(d: IsoDate): number {
    return from && d < from ? diffDays(d, from) : to && d > to ? diffDays(to, d) : 0
  }
  const [a, b] = [dates[0]?.[0], dates.at(-1)?.[0]]
  const newestFirst = a === undefined || dates.every(([d]) => d === a) ? null : a > b!
  const follow = (x: IsoDate, y: IsoDate) => (newestFirst ? x >= y : x <= y)
  for (const [i, [d]] of dates.entries()) {
    const [x, y] = [dates[i - 1]?.[0], dates[i + 1]?.[0]]
    // One day out of line between two that follow each other is a day read wrong. Without its year a day a month out of line may be of another one.
    const jumps = x !== undefined && y !== undefined && follow(x, y) && !(follow(x, d) && follow(d, y))
    const back = booked[i]!.y === null && x !== undefined && !follow(x, d) && Math.abs(diffDays(x, d)) > 31
    if (jumps || back) doubts[i] ??= 'Der Tag passt nicht zu den Zeilen davor und danach.'
  }
  return { dates, doubts, newestFirst }
}
