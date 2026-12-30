import { addMonths } from '../../dates.ts'
import { type Cents, percentOf, splitGross } from '../../money.ts'
import { buildRate } from './rates.ts'

/** Amount kept back from an invoice. Without VAT when the customer owes it, § 17 Abs. 6 Nr. 1 VOB/B. */
export const retention = (p: { net: Cents; tax: Cents; percent: number; reverse: boolean }): Cents => percentOf(p.reverse ? p.net : p.net + p.tax, p.percent)

/**
 * With Sollversteuerung the tax on a retention is due with the service. It may wait until the money comes in when the
 * retention lasts longer than two years and a guarantee was not to be had: UStAE 17.1 Abs. 5 Satz 3.
 */
export function deferVat(p: { date: string; dueDate: string; amount: Cents; vatRate: number; guaranteeImpossible: boolean; soll: boolean }): { deferred: boolean; net: Cents; tax: Cents } {
  const long = p.dueDate > addMonths(p.date, 12 * buildRate('retentionYears', p.date))
  return { deferred: p.soll && p.vatRate > 0 && p.guaranteeImpossible && long, ...splitGross(p.amount, p.vatRate) }
}
