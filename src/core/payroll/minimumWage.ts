import { addMonths } from '../dates.ts'
import { formatEuro } from '../money.ts'
import type { CalcInput } from './calculate.ts'
import { PAID_ABROAD } from './inbound.ts'
import { monthHours } from './kinds.ts'
import { yearParams } from './params.ts'
import { sumLines } from './slip.ts'
import { creditPhase } from './timeCredit.ts'

/** § 1 MiLoG: pay that counts, divided by the hours of the month. */
export function checkMinimumWage(i: CalcInput, warnings: string[]) {
  const e = i.employee
  // Only for employees (§ 22 MiLoG): not for organs of a company, trainees, volunteers and internships that belong to a course of study.
  // Partial retirement pays half for more or fewer hours than are worked.
  // Nobody works in a leave paid from a Wertguthaben.
  if (creditPhase(e, i.month) === 'leave') return
  // The hours of a month with two kinds of basic pay are not known for each of them.
  if (['trainee', 'intern', 'director', 'owner', 'official', 'companyPension', 'volunteer'].includes(e.kind) || e.personGroup === '123' || i.retirement || i.lines.some((l) => (l.period && e.kind !== 'casual') || PAID_ABROAD.includes(l.nr))) return
  const entered = i.lines.filter((l) => l.unit === 'hour' && l.minWage && l.quantity && l.percent === 100).reduce((n, l) => n + l.quantity!, 0)
  const hours = e.payKind === 'hourly' ? entered : i.days.whole && i.days.unpaidDays === 0 ? monthHours(e) * (1 - Math.min(1, (i.offHours ?? 0) / (i.days.hours || 1))) + entered : 0
  if (!hours) return
  const pay = sumLines(i.lines, (l) => l.minWage && l.kind === 'earning')
  const general = yearParams(Number(i.month.slice(0, 4))).mindestlohn.stunde
  const trade = i.tradeMinimum && i.tradeMinimum.cents > general ? i.tradeMinimum : null
  const least = trade?.cents ?? general
  // Up to a cent of rounding from a monthly pay is no breach.
  if (pay / hours >= least - 1) return
  const minor = !trade && e.birthDate !== null && addMonths(e.birthDate, 18 * 12) > `${i.month}-01`
  warnings.push(`Mindestlohn: ${formatEuro(Math.floor(pay / hours))} je Stunde liegen unter ${formatEuro(least)}${trade ? `, ${trade.text}` : ''}.${minor ? ' Unter 18 Jahren gilt er nur mit abgeschlossener Berufsausbildung (§ 22 Abs. 2 MiLoG).' : trade ? '' : ' Er gilt auch für Minijobs, Werkstudenten und freiwillige Praktika von mehr als drei Monaten (§ 22 MiLoG).'}`)
}
