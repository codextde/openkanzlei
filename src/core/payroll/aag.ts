import { addDays, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { type Cents, percentOf, round } from '../money.ts'
import { childPaid, type GapPerson, type MonthAbsence, sickEnds, sickUnpaid } from './gaps.ts'
import { unpaidAbsences } from './kinds.ts'
import { farmFamily } from './farm.ts'
import type { InsurerRates, LevyRate, SharesRefund } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import { type Slip, sumLines, type SvPart, svParts } from './slip.ts'
import { isShortTime } from './wagetypes.ts'
import { anteiligeBbg, svParams, type SvYear } from './sv.ts'

/** What an insurer refunds after the AAG: continued pay (U1), pay during a ban on work and the subsidy to the maternity benefit (U2). */

/** Not levied: left out by hand, family members of a farmer and people in workshops and facilities for people with disabilities (§ 11 Abs. 2 Nr. 1 and 4 AAG), and for U1 managing directors, who are no employees in labour law (Hinweise zum AAG of 19.11.2019), and jobs of less than a week, which have no claim to continued pay (§ 3 Abs. 3 EFZG). */
export const unlevied = (e: Pick<EmployeeRecord, 'kind' | 'personGroup' | 'contributionGroup' | 'noLevies'>, levy: 'u1' | 'u2'): boolean =>
  (levy === 'u1' && (e.kind === 'director' || e.kind === 'casual')) || farmFamily(e.contributionGroup) || ['107', '111'].includes(e.personGroup) || Boolean(e.noLevies?.includes(levy))

export type ClaimKind = 'sick' | 'ban' | 'maternity'
/** What the payroll cannot know about a refund claim. */
export interface ClaimNote {
  workedFirstDay: boolean
  cause: 'illness' | 'thirdParty' | 'workAccident'
  ban: 'doctor' | 'general' | 'partDoctor' | 'partGeneral'
  /** By month: hours of short-time work that fell on days of the illness. */
  offHours?: Record<string, number> | undefined
}
export const newClaimNote: ClaimNote = { workedFirstDay: false, cause: 'illness', ban: 'doctor' }

/** How the insurer pays a refund: to an account, against the contributions of a month, or onto the contribution account. */
export const refundWays = { transfer: 'Überweisung', offset: 'Verrechnung mit den Beiträgen', credit: 'Gutschrift auf das Beitragskonto' } as const
export type RefundWay = keyof typeof refundWays

export interface Claim {
  type: ClaimKind
  /** First day of the illness, the ban or the protection: with the kind it names the claim. */
  start: IsoDate
  from: IsoDate
  to: IsoDate
  /** Time lost, in the unit the pay is divided by. */
  days: number
  unit: 'workdays' | 'calendar' | 'hours'
  /** Last day of work before an illness; empty for the others. */
  lastWorked: IsoDate
  /** Gross pay that went on, without the employer's contributions. */
  pay: Cents
  /** The employer's contributions on it, with subsidies to a private or voluntary insurance, and the pay they were charged on. */
  shares: Cents
  charged: Cents
  /** The employer's contributions to a company pension for the time; neither in the pay nor in the contributions. */
  pension?: Cents
  percent: number
  refund: Cents
  /** What only the user knows; null when it cannot be read. */
  note: ClaimNote | null
  /** Nobody has entered when the ban began and ended. */
  noPeriod?: true
  /** Hours of the illness lost to short-time work, in months that have any; null: only the user knows, the amount is an estimate. */
  offHours?: number | null
}
export interface ClaimMonth {
  slip: Slip
  /** The record of the month. */
  job: { start: IsoDate; week: number[]; payKind: 'salary' | 'hourly' } & Partial<Pick<GapPerson, 'kind'>>
  absences: MonthAbsence[]
  /** How a part of a month's pay is worked out here. */
  partial: 'workdays' | 'calendar' | 'thirty'
  /** Entered by the user: undefined when nothing was, null when it cannot be read. */
  note: (type: ClaimKind, start: IsoDate) => ClaimNote | null | undefined
}
/** What the insurer of a period refunds; null: the firm or the person takes no part in the levy. */
export interface ClaimRates {
  u1: LevyRate | null
  u2: Pick<InsurerRates, 'ban'> | null
}

const share = (n: Cents, part: number, whole: number): Cents => (whole > 0 ? round((n * Math.min(part, whole)) / whole) : 0)
/** The employer's contributions as an insurer refunds them. */
function sharesRefund(rule: SharesRefund, pay: Cents, charged: Cents, shares: Cents): Cents {
  const flat = percentOf(rule.kind === 'capped' ? charged : pay, rule.percent)
  return rule.kind === 'real' ? percentOf(shares, rule.percent) : rule.kind === 'least' ? Math.min(flat, shares) : flat
}
/** The employer's contributions on the pay of a period, without those for lost pay (§ 249 Abs. 2 SGB V, § 168 Abs. 1 SGB VI), with the subsidies to a private or voluntary insurance and to a professional scheme. */
function employerShares(s: Slip, p: ReturnType<typeof svParts>[number]): Cents {
  const own = p.lines.reduce((n, l) => (['u1', 'u2', 'insolvenzgeld', 'pauschsteuer'].includes(l.branch) || l.alone ? n : n + l.arbeitgeber), 0)
  return own + share(s.subsidy.kv + s.subsidy.pv + s.subsidy.fund, p.regular, Math.max(p.regular, s.sv.regular))
}

interface Day {
  date: IsoDate
  hours: number
  paid: boolean
  sick: MonthAbsence | null
  ban: MonthAbsence | null
}
/** Every day of a period with what it is, as the pay run sees it. */
function daysOf({ job, absences }: ClaimMonth, p: Pick<SvPart, 'from' | 'to'>): Day[] {
  const ends = sickEnds(job, absences)
  // What the employer pays beyond the law is not refunded (§ 1 Abs. 1 Nr. 1 AAG).
  const lawful = sickEnds(job, absences, true)
  const days: Day[] = []
  for (let date = p.from; date <= p.to; date = addDays(date, 1)) {
    const hit = absences.filter((a) => a.start <= date && a.end >= date)
    const sick = hit.find((a) => a.kind === 'sick') ?? null
    const paid = !hit.some((a) => unpaidAbsences.includes(a.kind) && !childPaid(a, date)) && !(sick && (sickUnpaid(job, sick, ends.get(sick.id)!, date) || sickUnpaid(job, { ...sick, paidUntil: null }, lawful.get(sick.id)!, date)))
    days.push({ date, hours: job.week[weekday(date) - 1]!, paid, sick: paid ? sick : null, ban: paid && !sick ? (hit.find((a) => a.kind === 'ban') ?? null) : null })
  }
  return days
}
/** Entries that follow each other without a day between are one; it may have begun in an earlier month. */
function firstDay(all: MonthAbsence[], a: MonthAbsence): IsoDate {
  const before = all.find((x) => x.kind === a.kind && x.start < a.start && x.end >= addDays(a.start, -1) && (x.cause ?? 'illness') === (a.cause ?? 'illness'))
  return before ? firstDay(all, before) : a.start
}
interface Spell {
  start: IsoDate
  absence: MonthAbsence
  days: Day[]
}
function spells(all: MonthAbsence[], days: Day[], kind: 'sick' | 'ban'): Spell[] {
  const found = new Map<string, Spell>()
  for (const d of days) {
    const absence = d[kind]
    // After a donation somebody else refunds: the insurer of the one who receives it (§ 3a Abs. 2 EFZG).
    if (!absence || absence.cause === 'donation') continue
    const start = firstDay(all, absence)
    found.set(start, { start, absence, days: [...(found.get(start)?.days ?? []), d] })
  }
  return [...found.values()]
}
const workdayBefore = (day: IsoDate, week: number[]): IsoDate => {
  let d = addDays(day, -1)
  for (let n = 0; n < 7 && !week[weekday(d) - 1]; n++) d = addDays(d, -1)
  return d
}

/** What the employer pays for the pension of the person: to insurers, funds and the Zusatzversorgung, without Sanierungsgeld. A Unterstützungskasse gets it for the firm, that is no pay. */
const forPension = (l: Slip['lines'][number]) => ['5120', '5130', '5131', '5140', '5142'].includes(l.nr) && !(l.outside63 && l.tax === 'frei')

/** All claims of a month; `ratesOf` gives what the insurer of a period refunds. */
export function claimsOf(m: ClaimMonth, ratesOf: (p: SvPart) => ClaimRates): (Claim & { period: SvPart })[] {
  const { slip: s, job } = m
  const sum = (nr: RegExp, more: (l: Slip['lines'][number]) => boolean = () => true) => sumLines(s.lines, (l) => nr.test(l.nr) && l.sv === 'laufend' && more(l))
  const unit: Claim['unit'] = job.payKind === 'hourly' ? 'hours' : m.partial === 'workdays' ? 'workdays' : 'calendar'
  const count = (list: Day[]) => (unit === 'hours' ? list.reduce((n, d) => n + d.hours, 0) : unit === 'workdays' ? list.filter((d) => d.hours > 0).length : list.length)
  // Pay for hours beyond the usual ones is no continued pay (§ 4 Abs. 1a EFZG); pay for a ban on work has a claim of its own.
  const beside = sum(/^(11[012]0|1083)$/)
  const banPay = sum(/^1083$/)
  const pensions = sumLines(s.lines, forPension)
  const pensionsCharged = sumLines(s.lines, (l) => forPension(l) && l.sv === 'laufend')
  const sickPay = sum(/^1080$/)
  const entered = s.lines.reduce((n, l) => (/^(10[156]\d|108[012])$/.test(l.nr) && l.quantity ? n + l.quantity : n), 0)
  const parts = svParts(s)
  // Short-time work: the pay it cost, and its hours. Those of 6002 belong to an illness from the time before, the others may lie on any day.
  const off = s.lines.filter((l) => isShortTime(l.nr) && l.quantity)
  const [offHours, offSick] = [off, off.filter((l) => l.nr === '6002')].map((list) => list.reduce((n, l) => n + l.quantity!, 0)) as [number, number]
  // In a transfer company the program knows what of the illness was lost.
  const sickLost = off.find((l) => l.shortTime?.sickLost !== undefined)?.shortTime!.sickLost
  const offPay = off[0]?.shortTime ? Math.max(0, off[0].shortTime.target - off[0].shortTime.actual) : 0
  return parts.flatMap((p, n) => {
    const rates = ratesOf(p)
    const days = daysOf(m, p)
    const paid = days.filter((d) => d.paid)
    const planned = count(paid)
    const whole = unit === 'hours' ? Math.max(planned, entered + offHours) : unit === 'calendar' && m.partial === 'thirty' && paid.length < days.length ? Math.max(planned, 30 - (days.length - paid.length)) : planned
    const regular = Math.max(0, p.regular - share(beside + pensionsCharged, p.regular, s.sv.regular))
    const offHere = parts.length > 1 ? share(offPay, p.regular, s.sv.regular) : offPay
    /** Pay of a part of the time, without what short-time work has taken from it. */
    const goneOn = (part: number, off: number) => Math.max(0, share(regular + offHere, part, whole) - share(offHere, off, offHours))
    const ceiling = Math.min(p.regular, p.counted.rvAlv)
    const room = Math.max(0, anteiligeBbg(svParams(Number(s.month.slice(0, 4)) as SvYear).bbgRvAlvJahr, p.days) - p.regular)
    const employer = employerShares(s, p)
    /** Contributions and the pay they were charged on, for a part of the regular pay. */
    const costs = (pay: Cents, part: number) => {
      const pension = share(share(pensions, p.regular, s.sv.regular), part, whole)
      return { pay, charged: ceiling < p.regular ? Math.min(pay, share(ceiling, part, whole)) : pay, shares: share(employer, pay, p.regular + p.once.total), ...(pension ? { pension } : {}) }
    }
    /** What the rate is taken of: pay and pension contributions, up to the ceiling where the insurer says so. */
    const refundable = (c: ReturnType<typeof costs>, part: number, limited: boolean) => (limited ? c.charged + Math.min(c.pension ?? 0, share(room, part, whole)) : c.pay + (c.pension ?? 0))
    const list: Claim[] = []
    const ill = spells(m.absences, days, 'sick')
    const lost = ill.reduce((n, x) => n + count(x.days), 0)
    for (const spell of rates.u1 ? ill : []) {
      const rate = rates.u1!
      const found = m.note('sick', spell.start)
      const note = found ?? { ...newClaimNote, ...(spell.absence.cause === 'accident' ? { cause: 'workAccident' as const } : {}) }
      // A day that was still worked is not refunded (Verfahrensbeschreibung AAG 5.2.13).
      const worked = note.workedFirstDay && spell.days[0]!.date === spell.start
      const away = worked ? spell.days.slice(1) : spell.days
      const units = count(away)
      const hours = away.reduce((n, d) => n + d.hours, 0)
      const told = offSick || sickLost !== undefined ? share(offSick + (sickLost ?? 0), hours, ill.flatMap((x) => x.days).reduce((n, d) => n + d.hours, 0)) : note.offHours?.[s.month]
      const asks = offHours > 0 && hours > 0 && !sickPay
      const off = asks ? Math.min(hours, told ?? (offHours * hours) / days.reduce((n, d) => n + (d.paid ? d.hours : 0), 0)) : 0
      const amounts = costs(sickPay ? share(sickPay, units, lost) : goneOn(units, off), units)
      if (!amounts.pay && (!worked || units)) continue
      list.push({
        type: 'sick', start: spell.start, from: (away[0] ?? spell.days[0]!).date, to: spell.days.at(-1)!.date, days: unit === 'hours' ? units - (told === undefined ? 0 : off) : units, unit, lastWorked: worked ? spell.start : workdayBefore(spell.start, job.week), ...amounts, percent: rate.erstattung,
        refund: percentOf(refundable(amounts, units, !rate.whole), rate.erstattung) + (rate.shares ? sharesRefund(rate.shares, amounts.pay, amounts.charged, amounts.shares) : 0), note: found === null ? null : note, ...(asks ? { offHours: told ?? null } : {}),
      })
    }
    if (!rates.u2) return list.map((c) => ({ ...c, period: p }))
    const u2 = { unit, lastWorked: '', percent: 100 }
    const banned = spells(m.absences, days, 'ban')
    const ban = (spell: { start: IsoDate; from: IsoDate; to: IsoDate; units: number }, pay: Cents, more: Pick<Claim, 'noPeriod'> = {}): void => {
      if (pay <= 0) return
      const amounts = costs(pay, spell.units)
      const found = m.note('ban', spell.start)
      const rule = rates.u2!.ban ?? { kind: 'real' as const, percent: 100 }
      list.push({ ...u2, type: 'ban', start: spell.start, from: spell.from, to: spell.to, days: spell.units, ...amounts, refund: refundable(amounts, spell.units, rule.limited === true) + sharesRefund(rule, amounts.pay, amounts.charged, amounts.shares), note: found === null ? null : (found ?? newClaimNote), ...more })
    }
    const banUnits = banned.reduce((n, x) => n + count(x.days), 0)
    // Hours entered by hand are hours worked: the ban has its own wage type then.
    const goesOn = !(unit === 'hours' && entered > 0 && entered !== planned)
    for (const x of banned) ban({ start: x.start, from: x.days[0]!.date, to: x.days.at(-1)!.date, units: count(x.days) }, (goesOn ? share(regular, count(x.days), whole) : 0) + share(banPay, count(x.days), banUnits))
    if (!banned.length && n === parts.length - 1) ban({ start: `${s.month}-01`, from: `${s.month}-01`, to: endOfMonth(`${s.month}-01`), units: planned }, banPay, { noPeriod: true })
    const subsidy = sumLines(s.lines, (l) => l.nr === '6020')
    const protection = days.filter((d) => m.absences.some((a) => a.kind === 'maternity' && a.start <= d.date && a.end >= d.date))
    if (subsidy > 0 && (protection.length || n === parts.length - 1) && !parts.slice(n + 1).some((x) => m.absences.some((a) => a.kind === 'maternity' && a.start <= x.to && a.end >= x.from))) {
      const [from, to] = [protection[0]?.date ?? `${s.month}-01`, protection.at(-1)?.date ?? endOfMonth(`${s.month}-01`)]
      const absence = m.absences.find((a) => a.kind === 'maternity' && a.start <= from && a.end >= from)
      list.push({ ...u2, type: 'maternity', start: absence ? firstDay(m.absences, absence) : from, from, to, days: protection.length, unit: 'calendar', pay: subsidy, shares: 0, charged: 0, refund: subsidy, note: newClaimNote })
    }
    return list.map((c) => ({ ...c, period: p }))
  })
}
