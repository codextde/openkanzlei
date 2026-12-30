import { addDays, addMonths, type IsoDate } from '../dates.ts'
import { allocate, type Cents } from '../money.ts'
import type { Base, DisclosureRule, EnforcementRule, SaleRule, Steps } from './enforcement.ts'
import { stepped } from './enforcement.ts'

/** The rules of the tax code. They stand in where the law of the state is not in the program, but then they only advise. */
export const usual: { disclosure: DisclosureRule; sale: SaleRule } = {
  disclosure: { wait: 'month', enter: 'month', fee: null, feeLaw: '', officer: '' },
  sale: { onSite: null, online: null, perThing: false, hour: null, averted: null, avertedMax: null, least: 50, feeLaw: '' },
}
type Rule = EnforcementRule | null

/**
 * Periods count from the day after the event and end with the close of their last day (§ 108 Abs. 1 AO, §§ 187 and 188 BGB). What has to
 * wait for the end comes a day later.
 */
const afterMonths = (day: IsoDate, months: number): IsoDate => addDays(addMonths(day, months), 1)
const afterDays = (day: IsoDate, days: number): IsoDate => addDays(day, days + 1)
export const payDays = 14
/** § 284 Abs. 6 Satz 2 AO: not before a month has passed since the summons was served. */
export const earliestAppointment = (rule: DisclosureRule, servedOn: IsoDate): IsoDate => (rule.wait === 'month' ? afterMonths(servedOn, 1) : afterDays(servedOn, payDays))
/** § 284 Abs. 4 AO: for two years after a disclosure the debtor need not give another. First day it can be asked for again. */
export const askAgain = (givenOn: IsoDate): IsoDate => afterMonths(givenOn, 24)
/** § 284 Abs. 10 Satz 2 AO, § 882d Abs. 1 ZPO. */
export const entryDue = (rule: DisclosureRule, servedOn: IsoDate): IsoDate => (rule.enter === 'month' ? afterMonths(servedOn, 1) : afterDays(servedOn, payDays))
export const disclosureResults = { given: 'Auskunft abgegeben', absent: 'Nicht erschienen', refused: 'Ohne Grund verweigert', paid: 'Vorher gezahlt', dropped: 'Termin aufgehoben' } as const
export type DisclosureResult = keyof typeof disclosureResults
export const entryReasons = { absent: 'Pflicht zur Vermögensauskunft nicht erfüllt', hopeless: 'Das angegebene Vermögen reicht offensichtlich nicht', unpaid: 'Einen Monat nach der Auskunft nicht vollständig gezahlt' } as const
export type EntryReason = keyof typeof entryReasons
/** Why the debtor may be entered in the list of debtors on that day (§ 284 Abs. 9 AO). */
export function mayEnter(reason: EntryReason, result: DisclosureResult | null, heldOn: IsoDate | null, day: IsoDate): boolean {
  if (reason === 'absent') return result === 'absent' || result === 'refused'
  if (result !== 'given' || !heldOn) return false
  return reason === 'hopeless' || day >= afterMonths(heldOn, 1)
}

const whole = (n: Cents): Cents => Math.floor(n / 100) * 100
/** NRW cuts the base and the fee to full euros (§ 17 Abs. 3 VO VwVG NRW). */
const feeOf = (rule: Steps | Base, amount: Cents): Cents => (rule.kind === 'base' ? whole(rule.base + (whole(amount) * rule.percent) / 100) : stepped(rule, amount))
export type SalePlace = 'onSite' | 'online'
/** Fee of a sale. `owed`: more than what is to be collected never counts. `hours`: time an auction on site took. */
export function saleFee(rule: Rule, place: SalePlace, prices: Cents[], owed: Cents, hours = 0): Cents | null {
  const sale = rule?.sale
  const fee = sale?.[place]
  if (!sale || !fee) return null
  const proceeds = prices.reduce((n, p) => n + p, 0)
  if (!proceeds) return sale.none ?? feeOf(fee, 0)
  const counted = Math.min(proceeds, owed)
  if (sale.perThing && place === 'online') return allocate(counted, prices).reduce((n, part) => n + feeOf(fee, part), 0)
  // Each quarter of an hour begun counts.
  return feeOf(fee, counted) + (sale.hour && place === 'onSite' ? Math.max(0, Math.ceil((hours - 3) * 4)) * (sale.hour / 4) : 0)
}
/** The debtor pays before the sale: part of the fee on what it would have brought. */
export function avertedFee(rule: Rule, place: SalePlace, values: Cents[], owed: Cents): Cents | null {
  const full = saleFee(rule, place, values, owed)
  if (full === null || !rule?.sale.averted) return full === null ? null : 0
  return Math.min(Math.round(full * rule.sale.averted), rule.sale.avertedMax ?? Infinity)
}
/** § 298 Abs. 1 AO: a week has to pass after the seizure. */
export const saleFrom = (seizedOn: IsoDate): IsoDate => afterDays(seizedOn, 7)
/** Lowest bid: half of the usual value, and never less than the gold or silver in it (§ 300 AO, § 817a ZPO). */
export const leastBid = (value: Cents, metal: Cents, least: number | null): Cents => Math.max(metal, least === null ? 0 : Math.ceil((value * least) / 100))

/** § 866 Abs. 3 ZPO: only above this amount; interest does not count. */
export const leastMortgage = 750_00
export const mortgageFee = (rule: Rule, amount: Cents): Cents | null => (rule ? (rule.land.fee ? feeOf(rule.land.fee, amount) : 0) : null)
export const landSaleFee = (rule: Rule, amount: Cents): Cents | null => (rule ? (rule.land.sale && amount >= (rule.land.sale.from ?? 0) ? feeOf(rule.land.sale, amount) : 0) : null)
/** Several plots: the claim is divided and each part has to be above the limit (§ 867 Abs. 2 ZPO). */
export function mortgageProblem(parts: Cents[], total: Cents, interest: Cents): string | null {
  if (total - interest <= leastMortgage) return 'Eine Sicherungshypothek gibt es nur für mehr als 750 € ohne Zinsen (§ 866 Abs. 3 der Zivilprozessordnung).'
  if (parts.reduce((n, p) => n + p, 0) !== total) return 'Die Beträge der Grundstücke ergeben zusammen nicht die Forderung.'
  if (parts.length > 1 && parts.some((p) => p <= leastMortgage)) return 'Bei mehreren Grundstücken muss jeder Teil über 750 € liegen (§ 867 Abs. 2 der Zivilprozessordnung).'
  return null
}
