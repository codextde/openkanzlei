import { addDays, addMonths, diffDays, endOfMonth, formatDate, type IsoDate, localDay, weekday } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { weekHours } from '../../../core/payroll/record.ts'
import type { Answers } from '../../../core/payroll/requestKinds.ts'
import { type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { amounts, before, monthOf, plain } from './requestAmounts.ts'
import type { SheetInput } from './requestParts.ts'
import { payrollSettings } from './settings.ts'
import { caseFor, cases } from './shortTime.ts'

/** Which settled periods the certificates of the EEL procedure name (Verfahrensbeschreibung EEL 3.5.3). */
export interface Period {
  from: IsoDate
  to: IsoDate
  gross: Cents
  net: Cents
  /** Hours the pay is for, and those of overtime. */
  hours: number
  extra: number
  /** Days without pay. */
  off: number
  surcharges: Cents
  /** Mark of the short-time work in it, 0 without. */
  mark: number
  /** Part of the month settled here, when the period ends inside it. */
  share?: number
  /** The month settled here; null when it was typed in or worked out for a part of a month. */
  month: string | null
}

/** Surcharges for nights, Sundays and holidays free of tax and contributions: the accident insurance counts them (3.10.4). */
const surcharges = (l: PayLine) => /^12(00|01|10|20|21)$/.test(l.nr) && l.tax === 'frei' && l.sv === 'frei'
export const hoursOf = (s: Slip, test: (nr: string) => boolean = () => true): number => s.lines.reduce((n, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && test(l.nr) ? n + (l.quantity ?? 0) : n), 0)
/** Marks for short-time work in the records: 1 normal, 2 seasonal, 3 in a transfer company, 4 Qualifizierungsgeld (3.4.10). */
const shortTimeMarks: Record<string, number> = { '6000': 1, '6001': 2, '6006': 3, '6070': 4 }
export const TRANSFER = 3
export const shortTimeOf = (s: Slip | undefined): number => Math.max(0, ...(s?.lines ?? []).map((l) => (l.shortTime || l.nr === '6070' ? (shortTimeMarks[l.nr] ?? 0) : 0)))

const training = new Set(['102', '105', '141', '144'])
/** Parental leave, also with part-time work, which payroll does not know as an absence. */
export function parentalLeaves(i: SheetInput): { start: IsoDate; end: IsoDate }[] {
  const own = i.person.shared.db.all<{ start: IsoDate; end: IsoDate }>(`SELECT start, "end" FROM hrAbsences WHERE employeeId = ? AND kind = 'parental' AND status = 'approved'`, [i.person.employee.id])
  const list = [...own, ...i.absences.filter((a) => a.kind === 'parental')].sort((a, b) => a.start.localeCompare(b.start))
  return list.reduce<{ start: IsoDate; end: IsoDate }[]>((all, a) => {
    const last = all.at(-1)
    if (last && a.start <= addDays(last.end, 1)) last.end = a.end > last.end ? a.end : last.end
    else all.push({ start: a.start, end: a.end })
    return all
  }, [])
}
/** From when on the pay counts: the first day, the first one after training, or after a parental leave; during the leave and on the day after it, the months before it (3.5.3). */
function limits(i: SheetInput, day: IsoDate): { from: IsoDate; until: string } {
  const start = i.person.recordOn(day).start
  const job = i.person.history.map((c) => c.validFrom).filter((d) => d > start && d <= day && training.has(i.person.recordOn(addDays(d, -1)).personGroup) && !training.has(i.person.recordOn(d).personGroup)).at(-1) ?? start
  const leave = parentalLeaves(i).findLast((l) => l.start <= day)
  if (!leave) return { from: job, until: '9999-12' }
  return leave.end >= addDays(day, -1) ? { from: job, until: monthOf(leave.start) } : { from: job > leave.end ? job : addDays(leave.end, 1), until: '9999-12' }
}

/** First day on which a month was closed. */
export const closedOn = (i: SheetInput): Map<string, IsoDate> =>
  new Map(i.person.shared.db.all<{ month: string; day: string | null }>("SELECT month, MIN(lockedAt) AS day FROM payRuns WHERE clientId = ? AND status = 'locked' GROUP BY month", [i.client.id]).map((r) => [r.month, localDay(r.day) ?? '9999-12-31']))

function periodOf(i: SheetInput, month: string, slip: Slip, since: IsoDate): Period {
  const from = since > slip.days.from ? since : slip.days.from
  const paid = [...monthDays(i.person.record(month), month, i.absences).paidDates].filter((d) => d >= from && d <= slip.days.to).length
  return { from, to: slip.days.to, ...amounts(i, month, plain), hours: hoursOf(slip), extra: hoursOf(slip, (nr) => nr === '1100'), off: diffDays(from, slip.days.to) + 1 - paid, surcharges: sumLines(slip.lines, surcharges), mark: shortTimeOf(slip), month }
}
/** The job or the return is so young that no month before was settled: the pay up to the day before, by the days with pay (3.5.5). */
function firstDays(i: SheetInput, from: IsoDate, day: IsoDate): Period | null {
  const month = monthOf(day)
  const slip = i.person.known.get(month)?.slip
  if (!slip || monthOf(from) !== month || from >= day) return null
  const e = i.person.record(month)
  const paid = [...monthDays(e, month, i.absences).paidDates].filter((d) => d >= from && d <= slip.days.to)
  // The way the firm works out a part of a month.
  const working = payrollSettings(i.client).partial === 'workdays' || e.payKind === 'hourly'
  const weight = (list: IsoDate[]) => (working && weekHours(e) ? list.reduce((n, d) => n + e.week[weekday(d) - 1]!, 0) : list.length)
  const days = paid.filter((d) => d < day)
  const first = days.length
  if (!weight(days)) return null
  const whole = periodOf(i, month, slip, from)
  const part = (n: number) => (n * weight(days)) / weight(paid)
  const to = addDays(day, -1)
  return { from, to, gross: Math.round(part(whole.gross)), net: Math.round(part(whole.net)), hours: Math.round(part(whole.hours) * 100) / 100, extra: 0, off: diffDays(from, to) + 1 - first, surcharges: Math.round(part(whole.surcharges)), mark: 0, share: part(1), month: null }
}
/** Periods from the program used before, as typed in, newest first. */
export const typedPeriods = (a: Answers): Period[] =>
  (a.earlier === true && Array.isArray(a.earlierPay) ? a.earlierPay : []).filter((p) => p.from && p.to).map((p) => ({
    from: String(p.from), to: String(p.to), gross: Number(p.gross ?? 0), net: Number(p.net ?? 0), hours: Number(p.hours ?? 0), extra: Number(p.extra ?? 0), off: Number(p.off ?? 0), surcharges: Number(p.surcharges ?? 0), mark: 0, month: null,
  })).sort((a, b) => b.from.localeCompare(a.from))
/** The job is older than what this program knows of the last twelve months. */
export function unknownBefore(i: SheetInput, day: IsoDate): string | null {
  const [first] = [...i.person.known.keys(), ...i.person.earlier.map(([m]) => m)].sort()
  const needed = before(monthOf(day), 12)
  const start = monthOf(i.person.recordOn(day).start)
  return first && first > needed && start < first ? first : null
}

export interface Chosen {
  periods: Period[]
  /** Slip of the first period, when it was settled here. */
  slip: Slip | null
  /** Last month the figures of a year end with. */
  last: string
  /** Mark of the short-time work on the day itself or in months that were left out, 0 without. */
  mark: number
  gaps: string[]
  warnings: string[]
}
/** `office`: whose benefit it is; a month's pay for a Übergangsgeld comes from before the short-time work. */
export function choosePeriods(i: SheetInput, day: IsoDate, payType: string, office: 'health' | 'pension'): Chosen {
  const { from, until } = limits(i, day)
  const [month, start] = [monthOf(day), i.person.recordOn(day).start]
  const known = [...i.person.known].map(([m, k]): [string, Slip] => [m, k.slip]).filter(([m]) => m < month).sort(([a], [b]) => b.localeCompare(a))
  const paid = known.filter(([m, s]) => (s.sv.regular > 0 || shortTimeOf(s) === TRANSFER) && m >= monthOf(from) && m <= until)
  const closed = closedOn(i)
  const base = i.answers.base ? monthOf(String(i.answers.base)) : null
  const inTime = paid.find(([m]) => closed.get(m)! < day)?.[0]
  const list = paid.filter(([m]) => m <= (base ?? inTime ?? month))
  const now = i.person.known.get(month)?.slip
  const during = shortTimeOf(now ?? known[0]?.[1])
  // Who falls ill in a month with short-time work gets the last month without it; the two before it may have some. In a transfer company the last month counts as it was.
  const skip = office === 'pension' ? payType === '2' && Boolean(during || shortTimeOf(list[0]?.[1])) : Boolean(during) && during !== TRANSFER
  const at = Math.max(0, skip ? list.findIndex(([, s]) => !shortTimeOf(s)) : 0)
  const own = list.slice(at, at + 3).map(([m, s]) => periodOf(i, m, s, from))
  const typed = typedPeriods(i.answers).filter((p) => p.to < (own.at(-1)?.from ?? day))
  const young = own.length || typed.length ? null : firstDays(i, from, day)
  const periods = [...own, ...typed, ...(young ? [young] : [])].slice(0, 3)
  return {
    periods, slip: list[at]?.[1] ?? (young && now ? now : null), last: periods[0] ? monthOf(periods[0].to) : before(month, 1), mark: during || (at ? shortTimeOf(list[0]![1]) : 0),
    gaps: periods.length ? [] : [from > start ? `Abgerechneter Monat seit dem ${formatDate(from)}` : 'Abgerechneter Monat vor diesem Tag'],
    warnings: [
      !base && !inTime && own.length ? 'Vor diesem Tag war hier noch kein Monat abgeschlossen. Bitte prüfen Sie den Abrechnungszeitraum und wählen Sie sonst einen anderen Monat.' : '',
      young ? 'Vor diesem Tag ist kein ganzer Monat abgerechnet. Das Entgelt ist nach den bezahlten Tagen aus dem laufenden Monat gerechnet, bitte prüfen.' : '',
    ].filter(Boolean),
  }
}

export interface ShortTimeSpan { mark: number; start: IsoDate; end: IsoDate | null }
/** From the first month in which the person had the money to the end of the approval, or of the last such month when the illness began in one without it (3.4.11, 3.4.12). */
export function shortTimeSpan(i: SheetInput, day: IsoDate): ShortTimeSpan {
  const month = monthOf(day)
  const now = i.person.known.get(month)?.slip
  const months = [...i.person.known].filter(([m, k]) => m <= month && shortTimeOf(k.slip)).map(([m]) => m).sort().reverse()
  // Months in a row; a break of three months begins a new time (§ 104 Abs. 3 SGB III).
  const end = months.findIndex((m, n) => n > 0 && m < before(months[n - 1]!, 3))
  const run = end < 0 ? months : months.slice(0, end)
  const e = i.person.recordOn(day)
  const mark = shortTimeOf(i.person.known.get(run[0] ?? '')?.slip) || 1
  if (mark === 4) return { mark, start: `${run.at(-1) ?? month}-01`, end: e.qualification?.end ?? endOfMonth(`${run[0]!}-01`) }
  const own = caseFor(cases(i.person.shared.db, i.client.id).filter((c) => (c.kind === 'transfer') === (mark === TRANSFER) && c.start <= day), e)
  const during = now ? run[0] === month : true
  if (mark === TRANSFER && !own && e.transfer) return { mark, start: `${run.at(-1) ?? month}-01`, end: e.transfer.end }
  return { mark, start: `${run.at(-1) ?? month}-01`, end: during ? (own ? (own.end ?? endOfMonth(addMonths(own.start, 11))) : null) : endOfMonth(`${run[0]!}-01`) }
}
