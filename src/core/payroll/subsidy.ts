import type { Cents } from '../money.ts'
import type { SvLine, SvParams } from './sv.ts'
import { rateInt, share } from './svMath.ts'

/** Members of the statutory health insurance who are not compulsory members. */
export interface Voluntary {
  /** What counts instead of the whole ceiling: on days with a benefit only the pay charged for them (§ 23c SGB IV). */
  base?: { kv: Cents; pv: Cents }
  /** The subsidy always follows the ceiling, not the pay of the month. */
  byCeiling?: boolean
  /** No claim to Krankengeld: reduced rate (§ 243 SGB V). */
  reduced?: boolean
  /** The agricultural fund: amounts of the month instead of rates, and the part of the firm. */
  amounts?: { kv: Cents; pv: Cents; firmKv: Cents; firmPv: Cents }
}
/** Pay the subsidy follows, each up to the ceiling, and lost pay of short-time work on top (at most what is left below it). */
export interface SubsidyBase {
  pay: Cents
  fictive: Cents
}
/** What the employer would bear: half of the rate on the pay, all of it on the lost pay (§ 249 Abs. 1 and 2 SGB V). */
const borne = (base: SubsidyBase, half: number, full: number): Cents => share(base.pay, half) + (base.fictive ? share(base.fictive, full) : 0)

/**
 * The firm pays the whole contribution of a voluntary member: always from the ceiling, rounded once (§ 240 SGB V).
 * Its own part is what it would bear for a compulsory member, at most half without short-time work (§ 257 Abs. 1 SGB V, § 61 Abs. 1 SGB XI).
 */
export function voluntaryLine(branch: SvLine['branch'], gruppe: string, ceiling: Cents, rates: { all: number; employer: number; whole: number }, base: SubsidyBase): SvLine {
  const gesamt = share(ceiling, rates.all)
  const arbeitgeber = Math.min(gesamt, borne(base, rates.employer, rates.whole))
  return { branch, gruppe, basis: ceiling, basisArbeitnehmer: ceiling, arbeitnehmer: gesamt - arbeitgeber, arbeitgeber, gesamt }
}

/**
 * Subsidy to a private insurance (§ 257 Abs. 2 SGB V, § 61 Abs. 2 SGB XI): what the employer would bear for a compulsory member, at most half the premium.
 * With short-time work the full rate on the lost pay comes first, then half of the premium that is left.
 */
export function privateSubsidy(premium: Cents, base: SubsidyBase, half: number, full: number): Cents {
  const lost = base.fictive ? Math.min(premium, share(base.fictive, full)) : 0
  return lost + Math.min(Math.floor((premium - lost) / 2), share(base.pay, half))
}

/** Rate for the subsidy: general or reduced, with the additional rate (percent). */
export const subsidyRate = (p: SvParams, sickPay: boolean, supplement: number): { half: number; full: number } => {
  const rate = (sickPay ? p.kvAllgemein : p.kvErmaessigt) + supplement
  return { half: rateInt(rate / 2), full: rateInt(rate) }
}
