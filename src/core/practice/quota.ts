import { addMonths, type IsoDate } from '../dates.ts'
import { annualReturn, deemedDelivery, type Delivery, nextWorkday, type Place } from '../tax/deadlines.ts'

/** Why the tax office may ask for a return before the end of February (§ 149 Abs. 4 AO). */
export const demandReasons = {
  late: 'Vorjahr nicht oder zu spät abgegeben (Nr. 1 a)',
  raised: 'Vorauszahlungen kurz vor der Erklärung nachträglich festgesetzt (Nr. 1 b)',
  reduced: 'Vorauszahlungen herabgesetzt (Nr. 1 c)',
  payment: 'Hohe Abschlusszahlung im Vorjahr (Nr. 1 d)',
  expected: 'Abschlusszahlung über 10.000 € erwartet (Nr. 1 e)',
  audit: 'Außenprüfung vorgesehen (Nr. 1 f)',
  business: 'Betrieb eröffnet oder eingestellt (Nr. 2)',
  losses: 'Verluste für Beteiligte festzustellen (Nr. 3)',
  random: 'Zufallsauswahl (Satz 3)',
} as const
export type DemandReason = keyof typeof demandReasons

/** § 149 Abs. 4 Satz 2, 3 and 6 AO: four months from the day the order is served, never before the date for people without an adviser, never after the usual one. */
export function demandDue(taxYear: number, notice: IsoDate, place: Place, o: { delivery?: Delivery; farming?: boolean } = {}): { served: IsoDate; due: IsoDate } {
  const served = deemedDelivery(notice, o.delivery ?? 'post', place)
  const own = annualReturn(taxYear, { advised: false, farming: o.farming }, place).statutory
  const usual = annualReturn(taxYear, { advised: true, farming: o.farming }, place).due
  const day = addMonths(served, 4)
  const due = nextWorkday(day < own ? own : day, place)
  return { served, due: due > usual ? usual : due }
}

export interface Milestone {
  date: IsoDate
  /** Share of all returns of § 149 Abs. 3 AO that has to be in by then. */
  percent: number
}
export interface MilestoneState extends Milestone {
  needed: number
  filed: number
  missing: number
  state: 'met' | 'open' | 'missed'
}
/** § 149 Abs. 6 AO: how far the firm is on each date agreed with the tax administration. */
export function quotaProgress(filed: (IsoDate | null)[], milestones: Milestone[], today: IsoDate): MilestoneState[] {
  return [...milestones].sort((a, b) => a.date.localeCompare(b.date)).map((m) => {
    const needed = Math.ceil((filed.length * m.percent) / 100)
    const done = filed.filter((d) => d !== null && d <= m.date).length
    const missing = Math.max(0, needed - done)
    return { ...m, needed, filed: done, missing, state: missing === 0 ? 'met' : m.date < today ? 'missed' : 'open' }
  })
}
