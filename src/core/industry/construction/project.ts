import { type Cents, percentOf, round, sum } from '../../money.ts'

export interface ProjectInput {
  /** Contract sum without VAT. */
  contract: Cents
  /** Supplements the customer agreed to. */
  supplements: Cents
  /** Full cost so far and for the whole project. */
  cost: Cents
  estimate: Cents
  /** Entered progress; it goes before the one from the cost. */
  percentDone: number | null
  /** Net amount of all invoices so far, down payments included. */
  billed: Cents
  /** Accepted by the customer: done, whatever the plan said. */
  accepted?: boolean
}
export interface ProjectFigures {
  orderValue: Cents
  completion: number | null
  /** Value of what is done, at contract prices. */
  earned: Cents | null
  /** Done but not billed; negative: billed ahead of the work. */
  unbilled: Cents | null
  totalCost: Cents
  costToCome: Cents
  /** Expected result once everything is finished. */
  result: Cents | null
}

export function figures(p: ProjectInput): ProjectFigures {
  const orderValue = p.contract + p.supplements
  const totalCost = p.accepted ? p.cost : Math.max(p.estimate, p.cost)
  const completion = p.accepted ? 100 : (p.percentDone ?? (p.estimate > 0 ? round((p.cost * 100) / totalCost, 1) : null))
  const earned = completion === null ? null : percentOf(orderValue, completion)
  return { orderValue, completion, earned, unbilled: earned === null ? null : earned - p.billed, totalCost, costToCome: totalCost - p.cost, result: totalCost > 0 ? orderValue - totalCost : null }
}

export interface Step {
  percent?: number | null
  amount?: Cents | null
}
/** Net amounts of a payment plan. When the percentages make 100, the last one takes the cents that are left. */
export function steps(orderValue: Cents, plan: Step[]): Cents[] {
  const amounts = plan.map((s) => s.amount ?? percentOf(orderValue, s.percent ?? 0))
  const complete = plan.length > 0 && plan.every((s) => (s.amount ?? null) === null) && round(plan.reduce((n, s) => n + (s.percent ?? 0), 0), 4) === 100
  if (complete) amounts[amounts.length - 1]! += orderValue - sum(amounts)
  return amounts
}

export interface BilledAdvance {
  doc: string
  net: Cents
  tax: Cents
  /** Gross amount that has come in. */
  paid: Cents
}
/** What the final invoice has to show, § 14 Abs. 5 Satz 2 UStG: the whole service less the down payments received and their tax. */
export function finalInvoice(p: { orderValue: Cents; vatRate: number; advances: BilledAdvance[] }) {
  const tax = percentOf(p.orderValue, p.vatRate)
  const received = p.advances.filter((a) => a.paid > 0).map((a) => {
    const gross = a.net + a.tax
    const paidTax = gross === 0 ? 0 : round((a.tax * a.paid) / gross)
    return { net: a.paid - paidTax, tax: paidTax }
  })
  const deductedNet = sum(received.map((r) => r.net))
  const deductedTax = sum(received.map((r) => r.tax))
  const gross = p.orderValue + tax
  return { net: p.orderValue, tax, gross, deductedNet, deductedTax, rest: gross - deductedNet - deductedTax, unpaid: p.advances.filter((a) => a.paid < a.net + a.tax).map((a) => a.doc) }
}
