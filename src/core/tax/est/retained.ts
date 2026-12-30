import { type Cents, sum } from '../../money.ts'
import { mulDiv } from '../est.ts'

const positive = (n: number) => Math.max(0, n)

/** One business or share in a partnership, with a profit from balance sheets (§ 34a EStG, annex 34a). */
export interface RetainedBusiness {
  id?: string
  name?: string
  farm?: boolean
  /** Profit of the balance sheet for tax, before what is added or left out outside of it. */
  profit: Cents
  withdrawals: Cents
  deposits: Cents
  /** Trade tax that has reduced this profit. */
  tradeTax: Cents
  /** Taxable profit: tax-free parts cannot be favoured. */
  taxable?: Cents
  /** Sale gains with § 16 Abs. 4 or § 34 Abs. 3 EStG. */
  excluded?: Cents
  /** Partners need more than 10 % or 10,000 euro of the profit. */
  partner?: { share: number }
  wanted: Cents
  /** Open amount at the end of last year, and what came with a business or an asset. */
  before: Cents
  received?: Cents
  /** Book value of assets that went to another business of the same person (§ 34a Abs. 5). */
  moved?: Cents
  /** Went over with the business itself (§ 34a Abs. 7). */
  handed?: Cents
  /** Taken out for inheritance tax on this business. */
  inheritance?: Cents
  /** Taxed later on request. */
  requested?: Cents
  /** Sold, closed, turned into a corporation or no longer with balance sheets (§ 34a Abs. 6). */
  ended?: boolean
}

export interface RetainedResult {
  id?: string
  name?: string
  farm?: boolean
  /** Most that can be favoured (§ 34a Abs. 2). */
  limit: Cents
  favoured: Cents
  /** Taxed later in this year at 25 %. */
  released: Cents
  moved: Cents
  /** Open amount without what this year adds. */
  left: Cents
}

const partnerRule = { percent: 10, amount: 1_000_000 }

/** BMF 12.3.2025, Rn. 14 to 19: withdrawals for the favoured tax itself stay out, as far as there are any. */
export function retainedLimit(b: RetainedBusiness, rate: number, soliRate: number): Cents {
  if (b.partner && b.partner.share <= partnerRule.percent && b.profit <= partnerRule.amount) return 0
  const drawn = positive(b.withdrawals - b.deposits)
  const base = positive(b.profit - drawn + b.tradeTax)
  const tax = mulDiv(base, rate * (10_000 + soliRate), 100_000_000 * 100) * 100
  return positive(Math.min(base + Math.min(drawn, tax), b.taxable ?? Infinity) - (b.excluded ?? 0))
}

/** § 34a Abs. 2 to 7 EStG for the year. */
export function retainedOf(b: RetainedBusiness, rate: number, soliRate: number): RetainedResult {
  const limit = retainedLimit(b, rate, soliRate)
  const favoured = Math.min(positive(b.wanted), limit)
  const open = b.before + (b.received ?? 0)
  const excess = positive(positive(b.withdrawals - b.deposits) - positive(b.profit))
  const byDrawing = positive(excess - (b.inheritance ?? 0) - (b.moved ?? 0))
  const released = b.ended ? open : Math.min(open, byDrawing + (b.requested ?? 0))
  const moved = Math.min(b.moved ?? 0, positive(excess - byDrawing), open - released)
  return { id: b.id, name: b.name, farm: b.farm, limit, favoured, released, moved, left: positive(open - released - moved - (b.handed ?? 0)) }
}

/** § 34a Abs. 3 Satz 2: what the favoured profit leaves after its income tax and its part of the surcharge. */
export function openAmounts(list: RetainedResult[], favoured: Cents, tax: Cents, soli: Cents): Cents[] {
  const wanted = sum(list.map((x) => x.favoured))
  return list.map((x) => {
    const share = wanted ? mulDiv(x.favoured, favoured, wanted) : 0
    const cost = favoured ? mulDiv(tax + soli, share, favoured) : 0
    return x.left + share - cost
  })
}
