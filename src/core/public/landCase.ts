import { addMonths, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'

/** Forced sale and receivership of land: what a town asks of the court and in which class its claims stand (§§ 10 and 13 ZVG). */
export const landKinds = { sale: 'Zwangsversteigerung', receivership: 'Zwangsverwaltung', both: 'Zwangsversteigerung und Zwangsverwaltung', claim: 'Anmeldung in einem Verfahren anderer' } as const
export type LandKind = keyof typeof landKinds
export const landRanks = { 3: 'Klasse 3, öffentliche Last', 5: 'Klasse 5, wir betreiben', 7: 'Klasse 7, ältere Last' } as const
export type LandRank = keyof typeof landRanks
export interface LandClaim {
  text: string
  due: IsoDate
  notice: IsoDate | null
  amount: Cents
  rank: LandRank
}
/** What burdens the land by federal law or in every state: the property tax each year, contributions once. For other charges the town decides. */
export const chargeOf = (text: string): 'yearly' | 'once' | null => (/grundsteuer/i.test(text) ? 'yearly' : /beitrag/i.test(text) ? 'once' : null)

/**
 * Class of a claim. Of yearly charges the current ones count, that is what came due last before the seizure and since, and two years before
 * that; of others four years. Older ones only stand in class 5, and only for whoever pursues them; who merely registers them gets class 7.
 * @param last day a yearly charge came due last before the seizure, whether paid or not
 */
export function landRank(charge: 'yearly' | 'once' | null, due: IsoDate, seizedOn: IsoDate, last: IsoDate | null, pursuing: boolean): LandRank | null {
  if (!charge) return pursuing ? 5 : null
  const current = last && last >= addMonths(seizedOn, -24) ? last : seizedOn
  const from = charge === 'yearly' ? addMonths(current, -24) : addMonths(seizedOn, -48)
  return due >= from ? 3 : pursuing ? 5 : 7
}
