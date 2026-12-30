import raw from '../../data/recht/fristen.json'
import { addDays, addMonths, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { nextWorkday } from '../tax/deadlines.ts'
import type { State } from '../tax/est.ts'

export interface PeriodRule {
  key: string
  label: string
  count: number
  unit: 'week' | 'month'
  strict: boolean
  law: string
  start: string
  latest?: number
  with?: string
  note?: string
  noShift?: boolean
}
interface Group {
  label: string
  periods: PeriodRule[]
}
const { $comment: _, ...groups } = raw as unknown as Record<string, Group> & { $comment: string }
export const periodGroups: Record<string, Group> = groups
export const periodRules: PeriodRule[] = Object.values(periodGroups).flatMap((g) => g.periods)
export const periodRule = (key: string): PeriodRule | undefined => periodRules.find((p) => p.key === key)

/** § 188 Abs. 2, 3 BGB: same weekday or same number; the last day when the month is shorter. */
export const periodEnd = (start: IsoDate, count: number, unit: 'day' | 'week' | 'month'): IsoDate => (unit === 'month' ? addMonths(start, count) : addDays(start, unit === 'week' ? 7 * count : count))

export interface ComputedPeriod {
  rule: PeriodRule
  /** Day of the event; § 187 Abs. 1 BGB: it does not count. */
  start: IsoDate
  /** End by the calendar. */
  statutory: IsoDate
  /** After § 222 Abs. 2 ZPO, § 193 BGB. */
  due: IsoDate
  /** Vorfrist on a working day. */
  notice: IsoDate
}
/** Notfristen get a Vorfrist of one week, periods for a statement of grounds two weeks. */
export function computePeriod(rule: PeriodRule, start: IsoDate, state: State): ComputedPeriod {
  const statutory = periodEnd(start, rule.count, rule.unit)
  const due = rule.noShift ? statutory : nextWorkday(statutory, state)
  return { rule, start, statutory, due, notice: noticeDay(due, rule.count >= 2 && rule.unit === 'month' ? 14 : 7) }
}
export function noticeDay(due: IsoDate, days: number): IsoDate {
  const day = addDays(due, -days)
  return addDays(day, -Math.max(0, weekday(day) - 5))
}
/** Without service of the full judgment the period starts at the latest some months after it was pronounced. */
export const latestStart = (rule: PeriodRule, pronounced: IsoDate): IsoDate | null => (rule.latest ? addMonths(pronounced, rule.latest) : null)

export const limitationKinds = {
  regular: { label: 'Regelmäßige Verjährung', law: '§§ 195, 199 Abs. 1 BGB', years: 3, yearEnd: true, start: 'Entstehung des Anspruchs und Kenntnis' },
  titled: { label: 'Titel (Urteil, Vollstreckungsbescheid, Vergleich)', law: '§ 197 Abs. 1 Nr. 3, 4, § 201 BGB', years: 30, yearEnd: false, start: 'Rechtskraft oder Errichtung des Titels' },
  titledInterest: { label: 'Künftige Zinsen aus einem Titel', law: '§ 197 Abs. 2, §§ 195, 199 BGB', years: 3, yearEnd: true, start: 'Entstehung der Zinsen' },
  sale: { label: 'Mängel beim Kauf', law: '§ 438 Abs. 1 Nr. 3, Abs. 2 BGB', years: 2, yearEnd: false, start: 'Ablieferung' },
  building: { label: 'Mängel an einem Bauwerk', law: '§ 634a Abs. 1 Nr. 2, Abs. 2 BGB', years: 5, yearEnd: false, start: 'Abnahme' },
  work: { label: 'Mängel bei Werkleistungen', law: '§ 634a Abs. 1 Nr. 1, Abs. 2 BGB', years: 2, yearEnd: false, start: 'Abnahme' },
  land: { label: 'Rechte an einem Grundstück', law: '§ 196, § 200 BGB', years: 10, yearEnd: false, start: 'Entstehung des Anspruchs' },
  rent: { label: 'Ersatz wegen Veränderung der Mietsache', law: '§ 548 Abs. 1 BGB', years: 0.5, yearEnd: false, start: 'Rückgabe der Mietsache' },
} as const
export type LimitationKind = keyof typeof limitationKinds

export interface Suspension {
  from: IsoDate
  /** Last suspended day; open: still running. */
  to: IsoDate | null
}
/**
 * End of the limitation. Suspended days are added (§ 209 BGB) when they lie inside the running period. Not moved to a working day,
 * so that the earlier date warns.
 */
export function limitationEnd(kind: LimitationKind, event: IsoDate, suspensions: Suspension[] = []): { start: IsoDate; end: IsoDate | null; suspended: number } {
  const rule = limitationKinds[kind]
  const start = rule.yearEnd ? `${event.slice(0, 4)}-12-31` : event
  let end = rule.yearEnd ? endOfMonth(addMonths(start, rule.years * 12)) : addMonths(start, rule.years * 12)
  let suspended = 0
  for (const s of [...suspensions].sort((a, b) => a.from.localeCompare(b.from))) {
    if (s.from > end) break
    if (s.to === null) return { start, end: null, suspended }
    const from = s.from > start ? s.from : addDays(start, 1)
    if (s.to < from) continue
    let days = 0
    for (let day = from; day <= s.to; day = addDays(day, 1)) days++
    suspended += days
    end = addDays(end, days)
  }
  return { start, end, suspended }
}
