import { addDays, addMonths, makeDate, year as yearOf, type IsoDate } from '../dates.ts'
import { round } from '../money.ts'

/** Leave after BUrlG, JArbSchG, § 208 SGB IX and § 17 BEEG. */

/** Months of the employment that are complete between two days, counted from the first day on. */
export function fullMonths(from: IsoDate, to: IsoDate): number {
  let n = 0
  while (addDays(addMonths(from, n + 1), -1) <= to) n++
  return n
}

/** § 5 Abs. 2 BUrlG: half a day and more becomes a day; smaller fractions stay as they are (BAG 8 AZR 730/87). */
export const roundLeave = (days: number): number => {
  const exact = round(days, 4)
  const whole = Math.floor(exact)
  return exact - whole >= 0.5 ? whole + 1 : round(exact, 2)
}

/** 24 working days on a six-day week, more for young people by their age on 1 January. */
export function statutoryLeave(daysPerWeek: number, year: number, birthDate?: IsoDate | null): number {
  const start = makeDate(year, 1, 1)
  const under = (age: number) => Boolean(birthDate) && addMonths(birthDate!, age * 12) > start
  const base = under(16) ? 30 : under(17) ? 27 : under(18) ? 25 : 24
  return roundLeave((base * daysPerWeek) / 6)
}

export interface LeaveInput {
  year: number
  start: IsoDate
  end?: IsoDate | null
  /** Agreed days for a whole year, for the week worked in the section. Sections follow a change of the weekly working days. */
  sections: { from: IsoDate; days: number; daysPerWeek: number }[]
  birthDate?: IsoDate | null
  /** Severely disabled (50 or more, not the equal status) from and until. */
  disabled?: { from?: IsoDate | null; until?: IsoDate | null } | null
  /** Whole calendar months of parental leave without part-time work, when the employer declares the cut. */
  parentalMonths?: number
  /** The contract grants the agreed days only pro rata in the first and last year. */
  proRata?: boolean
}
export interface Leave {
  /** Minimum by law. */
  statutory: number
  agreed: number
  disabled: number
  parentalCut: number
  total: number
  /** Twelfths of the year; 12 for a whole year. */
  twelfths: number
  notes: string[]
}

/** Entitlement of one calendar year. */
export function leaveOf(i: LeaveInput): Leave {
  const first = makeDate(i.year, 1, 1)
  const last = makeDate(i.year, 12, 31)
  const from = i.start > first ? i.start : first
  const to = i.end && i.end < last ? i.end : last
  const notes: string[] = []
  if (from > to) return { statutory: 0, agreed: 0, disabled: 0, parentalCut: 0, total: 0, twelfths: 0, notes }

  const waitingOver = addMonths(i.start, 6)
  const leaves = Boolean(i.end) && i.end! <= last
  const partial = waitingOver > (leaves ? i.end! : last) || (leaves && i.end! <= makeDate(i.year, 6, 30))
  const months = Math.min(12, fullMonths(from, to))
  const wholeYear = i.start <= first && !leaves
  if (!wholeYear) notes.push(partial ? `Teilurlaub: ${months} volle Monate (§ 5 Abs. 1 BUrlG)` : 'Voller gesetzlicher Urlaub: Wartezeit erfüllt (§ 4 BUrlG)')

  // Days per section, weighted by its length.
  const sorted = [...i.sections].sort((a, b) => a.from.localeCompare(b.from))
  const parts = sorted
    .map((s, n) => ({ ...s, a: s.from > from || n > 0 ? (s.from > from ? s.from : from) : from, b: sorted[n + 1] ? addDays(sorted[n + 1]!.from, -1) : to }))
    .map((s) => ({ ...s, b: s.b < to ? s.b : to }))
    .filter((s) => s.a <= s.b)
  const length = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1
  const all = parts.reduce((n, s) => n + length(s.a, s.b), 0)
  const mean = (value: (s: (typeof parts)[number]) => number) => parts.reduce((n, s) => n + (value(s) * length(s.a, s.b)) / all, 0)
  if (parts.some((s) => s.daysPerWeek !== parts[0]!.daysPerWeek)) notes.push('Wochentage geändert: nach Zeitabschnitten umgerechnet (BAG 9 AZR 406/17)')

  const fullLaw = mean((s) => statutoryLeave(s.daysPerWeek, i.year, i.birthDate))
  const statutory = roundLeave(partial ? (fullLaw * months) / 12 : fullLaw)
  const fullAgreed = mean((s) => s.days)
  const agreedShare = partial || (!wholeYear && (i.proRata ?? true)) ? roundLeave((fullAgreed * months) / 12) : roundLeave(fullAgreed)
  const agreed = Math.max(statutory, agreedShare)
  if (agreed > agreedShare && !wholeYear) notes.push('Auf den gesetzlichen Mindesturlaub angehoben')

  let disabled = 0
  if (i.disabled) {
    const a = i.disabled.from && i.disabled.from > from ? i.disabled.from : from
    const b = i.disabled.until && i.disabled.until < to ? i.disabled.until : to
    const perYear = mean((s) => s.daysPerWeek)
    if (a <= b) {
      const whole = a === from && b === to
      disabled = whole ? roundLeave(partial ? (perYear * months) / 12 : perYear) : roundLeave((perYear * fullMonths(a, b)) / 12)
      notes.push('Zusatzurlaub bei Schwerbehinderung (§ 208 SGB IX)')
    }
  }
  const before = agreed + disabled
  const parentalCut = i.parentalMonths ? round((before * Math.min(12, i.parentalMonths)) / 12, 2) : 0
  if (parentalCut) notes.push(`Kürzung um ${i.parentalMonths} volle Monate Elternzeit (§ 17 BEEG)`)
  return { statutory, agreed, disabled, parentalCut, total: roundLeave(before - parentalCut), twelfths: partial || !wholeYear ? months : 12, notes }
}

/** What happens to days that are left at the end of the year. */
export interface CarryRule {
  /** none: they lapse on 31 December. march: they may be taken until 31 March. always: they never lapse. */
  policy: 'none' | 'march' | 'always'
  /** Day the employer told the person how many days are left and when they lapse. */
  informedAt?: IsoDate | null
  /** Ill until the end of the year or longer. */
  sickAtYearEnd?: boolean
  /** Maternity protection or parental leave ran at the end of the year; day it ended. */
  protectedUntil?: IsoDate | null
}
export function carryUntil(year: number, rule: CarryRule): { until: IsoDate | null; reason: string } {
  if (rule.protectedUntil) return { until: makeDate(yearOf(rule.protectedUntil) + 1, 12, 31), reason: 'Mutterschutz oder Elternzeit: bis Ende des Folgejahres nach der Rückkehr (§ 24 MuSchG, § 17 BEEG)' }
  if (rule.policy === 'always') return { until: null, reason: 'Verfällt nach Ihrer Regel nicht' }
  if (!rule.informedAt || yearOf(rule.informedAt) > year) return { until: null, reason: 'Verfällt nicht, weil der Hinweis auf den Resturlaub fehlt (BAG 9 AZR 423/16)' }
  if (rule.sickAtYearEnd) return { until: makeDate(year + 2, 3, 31), reason: 'Langzeitkrank: 15 Monate nach dem Urlaubsjahr' }
  if (rule.policy === 'none') return { until: makeDate(year, 12, 31), reason: 'Verfällt zum Jahresende (§ 7 Abs. 3 BUrlG)' }
  return { until: makeDate(year + 1, 3, 31), reason: 'Übertragen bis 31. März (§ 7 Abs. 3 BUrlG)' }
}

export interface LeaveYear {
  year: number
  entitlement: number
  /** Correction by hand. */
  adjustment: number
  /** Days brought in from before the first year kept here. */
  opening?: number
  carry: { until: IsoDate | null; reason: string }
}
export interface LeaveAccount {
  year: number
  entitlement: number
  adjustment: number
  carried: number
  /** Part of `carried` that lapsed. */
  lapsed: number
  /** The day the carried days lapse, when some are left. */
  carriedUntil: IsoDate | null
  taken: number
  /** Approved days that lie ahead. */
  planned: number
  rest: number
}

/** Runs through the years: the days that lapse first are used first. */
export function leaveAccounts(years: LeaveYear[], taken: { date: IsoDate; days: number }[], asOf: IsoDate): LeaveAccount[] {
  interface Lot { left: number; until: IsoDate | null; year: number }
  let lots: Lot[] = []
  const events = [...taken].sort((a, b) => a.date.localeCompare(b.date))
  const order = (a: Lot, b: Lot) => (a.until ?? '9999').localeCompare(b.until ?? '9999') || a.year - b.year
  return [...years].sort((a, b) => a.year - b.year).map((y) => {
    const first = makeDate(y.year, 1, 1)
    const last = makeDate(y.year, 12, 31)
    lots = lots.filter((l) => l.left !== 0 && (!l.until || l.until >= first))
    if (y.opening) lots.push({ left: y.opening, until: null, year: y.year - 1 })
    const carried = lots.reduce((n, l) => n + l.left, 0)
    lots.push({ left: y.entitlement + y.adjustment, until: null, year: y.year })
    let done = 0
    let planned = 0
    for (const e of events.filter((e) => e.date >= first && e.date <= last)) {
      let need = e.days
      if (e.date <= asOf) done += e.days
      else planned += e.days
      const open = lots.filter((l) => !l.until || l.until >= e.date).sort((a, b) => (a.year < y.year ? 0 : 1) - (b.year < y.year ? 0 : 1) || order(a, b))
      for (const lot of open) {
        const use = Math.min(need, Math.max(0, lot.left))
        lot.left -= use
        need -= use
      }
      if (need > 0) lots.at(-1)!.left -= need
    }
    const until = asOf < last ? asOf : last
    const lapsed = lots.filter((l) => l.year < y.year && l.until && l.until < until).reduce((n, l) => n + l.left, 0)
    const waiting = lots.filter((l) => l.year < y.year && l.left > 0 && l.until && l.until >= until)
    const rest = lots.filter((l) => !(l.year < y.year && l.until && l.until < until)).reduce((n, l) => n + l.left, 0)
    lots = lots.filter((l) => l.year === y.year || !l.until || l.until > last)
    const own = lots.at(-1)!
    // Days taken in advance are not forgiven.
    own.until = own.left < 0 ? null : y.carry.until
    const lost = asOf > last && own.until && own.until <= last ? own.left : 0
    return { year: y.year, entitlement: round(y.entitlement, 2), adjustment: y.adjustment, carried: round(carried, 2), lapsed: round(lapsed + lost, 2), carriedUntil: waiting[0]?.until ?? null, taken: round(done, 2), planned: round(planned, 2), rest: round(rest - lost, 2) }
  })
}
