import raw from '../../data/afa.json'
import { addMonths, type IsoDate } from '../dates.ts'
import { type Cents, percentOf, round } from '../money.ts'
import type { FiscalCalendar } from './years.ts'

const { reserve: gain, shareReserve: shares, replacementReserve: replacement } = raw.rules

/** gain: § 6b Abs. 1 to 9 EStG. shares: § 6b Abs. 10 EStG. replacement, damage: R 6.6 Abs. 4 and 7 EStR. */
export type ReserveKind = 'gain' | 'shares' | 'replacement' | 'damage'
export type ReserveObject = 'land' | 'growth' | 'building' | 'vessel' | 'shares' | 'movable'

export interface ReserveTerms {
  kind: ReserveKind
  /** What was sold, lost or damaged. */
  sold: ReserveObject
  /** Sold for urban redevelopment, with a certificate (§ 6b Abs. 8, 9 EStG). */
  urban?: boolean
  /** A new building is on its way: begun before the normal period ends (§ 6b Abs. 3 Satz 3 EStG, R 6.6 Abs. 4 Satz 4, 6 EStR). */
  building?: boolean
  /** Longer period for a movable replacement that is delayed for special reasons (R 6.6 Abs. 4 Satz 5 EStR). */
  extended?: boolean
}

const property: ReserveObject[] = ['land', 'growth', 'building']
/** § 6b Abs. 1 Satz 2 EStG */
const gainTargets: Partial<Record<ReserveObject, ReserveObject[]>> = { land: ['land', 'growth', 'building'], growth: ['growth', 'building'], building: ['building'], vessel: ['vessel'] }
export const reserveSources: Record<ReserveKind, ReserveObject[]> = {
  gain: ['land', 'growth', 'building', 'vessel'], shares: ['shares'], replacement: ['movable', ...property, 'vessel'], damage: ['movable', ...property, 'vessel'],
}
/** What the reserve may be moved onto. */
export function reserveTargets({ kind, sold }: ReserveTerms): ReserveObject[] {
  if (kind === 'gain') return gainTargets[sold] ?? []
  if (kind === 'shares') return ['shares', 'movable', 'building']
  if (kind === 'damage') return []
  return property.includes(sold) ? property : [sold]
}

/** Full fiscal years after the one of the gain the reserve may last. */
export function reserveYears({ kind, sold, urban, building, extended }: ReserveTerms): number {
  if (kind === 'gain') return (building ? gain.value.buildingYears : gain.value.years) + (urban ? gain.value.urbanYears : 0)
  if (kind === 'shares') return shares.value.years
  if (building && kind === 'replacement') return replacement.value.buildingYears
  return sold !== 'movable' ? replacement.value.propertyYears : extended ? replacement.value.extended : replacement.value.years
}
/** Last day on which the reserve may stand in the balance sheet. */
export const reserveEnd = (terms: ReserveTerms, date: IsoDate, calendar: FiscalCalendar): IsoDate => calendar.shift(calendar.at(date), reserveYears(terms)).to

/** First and last day of a purchase that can take the reserve over. */
export function purchaseWindow(terms: ReserveTerms, target: ReserveObject, date: IsoDate, calendar: FiscalCalendar): { from: IsoDate; to: IsoDate } {
  const period = calendar.at(date)
  // Shares: not onto purchases of the year before (R 6b.2 Abs. 13 EStR), shares and movables within two years only
  if (terms.kind === 'shares') return { from: period.from, to: calendar.shift(period, target === 'building' ? shares.value.years : shares.value.shareYears).to }
  // Only a new building may take six years (§ 6b Abs. 3 Satz 3 EStG)
  return { from: calendar.shift(period, -1).from, to: reserveEnd(terms.kind === 'gain' && target !== 'building' ? { ...terms, building: false } : terms, date, calendar) }
}

/** Day from which a sale is favoured (§ 6b Abs. 4 Satz 1 Nr. 2, Abs. 8 Satz 1 Nr. 2 EStG). */
export const holdingEnd = (acquired: IsoDate, urban = false): IsoDate => addMonths(acquired, 12 * (urban ? gain.value.urbanHolding : gain.value.holding))

/** Highest gain from shares per person and year (§ 6b Abs. 10 Satz 1 EStG). */
export const shareLimit = (yearStart: IsoDate): Cents => shares.value.limits.find((x) => x.after === null || yearStart > x.after)!.max

/** Part of a gain from shares that is not exempt under § 3 Nr. 40 EStG. */
export const taxablePart = (kind: ReserveKind, amount: Cents): Cents => (kind === 'shares' ? round((amount * shares.value.taxable) / 10_000) : amount)

/** What lowers the cost of the new asset when so much of the reserve is used (§ 6b Abs. 10 Satz 2, 3, 6 EStG). */
export const costReduction = (kind: ReserveKind, target: ReserveObject, used: Cents): Cents => (kind === 'shares' && target !== 'shares' ? taxablePart(kind, used) : used)
/** The other way round: reserve needed to lower the cost to zero. */
export const reserveFor = (kind: ReserveKind, target: ReserveObject, cost: Cents): Cents => (kind === 'shares' && target !== 'shares' ? round((cost * 10_000) / shares.value.taxable) : cost)

/** Hidden reserves that may move when the new asset costs less than the compensation (H 6.6 Abs. 3 EStH, Mehrentschädigung). */
export const replaceable = (hidden: Cents, compensation: Cents, cost: Cents): Cents => (cost >= compensation ? hidden : round((hidden * cost) / compensation))

/** Addition to the profit when the reserve ends without a new asset: 6 % for every full fiscal year it stood (§ 6b Abs. 7, Abs. 10 Satz 9 EStG). */
export function releaseSurcharge(kind: ReserveKind, amount: Cents, years: number): Cents {
  return kind === 'gain' || kind === 'shares' ? percentOf(taxablePart(kind, amount), (gain.value.surcharge / 100) * years) : 0
}
/** Full fiscal years the reserve stood; the year of the release counts, since the release takes effect at its end (H 6b.2 EStH, BFH IV R 83/88). */
export const reserveAge = (date: IsoDate, released: IsoDate, calendar: FiscalCalendar): number => calendar.at(released).index - calendar.at(date).index
