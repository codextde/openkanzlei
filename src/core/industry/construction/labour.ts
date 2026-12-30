import { type Cents, percentOf } from '../../money.ts'
import { buildRate } from './rates.ts'

export interface LabourInput {
  labour: Cents
  travel: Cents
  machine: Cents
  material: Cents
  vatRate: number
  byTransfer: boolean
  /** Day of the payment. */
  date: string
}
/** § 35a Abs. 5 EStG and BMF 9.11.2016 Rn. 39: labour with travel and machines counts, material does not. Cash never counts. */
export function labourTotals(p: LabourInput): { net: Cents; tax: Cents; eligible: Cents; total: Cents; benefit: Cents } {
  const net = p.labour + p.travel + p.machine
  const tax = percentOf(net, p.vatRate)
  const eligible = net + tax
  return { net, tax, eligible, total: eligible + p.material + percentOf(p.material, p.vatRate), benefit: p.byTransfer ? Math.min(percentOf(eligible, buildRate('craftsmanRate', p.date)), buildRate('craftsmanMax', p.date)) : 0 }
}
