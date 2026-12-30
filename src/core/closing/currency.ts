import { type Cents, round } from '../money.ts'

/** A claim or debt in a foreign currency at the end of the year; claims are positive, debts negative. */
export interface ForeignItem {
  /** In the foreign currency, in its hundredths. */
  foreign: number
  /** What it stands for in euro since it came into the books. */
  cost: Cents
  /** Units of the currency for one euro on the closing day. */
  rate: number
  /** Due more than a year after the closing day. */
  long: boolean
  /** The loss is likely to last, so it also counts for tax (§ 6 Abs. 1 Nr. 2 Satz 2, Nr. 3 EStG). */
  lasting: boolean
}
export interface ForeignValue {
  /** At the rate of the closing day, whatever the law lets into the books. */
  closing: Cents
  hgb: Cents
  tax: Cents
}

/**
 * § 256a HGB: the rate of the closing day; beyond one year only if it is a loss. For tax the cost is always the limit
 * (§ 6 Abs. 1 Nr. 1 to 3 EStG), so a gain that is not realised stays out.
 */
export function valueForeign({ foreign, cost, rate, long, lasting }: ForeignItem): ForeignValue {
  const closing = round(foreign / rate)
  const careful = Math.min(cost, closing)
  return { closing, hgb: long ? careful : closing, tax: lasting ? careful : cost }
}
