import { addDays, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { MonthAbsence } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import { type PayLine, type Slip, svParts } from './slip.ts'
import { isSfn, isShortTime, type WageType } from './wagetypes.ts'

/** Accident insurance: pay and hours of a person, and the Gefahrtarifstelle they belong to. */

/** Retired early, in a workshop for disabled people, retired seafarers: no accident insurance through the employer, nor for officials and with a company pension. */
const outside = new Set(['', '108', '111', '143'])
export const inAccidentInsurance = (e: Pick<EmployeeRecord, 'personGroup' | 'kind'>): boolean => !outside.has(e.personGroup) && e.kind !== 'official' && e.kind !== 'companyPension'
/** Times of a month with accident insurance; a company pension and an owner have none. */
const insuredParts = (s: Slip) => svParts(s).filter((p) => inAccidentInsurance({ personGroup: p.personGroup, kind: s.person.kind }))
export const insuredMonth = (s: Slip): boolean => insuredParts(s).length > 0
/** Counts by law when the wage type has no mark of its own: all contributable pay, that of short-term workers, and tax-free supplements for Sunday, holiday and night work (§ 14 SGB IV, § 1 Abs. 2 SvEV). */
export const accidentByLaw = (w: Pick<WageType, 'nr' | 'sv'>): boolean => w.sv !== 'frei' || /^106[01]$/.test(w.nr) || isSfn(w.nr)
export const countsForAccident = (l: Pick<PayLine, 'nr' | 'sv' | 'accident'>): boolean => l.accident ?? accidentByLaw(l)

/** Pay for the accident insurance: when it is earned, not when a credit pays it out (§§ 22, 23 SGB IV, § 153 SGB VII). */
export function accidentPay(s: Slip): Cents {
  const parts = insuredParts(s)
  if (!parts.length) return 0
  const insured = parts.reduce((n, p) => n + p.regular + p.once.total, 0) + (s.partialRetirement?.credit ?? 0) + (s.timeCredit ? s.timeCredit.saved - s.timeCredit.used : 0)
  if (s.sea) return Math.max(0, insured)
  // `insured` holds the lines with contributions; here come those that differ.
  const others = s.lines.filter((l) => l.kind === 'earning' || l.kind === 'benefit').reduce((n, l) => n + (countsForAccident(l) ? l.amount : 0) - (l.sv === 'frei' ? 0 : l.amount), 0)
  return Math.max(0, Math.round((insured + others * (1 - (s.abroad?.foreign ?? 0))) * atWork(s)))
}
/** Slips of a year that count: what was paid for months after the last day of the job waits for its correction, pay that came late belongs to it. */
export function accidentSlips(job: Pick<AccidentJob, 'record' | 'slips'>, year: number): Slip[] {
  const end = job.record('9999-12-31').end?.slice(0, 7) ?? '9999-12'
  return job.slips.filter((s) => s.month.startsWith(`${year}-`) && (s.month <= end || (s.days.sv === 0 && accidentPay(s) > 0)))
}
/** Part of the paid time that was not a release from work for good: nobody can have an accident at work then. */
const atWork = (s: Slip): number => 1 - (s.days.releasedPart ?? 0)

/** Hours really worked, without holidays taken, sick days and the lost ones of short-time work. */
export function workedHours(s: Slip): number {
  if ((s.timeCredit && s.timeCredit.used > s.timeCredit.saved) || s.partialRetirement?.phase === 'leave') return 0
  const entered = s.lines.filter((l) => l.unit === 'hour' && l.percent === 100 && l.kind === 'earning' && l.quantity && !/^108/.test(l.nr)).reduce((n, l) => n + l.quantity!, 0)
  const here = 1 - (s.abroad?.foreign ?? 0)
  const hourly = s.lines.some((l) => /^(1010|105\d|106\d)$/.test(l.nr) && l.quantity)
  if (hourly) return entered * here
  const perDay = s.days.paidWorkdays ? s.days.paidHours / s.days.paidWorkdays : 0
  // Those of an illness are out with its days: 6002, and what the program counted in a transfer company.
  const lost = s.lines.reduce((n, l) => (isShortTime(l.nr) && l.nr !== '6002' ? n + (l.quantity ?? 0) - (l.shortTime?.sickLost ?? 0) : n), 0)
  return (Math.max(0, s.days.paidHours - (s.days.vacation + s.days.sick + (s.days.released ?? 0)) * perDay - lost) + entered) * here
}

/** A carrier of the accident insurance with the number the firm has there, and the time both are valid. */
export interface AccidentAccount {
  name: string
  /** Betriebsnummer of the carrier; empty when it is not entered yet. */
  office: string
  /** Unternehmensnummer, fifteen digits. */
  firm: string
  pin: string
  from: IsoDate | null
  until: IsoDate | null
  classes: { nr: string; name: string; rate: number }[]
}
/** The account a day belongs to: the one chosen for the person, else the first that is valid. */
export function accountOn(accounts: AccidentAccount[], e: Pick<EmployeeRecord, 'accidentFirm'>, day: IsoDate): number {
  const valid = accounts.flatMap((a, n) => ((a.from ?? '') <= day && (a.until ?? '9999-12-31') >= day ? [n] : []))
  return valid.find((n) => e.accidentFirm && accounts[n]!.firm === e.accidentFirm) ?? valid[0] ?? 0
}

export interface AccidentPart {
  /** Place in the list of accounts. */
  account: number
  /** Gefahrtarifstelle; empty when none is entered. */
  nr: string
  pay: Cents
  hours: number
  /** Pay before the yearly limit. */
  full: Cents
  /** What the months give, not rounded. */
  months: AccidentMonth[]
}
export interface AccidentMonth {
  job: AccidentJob
  /** Empty for the time in the program used before. */
  month: string
  pay: number
  hours: number
}
/** One employment of a person in a year. */
export interface AccidentJob {
  record: (day: IsoDate) => EmployeeRecord
  slips: Slip[]
  /** From the program used before: pay and hours up to the first slip. */
  before?: { from: IsoDate; pay: Cents; hours: number } | null
  /** That program has handed in its own proof: `before` only uses up the yearly limit. */
  elsewhere?: boolean
  /** Hours of a month; those of the slip when missing. */
  hours?: (s: Slip) => number
  /** Days of a release from work for good. */
  released?: (day: IsoDate) => boolean
}
export const releasedOn = (absences: Pick<MonthAbsence, 'kind' | 'start' | 'end'>[]) => {
  const list = absences.filter((a) => a.kind === 'released')
  return (day: IsoDate): boolean => list.some((a) => a.start <= day && a.end >= day)
}
export interface AccidentRules {
  /** Yearly limit of an account. */
  cap: (account: number) => Cents | null
  account?: (e: EmployeeRecord, day: IsoDate) => number
  /** Time the sums are for; the whole year when missing. */
  from?: IsoDate
  to?: IsoDate
}

/** Share of every account and Gefahrtarifstelle in a time, by its calendar days with insurance, and the part these are of all; what lies outside the asked time is lost. */
function sharesOf({ record, released }: AccidentJob, from: IsoDate, to: IsoDate, rules: AccidentRules): { shares: { account: number; nr: string; share: number }[]; part: number } {
  const { start, end } = record('9999-12-31')
  const first = from > start ? from : start
  const last = end && end < to ? end : to
  const sum = new Map<string, { account: number; nr: string; share: number }>()
  const all: { d: IsoDate; e: EmployeeRecord }[] = []
  // Pay after the end belongs to the last day of the job.
  for (let d = first <= last ? first : last; d <= last; d = addDays(d, 1)) all.push({ d, e: record(d) })
  const insured = all.filter(({ e }) => inAccidentInsurance(e))
  const worked = insured.filter(({ d }) => !released?.(d))
  const days = [worked, insured, all].find((l) => l.length) ?? all
  for (const { d, e } of days) {
    if (d < (rules.from ?? '') || d > (rules.to ?? '9999-12-31')) continue
    const account = rules.account?.(e, d) ?? 0
    // Records of earlier versions do not have the list.
    const more = e.hazardShares ?? []
    for (const { nr, percent } of [{ nr: e.hazardClass ?? '', percent: 100 - more.reduce((n, h) => n + h.percent, 0) }, ...more]) {
      const key = `${account}|${nr}`
      if (percent > 0) sum.set(key, { account, nr, share: (sum.get(key)?.share ?? 0) + percent / 100 })
    }
  }
  return { shares: [...sum.values()].map((x) => ({ ...x, share: x.share / days.length })), part: (insured.length || all.length) / all.length }
}
/** Full euros and full hours for each person and class; tiny rests of the addition do not make a new hour (Verfahrensbeschreibung Lohnnachweis, 3.3.1). */
export const roundedPart = (pay: number, hours: number) => ({ pay: Math.round(pay / 100) * 100, hours: pay > 0 ? Math.ceil(Math.round(hours * 1000) / 1000) : 0 })

/** Pay and hours of a person in a year by account and Gefahrtarifstelle. The yearly limit of a carrier holds once for all jobs and classes. */
export function accidentYear(jobs: AccidentJob[], rules: AccidentRules): AccidentPart[] {
  const pieces = jobs.flatMap((job) => {
    const first = job.slips.map((s) => s.month).sort()[0]
    return [
      ...(job.before && first ? [{ from: job.before.from, to: addDays(`${first}-01`, -1), pay: job.before.pay, hours: job.before.hours, job, month: '', elsewhere: job.elsewhere }] : []),
      ...job.slips.map((s) => ({ from: `${s.month}-01`, to: endOfMonth(`${s.month}-01`), pay: accidentPay(s), hours: (job.hours ?? workedHours)(s), job, month: s.month, elsewhere: false })),
    ]
  }).sort((a, b) => a.from.localeCompare(b.from))
  const sums = new Map<string, AccidentPart>()
  const room = new Map<number, number>()
  for (const p of pieces) {
    const { shares, part } = sharesOf(p.job, p.from, p.to, rules)
    for (const account of new Set(shares.map((x) => x.account))) {
      const own = shares.filter((x) => x.account === account)
      const all = own.reduce((n, x) => n + x.share, 0)
      const free = room.get(account) ?? rules.cap(account) ?? Number.POSITIVE_INFINITY
      const pay = Math.min(p.pay * all, free)
      room.set(account, free - pay)
      if (p.elsewhere) continue
      for (const { nr, share } of own) {
        const sum = sums.get(`${account}|${nr}`) ?? { account, nr, pay: 0, hours: 0, full: 0, months: [] }
        // Hours without insured pay do not count.
        const month = { job: p.job, month: p.month, pay: (pay * share) / all, hours: p.pay > 0 ? p.hours * part * share : 0 }
        sums.set(`${account}|${nr}`, { account, nr, pay: sum.pay + month.pay, hours: sum.hours + month.hours, full: sum.full + p.pay * share, months: [...sum.months, month] })
      }
    }
  }
  const parts = [...sums.values()].map((x) => ({ ...x, ...roundedPart(x.pay, x.hours), full: Math.round(x.full) }))
  const paid = parts.filter((p) => p.pay > 0)
  return paid.length ? paid : parts.slice(-1)
}
