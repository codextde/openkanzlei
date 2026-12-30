import { month, year as yearOf } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { euroUp, mulDiv } from '../../../core/tax/est.ts'
import { lettingShare, type OwnUse } from '../../../core/tax/est/home.ts'
import type { Entry } from './forms/types.ts'

export interface Building {
  cost: Cents
  bought: string
  /** Completion; the purchase date when unknown. */
  built?: string
  method?: string
  /** Percent, only for method "own". */
  rate?: number
}

/** § 7 Abs. 4 Satz 1 Nr. 2 EStG: 3 % for homes completed after 2022, 2.5 % before 1925, otherwise 2 %. */
function linearRate(built: string): number {
  return built >= '2023-01-01' ? 3 : built < '1925-01-01' ? 2.5 : 2
}
const rateOf = (b: Building): number => (b.method === 'own' ? (b.rate ?? 0) : b.method === '2' || b.method === '2.5' || b.method === '3' ? Number(b.method) : linearRate(b.built ?? b.bought))

/** § 7 Abs. 4 and 5a EStG: depreciation of one year, by months in the first year, never more than the cost in total. */
export function buildingDepreciation(b: Building, taxYear: number): { amount: Cents; rate: number; text: string } | null {
  if (!b.cost || !b.bought || yearOf(b.bought) > taxYear) return null
  const degressive = b.method === 'degressive'
  const rate = degressive ? 5 : rateOf(b)
  if (!rate) return null
  let rest = b.cost
  let amount = 0
  for (let y = yearOf(b.bought); y <= taxYear; y++) {
    const months = y === yearOf(b.bought) ? 13 - month(b.bought) : 12
    amount = Math.min(rest, euroUp(mulDiv(degressive ? rest : b.cost, Math.round(rate * 100) * months, 120_000, 'up')))
    rest -= amount
  }
  return { amount, rate, text: `${rate.toLocaleString('de-DE')} % ${degressive ? 'vom Restwert' : 'der Gebäudekosten'}` }
}

export interface RentalResult {
  income: Cents
  expenses: Cents
  /** Share of the costs that counts: rented part, and proportion of the local rent below one half (§ 21 Abs. 2 EStG). */
  share: number
  /** Rent as a share of the local rent, when known. */
  ratio: number | null
  /** Holiday flat: part of the year that counts as letting, 1 without own use. */
  letting: number
}

export const isHoliday = (e: Entry): boolean => e.text('use') === 'holiday'
/** A holiday flat that will never pay is a hobby: neither income nor costs count (BMF 8.10.2004, BStBl I S. 933). */
export const isHobby = (e: Entry): boolean => isHoliday(e) && e.text('forecast') === 'negative'

function lettingOf(e: Entry): number {
  if (!isHoliday(e)) return 1
  const { num, den } = lettingShare({ own: e.number('daysOwn'), let: e.number('daysLet'), empty: e.number('daysEmpty'), use: (e.text('ownUse') || 'none') as OwnUse })
  return num / den
}

export function rentalResult(e: Entry): RentalResult {
  const income = e.money('rent') + e.money('side') + e.money('otherIncome')
  const costs = ['depreciation', 'interest', 'repairs', 'repairsBefore', 'propertyTax', 'insurance', 'management', 'otherCosts'].reduce((n, f) => n + e.money(f), 0)
  const local = e.money('localRent')
  const ratio = local > 0 ? (e.money('rent') + e.money('side')) / local : null
  const letting = lettingOf(e)
  const share = (e.has('rentedShare') ? e.number('rentedShare') / 100 : 1) * (ratio !== null && ratio < 0.5 ? ratio : 1) * letting
  if (isHobby(e)) return { income: 0, expenses: 0, share: 0, ratio, letting }
  return { income, expenses: (share === 1 ? costs : Math.round(costs * share)) + e.money('letOnly'), share, ratio, letting }
}
