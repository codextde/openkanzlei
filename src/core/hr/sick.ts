import { addDays, addMonths, diffDays, type IsoDate } from '../dates.ts'
import type { SickCause } from '../payroll/kinds.ts'

/** Continued pay in sickness: § 3 EFZG. */

export interface SickSpell {
  id: number
  from: IsoDate
  to: IsoDate
  /** Spells with the same key are the same illness. */
  illness?: string | null
  cause?: SickCause | null
  /** Last day with pay as the employer says it, when it is not what the law gives; before `from` there is none at all. */
  paid?: IsoDate | null
}
export interface SickPay {
  id: number
  /** Calendar days of this spell the employer pays. */
  paidDays: number
  /** Last day with pay from the employer; null when there is none. */
  paidUntil: IsoDate | null
  /** First day the health insurer pays; null while the employer pays all of it. */
  insurerFrom: IsoDate | null
  /** First day after the six weeks, however long the illness lasts. */
  over: IsoDate
  /** Days of the six weeks used before this spell. */
  usedBefore: number
  /** Why the counting starts or goes on. */
  reason: string
}

const sixWeeks = 42
export const waitingDays = 28
const max = (a: IsoDate, b: IsoDate) => (a > b ? a : b)
const min = (a: IsoDate, b: IsoDate) => (a < b ? a : b)
/** Calendar days from `from` up to the day before `to`. */
const between = (from: IsoDate, to: IsoDate) => Math.max(0, diffDays(from, to))

/** Counts the six weeks for every spell of one employment. `free`: nobody works on the days between two spells, a weekend for example. */
export function sickPay(spells: SickSpell[], employedSince: IsoDate, free: (from: IsoDate, to: IsoDate) => boolean = (from, to) => to <= addDays(from, 1)): SickPay[] {
  // A donation has six weeks of its own, from the first day of the job on (§ 3a EFZG).
  const donations = spells.filter((s) => s.cause === 'donation')
  // Ill while the firm works short time: the insurer pays from the first day (§ 47b Abs. 4 SGB V).
  const shortTime = spells.filter((s) => s.cause === 'shortTime')
  return [
    ...count(spells.filter((s) => !donations.includes(s) && !shortTime.includes(s)), addDays(employedSince, waitingDays), free), ...count(donations, employedSince, free),
    ...shortTime.map((s) => ({ id: s.id, paidDays: 0, paidUntil: null, insurerFrom: s.from, over: s.from, usedBefore: 0, reason: 'Krank während der Kurzarbeit: Die Krankenkasse zahlt ab dem ersten Tag (§ 47b Abs. 4 SGB V)' })),
  ]
}

function count(spells: SickSpell[], waitingOver: IsoDate, free: (from: IsoDate, to: IsoDate) => boolean): SickPay[] {
  /** `run`: first counted day of the days in a row that go on now, `used`: days counted before it, `over`: first day after the six weeks. */
  interface Case { first: IsoDate; lastEnd: IsoDate; used: number; run: IsoDate; over: IsoDate }
  const cases = new Map<string, Case>()
  let previous: { to: IsoDate; case: Case } | null = null
  return [...spells].sort((a, b) => a.from.localeCompare(b.from) || a.id - b.id).map((s) => {
    const key = s.illness?.trim().toLowerCase() || `#${s.id}`
    let c = cases.get(key)
    let reason = 'Neue Krankheit: sechs Wochen ab dem ersten Tag'
    if (previous && free(previous.to, s.from) && (!c || c === previous.case)) {
      // A second illness that begins while the first lasts, or after a free weekend, does not start new six weeks (BAG 5 AZR 505/18).
      reason = c ? 'Dieselbe Krankheit: die sechs Wochen laufen weiter' : 'Schließt ohne Arbeitstag an: ein Verhinderungsfall, die sechs Wochen laufen weiter'
      c = previous.case
    } else {
      if (c && addMonths(c.lastEnd, 6) < s.from) (reason = 'Dieselbe Krankheit, aber sechs Monate ohne sie: neue sechs Wochen', c = undefined)
      else if (c && addMonths(c.first, 12) <= s.from) (reason = 'Dieselbe Krankheit, aber zwölf Monate seit dem ersten Tag: neue sechs Wochen', c = undefined)
      else if (c) reason = 'Dieselbe Krankheit: die sechs Wochen laufen weiter'
      const used = c ? c.used + between(c.run, min(addDays(c.lastEnd, 1), c.over)) : 0
      // No pay in the first four weeks of the employment; these days do not use up the six weeks (BAG 5 AZR 476/98).
      const run = max(s.from, waitingOver)
      c = { first: c?.first ?? s.from, lastEnd: c?.lastEnd ?? s.to, used, run, over: addDays(run, sixWeeks - used) }
      cases.set(key, c)
    }
    if (s.paid) {
      // A longer pay by contract, days used up before, or none: what the employer enters goes before the count, also in the first four weeks.
      const paidUntil = s.paid < s.from ? null : min(s.paid, s.to)
      Object.assign(c, { over: max(s.from, addDays(s.paid, 1)), lastEnd: max(c.lastEnd, s.to) })
      previous = { to: previous ? max(previous.to, s.to) : s.to, case: c }
      return {
        id: s.id, paidUntil, over: c.over, reason: 'Die Lohnfortzahlung ist von Hand eingetragen', paidDays: paidUntil ? between(s.from, addDays(paidUntil, 1)) : 0,
        insurerFrom: paidUntil === s.to ? null : paidUntil ? addDays(paidUntil, 1) : s.from, usedBefore: 0,
      }
    }
    if (s.from < waitingOver) reason = 'In den ersten vier Wochen des Arbeitsverhältnisses zahlt die Krankenkasse (§ 3 Abs. 3 EFZG)'
    const from = max(s.from, waitingOver)
    const paidUntil = from <= s.to && from < c.over ? min(s.to, addDays(c.over, -1)) : null
    c.lastEnd = max(c.lastEnd, s.to)
    previous = { to: previous ? max(previous.to, s.to) : s.to, case: c }
    return {
      id: s.id, paidUntil, over: c.over, reason, paidDays: paidUntil ? between(from, addDays(paidUntil, 1)) : 0,
      insurerFrom: s.from < waitingOver ? s.from : paidUntil === s.to ? null : paidUntil ? addDays(paidUntil, 1) : s.from,
      usedBefore: c.used + between(c.run, min(from, c.over)),
    }
  })
}

/** § 5 EFZG: ill longer than three calendar days, the certificate is due on the next working day. */
export const certificateDue = (from: IsoDate, to: IsoDate, isWorkday: (d: IsoDate) => boolean, afterDays = 3): IsoDate | null => {
  if (diffDays(from, to) + 1 <= afterDays) return null
  let due = addDays(from, afterDays)
  while (!isWorkday(due)) due = addDays(due, 1)
  return due
}
