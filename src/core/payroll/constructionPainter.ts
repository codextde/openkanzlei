import data from '../../data/lohn/bau.json' with { type: 'json' }
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { Amount, HolidayAccount, HolidayCarry, HolidayMonth, HolidayPay } from './constructionHoliday.ts'

const rule = data.urlaubMaler
type Entitled = 25 | 28 | 30
/** What the person gets now: the days follow from the money. */
export interface PainterNow {
  severe: boolean
  entitled: Entitled
  /** Usual pay of a day of work. */
  day: Cents
}
/** Urlaubsentgelt in percent of the gross pay. */
export const painterRate = (entitled: Entitled, severe: boolean): number => rule.satz[entitled] + (severe ? rule.schwer : 0)

/** Full weeks of five days in a row; a run goes on into the next month. */
function weeks(days: number[]): number {
  let run = 0
  let full = 0
  for (const n of [...days, 0]) {
    if (n) run += n
    else {
      full += Math.floor(run / 5)
      run = 0
    }
  }
  return full
}

/** Holiday account of the Malerkasse: money is saved, without the zusätzliches Urlaubsgeld, and buys days at the usual pay. */
export function painterAccount(year: number, months: HolidayMonth[], carry: HolidayCarry | null, rest: Amount, now: PainterNow): HolidayAccount {
  const start = carry ?? { lastDays: 0, lastPay: rest.pay, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 }
  const total = (pick: (m: HolidayMonth) => number) => months.reduce((n, m) => n + pick(m), 0)
  const away = (key: 'sick' | 'maternity', most: number) => Math.min(weeks(months.map((m) => m.away?.[key] ?? 0)), most)
  const sick = away('sick', rule.krank)
  const lost = Math.min(sick + away('maternity', rule.mutterschutz), rule.zusammen)
  const minimum = start.minimum + lost * rule.woche
  const days = (pay: Cents) => (now.day ? Math.round(pay / now.day) : 0)
  const pay = percentOf(start.gross, painterRate(now.entitled, now.severe)) + total((m) => percentOf(m.gross, painterRate(m.entitled ?? 25, m.severe))) + minimum
  const lastTaken = { days: total((m) => m.vacation.fromLast), pay: total((m) => m.vacation.payFromLast) }
  const taken = { days: start.takenDays + total((m) => m.vacation.days - m.vacation.fromLast), pay: start.takenPay + total((m) => m.vacation.pay - m.vacation.payFromLast) }
  const last = { days: days(start.lastPay), pay: start.lastPay, old: carry ? 0 : (rest.old ?? 0) }
  const lastPay = Math.max(0, last.pay - lastTaken.pay)
  const open = Math.max(0, pay - taken.pay)
  const lastOpen = { days: days(lastPay), pay: lastPay, old: Math.max(0, last.old - lastTaken.pay) }
  return {
    year, employmentDays: start.days + total((m) => m.days), gross: start.gross + total((m) => m.gross), minimum, sick: 0,
    earned: { exact: days(pay), days: days(pay), pay }, taken, open: { days: days(lastPay + open) - lastOpen.days, pay: open }, last, lastTaken, lastOpen,
    settlement: percentOf(open + lastPay, 100 + rule.zusatz), share: { now: 1 + rule.zusatz / 100, last: 1 + rule.zusatz / 100 },
  }
}
/** Rest for the next year. A claim ends two years after the year it was earned in (§ 50 RTV). */
export const painterRest = (a: HolidayAccount): Amount => {
  const old = a.lastOpen.pay - (a.lastOpen.old ?? 0)
  return { days: a.open.days, pay: a.open.pay + old, old }
}
/** The day off is paid as it would have been worked, as far as the money reaches. */
export function painterPay(a: HolidayAccount, days: number, wage: Cents): HolidayPay {
  const saved = a.open.pay + a.lastOpen.pay
  const covered = Math.min(days, a.open.days + a.lastOpen.days)
  const pay = Math.min(days ? round((wage * covered) / days) : 0, saved)
  const payFromLast = Math.min(pay, a.lastOpen.pay)
  const fromLast = pay ? Math.min(covered, Math.round((covered * payFromLast) / pay)) : 0
  return { days: covered, pay, fromLast, payFromLast, missing: days - covered, how: [`Urlaubsentgelt aus dem Konto bei der Malerkasse: ${covered} Tage zum üblichen Lohn = ${formatEuro(pay)}, angespart sind ${formatEuro(saved)}`] }
}
/** The first leave of a year needs money for half of the days (Halbdeckung). */
export const halfCovered = (a: HolidayAccount, now: PainterNow) => a.taken.days + a.lastTaken.days > 0 || 2 * (a.open.pay + a.lastOpen.pay) >= (now.entitled + (now.severe ? rule.tageSchwer : 0)) * now.day
