import { assessBusiness, type BusinessState } from '../industry/church/business.ts'
import type { Cents } from '../money.ts'

export const vatRules = {
  '': 'Keine', exempt: 'Steuerfrei (§ 4 UStG)', noCompetition: 'Kein größerer Wettbewerb, geprüft (§ 2b Abs. 1 und 2 UStG)', cooperation: 'Zusammenarbeit mit anderen Behörden, geprüft (§ 2b Abs. 3 UStG)',
  annex: 'Immer Unternehmer: Wasser, Strom, Gas, Wärme, Beförderung, Messen, Kantinen (§ 2b Abs. 4 Nr. 5 UStG)',
} as const
export type VatRule = keyof typeof vatRules
export const vatOutcomes = { free: 'Nicht steuerbar', check: 'Wettbewerb prüfen', exempt: 'Steuerfrei', taxed: 'Steuerpflichtig' } as const
export type VatOutcome = keyof typeof vatOutcomes

/** Last year in which the declaration under § 27 Abs. 22 Satz 3 UStG can still hold (§ 27 Abs. 22a UStG). */
export const lastOldYear = 2026

export interface TownActivity {
  /** Income of the year. */
  turnover: Cents
  sovereign: boolean
  assets: boolean
  lease: boolean
  competition: boolean
  vatRule: VatRule
}
export interface Judged {
  state: BusinessState
  vat: VatOutcome
}
/** What an activity is for corporation tax (§ 4 KStG) and for VAT (§ 2b UStG, or § 2 Abs. 3 UStG in the old version). */
export function judge(a: TownActivity, limits: { regular: Cents; unit: Cents; competition: Cents }, oldLaw: boolean): Judged {
  const { state } = assessBusiness(a, limits)
  const taxed = a.vatRule === 'exempt' ? 'exempt' : 'taxed'
  // Before § 2b only the businesses made a public body an entrepreneur.
  if (oldLaw) return { state, vat: state === 'business' ? taxed : 'free' }
  if (!a.sovereign || a.vatRule === 'annex') return { state, vat: taxed }
  return { state, vat: a.turnover <= limits.competition || a.vatRule === 'noCompetition' || a.vatRule === 'cooperation' ? 'free' : 'check' }
}
