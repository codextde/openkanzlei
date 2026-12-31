import data from '../../data/lohn/bau.json' with { type: 'json' }
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { Fund } from './constructionRates.ts'

/** What a month adds to the holiday account of a blue-collar person (§ 8 BRTV). */
export interface HolidayMonth {
  severe: boolean
  gross: Cents
  /** Beschäftigungstage. */
  days: number
  /** Hourly pay without surcharges. */
  rate: Cents
  /** Hours without pay that keep a holiday pay: sickness, short-time work, seasonal short-time work. */
  lost: { sick: number; short: number; season: number }
  vacation: { days: number; pay: Cents; fromLast: number; payFromLast: Cents }
  /** Leave paid out before partial retirement (No. 12.1): what it takes from the account, and what was paid for it. */
  settled?: HolidayMonth['vacation'] & { paid: Cents }
  /** Painters: days of leave in a year. */
  entitled?: 25 | 28 | 30
  /** Painters: Mondays to Fridays without pay for sickness and maternity. */
  away?: { sick: number; maternity: number }
}
/** The account as another program or employer left it. */
export interface HolidayCarry {
  /** Rest of the year before. */
  lastDays: number
  lastPay: Cents
  /** This year so far. */
  days: number
  gross: Cents
  minimum: Cents
  takenDays: number
  takenPay: Cents
}
export interface Amount {
  days: number
  pay: Cents
  /** Painters: part of it that is older than one year. */
  old?: Cents
}
export interface HolidayAccount {
  year: number
  employmentDays: number
  gross: Cents
  /** Mindesturlaubsvergütung for lost hours. */
  minimum: Cents
  /** Part of it for hours of sickness, valid three months longer (§ 8 Nr. 7 BRTV). */
  sick: Cents
  /** Earned this year; `exact` with the part of a day not yet full. */
  earned: Amount & { exact: number }
  taken: Amount
  open: Amount
  /** From the year before. */
  last: Amount
  lastTaken: Amount
  lastOpen: Amount
  /** What the fund pays about instead when the person leaves the trade (No. 6.2). */
  settlement: Cents
  /** Part of the holiday pay that is left when it is paid out instead. */
  share: { now: number; last: number }
}

/** Painters keep their account by other rules (constructionPainter.ts). */
type DayFund = keyof typeof data.urlaub
const set = (fund: Fund) => data.urlaub[fund as DayFund] ?? data.urlaub.bau
const rules = (severe: boolean, fund: Fund) => (severe ? set(fund).schwer : set(fund))
export const holidayLaw = (fund: Fund) => (fund === 'maler' ? data.urlaubMaler.recht : set(fund).recht)
/** What the fund pays on top of the holiday pay for social costs. */
export const refundPercent = (fund: Fund, month: string): number => (fund === 'maler' ? 0 : (set(fund).erstattung.filter((r) => r.ab <= month).at(-1)?.zuschlag ?? 0))
/** Mindesturlaubsvergütung of a month (§ 8 Nr. 5 BRTV). */
export const minimumPay = (m: Pick<HolidayMonth, 'severe' | 'rate' | 'lost'>, fund: Fund = 'bau'): Cents => round(((m.lost.sick + m.lost.short + m.lost.season) * m.rate * rules(m.severe, fund).mindest) / 100)

export function holidayAccount(year: number, months: HolidayMonth[], carry: HolidayCarry | null, rest: Amount, severeNow: boolean, fund: Fund = 'bau'): HolidayAccount {
  const start = carry ?? { lastDays: rest.days, lastPay: rest.pay, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 }
  const sum = (severe: boolean) => {
    const list = months.filter((m) => m.severe === severe)
    const first = severe === severeNow ? start : { days: 0, gross: 0 }
    return { days: first.days + list.reduce((n, m) => n + m.days, 0), gross: first.gross + list.reduce((n, m) => n + m.gross, 0) }
  }
  const groups = ([false, true] as const).map((severe) => ({ ...sum(severe), rules: rules(severe, fund) }))
  const total = (pick: (m: HolidayMonth) => number) => months.reduce((n, m) => n + pick(m), 0)
  const minimum = start.minimum + total((m) => minimumPay(m, fund))
  // Without the rounding, 12 months of 2.5 days could end below 30.
  const exact = Math.round(groups.reduce((n, g) => n + g.days / g.rules.jeTag, 0) * 10_000) / 10_000
  const earned = { exact, days: Math.floor(exact), pay: groups.reduce((n, g) => n + percentOf(g.gross, g.rules.satz), 0) + minimum }
  const used = months.flatMap((m) => [m.vacation, ...(m.settled ? [m.settled] : [])])
  const lastTaken = { days: used.reduce((n, v) => n + v.fromLast, 0), pay: used.reduce((n, v) => n + v.payFromLast, 0) }
  const taken = { days: start.takenDays + used.reduce((n, v) => n + v.days - v.fromLast, 0), pay: start.takenPay + used.reduce((n, v) => n + v.pay - v.payFromLast, 0) }
  const open = { days: Math.max(0, earned.days - taken.days), pay: Math.max(0, earned.pay - taken.pay) }
  const last = { days: start.lastDays, pay: start.lastPay }
  const lastOpen = { days: Math.max(0, last.days - lastTaken.days), pay: Math.max(0, last.pay - lastTaken.pay) }
  const settled = groups.reduce((n, g) => n + percentOf(g.gross, g.rules.abgeltung), 0) + minimum
  const share = { now: earned.pay ? settled / earned.pay : 0, last: rules(severeNow, fund).abgeltung / rules(severeNow, fund).satz }
  return {
    year, employmentDays: groups.reduce((n, g) => n + g.days, 0), gross: groups.reduce((n, g) => n + g.gross, 0), minimum, sick: total((m) => minimumPay({ ...m, lost: { sick: m.lost.sick, short: 0, season: 0 } }, fund)), earned, taken, open, last, lastTaken, lastOpen,
    settlement: round(open.pay * share.now) + round(lastOpen.pay * share.last), share,
  }
}
/** Rest for the next year: parts of a day are rounded (§ 8 Nr. 2.7 BRTV). What was left of the year before is lost. */
export const holidayRest = (a: HolidayAccount): Amount => ({ days: Math.max(0, Math.round(a.earned.exact) - a.taken.days), pay: a.open.pay })

export interface HolidayPay extends Amount {
  fromLast: number
  payFromLast: Cents
  /** Days the account does not cover. */
  missing: number
  how: string[]
}
/** Urlaubsvergütung for days of leave: first the rest of the year before, then this year's days (§ 8 Nr. 3.2 and 4.3 BRTV). */
export function holidayPay(a: HolidayAccount, days: number): HolidayPay {
  const part = (from: Amount, wanted: number) => {
    const n = Math.min(wanted, from.days)
    return { days: n, pay: n === 0 ? 0 : n === from.days ? from.pay : round((from.pay * n) / from.days) }
  }
  const old = part(a.lastOpen, days)
  const now = part(a.open, days - old.days)
  const text = (label: string, from: Amount, p: Amount) => (p.days ? [`${label}: ${formatEuro(from.pay)} ÷ ${from.days} Tage × ${p.days} = ${formatEuro(p.pay)}`] : [])
  return { days: old.days + now.days, pay: old.pay + now.pay, fromLast: old.days, payFromLast: old.pay, missing: days - old.days - now.days, how: [...text('Resturlaub Vorjahr', a.lastOpen, old), ...text('Urlaub laufendes Jahr', a.open, now)] }
}
/** The same days paid out instead of taken (No. 6.2). */
export const settledPay = (a: HolidayAccount, p: HolidayPay): Cents => round(p.payFromLast * a.share.last) + round((p.pay - p.payFromLast) * a.share.now)
/** Share of the zusätzliches Urlaubsgeld in the Urlaubsentgelt, in percent. */
export const bonusPercent = (fund: Fund) => (fund === 'maler' ? data.urlaubMaler.zusatz : set(fund).zusatz)
/** Holiday pay consists of Urlaubsentgelt and the zusätzliches Urlaubsgeld on it. */
export const splitHolidayPay = (pay: Cents, fund: Fund = 'bau') => {
  const base = round(pay / (1 + bonusPercent(fund) / 100))
  return { base, extra: pay - base }
}
