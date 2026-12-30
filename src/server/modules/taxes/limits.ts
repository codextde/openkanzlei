/** Limits outside the engines that only decide about hints and proposals. */
export const limits = {
  /** § 50 Abs. 4 EStDV: up to this amount a bank statement is enough. */
  donationReceipt: 30_000,
  /** § 6 Abs. 1 Nr. 1a EStG: repairs within three years above this share of the building cost are depreciated. */
  earlyRepairs: 0.15,
  /** § 7g Abs. 1 Satz 2, 4 EStG: profit limit, maximum of all deductions. */
  investmentProfit: 20_000_000,
  investmentDeduction: 20_000_000,
  /** § 37 Abs. 5 EStG: prepayments only from 400 euro a year and 100 euro a quarter. */
  prepaymentYear: 40_000,
  prepaymentQuarter: 10_000,
  /** § 37 Abs. 5 Satz 2 EStG: later increases only from 5,000 euro. */
  prepaymentRaise: 500_000,
  /** § 19 Abs. 5 GewStG: 50 euro a quarter. */
  tradePrepaymentQuarter: 5_000,
  /** § 25 Abs. 1 Nr. 3 to 5 GewStDV: up to this trade income a club, foundation or public business files no trade tax return. */
  associationReturn: 500_000,
} as const
