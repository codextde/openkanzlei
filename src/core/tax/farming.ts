import raw from '../../data/steuer/est.json'
import { type Cents, sum } from '../money.ts'
import { mulDiv } from './est.ts'
import { flatTimberCosts } from './est/timber.ts'

const rules = raw.annexes.flatFarming.value
const positive = (n: number) => Math.max(0, n)
const per = (rate: Cents, quantity: number) => Math.round((rate * Math.round(quantity * 10_000)) / 10_000)

export type SpecialUse = keyof typeof rules.specialUses
export const specialUseLimits = rules.specialUses as Record<SpecialUse, number[]>

export interface FlatFarm {
  /** Agricultural land worked by the farmer, hectares on 15 May, without special uses. */
  hectares: number
  /** Vieheinheiten */
  livestock: number
  /** Forest land in hectares. */
  forest?: number
  /** Receipts for harvested and standing timber (§ 51 EStDV), and what the flat costs do not cover. */
  timber?: Cents
  standingTimber?: Cents
  replanting?: Cents
  specialUses?: { kind: SpecialUse; quantity: number }[]
  /** § 13a Abs. 7 Nr. 1, 2 and 4: land, buildings, assets sold for more than 15,000 euro, dissolved reserves. */
  specialGains?: Cents
  /** § 13a Abs. 7 Nr. 3: receipts of side activities, before the flat costs of 60 %. */
  sideReceipts?: Cents
  rents?: Cents
  capital?: Cents
}

/** Profit of one fiscal year at flat rates (§ 13a Abs. 3 to 7 EStG with Anlage 1a). */
export function flatFarmProfit(farm: FlatFarm): { parts: [label: string, amount: Cents][]; profit: Cents } {
  const uses = (farm.specialUses ?? []).filter((u) => u.quantity > specialUseLimits[u.kind][1]!)
  const timber = (farm.timber ?? 0) + (farm.standingTimber ?? 0)
  const parts: [string, Cents][] = [
    ['Grundbetrag der Fläche', per(rules.perHectare, farm.hectares)],
    ['Zuschlag für Tiere', per(rules.perLivestock, positive(farm.livestock - rules.freeLivestock))],
    ['Forst', timber - flatTimberCosts(farm.timber ?? 0, farm.standingTimber ?? 0) - (farm.replanting ?? 0)],
    ['Sondernutzungen', uses.length * rules.perSpecialUse],
    ['Sondergewinne', (farm.specialGains ?? 0) + (farm.sideReceipts ?? 0) - mulDiv(farm.sideReceipts ?? 0, rules.commercialCostPercent, 100)],
    ['Miet- und Pachteinnahmen', farm.rents ?? 0],
    ['Kapitalerträge', farm.capital ?? 0],
  ]
  return { parts: parts.filter(([, amount]) => amount !== 0), profit: sum(parts.map(([, amount]) => amount)) }
}

/** Why § 13a EStG does not apply (Abs. 1 Satz 1 Nr. 2 to 5). */
export function flatFarmObstacles(farm: FlatFarm): string[] {
  const list: string[] = []
  if (farm.hectares > rules.maxHectares) list.push('mehr als 20 Hektar landwirtschaftliche Fläche')
  if (farm.livestock > rules.maxLivestock) list.push('mehr als 50 Vieheinheiten')
  if ((farm.forest ?? 0) > rules.maxForest) list.push('mehr als 50 Hektar Forst')
  if (farm.specialUses?.some((u) => u.quantity > specialUseLimits[u.kind][0]!)) list.push('eine Sondernutzung über der Grenze der Anlage 1a')
  return list
}

/** § 4a Abs. 1 Nr. 1 EStG, § 8c EStDV: first month of the fiscal year. */
export const farmYears = { july: 7, may: 5, september: 9, october: 10, calendar: 1 } as const
export type FarmYear = keyof typeof farmYears

/** § 4a Abs. 2 Nr. 1 EStG: share of the fiscal year that ends, and of the one that begins in the calendar year. */
export function farmProfitOf(ending: Cents, beginning: Cents, year: FarmYear): { ending: Cents; beginning: Cents } {
  const first = farmYears[year]
  return { ending: mulDiv(ending, first - 1, 12), beginning: mulDiv(beginning, 13 - first, 12) }
}
