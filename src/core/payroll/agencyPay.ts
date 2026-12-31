import { addDays, addMonths, diffDays, endOfMonth, type IsoDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import type { MonthAbsence } from './month.ts'
import { sumLines, type Slip } from './slip.ts'
import { anteiligeBbg, inBranch, svParams, type SvYear } from './sv.ts'

/** Pay for the Arbeitsbescheinigung (Verfahrensbeschreibung BEA 4.6, DBEN and DBFZ). */

/** Pay that counts for the unemployment insurance. `other`: what would have counted without a special rule, with its key. */
export interface AgencyPay {
  regular: Cents
  once: Cents
  other: { amount: Cents; reason: 1 | 2 | 5 | 6 } | null
}
/** `without`: the same month without short-time work. */
export function agencyPay(slip: Slip, without: Slip | null = null): AgencyPay {
  const { sv } = slip
  // Pay for vacation not taken does not belong in the certificate.
  const vacation = sumLines(slip.lines, (l) => l.nr === '2060')
  const of = (s: Slip): { regular: Cents; once: Cents } => {
    const all = inBranch(s.sv.counted, 'alv')
    const part = inBranch(s.sv.once, 'alv')
    return { regular: s.sv.marchRule ? all : all - part, once: Math.max(0, part - vacation) }
  }
  const real = of(slip)
  const line = sv.lines.find((l) => l.branch === 'alv')
  if (without) {
    const full = of(without)
    // A public holiday paid at the level of the benefit counts with what was paid (Verfahrensbeschreibung BEA 4.6, FIBGR 2).
    const [holiday, benefit] = ['1084', '6006'].map((nr) => slip.lines.find((l) => l.nr === nr))
    const less = holiday?.quantity && benefit?.quantity && benefit.shortTime ? round(((benefit.shortTime.target - benefit.shortTime.actual) * holiday.quantity) / benefit.quantity) - holiday.amount : 0
    return { ...real, other: { amount: full.regular + full.once - less, reason: 2 } }
  }
  // § 151 Abs. 3 Nr. 2 SGB III: what the work would have earned without the agreement; in the leave the pay of the leave.
  const saved = slip.timeCredit ? slip.timeCredit.saved - slip.timeCredit.used : 0
  if (saved > 0) return { ...real, other: { amount: Math.min(real.regular + saved, anteiligeBbg(svParams(Number(slip.month.slice(0, 4)) as SvYear).bbgRvAlvJahr, slip.days.sv)) + real.once, reason: 5 } }
  if (slip.partialRetirement) return { ...real, other: { amount: Math.min(slip.partialRetirement.full, anteiligeBbg(svParams(Number(slip.month.slice(0, 4)) as SvYear).bbgRvAlvJahr, slip.days.sv)) + real.once, reason: 6 } }
  if (sv.midijob && line) return { regular: line.basis, once: 0, other: { amount: real.regular + real.once, reason: 1 } }
  return { ...real, other: null }
}

export interface Gap {
  /** Key of the Schlüsselverzeichnis, 1 to 16. */
  kind: number
  start: IsoDate
  end: IsoDate | null
}
/** A ban on work has no key of its own (§ 56 Abs. 1 Satz 1 IfSG); after the sick pay nobody pays (Aussteuerung). */
const gapKinds: Partial<Record<MonthAbsence['kind'], number>> = {
  childSick: 2, maternity: 3, parental: 6, unpaid: 9, unexcused: 10, strike: 10, workBan: 10, escort: 1, careShort: 13, care: 5, military: 8, quarantine: 15, sickEnded: 11, jobless: 11,
}
/** The state pays for these: the month stays whole. */
const compensated = [15, 16]
/** Absences without pay, sickness from the day the employer stops paying. */
export function gapsOf(absences: MonthAbsence[], sickEnds: Map<number, IsoDate>, exhausted: IsoDate | null): Gap[] {
  const list = absences.flatMap((a): Gap[] => {
    const kind = a.kind === 'sick' ? 1 : gapKinds[a.kind]
    const start = a.kind === 'sick' ? (sickEnds.get(a.id) ?? a.start) : a.start
    return kind && start <= a.end ? [{ kind, start: start > a.start ? start : a.start, end: a.end }] : []
  }).filter((g) => !exhausted || g.start < exhausted).map((g) => (exhausted && g.end! >= exhausted ? { ...g, end: addDays(exhausted, -1) } : g))
  const sorted = [...list, ...(exhausted ? [{ kind: 11, start: exhausted, end: null }] : [])].sort((a, b) => a.start.localeCompare(b.start))
  return sorted.reduce<Gap[]>((all, g) => {
    const last = all.at(-1)
    if (last && last.kind === g.kind && last.end && addDays(last.end, 1) >= g.start) last.end = g.end && g.end > last.end ? g.end : last.end
    else all.push({ ...g, start: last?.end && last.end >= g.start ? addDays(last.end, 1) : g.start })
    return all
  }, []).filter((g) => !g.end || g.end >= g.start)
}
const month1 = (start: IsoDate) => addMonths(start, 1)
/** Longer than a month of the calendar (§ 7 Abs. 3 SGB IV). */
export const isLong = (g: Gap): boolean => !g.end || g.end >= month1(g.start)
interface Break { from: IsoDate; to: IsoDate; late: boolean }
/** Days on which the job does not go on: from the first day, with unpaid leave after a month. */
export const breaks = (gaps: Gap[]): Break[] => gaps.filter((g) => !compensated.includes(g.kind)).flatMap((g) => {
  const late = g.kind === 9 || g.kind === 10
  const from = late ? month1(g.start) : g.start
  return g.end && from > g.end ? [] : [{ from, to: g.end ?? '9999-12-31', late }]
})

export interface PayPeriod {
  from: IsoDate
  to: IsoDate
  regular: Cents
  once: Cents
  other: AgencyPay['other']
  /** The pay of the month had to be split. */
  split: boolean
  /** Without pay, but sent all the same. */
  empty?: true
}
export interface AgencyMonth {
  month: string
  from: IsoDate
  to: IsoDate
  pay: AgencyPay
  /** Day the month was settled. */
  settled: IsoDate
  /** Working days that were paid. */
  paid: IsoDate[]
}
/** Splits the months where the job was interrupted. What was not settled when the break began is left out. `off`: other breaks than those that end the insurance. */
export function payPeriods(months: AgencyMonth[], gaps: Gap[], off: Break[] = breaks(gaps)): PayPeriod[] {
  return months.flatMap((m) => {
    let parts: { from: IsoDate; to: IsoDate; next: (typeof off)[number] | null }[] = [{ from: m.from, to: m.to, next: null }]
    for (const b of off) {
      parts = parts.flatMap((p) => (b.to < p.from || b.from > p.to ? [p] : [...(b.from > p.from ? [{ from: p.from, to: addDays(b.from, -1), next: b }] : []), ...(b.to < p.to ? [{ from: addDays(b.to, 1), to: p.to, next: p.next }] : [])]))
    }
    const kept = parts.filter((p) => !p.next || p.next.late || m.settled < p.next.from)
    const whole = parts.length === 1 && parts[0]!.from === m.from && parts[0]!.to === m.to
    return kept.map((p, n): PayPeriod => {
      const days = m.paid.filter((d) => d >= p.from && d <= p.to).length
      const share = (amount: Cents) => (whole ? amount : m.paid.length ? round((amount * days) / m.paid.length) : 0)
      const once = n === kept.length - 1 ? m.pay.once : 0
      return { from: p.from, to: p.to, regular: share(m.pay.regular), once, other: m.pay.other && { ...m.pay.other, amount: share(m.pay.other.amount - m.pay.once) + once }, split: !whole && days > 0, ...(whole && gaps.some((g) => compensated.includes(g.kind) && g.start <= p.from && g.end! >= p.to) ? { empty: true as const } : {}) }
    })
  })
}
/** First day of the last so many months. */
export const monthsBack = (end: IsoDate, months: number): IsoDate => addDays(addMonths(end, -months), 1)
/** A month of short-time work counts with the pay it would have brought, also when all hours were lost (§ 151 Abs. 3 Nr. 1 SGB III). */
const hasPay = (p: PayPeriod): boolean => p.regular > 0 || p.once > 0 || (p.other?.amount ?? 0) > 0
/** Fewer than 150 days with pay in the last twelve months. */
export const fewDays = (all: PayPeriod[], end: IsoDate): boolean =>
  all.filter((p) => p.from <= end && p.to >= monthsBack(end, 12) && hasPay(p)).reduce((n, p) => n + diffDays(p.from, p.to) + 1, 0) < 150
/** Months that are reported: those of the last twelve months, of the last 24 when they hold fewer than 150 days with pay (§ 150 Abs. 3 SGB III). */
export function reported(all: PayPeriod[], end: IsoDate, long: boolean): PayPeriod[] {
  const first = monthsBack(end, long || fewDays(all, end) ? 24 : 12)
  const list = all.filter((p) => p.to >= first && p.from <= end)
  // Months without pay are left out; a part before unpaid leave of more than a month stays.
  const result = list.filter((p) => hasPay(p) || p.empty || (p.to !== endOfMonth(p.to) && list.some((q) => hasPay(q) && q.from > p.to && q.from.slice(0, 7) === p.from.slice(0, 7))))
  return result.length ? result : all.filter((p) => p.from <= end).slice(-1)
}
