import { addDays, addMonths, diffDays, type IsoDate } from '../dates.ts'

/** Continued pay in sickness: § 3 EFZG. */

export interface SickSpell {
  id: number
  from: IsoDate
  to: IsoDate
  /** Spells with the same key are the same illness. */
  illness?: string | null
}
export interface SickPay {
  id: number
  /** Calendar days of this spell the employer pays. */
  paidDays: number
  /** Last day with pay from the employer; null when there is none. */
  paidUntil: IsoDate | null
  /** First day the health insurer pays; null while the employer pays all of it. */
  insurerFrom: IsoDate | null
  /** Days of the six weeks used before this spell. */
  usedBefore: number
  /** Why the counting starts or goes on. */
  reason: string
}

const sixWeeks = 42
const waiting = 28
const max = (a: IsoDate, b: IsoDate) => (a > b ? a : b)
const min = (a: IsoDate, b: IsoDate) => (a < b ? a : b)

/** Counts the six weeks for every spell of one employment. */
export function sickPay(spells: SickSpell[], employedSince: IsoDate): SickPay[] {
  interface Case { first: IsoDate; lastEnd: IsoDate; used: number }
  const cases = new Map<string, Case>()
  const waitingOver = addDays(employedSince, waiting)
  let previous: { to: IsoDate; key: string } | null = null
  return [...spells].sort((a, b) => a.from.localeCompare(b.from) || a.id - b.id).map((s) => {
    let key = s.illness?.trim().toLowerCase() || `#${s.id}`
    let reason = 'Neue Krankheit: sechs Wochen ab dem ersten Tag'
    // A second illness that begins while the first lasts does not start new six weeks.
    if (previous && s.from <= addDays(previous.to, 1) && !cases.has(key)) {
      key = previous.key
      reason = 'Schließt ohne Arbeitstag an: ein Verhinderungsfall, die sechs Wochen laufen weiter'
    }
    let c = cases.get(key)
    if (c && !reason.startsWith('Schließt')) {
      if (addMonths(c.lastEnd, 6) < s.from) (reason = 'Dieselbe Krankheit, aber sechs Monate ohne sie: neue sechs Wochen', c = undefined)
      else if (addMonths(c.first, 12) <= s.from) (reason = 'Dieselbe Krankheit, aber zwölf Monate seit dem ersten Tag: neue sechs Wochen', c = undefined)
      else reason = 'Dieselbe Krankheit: die sechs Wochen laufen weiter'
    }
    if (!c) c = { first: s.from, lastEnd: s.to, used: 0 }
    cases.set(key, c)
    const usedBefore = c.used
    // No pay in the first four weeks of the employment; these days do not use up the six weeks (BAG 5 AZR 476/98).
    const from = max(s.from, waitingOver)
    if (s.from < waitingOver) reason = 'In den ersten vier Wochen des Arbeitsverhältnisses zahlt die Krankenkasse (§ 3 Abs. 3 EFZG)'
    const left = sixWeeks - c.used
    const paidUntil = from <= s.to && left > 0 ? min(s.to, addDays(from, left - 1)) : null
    const paidDays = paidUntil ? diffDays(from, paidUntil) + 1 : 0
    c.used += paidDays
    c.lastEnd = max(c.lastEnd, s.to)
    previous = { to: previous ? max(previous.to, s.to) : s.to, key }
    const insurerFrom = s.from < waitingOver ? s.from : paidUntil === s.to ? null : paidUntil ? addDays(paidUntil, 1) : s.from
    return { id: s.id, paidDays, paidUntil, insurerFrom, usedBefore, reason }
  })
}

/** § 5 EFZG: ill longer than three calendar days, the certificate is due on the next working day. */
export const certificateDue = (from: IsoDate, to: IsoDate, isWorkday: (d: IsoDate) => boolean, afterDays = 3): IsoDate | null => {
  if (diffDays(from, to) + 1 <= afterDays) return null
  let due = addDays(from, afterDays)
  while (!isWorkday(due)) due = addDays(due, 1)
  return due
}
