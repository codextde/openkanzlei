import { addDays, addMonths, endOfMonth, formatDate, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, round } from '../money.ts'
import { type MonthAbsence, sickEnds } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import type { Tariff } from './tariff.ts'

/** Krankengeldzuschuss of the public service: the net pay less the Krankengeld (§ 22 TVöD, § 22 TV-L, § 23 TV-Ärzte/VKA). */
export type TopUpRule = 'years' | 'doctors' | 'training'
export const topUpRule = (t: Pick<Tariff, 'agreement' | 'training'> | undefined): TopUpRule => (t?.training ? 'training' : t?.agreement === 'aerzte' ? 'doctors' : 'years')

export interface TopUpDays {
  days: number
  from: IsoDate | null
  to: IsoDate | null
  /** Last day of the claim in this illness; null without one. */
  until: IsoDate | null
}
type Job = Pick<EmployeeRecord, 'start' | 'end' | 'week'>

/** Weeks of pay and top-up; time completed during the illness counts (§ 22 Abs. 3). */
const weeksOf = (e: Job, rule: TopUpRule, last: IsoDate): number => (rule === 'training' ? 26 : last >= addMonths(e.start, 36) ? 39 : last >= addMonths(e.start, 12) ? 13 : 0)

export function topUpDays(e: Job, month: string, absences: MonthAbsence[], rule: TopUpRule): TopUpDays {
  const ends = sickEnds(e, absences)
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  const result: TopUpDays = { days: 0, from: null, to: null, until: null }
  // Pay and top-up of the calendar year share the same number of weeks.
  let used = 0
  let limit = 0
  for (const a of absences.filter((x) => x.kind === 'sick' && x.start <= last).sort((x, y) => x.start.localeCompare(y.start))) {
    const unpaid = ends.get(a.id)!
    const chain = addDays(unpaid, -42)
    const illness = absences.filter((x) => ends.get(x.id) === unpaid).reduce((d, x) => (x.end > d ? x.end : d), a.end)
    const weeks = weeksOf(e, rule, illness)
    const until = addDays(chain, weeks * 7 - 1)
    limit = Math.max(limit, weeks * 7)
    for (let d = a.start; d <= a.end && d <= last; d = addDays(d, 1)) {
      if (e.end && d > e.end) break
      const inYear = d.slice(0, 4) === month.slice(0, 4)
      if (d < unpaid) {
        if (inYear) used++
        continue
      }
      if (d > until) break
      if (rule === 'years' && inYear && used >= limit) {
        result.until = result.to
        break
      }
      if (inYear) used++
      if (d < first) continue
      result.days++
      result.from ??= d
      result.to = d
      result.until = until
    }
  }
  return result
}

export interface SickTopUp {
  amount: Cents
  /** Pay of the days: it counts for the pension fund in place of the top-up (Anlage 3 Satz 3 ATV). */
  funded: Cents
  days: number
  how: string[]
  cost: string | null
  text: string | null
}

/** Gross Krankengeld for a calendar day, and for how many days. */
export interface Benefit {
  rate: Cents
  days: number
}
/** `net`, `gross`: a whole month at the agreed pay. `benefits`: one after the other; a whole month of them has 30 days, the last one takes the difference (§ 47 Abs. 1 Satz 7 SGB V). */
export function sickTopUp({ until, net, gross, benefits, calendar }: { until: IsoDate | null; net: Cents; gross: Cents; benefits: Benefit[]; calendar: number }): Omit<SickTopUp, 'cost' | 'text'> {
  const days = benefits.reduce((n, b) => n + b.days, 0)
  const whole = days === calendar
  const paid = benefits.map((b, i) => ({ ...b, days: whole && i === benefits.length - 1 ? b.days + 30 - calendar : b.days }))
  const benefit = paid.reduce((n, b) => n + b.rate * b.days, 0)
  const part = round((net * days) / calendar)
  return {
    amount: Math.max(0, part - benefit), funded: round((gross * days) / calendar), days,
    how: [`Nettoentgelt ${formatEuro(net)}${whole ? '' : ` × ${days} von ${calendar} Tagen = ${formatEuro(part)}`}`, `− Krankengeld ${paid.map((b) => `${formatEuro(b.rate)} × ${b.days} ${b.days === 1 ? 'Tag' : 'Tage'}`).join(' + ')} = ${formatEuro(benefit)}`, ...(until ? [`Anspruch bis ${formatDate(until)} (§ 22 Abs. 3 TVöD und TV-L, § 23 Abs. 3 TV-Ärzte/VKA)`] : [])],
  }
}
