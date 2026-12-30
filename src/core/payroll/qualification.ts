import { diffDays, endOfMonth, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { Finding } from './checks.ts'
import { kug } from './kug.ts'
import type { MonthDays } from './month.ts'
import { yearParams } from './params.ts'
import type { EmployeeRecord } from './record.ts'

/** Qualifizierungsgeld (§§ 82a to 82c SGB III): fixed once from the month of reference, paid by the day. Rules: Fachliche Weisungen of the Bundesagentur für Arbeit of 21.10.2026, part 2. */
export type Qualification = NonNullable<EmployeeRecord['qualification']>
interface Entered {
  nr: string
  quantity: number | null
  amount: Cents | null
}
const FREE = 165_00

/** Days of a period with 30 for every month (§ 339 SGB III). */
function days360(from: IsoDate, to: IsoDate): number {
  const [y, m, d] = from.split('-').map(Number) as [number, number, number]
  const [y2, m2, d2] = to.split('-').map(Number) as [number, number, number]
  return (y2 - y) * 360 + (m2 - m) * 30 + (to === endOfMonth(to) ? 30 : d2) - Math.min(d, 30) + 1
}

export interface QualificationMonth {
  /** Working hours without pay in this month. */
  hours: number
  /** Days with a claim, 30 for a whole month. */
  days: number
  amount: Cents
  fictive: Cents
  /** Ist-Entgelt of the month of reference for these days: what the fictive pay is added to below the ceilings. */
  beside: Cents
  how: string[]
  warnings: string[]
}
export function qualificationMonth(e: EmployeeRecord, month: string, d: MonthDays, entries: Entered[]): QualificationMonth | null {
  const q = e.qualification
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  if (!q || q.start > last || q.end < first) return null
  const [from, to] = [[first, q.start, d.from].sort().at(-1)!, [last, q.end, d.to].sort()[0]!]
  if (from > to) return null
  const of = (nr: string, key: 'quantity' | 'amount') => entries.filter((m) => m.nr === nr).reduce<number | null>((n, m) => (n ?? 0) + (m[key] ?? 0), null)
  const whole = from === first && to === last ? 30 : diffDays(from, to) + 1
  // Nothing on days without continued pay.
  const days = Math.min(30, of('6073', 'quantity') ?? (d.unpaidDays >= d.calendar ? 0 : Math.max(0, whole - d.unpaidDays)))
  const hours = of('6072', 'quantity') ?? (q.hours ? round((q.hours * whole) / days360(q.start, q.end), 2) : 0)
  const year = Math.min(2027, Math.max(2025, Number(q.start.slice(0, 4))))
  const ceiling = yearParams(year).grenzen.rvAlvMonat
  const [target, actual] = [Math.min(q.target, ceiling), Math.min(q.actual, ceiling)]
  const rate = of('6004', 'quantity')
  const result = kug(target, actual, year, q.taxClass ?? e.taxClass ?? 6, rate ? rate === 67 : e.childAllowance >= 0.5, e.factor)
  const daily = round(result.amount / 30)
  const share = (n: Cents) => round((n * days) / 30)
  const [bonus, side] = [of('6071', 'amount') ?? 0, of('6074', 'amount') ?? 0]
  const paid = daily * days
  const over = Math.max(0, bonus + paid + share(actual) - share(target))
  const earned = Math.max(0, side - FREE)
  const vacation = d.states.vacation?.calendar ?? 0
  return {
    hours, days, amount: Math.max(0, paid - over - earned), fictive: share(percentOf(target - actual, 80)), beside: share(actual),
    how: [
      ...result.how.slice(0, 2), `Unterschied der Leistungssätze ÷ 30 = ${formatEuro(daily)} am Tag × ${days} Tage (§ 82b SGB III)`,
      ...(over ? [`Zuschuss, Qualifizierungsgeld und Ist-Entgelt liegen ${formatEuro(over)} über dem Soll-Entgelt: So viel wird abgezogen (§ 82c Abs. 2 SGB III)`] : []),
      ...(earned ? [`Nebenverdienst ${formatEuro(side)} über dem Freibetrag von ${formatEuro(FREE)}: ${formatEuro(earned)} angerechnet (§ 82c Abs. 1 SGB III)`] : []),
    ],
    warnings: [
      ...(hours ? [] : ['Qualifizierungsgeld: Die Stunden der Weiterbildung fehlen. Bitte die Gesamtstunden beim Mitarbeiter oder die Stunden des Monats mit der Lohnart 6072 erfassen, sonst wird der Lohn nicht gekürzt.']),
      ...(vacation && of('6073', 'quantity') === null ? [`Qualifizierungsgeld: In diesem Monat sind ${vacation} Tage Urlaub. Für Urlaub an Tagen der Weiterbildung gibt es keins. Bitte die Tage mit Anspruch mit der Lohnart 6073 erfassen.`] : []),
    ],
  }
}

export function qualificationFindings(e: EmployeeRecord): Finding[] {
  const q = e.qualification
  if (!q) return []
  const list: Finding[] = []
  const say = (level: 'stop' | 'hint', text: string) => void list.push({ level, field: 'qualification', text: `Qualifizierungsgeld: ${text}` })
  if (q.end < q.start) say('stop', 'Das Ende der Weiterbildung liegt vor ihrem Beginn.')
  if (q.target <= q.actual) say('stop', 'Das Ist-Entgelt liegt nicht unter dem Soll-Entgelt.')
  if (e.contributionGroup[2] !== '1') say('stop', 'Es gibt es nur mit voller Arbeitslosenversicherung, an dritter Stelle der Beitragsgruppen steht dann die 1.')
  if (['119', '120'].includes(e.personGroup)) say('stop', 'Wer eine volle Altersrente bekommt, hat keinen Anspruch.')
  if (e.end && e.end >= q.start && e.end < q.end) say('stop', 'Das Arbeitsverhältnis endet während der Weiterbildung. Nach einer Kündigung gibt es keinen Anspruch mehr (§ 82a Abs. 4 SGB III).')
  if (q.hours !== null && q.hours <= 120) say('hint', 'Die Weiterbildung muss mehr als 120 Stunden dauern (§ 82a Abs. 1 Nr. 5 SGB III).')
  return list
}
