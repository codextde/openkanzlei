import { type Cents, percentOf, splitGross } from '../../money.ts'

export interface Prescriptions {
  /** Prescription-only packs for the statutory health insurance. */
  packs: number
  /** Selling prices with VAT. */
  rx: Cents
  other: Cents
  /** What patients paid at the counter. */
  copay: Cents
  /** Fee of the clearing centre with VAT. */
  fee: Cents
}
export interface PrescriptionClaim {
  discountPacks: Cents
  discountOther: Cents
  discount: Cents
  /** VAT inside the discount: it lowers the taxed turnover. */
  discountTax: Cents
  /** Owed by the health insurances. */
  claim: Cents
  payout: Cents
}

/** Monthly billing to the health insurances with the discount of § 130 SGB V. */
export function prescriptionClaim(p: Prescriptions, rates: { pack: Cents; other: number; vat: number }): PrescriptionClaim {
  const discountPacks = p.packs * rates.pack
  const discountOther = percentOf(p.other, rates.other)
  const discount = discountPacks + discountOther
  const claim = p.rx + p.other - p.copay - discount
  return { discountPacks, discountOther, discount, discountTax: splitGross(discount, rates.vat).tax, claim, payout: claim - p.fee }
}
