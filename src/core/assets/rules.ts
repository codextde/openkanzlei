import raw from '../../data/afa.json'
import type { IsoDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import { mulDiv } from '../tax/est.ts'
import type { RentalHousing } from './depreciation.ts'

/** Rates, windows and limits of tax law on their own, for the engine and for forms that ask before anything is saved. */
const RULES = raw.rules

/** Highest declining rate as a fraction, null outside the windows of § 7 Abs. 2 EStG. */
export function decliningMaximum(acquired: IsoDate, months: number): { num: number; den: number } | null {
  const window = RULES.decliningWindows.value.find((w) => acquired >= w.from && acquired <= w.to)
  if (!window) return null
  // factor/10 x 12/months against the cap
  const num = window.factor * 12
  const den = 10 * months
  return num * 10_000 > window.max * den ? { num: window.max, den: 10_000 } : { num, den }
}

/** § 7 Abs. 4 EStG */
export function buildingRate(building: { business: boolean; residential: boolean; application?: IsoDate; completed: IsoDate }): { rate: number; law: string } {
  const id =
    building.business && !building.residential && (building.application ?? building.completed) > '1985-03-31'
      ? 'business'
      : building.completed > '2022-12-31'
        ? 'from2023'
        : building.completed > '1924-12-31'
          ? 'from1925'
          : 'before1925'
  const rule = RULES.buildings.value.find((x) => x.id === id)!
  return { rate: rule.rate, law: rule.law }
}

/** § 6 Abs. 2, 2a EStG: treatments allowed for an independently usable movable asset, net cost. */
export function lowValueOptions(cost: Cents): ('expense' | 'immediate' | 'pool' | 'capitalise')[] {
  const { expenseUpTo, immediateUpTo, poolAbove, poolUpTo } = RULES.lowValue.value
  if (cost <= expenseUpTo) return ['expense', 'capitalise']
  return [...(cost <= immediateUpTo ? (['immediate'] as const) : []), ...(cost > poolAbove && cost <= poolUpTo ? (['pool'] as const) : []), 'capitalise']
}

/** § 7g Abs. 5 EStG: highest total in basis points. */
export const smeSpecialMaximum = (acquired: IsoDate): number => RULES.specialSme.value.find((x) => acquired >= x.from && (x.to === null || acquired <= x.to))!.max

/** Rules for the day of the building application, undefined outside the windows of § 7b Abs. 2 EStG. */
export const housingWindow = ({ application }: RentalHousing) => RULES.rentalHousing.value.windows.find((w) => application >= w.from && application <= w.to)
const euroPerMetre = (cents: Cents) => (cents / 100).toLocaleString('de-DE')
/** § 7b Abs. 2 EStG: why new housing gets no special depreciation, null when it does. */
export function housingProblem(cost: Cents, housing: RentalHousing): string | null {
  const window = housingWindow(housing)
  if (!window) return '§ 7b EStG setzt einen Bauantrag vom 01.09.2018 bis 31.12.2021 oder vom 01.01.2023 bis 30.09.2029 voraus'
  if (window.efficient && !housing.efficient) return 'Bei Bauanträgen ab 2023 verlangt § 7b Abs. 2 Satz 1 Nr. 2 EStG ein Effizienzhaus 40 mit Qualitätssiegel Nachhaltiges Gebäude'
  if (cost > housing.area * window.maxCostPerSqm) return `Die Kosten liegen über ${euroPerMetre(window.maxCostPerSqm)} Euro je Quadratmeter Wohnfläche (§ 7b Abs. 2 Satz 2 EStG)`
  return null
}
/** § 7b Abs. 3 EStG: highest base of the special depreciation. */
export const housingLimit = (housing: RentalHousing): Cents => round(housing.area * (housingWindow(housing)?.maxBasePerSqm ?? 0))

/** § 7h Abs. 1, § 7i Abs. 1 EStG: highest share in basis points, counted from the year of completion; 0 after twelve years. */
export function increasedRate(position: number): number {
  const { first, then } = RULES.increased.value
  return position < first.years ? first.rate : position < first.years + then.years ? then.rate : 0
}

export interface InvestmentDeduction {
  allowed: Cents
  /** Fiscal year at whose end an unused deduction is reversed for the year it was made (§ 7g Abs. 3 EStG). */
  useUntil: number
  reasons: string[]
}

/** § 7g Abs. 1 EStG: highest deduction for a planned purchase. */
export function investmentDeduction(plannedCost: Cents, year: number, profitBefore: Cents, openDeductions: Cents = 0): InvestmentDeduction {
  const { max, perBusiness, profitLimit, years } = RULES.investmentDeduction.value
  const reasons: string[] = []
  let allowed = mulDiv(plannedCost, max, 10_000, 'down')
  if (profitBefore > profitLimit) {
    reasons.push('Gewinn über 200.000 Euro (§ 7g Abs. 1 Satz 2 Nr. 1 Buchst. b EStG)')
    allowed = 0
  } else if (allowed > perBusiness - openDeductions) {
    reasons.push('Höchstbetrag von 200.000 Euro je Betrieb (§ 7g Abs. 1 Satz 4 EStG)')
    allowed = Math.max(0, perBusiness - openDeductions)
  }
  return { allowed, useUntil: year + years, reasons }
}

/** § 7g Abs. 2 EStG: add-back and highest reduction of the cost when the asset arrives. */
export function useInvestmentDeduction(cost: Cents, deducted: Cents): { addBack: Cents; reduction: Cents; toReverse: Cents } {
  const addBack = Math.min(mulDiv(cost, RULES.investmentDeduction.value.max, 10_000, 'down'), deducted)
  return { addBack, reduction: addBack, toReverse: deducted - addBack }
}

export interface AfaItem {
  no: string
  group: string
  item: string
  years: number
}
/** Official table for generally usable assets. */
export const AFA_TABLE: readonly AfaItem[] = raw.table.value
export function searchAfa(text: string): AfaItem[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  return AFA_TABLE.filter((x) => words.every((word) => `${x.item} ${x.group}`.toLowerCase().includes(word)))
}
