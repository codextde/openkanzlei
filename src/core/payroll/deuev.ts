import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { Place } from '../tax/deadlines.ts'
import { dueBy } from './due.ts'
import type { MonthAbsence } from './month.ts'
import type { AbsenceKind, EmployeeRecord } from './record.ts'
import { seaGroup } from './sea.ts'
import { accidentPay, type Slip } from './slip.ts'

/** Notifications of an employment after the DEÜV; the numbers are the official reasons (Abgabegründe). */
export const noticeReasons = {
  '10': 'Anmeldung: Beginn der Beschäftigung',
  '11': 'Anmeldung: Wechsel der Krankenkasse',
  '12': 'Anmeldung: Wechsel der Beitragsgruppe',
  '13': 'Anmeldung: sonstige Gründe',
  '17': 'Beginn der Elternzeit',
  '20': 'Sofortmeldung',
  '30': 'Abmeldung: Ende der Beschäftigung',
  '31': 'Abmeldung: Wechsel der Krankenkasse',
  '32': 'Abmeldung: Wechsel der Beitragsgruppe',
  '33': 'Abmeldung: sonstige Gründe',
  '34': 'Abmeldung: Unterbrechung länger als ein Monat',
  '37': 'Ende der Elternzeit',
  '40': 'An- und Abmeldung zugleich',
  '49': 'Abmeldung wegen Todes',
  '50': 'Jahresmeldung',
  '51': 'Unterbrechungsmeldung: Bezug von Entgeltersatzleistungen',
  '52': 'Unterbrechungsmeldung: Elternzeit',
  '54': 'Sondermeldung: einmalig gezahltes Entgelt',
  '55': 'Störfall: Wertguthaben ausgezahlt',
  '57': 'Gesonderte Meldung für die Rentenversicherung',
  '92': 'UV-Jahresmeldung',
} as const
export type NoticeReason = keyof typeof noticeReasons

export interface NoticeDraft {
  reason: NoticeReason
  start: IsoDate
  end: IsoDate | null
  due: IsoDate
  /** Day named by the law, when a weekend or holiday moves it. */
  moved?: IsoDate | null
  personGroup: string
  contributionGroup: string
  insurer: string | null
  /** Contributable pay in full euros; null for registrations. */
  pay: number | null
  /** Pay the pension is calculated from, when the reduced contributions of the Übergangsbereich apply. */
  pensionPay: number | null
  /** 0 no, 1 all months, 2 some months in the Übergangsbereich. */
  midijob: 0 | 1 | 2
  /** Accident insurance: hours of the year. */
  hours?: number
  /** End of parental leave: its first day. */
  leaveFrom?: IsoDate
}

export interface NoticeInput {
  /** Where the holidays come from. */
  place: Place
  /** Record on a day. */
  record: (day: IsoDate) => EmployeeRecord
  /** Days on which master data changed. */
  changes: IsoDate[]
  absences: MonthAbsence[]
  /** Effective pay slips by month. */
  slips: Map<string, Slip>
  /** Yearly limit of the accident insurance. */
  accidentCap?: (year: number) => Cents | null
  /** Events before this month are not reported from here. */
  since: string
  /** Last month that is locked: up to here the pay is certain. */
  until: string
  today: IsoDate
  instant: boolean
  insurer: (e: EmployeeRecord) => string | null
  /** Times under the social security of another state. */
  foreign?: { start: IsoDate; end: IsoDate }[]
  /** Last days of the months the pension insurance asked for (§ 194 SGB VI). */
  asked?: IsoDate[]
}

const euro = (cents: Cents) => Math.floor(cents / 100 + 0.5)

/** Pay for pension insurance in the months from … to …, as reported to the funds. */
function payOf(i: NoticeInput, from: IsoDate, to: IsoDate) {
  let pay = 0
  let pension = 0
  let reduced = 0
  let months = 0
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const s = i.slips.get(m)
    if (!s) continue
    months++
    const year = Number(m.slice(0, 4))
    // Partial retirement and short-time work have a second line for pay the employer pays contributions for alone.
    const rv = s.sv.lines.filter((l) => l.branch === 'rv' && l.year === year && !l.credit)
    const amount = rv.length ? rv.reduce((n, l) => n + l.basis, 0) : s.sv.counted.rvAlv
    pay += amount
    pension += s.sv.midijob ? s.sv.counted.rvAlv : amount
    if (s.sv.midijob) reduced++
  }
  return { pay: euro(pay), pensionPay: reduced ? euro(pension) : null, midijob: (reduced === 0 ? 0 : reduced === months ? 1 : 2) as 0 | 1 | 2 }
}

const soon = (day: IsoDate) => addDays(day, 42)
const interrupting: AbsenceKind[] = ['sick', 'maternity', 'childSick', 'parental', 'unpaid', 'unexcused']

/** Interruptions of at least one calendar month without pay. */
function interruptions(i: NoticeInput) {
  // No branch is insured in Germany any more: reason 30, and 10 when the person is back.
  const abroad = (i.foreign ?? []).map((f) => ({ reason: '30' as const, lastDay: addDays(f.start, -1), back: addDays(f.end, 1) }))
  const result: { reason: '51' | '52' | '34' | '30'; lastDay: IsoDate; back: IsoDate }[] = [...abroad]
  for (const a of i.absences) {
    if (!interrupting.includes(a.kind) || abroad.some((f) => a.start > f.lastDay && a.start < f.back)) continue
    // Continued pay for six weeks comes first.
    const begins = a.kind === 'sick' ? addDays(a.start, 42) : a.start
    const firstFull = begins.endsWith('-01') ? begins : `${addMonths(begins, 1).slice(0, 7)}-01`
    if (a.kind === 'unpaid' || a.kind === 'unexcused') {
      const month = addDays(addMonths(a.start, 1), -1)
      if (a.end > month) result.push({ reason: '34', lastDay: month, back: addDays(a.end, 1) })
    } else if (a.end >= endOfMonth(firstFull)) result.push({ reason: a.kind === 'parental' ? '52' : '51', lastDay: addDays(begins, -1), back: addDays(a.end, 1) })
  }
  return result
}

/** Every notification that is due for one employment, from its data and pay slips. */
export function notices(i: NoticeInput): NoticeDraft[] {
  const first = i.record('9999-12-31')
  const { start, end } = first
  if (!first.personGroup) return []
  const list: NoticeDraft[] = []
  const sinceDay = `${i.since}-01`
  const lastCertain = endOfMonth(`${i.until}-01`)
  const keys = (day: IsoDate) => {
    const e = i.record(day)
    return { personGroup: seaGroup(e), contributionGroup: e.contributionGroup, insurer: i.insurer(e) }
  }
  const open = (reason: NoticeReason, day: IsoDate, due = soon(day)) => {
    if (day >= sinceDay && day <= addDays(i.today, 60)) list.push({ reason, start: day, end: null, due, ...keys(day), pay: null, pensionPay: null, midijob: 0 })
  }
  /** Periods with pay wait until their last month is locked. */
  const close = (reason: NoticeReason, from: IsoDate, to: IsoDate, due = soon(to)) => {
    if (to < sinceDay || to > lastCertain) return
    list.push({ reason, start: from, end: to, due, ...keys(to), ...payOf(i, from, to) })
  }

  if (i.instant && start >= sinceDay) open('20', start, start)
  // Periods begin with the job, the year, a change of insurer or group, and after an interruption.
  const breaks = interruptions(i).filter((b) => b.lastDay >= start && (!end || b.lastDay < end))
  const away = (day: IsoDate) => i.foreign?.find((f) => f.start <= day && f.end >= day)
  const switches = i.changes.filter((d) => d > start && (!end || d <= end) && !away(d)).flatMap((day): { day: IsoDate; off: NoticeReason; on: NoticeReason }[] => {
    const before = keys(addDays(day, -1))
    const after = keys(day)
    if (before.insurer !== after.insurer) return [{ day, off: '31', on: '11' }]
    if (before.contributionGroup !== after.contributionGroup) return [{ day, off: '32', on: '12' }]
    return before.personGroup !== after.personGroup ? [{ day, off: '33', on: '13' }] : []
  })
  const inOneMonth = end !== null && end <= addDays(start, 41) && switches.length === 0
  if (inOneMonth) close('40', start, end)
  else if (!away(start)) open('10', start)

  let from = start
  const late = away(start)
  if (late) {
    from = addDays(late.end, 1)
    if (!end || from <= end) open('10', from)
  }
  const until = end ?? lastCertain
  const events = [
    ...switches.map((s) => ({ day: addDays(s.day, -1), run: () => (close(s.off, from, addDays(s.day, -1)), open(s.on, s.day), (from = s.day)) })),
    ...breaks.map((b) => ({
      day: b.lastDay,
      run: () => {
        close(b.reason, from, b.lastDay, b.reason === '34' ? soon(b.lastDay) : addDays(endOfMonth(addMonths(b.lastDay, 1)), 14))
        if (b.reason === '34') open('13', b.back)
        if (b.reason === '30' && (!end || b.back <= end)) open('10', b.back)
        from = b.back
      },
    })),
    ...Array.from({ length: Math.max(0, Number(until.slice(0, 4)) - Number(start.slice(0, 4)) + 1) }, (_, n) => Number(start.slice(0, 4)) + n)
      .filter((y) => `${y}-12-31` <= until && (!end || end > `${y}-12-31`))
      .map((y) => ({ day: `${y}-12-31`, run: () => {
        if (from <= `${y}-12-31` && first.personGroup !== '110') close('50', from, `${y}-12-31`, `${y + 1}-02-15`)
        if (from <= `${y}-12-31`) from = `${y + 1}-01-01`
      } })),
    // At the end of the year the yearly notice does it (§ 12 Abs. 5 DEÜV).
    ...(i.asked ?? []).filter((d) => d >= start && !d.endsWith('-12-31') && (!end || d < end)).map((day) => ({
      day,
      run: () => {
        if (from > day) return
        close('57', from, day, endOfMonth(addMonths(day, 1)))
        if (day <= lastCertain) from = addDays(day, 1)
      },
    })),
  ].sort((a, b) => a.day.localeCompare(b.day))
  for (const event of events) event.run()
  if (end && !inOneMonth && from <= end) close(first.endReason === 'death' ? '49' : '30', from, end)

  for (const a of i.absences) {
    if (a.kind !== 'parental' || first.personGroup === '109') continue
    open('17', a.start)
    if (a.end <= i.today) {
      const before = list.length
      open('37', a.end)
      if (list.length > before) list.at(-1)!.leaveFrom = a.start
    }
  }
  // One-time pay that belongs to December of the previous year.
  for (const [month, s] of i.slips) {
    if (!s.sv.marchRule || month < i.since || month > i.until) continue
    const year = Number(month.slice(0, 4)) - 1
    list.push({ reason: '54', start: `${year}-12-01`, end: `${year}-12-31`, due: soon(endOfMonth(`${month}-01`)), ...keys(`${year}-12-31`), pay: euro(s.sv.once.rvAlv), pensionPay: null, midijob: 0 })
  }
  // Partial retirement that ended early: the credit is reported apart from the pay, in the month of the payout.
  for (const [month, s] of i.slips) {
    const credit = s.sv.lines.filter((l) => l.credit && l.branch === 'rv')
    if (!credit.length || month < i.since || month > i.until) continue
    const last = endOfMonth(`${month}-01`)
    list.push({ reason: '55', start: `${month}-01`, end: last, due: soon(last), ...keys(end && end < last ? end : last), pay: euro(credit.reduce((n, l) => n + l.basis, 0)), pensionPay: null, midijob: 0 })
  }
  // Accident insurance: one report for every calendar year (§ 28a Abs. 2a SGB IV).
  const byYear = new Map<number, { pay: Cents; hours: number; last: string; first: string }>()
  for (const [month, s] of i.slips) {
    const y = Number(month.slice(0, 4))
    const sum = byYear.get(y) ?? { pay: 0, hours: 0, last: month, first: month }
    byYear.set(y, { pay: sum.pay + accidentPay(s), hours: sum.hours + workedHours(s), last: month > sum.last ? month : sum.last, first: month < sum.first ? month : sum.first })
  }
  for (const [y, sum] of byYear) {
    const over = `${y}-12` <= i.until || (end !== null && end.slice(0, 4) === String(y) && end.slice(0, 7) <= i.until)
    if (over && `${y}-12` >= i.since) list.push({ reason: '92', start: `${y}-01-01`, end: `${y}-12-31`, due: `${y + 1}-02-16`, ...keys(end && end < `${y}-12-31` ? end : `${y}-12-31`), pay: euro(Math.min(sum.pay, i.accidentCap?.(y) ?? sum.pay)), pensionPay: null, midijob: 0, hours: Math.round(sum.hours) })
  }
  // Reason 20 is due when the work begins, on whatever day that is.
  return list.map((d) => (d.reason === '20' ? d : { ...d, ...dueBy(d.due, i.place) })).sort((a, b) => a.start.localeCompare(b.start) || a.reason.localeCompare(b.reason))
}

/** Hours really worked, without holidays taken and sick days: for the accident insurance. */
export function workedHours(s: Slip): number {
  if ((s.timeCredit && s.timeCredit.used > s.timeCredit.saved) || s.partialRetirement?.phase === 'leave') return 0
  const entered = s.lines.filter((l) => l.unit === 'hour' && l.percent === 100 && l.kind === 'earning' && l.quantity && !/^108/.test(l.nr)).reduce((n, l) => n + l.quantity!, 0)
  const here = 1 - (s.abroad?.foreign ?? 0)
  const hourly = s.lines.some((l) => /^(1010|105\d|106\d)$/.test(l.nr) && l.quantity)
  if (hourly) return entered * here
  const perDay = s.days.paidWorkdays ? s.days.paidHours / s.days.paidWorkdays : 0
  return (Math.max(0, s.days.paidHours - (s.days.vacation + s.days.sick) * perDay) + entered) * here
}
