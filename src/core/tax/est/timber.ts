import raw from '../../../data/steuer/est.json'
import type { Cents } from '../../money.ts'
import { euroDown, mulDiv } from '../est.ts'

const rules = raw.annexes.timber.value
const positive = (n: number) => Math.max(0, n)

export interface Timber {
  /** Income from all timber of the fiscal year, revenue less costs. */
  income: Cents
  /** Cubic metres sold or taken out. */
  ordinary: number
  /** Storm, snow, insects, fire (§ 34b Abs. 1 Nr. 2 EStG). */
  calamity: number
  /** Ordered by law or an authority (§ 34b Abs. 1 Nr. 1 EStG). */
  forced?: number
  /** Nutzungssatz (§ 68 EStDV); without one everything beyond ordinary use gets half the rate only. */
  allowedCut?: number
}

/** § 34b Abs. 2, 3 EStG: the result split by cubic metres. Ordinary use is rounded down to a euro as in H 34b.4 EStH. */
export function splitTimber(t: Timber): { normal: Cents; half: Cents; quarter: Cents } {
  const extra = t.calamity + (t.forced ?? 0)
  const all = t.ordinary + extra
  if (t.income <= 0 || extra <= 0) return { normal: t.income, half: 0, quarter: 0 }
  const beyond = t.allowedCut ? positive(extra - t.allowedCut) : 0
  const share = (volume: number) => euroDown(mulDiv(t.income, Math.round(volume * 1000), Math.round(all * 1000), 'down'))
  const normal = share(t.ordinary)
  const quarter = share(beyond)
  return { normal, half: t.income - normal - quarter, quarter }
}

/** § 51 EStDV: flat costs of harvested (55 %) and standing timber (20 %); replanting and book value come on top. */
export const flatTimberCosts = (harvested: Cents, standing: Cents): Cents => mulDiv(harvested, rules.flatCostPercent, 100) + mulDiv(standing, rules.standingCostPercent, 100)

/** R 34b.6 Abs. 3 EStR: up to 50 hectares a cut of 5 cubic metres per hectare is accepted without an expert report. */
export const simpleCut = (hectares: number): number | undefined => (hectares > 0 && hectares <= rules.flatMaxHectares ? hectares * rules.simpleCubicMetresPerHectare : undefined)

/** Tax on the favoured parts: half and a quarter of the average rate (in millionths, cut after four decimals of the percentage, R 34b.4 EStR). */
export const timberTax = (half: Cents, quarter: Cents, averageRate: number): Cents => euroDown(mulDiv(half, averageRate, 2_000_000, 'down') + mulDiv(quarter, averageRate, 4_000_000, 'down'))
