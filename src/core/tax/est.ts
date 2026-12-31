import raw from '../../data/steuer/est.json'
import { addDays, addMonths, year as yearOf, type IsoDate } from '../dates.ts'
import { formatCents, sum, type Cents } from '../money.ts'
import { type BorderWork, borderWages, type ExemptWages, type ForeignIncome, foreignTaxCredit, progressionWages } from './est/abroad.ts'
import { fundIncome, type Funds } from './est/funds.ts'
import { averageOf, type FarmAverage, farmPart, withFarming } from './est/averaging.ts'
import { type LossPot, lossPots, type ThirdCountryIncome } from './est/foreignLoss.ts'
import { byMonths, limitedAddition, limitedInput } from './est/limited.ts'
import { farDistance, mobilityPremium } from './est/mobility.ts'
import { openAmounts, type RetainedBusiness, type RetainedResult, retainedOf } from './est/retained.ts'
import type { Quarters } from './est/states.ts'
import { timberTax } from './est/timber.ts'

/** One line of the explanation every tax engine returns. */
export interface TaxStep {
  step: number
  label: string
  law: string
  amount: Cents
}

/** final: promulgated law. draft: the bill on top of it (Einkommensteuerreformgesetz 2027). */
export type LawState = 'final' | 'draft'
export type EstYear = 2024 | 2025 | 2026 | 2027
export type State = 'BW' | 'BY' | 'BE' | 'BB' | 'HB' | 'HH' | 'HE' | 'MV' | 'NI' | 'NW' | 'RP' | 'SL' | 'SN' | 'ST' | 'SH' | 'TH'

interface Valued<T> {
  value: T
  source: string
  status: LawState
}

/** Thresholds in whole euro, factors in hundredths. */
export interface Tariff {
  basicAllowance: number
  zone2: { to: number; a: number; b: number }
  zone3: { to: number; a: number; b: number; c: number }
  linear: { from: number; to: number | null; rate: number; minus: number }[]
}

export interface YearParams {
  tariff: Tariff
  soliExemption: { single: Cents; joint: Cents }
  childAllowance: { subsistence: Cents; care: Cents }
  childBenefitMonthly: Cents
  employeeLumpSum: Cents
  unionDuesOnTop: boolean
  commuting: { firstKm: Cents; fromKm21: Cents; capWithoutCar: Cents }
  homeOffice: { perDay: Cents; max: Cents }
  pensionContributionMax: Cents
  pensionCeilingGeneral: Cents
  pensionRate: number
  riester: { max: Cents; allowanceOnTop: boolean }
  childcare: { numerator: number; denominator: number; max: Cents }
  partyCredit: { max: Cents }
  partyDeduction: { max: Cents }
  lossCarryForward: { base: Cents; percent: number }
  lossCarryBackMax: Cents
  retainedProfitRate: number
  craftsmen: { percent: number; max: Cents }
  energy: { years: [number, Cents][] }
}

interface Common {
  civilPensionLumpSum: Cents
  otherIncomeLumpSum: Cents
  saverAllowance: { single: Cents; joint: Cents }
  specialExpensesLumpSum: { single: Cents; joint: Cents }
  singleParentRelief: { first: Cents; further: Cents }
  otherInsuranceMax: { reduced: Cents; full: Cents }
  sickPayReductionPercent: number
  educationMax: Cents
  schoolFees: { percent: number; max: Cents }
  maintenanceExSpouseMax: Cents
  donations: { percentOfIncome: number; perMilleOfTurnover: number }
  farmingAllowance: { amount: Cents; limit: Cents }
  businessSaleAllowance: { amount: Cents; reductionFrom: Cents; minAge: number }
  shareSaleAllowance: { amount: Cents; reductionFrom: Cents }
  partialIncomeTaxablePercent: number
  privateSalesExemption: Cents
  otherServicesExemption: Cents
  reasonableBurden: { brackets: [Cents, Cents]; single: number[]; splitting: number[]; children1to2: number[]; children3plus: number[] }
  disabilityLumpSum: Record<string, Cents>
  helplessLumpSum: Cents
  survivorLumpSum: Cents
  careLumpSum: Record<string, Cents>
  disabilityTravel: { level1: Cents; level2: Cents }
  supportOwnIncomeExempt: Cents
  trainingAllowance: Cents
  capitalTaxPercent: number
  soli: { rate: number; mitigation: number }
  extraordinary: { parts: number; reducedPercent: number; minRatePercent: number; max: Cents; minAge: number }
  retainedProfitAfterTaxRate: number
  tradeTaxCreditFactor: number
  householdMinijob: { percent: number; max: Cents }
  householdServices: { percent: number; max: Cents }
  energyConsultantPercent: number
  energyObjectMax: Cents
}

type Denomination = 'ev' | 'rk'
interface ChurchRule {
  rate: number
  /** Basis points of the taxable income, null: no cap. */
  cap: Record<Denomination, number | null>
  automatic: Record<Denomination, boolean>
}

type Sourced<T> = { [K in keyof T]: Valued<T[K]> }
const DATA = raw as unknown as {
  years: Record<string, Sourced<YearParams>>
  drafts: Record<string, Partial<Sourced<YearParams>>>
  common: Sourced<Common>
  church: Valued<Record<State, ChurchRule>>
  tables: {
    oldAgeRelief: Valued<Record<string, [number, Cents]>>
    civilPensionAllowance: Valued<Record<string, [number, Cents, Cents]>>
    pensionTaxableShare: Valued<Record<string, number>>
    annuityYieldShare: Valued<[number, number][]>
  }
}

const plain = <T extends object>(values: T): { [K in keyof T]: T[K] extends Valued<infer V> ? V : never } =>
  Object.fromEntries(Object.entries(values).map(([key, item]) => [key, (item as Valued<unknown>).value])) as never

const COMMON: Common = plain(DATA.common)
/** § 20 Abs. 9 EStG. */
export const saverAllowance = COMMON.saverAllowance
/** § 3 Nr. 40, § 3c Abs. 2 EStG. */
export const partialIncomePercent = COMMON.partialIncomeTaxablePercent
/** § 9a Satz 1 Nr. 3 EStG. */
export const otherIncomeLumpSum = COMMON.otherIncomeLumpSum

/** The values of a year. With law "draft" the bill replaces what it changes. */
export function estParams(year: number, law: LawState = 'final'): YearParams {
  const base = DATA.years[String(year)]
  if (!base) throw new RangeError(`No income tax values for ${year}`)
  return { ...plain(base), ...(law === 'draft' ? plain(DATA.drafts[String(year)] ?? {}) : {}) } as YearParams
}

// ---------------------------------------------------------------------------------------------------------------------
// Exact integer arithmetic

/** amount * num / den in integers, without binary noise. down = floor, up = ceiling, near = half away from zero. */
export function mulDiv(amount: number, num: number, den: number, mode: 'down' | 'up' | 'near' = 'near'): number {
  const n = BigInt(amount) * BigInt(num)
  const d = BigInt(den)
  let q = n / d
  const r = n % d
  if (r !== 0n) {
    if (mode === 'down') q -= n < 0n ? 1n : 0n
    else if (mode === 'up') q += n > 0n ? 1n : 0n
    else if ((r < 0n ? -r : r) * 2n >= d) q += n < 0n ? -1n : 1n
  }
  return Number(q)
}
export const euroDown = (amount: Cents): Cents => Math.floor(amount / 100) * 100
export const euroUp = (amount: Cents): Cents => Math.ceil(amount / 100) * 100
const positive = (amount: number): number => Math.max(0, amount)

// ---------------------------------------------------------------------------------------------------------------------
// § 32a, § 32b, § 34

export interface TariffOptions {
  splitting?: boolean
  law?: LawState
}

function basicTariff(x: number, t: Tariff): number {
  if (x <= t.basicAllowance) return 0
  if (x <= t.zone2.to) {
    const d = x - t.basicAllowance
    return Math.floor((t.zone2.a * d * d + t.zone2.b * d * 1e4) / 1e10)
  }
  if (x <= t.zone3.to) {
    const d = x - t.zone2.to
    return Math.floor((t.zone3.a * d * d + t.zone3.b * d * 1e4 + t.zone3.c * 1e8) / 1e10)
  }
  const zone = t.linear.find((z) => z.to === null || x <= z.to)!
  return Math.floor((zone.rate * x - zone.minus) / 100)
}

function tariffOf(year: number, law: LawState = 'final'): Tariff {
  const entry = (law === 'draft' ? DATA.drafts[String(year)]?.tariff : undefined) ?? (year === 2023 ? (raw.annexes.tariff2023 as Valued<Tariff>) : DATA.years[String(year)]?.tariff)
  if (!entry) throw new RangeError(`No tariff for ${year}`)
  return entry.value
}

/** § 32a Abs. 1 Satz 2 Nr. 1 EStG: the basic allowance. */
export const tariffFree = (year: number, law: LawState = 'final'): Cents => tariffOf(year, law).basicAllowance * 100

/** § 32a EStG: income tax on a taxable income, basic or splitting tariff. */
export function tariffTax(taxable: Cents, year: number, options: TariffOptions = {}): Cents {
  const t = tariffOf(year, options.law)
  const x = positive(Math.floor(taxable / 100))
  return (options.splitting ? 2 * basicTariff(Math.floor(x / 2), t) : basicTariff(x, t)) * 100
}

/** § 32b EStG. The rate is in millionths, cut after four decimals of the percentage as in H 32b EStH. */
export function progressionTax(taxable: Cents, progression: Cents, year: number, options: TariffOptions = {}): { tax: Cents; rate: number } {
  const x = positive(Math.floor(taxable / 100))
  const total = Math.floor(taxable / 100) + Math.trunc(progression / 100)
  const rate = total > 0 ? mulDiv(tariffTax(total * 100, year, options) / 100, 1_000_000, total, 'down') : 0
  if (progression === 0) return { tax: tariffTax(taxable, year, options), rate }
  return { tax: mulDiv(x, rate, 1_000_000, 'down') * 100, rate }
}

export interface ExtraordinaryInput {
  taxable: Cents
  /** § 34 Abs. 1: income taxed with the one-fifth rule. */
  fifth?: Cents
  /** § 34 Abs. 3: sale gain taxed at 56 % of the average rate, at least 14 %, up to 5 million euro. */
  reduced?: Cents
  progression?: Cents
}

/** § 34 EStG together with § 32b, following examples 1 to 5 of H 34.2 EStH. */
export function extraordinaryTax(input: ExtraordinaryInput, year: number, options: TariffOptions = {}): Cents {
  const { taxable, progression = 0 } = input
  if (taxable <= 0) return 0
  const { parts, reducedPercent, minRatePercent, max } = COMMON.extraordinary
  const tax = (amount: Cents, extra = progression) => progressionTax(amount, extra, year, options).tax

  const reduced = Math.min(positive(input.reduced ?? 0), max, taxable)
  const fifth = positive(input.fifth ?? 0)
  const reducedRate = (taxOnAll: Cents, base: Cents) =>
    base <= 0 ? minRatePercent * 10_000 : Math.max(minRatePercent * 10_000, mulDiv(mulDiv(taxOnAll, 1_000_000, base, 'down'), reducedPercent, 100, 'down'))
  const reducedTax = (rate: number) => euroDown(mulDiv(reduced, rate, 1_000_000, 'down'))
  /** Tax on an amount that still contains the § 34 Abs. 3 gain. */
  const mixed = (amount: Cents): Cents => {
    if (reduced === 0) return tax(amount)
    const all = euroDown(amount) + progression
    const rate = reducedRate(tariffTax(all, year, options), all)
    return tax(amount - reduced) + reducedTax(rate)
  }

  const withoutFifth = mixed(taxable)
  if (fifth === 0) return withoutFifth

  const rest = taxable - fifth
  let result: Cents
  if (rest < 0) {
    result = parts * tax(Math.floor(taxable / parts), Math.max(0, progression + rest))
  } else {
    const difference = parts * (mixed(rest + Math.floor(fifth / parts)) - mixed(rest))
    if (reduced === 0) result = tax(rest) + difference
    else {
      const rate = reducedRate(tariffTax(rest, year, options) + difference, euroDown(taxable))
      result = tax(rest - reduced) + difference + reducedTax(rate)
    }
  }
  return Math.min(result, withoutFifth)
}

// ---------------------------------------------------------------------------------------------------------------------
// Solidarity surcharge, church tax, capital income

/** §§ 3, 4 SolzG. `tax` is the assessed tax after child allowances, `capitalTax` the part under § 32d Abs. 3 and 4 EStG. */
export function soli(tax: Cents, capitalTax: Cents, year: number, joint: boolean, law: LawState = 'final'): Cents {
  const free = estParams(year, law).soliExemption[joint ? 'joint' : 'single']
  const { rate, mitigation } = COMMON.soli
  const onTariff = tax > free ? Math.min(mulDiv(tax, rate, 10_000, 'down'), mulDiv(tax - free, mitigation, 10_000, 'down')) : 0
  return onTariff + mulDiv(capitalTax, rate, 10_000, 'down')
}

export interface ChurchMember {
  state: State
  denomination: Denomination
  /** Applies the cap where the church only grants it on request. */
  capRequested?: boolean
}

/** Church tax with the cap (Kappung) of the state and denomination. */
export function churchTax(tax: Cents, taxable: Cents, member: ChurchMember): { tax: Cents; rate: number; capped: boolean } {
  const rule = DATA.church.value[member.state]
  const regular = mulDiv(positive(tax), rule.rate, 100, 'down')
  const cap = rule.cap[member.denomination]
  if (cap === null || !(rule.automatic[member.denomination] || member.capRequested)) return { tax: regular, rate: rule.rate, capped: false }
  const limit = mulDiv(positive(euroDown(taxable)), cap, 10_000, 'down')
  return { tax: Math.min(regular, limit), rate: rule.rate, capped: limit < regular }
}
export const churchRate = (state: State): number => DATA.church.value[state].rate

/** § 32d Abs. 1 EStG: (e - 4q) / (4 + k). `income` is after the saver allowance. */
export function capitalTax(income: Cents, foreignTax: Cents = 0, churchRatePercent = 0): Cents {
  return positive(mulDiv(positive(income) - 4 * foreignTax, 100, 400 + churchRatePercent, 'down'))
}

// ---------------------------------------------------------------------------------------------------------------------
// Income

export interface Commuting {
  days: number
  /** One way, only full kilometres count. */
  km: number
  /** Own car or car provided: no yearly cap. */
  byCar?: boolean
  /** Actual yearly tickets, taken when higher (§ 9 Abs. 2 Satz 2 EStG). */
  publicTransport?: Cents
}

/** § 9 Abs. 1 Satz 3 Nr. 4 EStG */
export function commutingAllowance(trip: Commuting, year: number, law: LawState = 'final'): Cents {
  const { firstKm, fromKm21, capWithoutCar } = estParams(year, law).commuting
  const km = Math.floor(trip.km)
  const amount = trip.days * (Math.min(km, 20) * firstKm + positive(km - 20) * fromKm21)
  return Math.max(trip.byCar ? amount : Math.min(amount, capWithoutCar), trip.publicTransport ?? 0)
}

/** Calendar year from which § 24a EStG applies: the year after the 64th birthday. A birthday on 1 January counts for the year before. */
export const oldAgeReliefStart = (birthDate: IsoDate): number => yearOf(addDays(addMonths(birthDate, 64 * 12), -1)) + 1

/** § 24a EStG: `wages` without civil service pensions, `other` the sum of the remaining income without pensions. */
export function oldAgeRelief(birthDate: IsoDate, wages: Cents, other: Cents, year: number): Cents {
  const start = oldAgeReliefStart(birthDate)
  if (start > year) return 0
  const [rate, max] = DATA.tables.oldAgeRelief.value[String(Math.max(2005, start))] ?? [0, 0]
  return Math.min(euroUp(mulDiv(positive(wages) + positive(other), rate, 1000, 'up')), max)
}

export interface Pension {
  /** Yearly gross amount. */
  amount: Cents
  startYear: number
  /** Fixed tax-free part from the assessment of the year after the start (§ 22 Nr. 1 Satz 3 Buchst. a Satz 5 EStG). */
  taxFree?: Cents
}

/** § 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. aa EStG */
export function pensionTaxable(pension: Pension): { taxable: Cents; taxFree: Cents; perMille: number } {
  const perMille = DATA.tables.pensionTaxableShare.value[String(Math.min(2058, Math.max(2005, pension.startYear)))]!
  const taxFree = pension.taxFree ?? pension.amount - mulDiv(pension.amount, perMille, 1000, 'down')
  return { taxable: positive(pension.amount - taxFree), taxFree, perMille }
}

/** § 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. bb EStG: percent by the age at the start of the annuity. */
export const annuityShare = (ageAtStart: number): number => DATA.tables.annuityYieldShare.value.findLast(([from]) => ageAtStart >= from)![1]

export interface CivilPension {
  amount: Cents
  startYear: number
  /** Twelve times the first full month plus bonuses; the yearly amount when missing. */
  base?: Cents
  /** Months with payments. */
  months?: number
}

/** § 19 Abs. 2 EStG: allowance and supplement. */
export function civilPensionAllowance(pension: CivilPension): { allowance: Cents; supplement: Cents } {
  const [rate, max, extra] = DATA.tables.civilPensionAllowance.value[String(Math.min(2058, Math.max(2005, pension.startYear)))]!
  const base = pension.base ?? pension.amount
  const months = pension.months ?? 12
  const allowance = Math.min(euroUp(mulDiv(base, rate, 1000, 'up')), max)
  const supplement = Math.min(extra, positive(base - allowance))
  return { allowance: euroUp(mulDiv(allowance, months, 12, 'up')), supplement: euroUp(mulDiv(supplement, months, 12, 'up')) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Deductions

export interface Insurance {
  /** Statutory pension insurance or professional pension fund, share of the employee. */
  pensionOwn?: Cents
  /** Tax-free employer share of it. */
  pensionEmployer?: Cents
  /** Basisrente (Rürup) and other contributions under § 10 Abs. 1 Nr. 2 EStG. */
  basicPension?: Cents
  /** Income of civil servants and others without own contributions, reduces the maximum. */
  exemptIncome?: Cents
  /** Basic health insurance; set `sickPay` when it includes a claim to sick pay (4 % reduction). */
  health?: Cents
  sickPay?: boolean
  longTermCare?: Cents
  /** Unemployment, liability, accident, optional health, disability … */
  other?: Cents
  /** Maximum of 1,900 instead of 2,800 euro (employer share, Beihilfe, family insurance). computeEst sets it for employees and pensioners. */
  reducedMaximum?: boolean
}

/** § 10 Abs. 3 EStG for one or two persons. */
export function pensionDeduction(persons: Insurance[], year: number, law: LawState = 'final'): { contributions: Cents; maximum: Cents; deductible: Cents } {
  const p = estParams(year, law)
  const reduction = sum(persons.map((x) => mulDiv(Math.min(x.exemptIncome ?? 0, p.pensionCeilingGeneral), p.pensionRate, 10_000, 'down')))
  const maximum = positive(persons.length * p.pensionContributionMax - reduction)
  const contributions = sum(persons.map((x) => (x.pensionOwn ?? 0) + (x.pensionEmployer ?? 0) + (x.basicPension ?? 0)))
  const employer = sum(persons.map((x) => x.pensionEmployer ?? 0))
  return { contributions, maximum, deductible: positive(euroUp(Math.min(contributions, maximum)) - employer) }
}

/** § 10 Abs. 4 EStG: basic health and care insurance in full, everything else only within the maximum. */
export function otherInsuranceDeduction(persons: Insurance[]): { basic: Cents; all: Cents; maximum: Cents; deductible: Cents } {
  const basic = sum(persons.map((x) => mulDiv(x.health ?? 0, x.sickPay ? 100 - COMMON.sickPayReductionPercent : 100, 100, 'up') + (x.longTermCare ?? 0)))
  const all = sum(persons.map((x) => (x.health ?? 0) + (x.longTermCare ?? 0) + (x.other ?? 0)))
  const maximum = sum(persons.map((x) => COMMON.otherInsuranceMax[x.reducedMaximum ? 'reduced' : 'full']))
  return { basic, all, maximum, deductible: euroUp(Math.max(basic, Math.min(all, maximum))) }
}

/** § 33 Abs. 3 EStG, stepwise (BFH VI R 75/14). */
export function reasonableBurden(totalIncome: Cents, splitting: boolean, children: number): Cents {
  const { brackets, ...rates } = COMMON.reasonableBurden
  const table = children >= 3 ? rates.children3plus : children > 0 ? rates.children1to2 : splitting ? rates.splitting : rates.single
  const income = positive(totalIncome)
  const parts = [Math.min(income, brackets[0]), positive(Math.min(income, brackets[1]) - brackets[0]), positive(income - brackets[1])]
  return sum(parts.map((part, i) => mulDiv(part, table[i]!, 100, 'down')))
}

export interface Support {
  paid: Cents
  /** Basic health and care insurance paid for the person, raises the maximum. */
  insurance?: Cents
  ownIncome?: Cents
  /** Grants for education from public funds. */
  grants?: Cents
  months?: number
  /** Country group: 4, 3, 2 or 1 quarters. */
  quarters?: Quarters
}

/** § 33a Abs. 1 EStG */
export function supportDeduction(support: Support, year: number, law: LawState = 'final'): Cents {
  const months = support.months ?? 12
  const quarters = support.quarters ?? 4
  const basic = tariffOf(year, law).basicAllowance * 100
  const maximum = euroUp(mulDiv((basic * quarters) / 4 + (support.insurance ?? 0), months, 12, 'up'))
  const exempt = euroUp(mulDiv((COMMON.supportOwnIncomeExempt * quarters) / 4, months, 12, 'up'))
  return Math.min(support.paid, positive(maximum - positive((support.ownIncome ?? 0) - exempt) - (support.grants ?? 0)))
}

export interface Disability {
  degree?: number
  /** Helpless, blind or deaf-blind. */
  helpless?: boolean
  /** § 33 Abs. 2a EStG: 1 = degree 80, or 70 with G; 2 = aG, Bl, TBl or H. */
  travel?: 1 | 2
}

/** § 33b Abs. 3 EStG */
export function disabilityLumpSum(disability: Disability): Cents {
  if (disability.helpless) return COMMON.helplessLumpSum
  return COMMON.disabilityLumpSum[String(Math.min(100, Math.floor((disability.degree ?? 0) / 10) * 10))] ?? 0
}

/** § 10d Abs. 2 EStG: how much loss brought forward the income can absorb. */
export function lossLimit(income: Cents, base: Cents, percent: number): Cents {
  return income <= base ? positive(income) : base + mulDiv(income - base, percent, 100, 'down')
}

// ---------------------------------------------------------------------------------------------------------------------
// Tax credits

/** § 34a EStG: tax now, tax later and the amount to track (§ 34a Abs. 3). */
export function retainedProfit(amount: Cents, year: number, law: LawState = 'final'): { tax: Cents; soli: Cents; laterTaxable: Cents } {
  const tax = euroDown(mulDiv(amount, estParams(year, law).retainedProfitRate, 10_000, 'down'))
  const surcharge = mulDiv(tax, COMMON.soli.rate, 10_000, 'down')
  return { tax, soli: surcharge, laterTaxable: amount - tax - surcharge }
}

export interface TradeTaxSource {
  income: Cents
  /** Gewerbesteuer-Messbetrag (share of the partner). */
  base: Cents
  /** Trade tax actually payable. */
  paid: Cents
}

/** § 35 EStG: four times the base amount, at most the trade tax paid and the income tax on the business income. */
export function tradeTaxCredit(sources: TradeTaxSource[], allPositiveIncome: Cents, reducedTariffTax: Cents): { credit: Cents; limit: Cents; possible: Cents } {
  const possible = sum(sources.map((s) => Math.min(COMMON.tradeTaxCreditFactor * s.base, s.paid)))
  const business = sum(sources.map((s) => positive(s.income)))
  const limit = allPositiveIncome > 0 ? mulDiv(positive(reducedTariffTax), Math.min(business, allPositiveIncome), allPositiveIncome, 'up') : 0
  return { credit: euroUp(Math.min(possible, limit)), limit, possible }
}

export interface EnergyMeasure {
  completed: number
  cost: Cents
  consultant?: Cents
  /** Keeps 7/7/6 % for measures completed before 2027; the act has no explicit transition rule. */
  oldRates?: boolean
}

/** § 35c EStG: share of the credit that falls into `year`. */
export function energyCredit(measure: EnergyMeasure, year: number, law: LawState = 'final'): Cents {
  const index = year - measure.completed
  if (index < 0 || index > 2) return 0
  const [percent, max] = estParams(measure.oldRates ? Math.min(year, 2026) : year, law).energy.years[index]!
  const consultant = index === 0 ? mulDiv(measure.consultant ?? 0, COMMON.energyConsultantPercent, 100, 'up') : 0
  return Math.min(euroUp(Math.min(mulDiv(measure.cost, percent, 100, 'up'), max) + consultant), COMMON.energyObjectMax)
}

export interface HouseholdCosts {
  minijob?: Cents
  services?: Cents
  /** Labour, travel and machine costs only. */
  craftsmen?: Cents
}

/** § 35a EStG */
export function householdCredit(costs: HouseholdCosts, year: number, law: LawState = 'final'): { minijob: Cents; services: Cents; craftsmen: Cents } {
  const part = (cost: Cents | undefined, rule: { percent: number; max: Cents }) => Math.min(euroUp(mulDiv(cost ?? 0, rule.percent, 100, 'up')), rule.max)
  return {
    minijob: part(costs.minijob, COMMON.householdMinijob),
    services: part(costs.services, COMMON.householdServices),
    craftsmen: part(costs.craftsmen, estParams(year, law).craftsmen),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The full assessment

export interface Business {
  name?: string
  /** Current profit or loss, taxable part (Teileinkünfte already at 60 %). */
  profit: Cents
  /** § 16 EStG gain before the allowance. */
  saleGain?: Cents
  /** § 16 Abs. 2 Satz 4: parts of the price whose condition was met, on top of `saleGain`. */
  saleLater?: Cents
  /** § 34 Abs. 2 Nr. 1: taxable parts of the gain without a reduced rate, from shares (§ 3 Nr. 40 Buchst. b) and, from 2027 on, funds (§§ 20, 49 InvStG). */
  gainShares?: Cents
  gainFunds?: Cents
  /** Once in a lifetime from the age of 55 (§ 16 Abs. 4 EStG). */
  saleAllowance?: boolean
  /** fifth: § 34 Abs. 1. reduced: § 34 Abs. 3. */
  saleTariff?: 'fifth' | 'reduced' | 'none'
  tradeTaxBase?: Cents
  tradeTaxPaid?: Cents
  /** § 34a Abs. 1 EStG: retained profit taxed at the special rate. */
  retained?: Cents
  /** § 34a Abs. 4 EStG: amount taxed later at 25 %. */
  retainedReleased?: Cents
  /** Its sale gain belongs to § 14 EStG. */
  farm?: boolean
}

export interface Employment {
  /** Gross wages without severance pay and civil service pensions. */
  wages?: Cents
  /** Severance pay and pay for several years (§ 34 Abs. 2 Nr. 2 and 4 EStG). */
  extraordinary?: Cents
  civilPensions?: CivilPension[]
  civilPensionExpenses?: Cents
  expenses?: Cents
  commuting?: Commuting[]
  homeOfficeDays?: number
  unionDues?: Cents
  wageTax?: Cents
  soli?: Cents
  churchTax?: Cents
  /** Cross-border commuters: wages of a foreign employer, taxed here. */
  border?: (BorderWork & { name?: string })[]
  /** § 32b Abs. 1 Nr. 2 to 4: wages that `wages` does not contain. */
  exempt?: ExemptWages
  /** § 50 Abs. 1 Satz 6 EStG: months with wages, only for limited tax liability. */
  months?: number
}

export interface CapitalIncome {
  /** Net result without share sales. */
  other?: Cents
  /** Net result of share sales; losses only offset such gains (§ 20 Abs. 6 Satz 4 EStG). */
  shares?: Cents
  lossForwardOther?: Cents
  lossForwardShares?: Cents
  /** § 32d Abs. 2 EStG: always at the regular tariff, without saver allowance. */
  tariffIncome?: Cents
  foreignTax?: Cents
  /** §§ 16 to 22, 56 InvStG: funds without German withholding. */
  funds?: Funds
  withheldTax?: Cents
  withheldSoli?: Cents
  withheldChurchTax?: Cents
}

export interface EstPerson {
  name?: string
  birthDate?: IsoDate
  church?: ChurchMember | null
  /** § 13 */
  farming?: Cents
  /** § 15, § 16 */
  business?: Business[]
  /** § 17: full gain before the partial income method, share sold in basis points of the capital, `later` as in `saleLater` (§ 17 Abs. 2 Satz 7). */
  shareSales?: { gain: Cents; shareSold: number; later?: Cents }[]
  /** § 18 */
  selfEmployed?: Cents[]
  /** § 19 */
  employment?: Employment
  /** § 20 */
  capital?: CapitalIncome
  /** § 21 */
  rental?: { income: Cents; expenses: Cents }[]
  /** § 22 Nr. 1 */
  pensions?: Pension[]
  annuities?: { amount: Cents; ageAtStart: number }[]
  /** § 22 Nr. 5 and annuities with their own rules; `fifth` for § 34 Abs. 1, `ownLumpSum` when § 9a Satz 1 Nr. 3 does not apply. */
  provisions?: { label: string; law: string; taxable: Cents; fifth?: boolean; ownLumpSum?: boolean }[]
  /** § 22 Nr. 1a */
  maintenanceReceived?: Cents
  pensionExpenses?: Cents
  /** § 22 Nr. 2, § 23: net result of the year. */
  privateSales?: Cents
  privateSalesLossForward?: Cents
  /** § 22 Nr. 3: net result. */
  otherServices?: Cents
  /** § 22 Nr. 6: taxable part of what was paid for giving up a usufruct. */
  usufruct?: Cents
  /** § 32b Abs. 1 Nr. 1: wage replacement benefits. */
  benefits?: Cents
  /** § 32b Abs. 1 Nr. 2 to 5: exempt foreign income. */
  foreignExempt?: Cents
  /** § 34c Abs. 2: foreign tax deducted from the income instead of credited. */
  foreignTaxDeducted?: Cents
  /** § 34a: every business with its own annex. */
  retained?: RetainedBusiness[]
  /** § 2a: results from outside the EU and EEA, as far as they are part of the income above. */
  thirdCountry?: ThirdCountryIncome[]
  /** § 50a: withheld from income that is assessed after all. */
  withheldAtSource?: { tax: Cents; soli: Cents }
  /** § 34b: parts of the income above that come from extraordinary use of timber. */
  timber?: { income: Cents; half: Cents; quarter: Cents }
  /** § 101: claims the premium; `business` is the distance allowance of a business from the 21st kilometre on. */
  mobility?: { business: Cents }
  /** Net amount left out under § 3 Nr. 40 and § 3c Abs. 2 EStG, needed for the church tax base (§ 51a Abs. 2). */
  partialIncomeExempt?: Cents
  insurance?: Insurance
  education?: Cents
  disability?: Disability
  survivorLumpSum?: boolean
}

export interface EstChild {
  name?: string
  birthDate?: IsoDate
  /** Months with the conditions met. */
  months?: number
  /** full: both parents in this assessment or full allowance alone. half: one of two parents. */
  share?: 'full' | 'half'
  /** Child benefit claim, set when it differs from the regular amount. */
  benefit?: Cents
  /** Months in the household of a single parent (§ 24b EStG). */
  singleParentMonths?: number
  childcare?: Cents
  schoolFees?: Cents
  /** Months of training while living away, of age (§ 33a Abs. 2 EStG). */
  trainingMonths?: number
  /** Lump sum of the child claimed by the parents (§ 33b Abs. 5 EStG). */
  disability?: Disability
  /** State group of a child outside the EU and the EEA (§ 32 Abs. 6 Satz 4, § 33a Abs. 2 Satz 2 EStG). */
  quarters?: Quarters
  /** The same for the maximum of child care, which is cut within the EU as well (§ 10 Abs. 1 Nr. 5 Satz 3 EStG). */
  careQuarters?: Quarters
  /** Instead of child benefit: what both parents get from abroad, up to the child benefit of the same months (§ 31 Satz 6, 7 EStG). */
  familyBenefit?: Cents
  /** Months in that state when the child moved during the year; without it all of them. */
  abroadMonths?: number
  /** Both spouses file with half the costs, and each has half of the maximum (§ 26a Abs. 2 EStG, BMF 14.3.2012 Rn. 27). */
  twoReturns?: boolean
}

export interface EstInput {
  year: EstYear
  law?: LawState
  /** One person: single. Two persons: joint assessment (§ 26b EStG). */
  persons: [EstPerson] | [EstPerson, EstPerson]
  /** limited: § 1 Abs. 4, §§ 49, 50 EStG. */
  liability?: 'limited'
  /** § 32c: farm income averaged with the two years before. */
  averaging?: FarmAverage
  /** Shown with the result, such as a value that is missing. */
  notes?: string[]
  /** Splitting for widowed persons in the following year (§ 32a Abs. 6 EStG). */
  widowSplitting?: boolean
  children?: EstChild[]
  deductions?: {
    /** Paid less refunds; a surplus of refunds is added to the income (§ 10 Abs. 4b Satz 3 EStG). */
    churchTaxPaid?: Cents
    donations?: Cents
    /** Turnover plus wages for the alternative donation limit. */
    turnoverAndWages?: Cents
    partyDonations?: Cents
    maintenanceExSpouse?: { amount: Cents; insurance?: Cents }
    /** Other fully deductible special expenses (§ 10 Abs. 1a Nr. 2 to 4 EStG). */
    other?: Cents
    /** § 10f EStG */
    monument?: Cents
  }
  burdens?: { general?: Cents; support?: Support[]; careLevels?: (2 | 3 | 4 | 5)[] }
  losses?: { carryForward?: Cents; carryBack?: Cents }
  credits?: HouseholdCosts & { energy?: EnergyMeasure[]; foreignTax?: Cents; foreign?: ForeignIncome[] }
  prepaid?: { incomeTax?: Cents; soli?: Cents; churchTax?: Cents }
  /** auto: whichever is lower (§ 32d Abs. 6 EStG). */
  capitalMode?: 'auto' | 'flat' | 'tariff'
}

export interface EstResult {
  year: EstYear
  law: LawState
  joint: boolean
  sumOfIncome: Cents
  totalIncome: Cents
  income: Cents
  taxableIncome: Cents
  /** § 32a to § 34a, before credits. */
  tariffTax: Cents
  capitalTax: Cents
  credits: { foreign: Cents; tradeTax: Cents; party: Cents; household: Cents; energy: Cents }
  /** Children for whom the allowance beats the child benefit, by index. */
  childAllowanceFor: number[]
  childBenefitAdded: Cents
  /** Festzusetzende Einkommensteuer. */
  incomeTax: Cents
  soli: Cents
  churchTax: Cents
  churchTaxCapped: boolean
  capitalMode: 'flat' | 'tariff'
  withheld: { incomeTax: Cents; soli: Cents; churchTax: Cents }
  /** § 34a Abs. 3 EStG: open amount of each business at the end of the year. */
  retained: (RetainedResult & { person: number; open: Cents })[]
  /** § 2a Abs. 1 Satz 5 EStG */
  foreignLosses: LossPot[]
  /** § 32c EStG: income from the farm that is averaged, and all kinds of income with a positive result. */
  farm: { income: Cents; positive: Cents; reduction: Cents }
  /** § 105 EStG, already in the balance. */
  mobilityPremium: Cents
  /** Positive: to pay. Negative: refund. */
  balance: { incomeTax: Cents; soli: Cents; churchTax: Cents; total: Cents }
  averageRate: number
  marginalRate: number
  warnings: string[]
  steps: TaxStep[]
}

/** Saves the caller from numbering the explanation. */
export function stepList(): { steps: TaxStep[]; add: (label: string, law: string, amount: Cents) => Cents } {
  const steps: TaxStep[] = []
  return {
    steps,
    add(label, law, amount) {
      steps.push({ step: steps.length + 1, label, law, amount })
      return amount
    },
  }
}

type IncomeKind = 'farming' | 'business' | 'selfEmployed' | 'employment' | 'capital' | 'rental' | 'other'

interface PersonIncome {
  farming: Cents
  kinds: Record<IncomeKind, Cents>
  /** Positive results per source for § 35. */
  positiveSources: Cents
  trade: TradeTaxSource[]
  /** Income without flat-rate capital income. */
  total: Cents
  fifth: Cents
  reduced: Cents
  retained: Cents
  released: Cents
  reliefWages: Cents
  reliefOther: Cents
  usedEmployeeLumpSum: Cents
  /** Costs of the job without the lump sum, and the distance allowance from the 21st kilometre on. */
  jobCosts: Cents
  farDistance: Cents
  employment: Cents
  exempt: Cents
  /** Capital income before the saver allowance. */
  capital: Cents
}

const SALE = COMMON.businessSaleAllowance

/** § 16 Abs. 4 EStG */
export const businessSaleAllowance = (gain: Cents): Cents => Math.min(positive(gain), positive(SALE.amount - positive(gain - SALE.reductionFrom)))

/** § 17 Abs. 3 EStG on the taxable (60 %) gain; share sold in basis points. */
export function shareSaleAllowance(gain: Cents, shareSold: number): Cents {
  const { amount, reductionFrom } = COMMON.shareSaleAllowance
  const free = mulDiv(amount, shareSold, 10_000, 'up') - positive(gain - mulDiv(reductionFrom, shareSold, 10_000, 'up'))
  return Math.min(positive(gain), positive(free))
}

function personIncome(person: EstPerson, input: EstInput, prefix: string, add: (label: string, law: string, amount: Cents) => Cents, warnings: string[]): PersonIncome {
  const { year, law = 'final' } = input
  const p = estParams(year, law)
  let positiveSources = 0
  let fifth = 0
  let reduced = 0
  const source = (amount: Cents) => {
    positiveSources += positive(amount)
    return amount
  }
  const line = (label: string, rule: string, amount: Cents) => add(prefix + label, rule, amount)

  // § 13
  const farming = person.farming ?? 0
  if (farming) line('Einkünfte aus Land- und Forstwirtschaft', '§ 13 EStG', source(farming))

  if (person.timber) {
    line('Einkünfte aus Holznutzungen, oben enthalten', '§ 34b Abs. 2 EStG', person.timber.income)
    if (person.timber.half) line('Davon zum halben Steuersatz', '§ 34b Abs. 3 Nr. 1 EStG', person.timber.half)
    if (person.timber.quarter) line('Davon zu einem Viertel des Steuersatzes', '§ 34b Abs. 3 Nr. 2 EStG', person.timber.quarter)
  }

  // § 15 to § 17
  let business = 0
  let farmSales = 0
  const trade: TradeTaxSource[] = []
  for (const b of person.business ?? []) {
    business += source(b.profit)
    if (b.tradeTaxBase || b.tradeTaxPaid) trade.push({ income: b.profit, base: b.tradeTaxBase ?? 0, paid: b.tradeTaxPaid ?? 0 })
    line(`Gewinn ${b.name ?? 'Gewerbebetrieb'}`, '§ 15 EStG', b.profit)
    const gain = (b.saleGain ?? 0) + (b.saleLater ?? 0)
    if (gain) {
      const allowance = b.saleAllowance ? businessSaleAllowance(gain) : 0
      const taxable = gain - allowance
      line('Veräußerungsgewinn', '§ 16 Abs. 1, 2 EStG', gain)
      if (b.saleLater) line('Davon Kaufpreis, dessen Bedingung später eingetreten ist', '§ 16 Abs. 2 Satz 4 EStG', b.saleLater)
      if (allowance) line('Freibetrag Betriebsveräußerung', '§ 16 Abs. 4 EStG', -allowance)
      business += source(taxable)
      if (b.farm) farmSales += taxable
      // The allowance comes off the parts without a reduced rate first (H 16 Abs. 13 EStH, BFH X R 61/08).
      const favoured = positive(taxable - positive((b.gainShares ?? 0) + (year >= 2027 ? (b.gainFunds ?? 0) : 0) - allowance))
      if (b.saleTariff === 'reduced') reduced += favoured
      else if (b.saleTariff !== 'none') fifth += favoured
    }
  }
  let exempt = person.partialIncomeExempt ?? 0
  for (const sale of person.shareSales ?? []) {
    const all = sale.gain + (sale.later ?? 0)
    const gain = mulDiv(all, COMMON.partialIncomeTaxablePercent, 100, 'down')
    const allowance = shareSaleAllowance(gain, sale.shareSold)
    exempt += all - gain
    business += source(gain - allowance)
    line('Veräußerung Anteile an Kapitalgesellschaften (60 %)', '§ 17, § 3 Nr. 40 Buchst. c, § 3c Abs. 2 EStG', gain)
    if (sale.later) line('Davon Kaufpreis, dessen Bedingung später eingetreten ist', '§ 17 Abs. 2 Satz 7 EStG', gain - mulDiv(sale.gain, COMMON.partialIncomeTaxablePercent, 100, 'down'))
    if (allowance) line('Freibetrag Anteilsveräußerung', '§ 17 Abs. 3 EStG', -allowance)
  }
  if (person.business?.length || person.shareSales?.length) line('Einkünfte aus Gewerbebetrieb', '§§ 15–17 EStG', business)

  // § 18
  const selfEmployed = sum((person.selfEmployed ?? []).map(source))
  if (person.selfEmployed?.length) line('Einkünfte aus selbständiger Arbeit', '§ 18 EStG', selfEmployed)

  // § 19
  const job = person.employment
  let employment = 0
  let usedLumpSum = 0
  let jobCosts = 0
  let far = 0
  const border = (job?.border ?? []).map((work) => ({ ...borderWages(work), name: work.name }))
  const wages = (job?.wages ?? 0) + (job?.extraordinary ?? 0) + sum(border.map((b) => b.wages))
  if (job) {
    const commuting = sum((job.commuting ?? []).map((trip) => commutingAllowance(trip, year, law)))
    const homeOffice = Math.min((job.homeOfficeDays ?? 0) * p.homeOffice.perDay, p.homeOffice.max)
    const actual = (job.expenses ?? 0) + commuting + homeOffice + (p.unionDuesOnTop ? 0 : (job.unionDues ?? 0))
    const lumpSum = Math.min(input.liability === 'limited' ? byMonths(p.employeeLumpSum, job.months) : p.employeeLumpSum, positive(wages))
    jobCosts = actual
    far = sum((job.commuting ?? []).map((trip) => farDistance(trip, year, law)))
    const expenses = Math.max(actual, lumpSum) + (p.unionDuesOnTop ? (job.unionDues ?? 0) : 0)
    usedLumpSum = Math.min(p.employeeLumpSum, expenses)
    if (wages || expenses) {
      line('Bruttoarbeitslohn', '§ 19 Abs. 1 EStG', wages)
      for (const b of border) line(`Darin als Grenzgänger${b.name ? `, ${b.name}` : ''}`, '§ 19 Abs. 1 EStG', b.wages)
      line(actual > lumpSum ? 'Werbungskosten' : 'Arbeitnehmer-Pauschbetrag', actual > lumpSum ? '§ 9 EStG' : '§ 9a Satz 1 Nr. 1 Buchst. a EStG', -expenses)
    }
    employment = wages - expenses
    fifth += positive(Math.min(job.extraordinary ?? 0, employment))
    let civil = 0
    for (const pension of job.civilPensions ?? []) {
      const { allowance, supplement } = civilPensionAllowance(pension)
      civil += positive(pension.amount - allowance - supplement)
      line('Versorgungsbezüge', '§ 19 Abs. 2 EStG', pension.amount)
      line('Versorgungsfreibetrag und Zuschlag', '§ 19 Abs. 2 EStG', -Math.min(pension.amount, allowance + supplement))
    }
    if (job.civilPensions?.length) {
      const cost = Math.max(job.civilPensionExpenses ?? 0, Math.min(COMMON.civilPensionLumpSum, civil))
      line('Werbungskosten Versorgungsbezüge', '§ 9a Satz 1 Nr. 1 Buchst. b EStG', -cost)
      civil -= cost
    }
    employment += civil
    line('Einkünfte aus nichtselbständiger Arbeit', '§ 19 EStG', source(employment))
  }

  // § 21
  const rental = sum((person.rental ?? []).map((r) => source(r.income - r.expenses)))
  if (person.rental?.length) line('Einkünfte aus Vermietung und Verpachtung', '§ 21 EStG', rental)

  // § 22, § 23
  let pensions = 0
  for (const pension of person.pensions ?? []) {
    const { taxable, perMille } = pensionTaxable(pension)
    if (pension.taxFree === undefined && year > pension.startYear + 1)
      warnings.push(`${prefix}Rente ab ${pension.startYear}: Der festgeschriebene steuerfreie Teil fehlt; gerechnet wurde mit ${perMille / 10} % des heutigen Betrags.`)
    pensions += taxable
    line(`Leibrente, Besteuerungsanteil (${(perMille / 10).toLocaleString('de-DE')} %)`, '§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. aa EStG', taxable)
  }
  for (const annuity of person.annuities ?? []) {
    const share = annuityShare(annuity.ageAtStart)
    const taxable = mulDiv(annuity.amount, share, 100, 'down')
    pensions += taxable
    line(`Leibrente, Ertragsanteil (${share} %)`, '§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. bb EStG', taxable)
  }
  let ownLumpSum = 0
  for (const item of person.provisions ?? []) {
    pensions += item.taxable
    if (item.ownLumpSum) ownLumpSum += item.taxable
    if (item.fifth) fifth += positive(item.taxable)
    line(item.label, item.law, item.taxable)
  }
  const recurring = pensions + (person.maintenanceReceived ?? 0)
  if (person.maintenanceReceived) line('Unterhaltsleistungen', '§ 22 Nr. 1a EStG', person.maintenanceReceived)
  const recurringCost = Math.max(person.pensionExpenses ?? 0, Math.min(COMMON.otherIncomeLumpSum, positive(recurring - ownLumpSum)))
  if (recurringCost) line('Werbungskosten sonstige Einkünfte', '§ 9a Satz 1 Nr. 3 EStG', -recurringCost)
  let sales = person.privateSales ?? 0
  if (sales) {
    if (sales < COMMON.privateSalesExemption) sales = 0
    else sales -= Math.min(sales, person.privateSalesLossForward ?? 0)
    line('Private Veräußerungsgeschäfte', '§ 22 Nr. 2, § 23 Abs. 3 EStG', sales)
  }
  let services = person.otherServices ?? 0
  if (services) {
    if (services < COMMON.otherServicesExemption) services = 0
    line('Leistungen', '§ 22 Nr. 3 EStG', services)
  }
  const usufruct = person.usufruct ?? 0
  if (usufruct) line('Ablösung eines Nießbrauchs', '§ 22 Nr. 6 EStG', usufruct)
  const other = recurring - recurringCost + sales + services + usufruct
  if (recurring || person.privateSales || person.otherServices || usufruct) line('Sonstige Einkünfte', '§§ 22, 23 EStG', source(other))

  const tariffCapital = person.capital?.tariffIncome ?? 0
  if (tariffCapital) line('Kapitaleinkünfte mit tariflicher Besteuerung', '§ 32d Abs. 2 EStG', source(tariffCapital))

  const deducted = person.foreignTaxDeducted ?? 0
  if (deducted) line('Abgezogene ausländische Steuern', '§ 34c Abs. 2 EStG', -deducted)
  const nonWage = -deducted + farming + business + selfEmployed + rental + tariffCapital
  return {
    farming,
    kinds: { farming: farming + farmSales, business: business - farmSales, selfEmployed, employment, capital: tariffCapital, rental, other },
    positiveSources,
    trade,
    total: nonWage + employment + other,
    fifth,
    reduced,
    retained: sum((person.business ?? []).map((b) => b.retained ?? 0)),
    released: sum((person.business ?? []).map((b) => b.retainedReleased ?? 0)),
    reliefWages: wages,
    reliefOther: nonWage + (person.maintenanceReceived ?? 0) + sales + services + usufruct,
    usedEmployeeLumpSum: usedLumpSum,
    jobCosts,
    farDistance: far,
    employment,
    exempt,
    capital: 0,
  }
}

/** § 20 Abs. 6 and 9 EStG for all persons: income after losses and saver allowance. */
function capitalIncome(persons: EstPerson[], add: (label: string, law: string, amount: Cents) => Cents, warnings: string[]): Cents[] {
  const capital = persons.map((person): CapitalIncome => {
    const { funds, ...own } = person.capital ?? {}
    if (!funds) return own
    const f = fundIncome(funds)
    if (f.current) add('Fonds: Ausschüttungen und Vorabpauschalen nach Teilfreistellung', '§§ 16, 18, 20 InvStG', f.current)
    if (f.sales) add('Fonds: Gewinne und Verluste aus Verkäufen nach Teilfreistellung', '§§ 19 bis 21 InvStG', f.sales)
    if (f.old) add('Fonds: Gewinn bis Ende 2017', '§ 56 Abs. 3 InvStG', f.old)
    if (f.allowance) add('Freibetrag für vor 2009 gekaufte Fondsanteile', '§ 56 Abs. 6 Satz 1 Nr. 2 InvStG', -f.allowance)
    if (f.allowance || funds.allowanceUsed) add('Freibetrag für vor 2009 gekaufte Fondsanteile, bleibt übrig', '§ 56 Abs. 6 Satz 2 InvStG', f.allowanceLeft)
    return { ...own, other: (own.other ?? 0) + f.total }
  })
  const joint = persons.length === 2
  /** Losses of one spouse reduce the gains of the other. */
  const offset = (values: number[]) => {
    if (!joint) return values
    const [a = 0, b = 0] = values
    if (a < 0 && b > 0) return [Math.min(0, a + b), positive(a + b)]
    if (b < 0 && a > 0) return [positive(a + b), Math.min(0, a + b)]
    return values
  }
  const shares = offset(capital.map((c) => (c.shares ?? 0) - Math.min(positive(c.shares ?? 0), c.lossForwardShares ?? 0)))
  if (shares.some((x) => x < 0)) warnings.push('Verlust aus Aktienverkäufen: nur mit künftigen Aktiengewinnen verrechenbar (§ 20 Abs. 6 Satz 4 EStG).')
  const net = offset(capital.map((c, i) => (c.other ?? 0) + positive(shares[i]!)))
  const lost = -sum(net.map((x) => Math.min(0, x)))
  if (lost) warnings.push(`Verlust aus Kapitalvermögen von ${formatCents(lost)} €: Er mindert nur Kapitalerträge der nächsten Jahre (§ 20 Abs. 6 Satz 2 und 3 EStG).`)
  const results = net.map((x, i) => positive(positive(x) - (capital[i]!.lossForwardOther ?? 0)))
  const gross = sum(results)
  if (gross === 0 && !capital.some((c) => c.other || c.shares)) return results
  add('Kapitalerträge nach Verlustverrechnung', '§ 20 Abs. 6 EStG', gross)
  const allowance = COMMON.saverAllowance[joint ? 'joint' : 'single']
  const used = results.map((x) => Math.min(x, allowance / persons.length))
  if (joint) {
    const left = allowance - sum(used)
    results.forEach((x, i) => (used[i]! += Math.min(left, x - used[i]!)))
  }
  add('Sparer-Pauschbetrag', '§ 20 Abs. 9 EStG', -sum(used))
  return results.map((x, i) => x - used[i]!)
}

function assess(whole: EstInput, mode: 'flat' | 'tariff'): EstResult & { burden: Cents } {
  const limited = whole.liability === 'limited'
  const { input, left: leftOut } = limited ? limitedInput(whole) : { input: whole, left: [] }
  const { year, law = 'final', persons, children = [], deductions = {}, burdens = {}, losses = {}, credits = {}, prepaid = {} } = input
  const p = estParams(year, law)
  const joint = persons.length === 2
  const factor = joint ? 2 : 1
  const splitting = joint || Boolean(input.widowSplitting)
  const { steps, add } = stepList()
  const warnings: string[] = leftOut.length ? [`Beschränkte Steuerpflicht: nicht abziehbar oder ohne Ansatz sind ${leftOut.join('; ')} (§ 50 Abs. 1 Satz 4, Abs. 2 EStG).`] : []
  warnings.push(...(whole.notes ?? []))
  const names = persons.map((person, i) => (joint ? `${person.name ?? `Person ${'AB'[i]}`}: ` : ''))

  // 1. Income per person
  const incomes = persons.map((person, i) => personIncome(person, input, names[i]!, add, warnings))
  const flatCapital = capitalIncome(persons, add, warnings)
  if (mode === 'tariff') {
    incomes.forEach((x, i) => {
      x.total += flatCapital[i]!
      x.positiveSources += flatCapital[i]!
      x.reliefOther += flatCapital[i]!
      x.kinds.capital += flatCapital[i]!
    })
    if (sum(flatCapital)) add('Kapitalerträge in der tariflichen Besteuerung', '§ 32d Abs. 6 EStG', sum(flatCapital))
  }
  const foreignLosses = lossPots(persons.map((person) => person.thirdCountry ?? []))
  const place = (pot: LossPot) => pot.state || 'Schiffe'
  for (const pot of foreignLosses.filter((x) => !x.exempt)) {
    const x = incomes[pot.person]!
    if (pot.blocked) add(`${names[pot.person]}Verlust aus einem Drittstaat, nicht mit anderen Einkünften ausgleichbar, ${place(pot)}`, '§ 2a Abs. 1 Satz 1 EStG', pot.blocked)
    if (pot.used) add(`${names[pot.person]}Verrechnet mit Gewinnen derselben Art, ${place(pot)}`, '§ 2a Abs. 1 Satz 3 EStG', -pot.used)
    x.total += pot.blocked - pot.used
    x.reliefOther += pot.blocked - pot.used
    x.positiveSources -= Math.max(0, pot.used - pot.blocked)
  }
  const sumOfIncome = add('Summe der Einkünfte', '§ 2 Abs. 3 EStG', sum(incomes.map((x) => x.total)))

  // 2. Total income
  let totalIncome = sumOfIncome
  const subtract = (label: string, rule: string, amount: Cents) => {
    if (amount) add(label, rule, -amount)
    return amount
  }
  persons.forEach((person, i) => {
    const x = incomes[i]!
    if (person.birthDate) totalIncome -= subtract(`${names[i]}Altersentlastungsbetrag`, '§ 24a EStG', oldAgeRelief(person.birthDate, x.reliefWages, x.reliefOther, year))
  })
  if (!splitting) {
    const eligible = children.filter((child) => child.singleParentMonths).sort((a, b) => b.singleParentMonths! - a.singleParentMonths!)
    const relief = sum(eligible.map((child, i) => mulDiv(i === 0 ? COMMON.singleParentRelief.first : COMMON.singleParentRelief.further, child.singleParentMonths!, 12, 'up')))
    totalIncome -= subtract('Entlastungsbetrag für Alleinerziehende', '§ 24b EStG', euroUp(relief))
  }
  const farming = positive(sum(incomes.map((x) => x.farming)))
  if (farming && sumOfIncome <= factor * COMMON.farmingAllowance.limit)
    totalIncome -= subtract('Freibetrag Land- und Forstwirtschaft', '§ 13 Abs. 3 EStG', Math.min(farming, factor * COMMON.farmingAllowance.amount))
  add('Gesamtbetrag der Einkünfte', '§ 2 Abs. 3 EStG', totalIncome)

  // 3. Income
  let income = totalIncome
  const forward = Math.min(losses.carryForward ?? 0, lossLimit(totalIncome, factor * p.lossCarryForward.base, p.lossCarryForward.percent))
  income -= subtract('Verlustvortrag', '§ 10d Abs. 2 EStG', forward)
  income -= subtract('Verlustrücktrag', '§ 10d Abs. 1 EStG', Math.min(losses.carryBack ?? 0, factor * p.lossCarryBackMax, positive(income)))
  const churchPaid = deductions.churchTaxPaid ?? 0
  if (churchPaid < 0) income += add('Erstattungsüberhang Kirchensteuer', '§ 10 Abs. 4b Satz 3 EStG', -churchPaid)

  // Employees and pensioners get tax-free contributions to their health insurance, so the lower maximum is the default.
  const insurance = persons.map((person) => ({ reducedMaximum: Boolean(person.employment?.wages || person.employment?.civilPensions?.length || person.pensions?.length), ...person.insurance }))
  // § 50 Abs. 1 Satz 5 EStG: with limited liability these deductions end at the income from wages.
  const wageIncome = sum(incomes.map((x) => x.employment))
  let room = limited ? positive(wageIncome) : Infinity
  const within = (amount: Cents) => {
    const used = Math.min(amount, room)
    room -= used
    return used
  }
  income -= subtract('Altersvorsorgeaufwendungen', '§ 10 Abs. 1 Nr. 2, Abs. 3 EStG', within(pensionDeduction(insurance, year, law).deductible))
  income -= subtract('Sonstige Vorsorgeaufwendungen', '§ 10 Abs. 1 Nr. 3, 3a, Abs. 4 EStG', within(otherInsuranceDeduction(insurance).deductible))

  /** The part of an amount for `months` that is left after the cut for those spent in another state. */
  const cut = (amount: Cents, quarters: Quarters | undefined, months: number, child: EstChild) => {
    const away = Math.min(child.abroadMonths ?? months, months)
    return mulDiv(amount, (quarters ?? 4) * away + 4 * (months - away), 48, 'up')
  }
  const childcare = sum(children.map((child) => Math.min(mulDiv(child.childcare ?? 0, p.childcare.numerator, p.childcare.denominator, 'up'), cut(p.childcare.max / (child.twoReturns ? 2 : 1), child.careQuarters, 12, child))))
  const school = sum(children.map((child) => Math.min(mulDiv(child.schoolFees ?? 0, COMMON.schoolFees.percent, 100, 'up'), COMMON.schoolFees.max / (child.twoReturns ? 2 : 1))))
  const education = sum(persons.map((person) => Math.min(person.education ?? 0, COMMON.educationMax)))
  const exSpouse = deductions.maintenanceExSpouse
  const maintenance = exSpouse ? Math.min(exSpouse.amount, COMMON.maintenanceExSpouseMax + (exSpouse.insurance ?? 0)) : 0
  const donationLimit = Math.max(
    mulDiv(positive(totalIncome), COMMON.donations.percentOfIncome, 100, 'down'),
    mulDiv(deductions.turnoverAndWages ?? 0, COMMON.donations.perMilleOfTurnover, 1000, 'down'),
  )
  const donations = Math.min(deductions.donations ?? 0, donationLimit)
  if ((deductions.donations ?? 0) > donationLimit) warnings.push('Zuwendungen über dem Höchstbetrag: Rest wird vorgetragen (§ 10b Abs. 1 Satz 9 EStG).')
  const party = deductions.partyDonations ?? 0
  const partyCredited = Math.min(party, 2 * factor * p.partyCredit.max)
  const partyDeducted = Math.min(party - partyCredited, factor * p.partyDeduction.max)
  const special: [string, string, Cents][] = [
    ['Gezahlte Kirchensteuer', '§ 10 Abs. 1 Nr. 4 EStG', positive(churchPaid)],
    ['Kinderbetreuungskosten', '§ 10 Abs. 1 Nr. 5 EStG', childcare],
    ['Eigene Berufsausbildung', '§ 10 Abs. 1 Nr. 7 EStG', education],
    ['Schulgeld', '§ 10 Abs. 1 Nr. 9 EStG', school],
    ['Unterhalt an den Ex-Partner', '§ 10 Abs. 1a Nr. 1 EStG', maintenance],
    ['Übrige Sonderausgaben', '§ 10 Abs. 1a EStG', deductions.other ?? 0],
    ['Zuwendungen', '§ 10b Abs. 1 EStG', donations],
    ['Zuwendungen an politische Parteien', '§ 10b Abs. 2 EStG', partyDeducted],
  ]
  const specialLumpSum = limited ? Math.min(room, byMonths(COMMON.specialExpensesLumpSum.single, persons[0].employment?.months)) : COMMON.specialExpensesLumpSum[joint ? 'joint' : 'single']
  if (sum(special.map((x) => x[2])) > specialLumpSum) for (const [label, rule, amount] of special) income -= subtract(label, rule, euroUp(amount))
  else income -= subtract('Sonderausgaben-Pauschbetrag', '§ 10c EStG', within(specialLumpSum))

  income -= subtract('Eigenes Baudenkmal oder Haus im Sanierungsgebiet', '§ 10f EStG', deductions.monument ?? 0)

  const travel = (d: Disability | undefined) => (d?.travel === 2 ? COMMON.disabilityTravel.level2 : d?.travel === 1 ? COMMON.disabilityTravel.level1 : 0)
  const general = (burdens.general ?? 0) + sum([...persons, ...children].map((x) => travel(x.disability)))
  if (general) {
    const burden = reasonableBurden(totalIncome, splitting, children.length)
    add('Außergewöhnliche Belastungen (Aufwendungen)', '§ 33 Abs. 1, 2a EStG', general)
    add('Zumutbare Belastung', '§ 33 Abs. 3 EStG', burden)
    income -= subtract('Abziehbare außergewöhnliche Belastungen', '§ 33 EStG', euroUp(positive(general - burden)))
  }
  income -= subtract('Unterhaltsaufwendungen', '§ 33a Abs. 1 EStG', euroUp(sum((burdens.support ?? []).map((x) => supportDeduction(x, year, law)))))
  const training = sum(children.map((child) => euroUp(cut(child.share === 'half' ? COMMON.trainingAllowance / 2 : COMMON.trainingAllowance, child.quarters, child.trainingMonths ?? 0, child))))
  income -= subtract('Ausbildungsfreibetrag', '§ 33a Abs. 2 EStG', training)
  const lumpSums =
    sum([...persons, ...children].map((x) => (x.disability ? disabilityLumpSum(x.disability) : 0))) +
    sum(persons.map((person) => (person.survivorLumpSum ? COMMON.survivorLumpSum : 0))) +
    sum((burdens.careLevels ?? []).map((level) => COMMON.careLumpSum[String(level)] ?? 0))
  income -= subtract('Pauschbeträge für Behinderung, Hinterbliebene und Pflege', '§ 33b EStG', lumpSums)
  add('Einkommen', '§ 2 Abs. 4 EStG', income)

  // 4. Tariff including § 32b, § 34, § 34a
  const progression = sum(
    persons.map((person, i) => {
      const x = incomes[i]!
      const abroad = person.employment?.exempt ? progressionWages(person.employment.exempt, { costs: x.jobCosts, usedLumpSum: x.usedEmployeeLumpSum }, p.employeeLumpSum) : { income: 0, lumpSum: 0 }
      if (abroad.income) add(`${names[i]}Steuerfreier Arbeitslohn aus dem Ausland nach Werbungskosten`, '§ 32b Abs. 2 Satz 1 Nr. 2 EStG', abroad.income)
      const left = positive(p.employeeLumpSum - x.usedEmployeeLumpSum - abroad.lumpSum)
      return positive((person.benefits ?? 0) - left) + (person.benefits && person.benefits < 0 ? person.benefits : 0) + (person.foreignExempt ?? 0) + abroad.income
    }),
  ) + sum(foreignLosses.filter((x) => x.exempt).map((x) => x.blocked - x.used))
  if (progression) add('Einkünfte mit Progressionsvorbehalt', '§ 32b EStG', progression)
  const fifth = sum(incomes.map((x) => x.fifth))
  const reduced = sum(incomes.map((x) => x.reduced))
  const businesses = persons.flatMap((person, i) => (person.retained ?? []).map((b) => ({ person: i, wanted: b.wanted, ...retainedOf(b, p.retainedProfitRate, COMMON.soli.rate) })))
  const byHand = sum(incomes.map((x) => x.retained))
  const retainedAll = byHand + sum(businesses.map((x) => x.favoured))
  const released = sum(incomes.map((x) => x.released)) + sum(businesses.map((x) => x.released))
  const options: TariffOptions = { splitting, law }
  const timber = { half: sum(persons.map((x) => x.timber?.half ?? 0)), quarter: sum(persons.map((x) => x.timber?.quarter ?? 0)) }
  const basicAllowance = tariffFree(year, law)
  /** § 50 Abs. 1 Satz 2 EStG */
  const addition = limited ? limitedAddition(basicAllowance, wageIncome, positive(wageIncome) - room) : 0
  if (addition) add('Hinzurechnung für den Tarif: Grundfreibetrag, soweit er nicht auf Arbeitslohn entfällt', '§ 50 Abs. 1 Satz 2 EStG', addition)
  const taxOn = (taxable: Cents): Cents => {
    // § 50 Abs. 1 Satz 3 EStG: the rate of the raised income, applied to the income itself.
    if (addition && progression) return mulDiv(positive(Math.floor(taxable / 100)), progressionTax(taxable + addition, progression, year, options).rate, 1_000_000, 'down') * 100
    const all = taxable + addition
    const quarter = Math.min(timber.quarter, positive(taxable))
    const half = Math.min(timber.half, positive(taxable - quarter))
    const retained = Math.min(retainedAll, positive(taxable - quarter - half))
    const favoured = half + quarter ? timberTax(half, quarter, progressionTax(all, progression, year, options).rate) : 0
    return extraordinaryTax({ taxable: all - retained - half - quarter, fifth, reduced, progression }, year, options) + favoured + (retained ? retainedProfit(retained, year, law).tax : 0)
  }

  // 5. Child allowances against child benefit, child by child, the oldest first
  const { subsistence, care } = p.childAllowance
  const claims = children.map((child) => {
    const half = (child.share ?? (joint ? 'full' : 'half')) === 'half'
    const months = child.months ?? 12
    const away = Math.min(child.abroadMonths ?? months, months)
    const benefit = (months - away) * p.childBenefitMonthly + Math.min(away * p.childBenefitMonthly, child.familyBenefit ?? Infinity)
    return {
      allowance: euroUp(cut((half ? 1 : 2) * (subsistence + care), child.quarters, months, child)),
      benefit: child.benefit ?? Math.floor(benefit / (half ? 2 : 1)),
    }
  })
  const order = children.map((_, i) => i).sort((a, b) => (children[a]!.birthDate ?? '').localeCompare(children[b]!.birthDate ?? ''))
  const childAllowanceFor: number[] = []
  let taxableIncome = income
  let childBenefitAdded = 0
  for (const i of order) {
    const { allowance, benefit } = claims[i]!
    const saving = taxOn(taxableIncome) - taxOn(taxableIncome - allowance)
    if (saving <= benefit) continue
    taxableIncome -= allowance
    childBenefitAdded += benefit
    childAllowanceFor.push(i)
  }
  if (children.length) {
    if (childAllowanceFor.length) add(`Freibeträge für Kinder (${childAllowanceFor.length} von ${children.length})`, '§ 31, § 32 Abs. 6 EStG', taxableIncome - income)
    else add(claims.some((c) => c.benefit) ? 'Freibeträge für Kinder: Kindergeld ist günstiger' : 'Freibeträge für Kinder: keine Steuer mehr zu sparen', '§ 31 EStG', 0)
  }
  add('Zu versteuerndes Einkommen', '§ 2 Abs. 5 EStG', taxableIncome)

  // 6. Tax
  const tariff = taxOn(taxableIncome)
  const byTariff = add(splitting ? 'Tarifliche Einkommensteuer (Splittingtarif)' : 'Tarifliche Einkommensteuer (Grundtarif)', '§ 32a EStG', tariffTax(taxableIncome + addition, year, options))
  if (tariff !== byTariff) {
    const rules = [progression && '§ 32b', (fifth || reduced) && '§ 34', (timber.half || timber.quarter) && '§ 34b', retainedAll && '§ 34a'].filter(Boolean).join(', ')
    add('Einkommensteuer nach besonderen Tarifvorschriften', `${rules} EStG`, tariff)
  }

  for (const b of businesses) {
    const name = `${names[b.person]}${b.name || 'Betrieb'}`
    if (b.wanted || b.limit) add(`${name}: höchstens begünstigter nicht entnommener Gewinn`, '§ 34a Abs. 2 EStG', b.limit)
    if (b.favoured) add(`${name}: mit ${(p.retainedProfitRate / 100).toLocaleString('de-DE')} % besteuert`, '§ 34a Abs. 1 EStG', b.favoured)
    if (b.wanted > b.limit) warnings.push(`${name}: Der Antrag nach § 34a EStG liegt über dem nicht entnommenen Gewinn. Gerechnet ist mit ${formatCents(b.limit)} €.`)
    if (b.released) add(`${name}: nachzuversteuern`, '§ 34a Abs. 4 bis 6 EStG', b.released)
  }
  if (retainedAll > positive(taxableIncome)) warnings.push('Der Antrag nach § 34a EStG liegt über dem zu versteuernden Einkommen. Begünstigt ist nur, was darin noch enthalten ist (BMF 12.3.2025, Rn. 1).')

  const farm = {
    income: sum(incomes.map((x) => x.farming)) - timber.half - timber.quarter - sum(businesses.filter((x) => x.farm).map((x) => x.favoured)),
    positive: sum((Object.keys(incomes[0]!.kinds) as IncomeKind[]).map((kind) => positive(sum(incomes.map((x) => x.kinds[kind]))))),
    reduction: 0,
  }
  if (input.averaging) {
    const average = averageOf([input.averaging.farming, farm.income])
    const other = assess(withFarming(whole, average - farm.income), mode)
    const actual = input.averaging.actual + farmPart(tariff, farm.income, farm.positive)
    const fictitious = input.averaging.fictitious + farmPart(other.tariffTax, average, other.farm.positive)
    farm.reduction = euroUp(positive(actual - fictitious))
    add('Durchschnittliche Einkünfte aus Land- und Forstwirtschaft in drei Jahren', '§ 32c Abs. 2 EStG', average)
    add('Steuer der drei Jahre auf die Land- und Forstwirtschaft', '§ 32c Abs. 3 EStG', actual)
    add('Dieselbe Steuer mit dem Durchschnitt', '§ 32c Abs. 2, 3 EStG', fictitious)
    if (!farm.reduction) warnings.push('Die Tarifermäßigung für Land- und Forstwirte ergibt nichts: Mit dem Durchschnitt wäre die Steuer der drei Jahre nicht niedriger (§ 32c EStG).')
  }

  const positiveSources = sum(incomes.map((x) => x.positiveSources))
  const trade = incomes.flatMap((x) => x.trade)
  const household = householdCredit(credits, year, law)
  const energy = Math.min(sum((credits.energy ?? []).map((m) => energyCredit(m, year, law))), COMMON.energyObjectMax)
  if (year >= 2027 && credits.energy?.some((m) => m.completed < 2027 && !m.oldRates))
    warnings.push('§ 35c EStG: Für vor 2027 abgeschlossene Maßnahmen enthält das JStG 2026 keine ausdrückliche Übergangsregel; gerechnet wurde mit den neuen Sätzen ab 2027.')
  /** Credits in the order of R 2 Abs. 2 EStR, each limited to the tax that is left. */
  // § 32d Abs. 6 Satz 2 EStG: foreign tax on capital income counts against the tariff tax that this income adds.
  const foreignOnCapital = mode === 'tariff' ? sum(persons.map((person) => person.capital?.foreignTax ?? 0)) : 0
  const onCapital = foreignOnCapital ? Math.min(euroUp(foreignOnCapital), positive(tariff - assess(whole, 'flat').tariffTax)) : 0
  const applyCredits = (tax: Cents, taxable: Cents, withTradeTax = true) => {
    let left = positive(tax - farm.reduction)
    const take = (amount: Cents) => {
      const used = Math.min(amount, positive(left))
      left -= used
      return used
    }
    const foreign = take(euroUp((credits.foreignTax ?? 0) + sum(foreignTaxCredit(credits.foreign ?? [], tax, taxable).map((s) => s.credit))))
    const capital = take(onCapital)
    const tradeTax = withTradeTax && trade.length ? take(tradeTaxCredit(trade, positiveSources, left).credit) : 0
    const partyCredit = take(euroUp(mulDiv(partyCredited, 50, 100, 'up')))
    const householdUsed = take(household.minijob + household.services + household.craftsmen)
    return { left, foreign, capital, tradeTax, party: partyCredit, household: householdUsed, energy: take(energy) }
  }
  for (const s of foreignTaxCredit(credits.foreign ?? [], tariff, taxableIncome)) add(`Höchstbetrag der Anrechnung${s.state ? `, ${s.state}` : ''}`, '§ 34c Abs. 1 Satz 2 EStG', s.limit)
  const averaged = subtract('Tarifermäßigung für Land- und Forstwirte', '§ 32c Abs. 1 EStG', Math.min(farm.reduction, positive(tariff)))
  const used = applyCredits(tariff, taxableIncome)
  subtract('Ausländische Steuern', '§ 34c EStG', used.foreign)
  subtract('Ausländische Steuern auf Kapitalerträge', '§ 32d Abs. 6 Satz 2 EStG', used.capital)
  subtract('Steuerermäßigung für Gewerbesteuer', '§ 35 EStG', used.tradeTax)
  subtract('Zuwendungen an politische Parteien', '§ 34g EStG', used.party)
  subtract('Haushaltsnahe Leistungen und Handwerker', '§ 35a EStG', used.household)
  subtract('Energetische Maßnahmen', '§ 35c EStG', used.energy)
  const net = tariff - averaged - used.foreign - used.capital - used.tradeTax - used.party - used.household - used.energy

  const releasedTax = euroDown(mulDiv(released, COMMON.retainedProfitAfterTaxRate, 10_000, 'down'))
  if (releasedTax) add('Nachversteuerung nicht entnommener Gewinne', '§ 34a Abs. 4 EStG', releasedTax)

  const flatTaxes =
    mode === 'flat' ? flatCapital.map((x, i) => capitalTax(x, persons[i]!.capital?.foreignTax ?? 0, persons[i]!.church ? churchRate(persons[i]!.church!.state) : 0)) : persons.map(() => 0)
  const flatTax = euroDown(sum(flatTaxes))
  if (mode === 'flat' && sum(flatCapital)) add('Einkommensteuer auf Kapitalerträge', '§ 32d Abs. 1, 3, 4 EStG', flatTax)
  if (childBenefitAdded) add('Hinzurechnung Kindergeld', '§ 31 Satz 4, § 2 Abs. 6 EStG', childBenefitAdded)
  const incomeTax = add('Festzusetzende Einkommensteuer', '§ 2 Abs. 6 EStG', net + releasedTax + flatTax + childBenefitAdded)

  // 7. Surcharges: always with all child allowances (§ 51a Abs. 2 EStG, § 3 Abs. 2 SolzG)
  const surchargeTaxable = income - sum(claims.map((c) => c.allowance))
  const soliBase = applyCredits(taxOn(surchargeTaxable), surchargeTaxable).left + releasedTax
  const soliTax = soli(soliBase, flatTax, year, splitting, law)
  add('Solidaritätszuschlag', '§§ 3, 4 SolzG', soliTax)

  const favoured = positive(Math.min(retainedAll, positive(taxableIncome - timber.quarter - timber.half)) - byHand)
  const favouredTax = mulDiv(favoured, p.retainedProfitRate, 10_000)
  const open = openAmounts(businesses, favoured, favouredTax, soliBase > 0 ? mulDiv(favouredTax, soli(soliBase, 0, year, splitting, law), soliBase) : 0)
  const retained = businesses.map(({ wanted: _, ...b }, i) => ({ ...b, open: open[i]! }))
  for (const b of retained) if (b.open || b.released || b.moved) add(`${names[b.person]}${b.name || 'Betrieb'}: nachversteuerungspflichtiger Betrag am Jahresende`, '§ 34a Abs. 3 EStG', b.open)
  for (const pot of foreignLosses.filter((x) => x.left)) add(`${names[pot.person]}Verbleibender Verlust aus einem Drittstaat, ${place(pot)}`, '§ 2a Abs. 1 Satz 5 EStG', pot.left)

  const exempt = sum(incomes.map((x) => x.exempt))
  const churchTaxable = surchargeTaxable + exempt
  const churchBase = applyCredits(taxOn(churchTaxable), churchTaxable, false).left + releasedTax
  let church = 0
  let capped = false
  const members = persons.map((person) => person.church ?? null)
  if (members.some(Boolean)) {
    const [a, b] = members
    const positiveIncome = incomes.map((x) => positive(x.total))
    const together = joint && a && b && a.state === b.state && a.denomination === b.denomination
    const shares: [ChurchMember, number, number][] = together || !joint ? [[a!, 1, 1]] : []
    if (joint && !together) members.forEach((m, i) => m && shares.push(a && b ? [m, 1, 2] : [m, positiveIncome[i]!, sum(positiveIncome) || 1]))
    for (const [member, part, whole] of shares) {
      const result = churchTax(mulDiv(churchBase, part, whole, 'down'), mulDiv(positive(churchTaxable), part, whole, 'down'), member)
      church += result.tax
      capped ||= result.capped
    }
    if (joint && Boolean(a) !== Boolean(b)) warnings.push('Glaubensverschiedene Ehe: Ein besonderes Kirchgeld ist nicht berechnet.')
    flatTaxes.forEach((tax, i) => members[i] && (church += mulDiv(tax, churchRate(members[i]!.state), 100, 'down')))
    add(capped ? 'Kirchensteuer (gekappt)' : 'Kirchensteuer', '§ 51a EStG, Kirchensteuergesetz des Landes', church)
  }

  // 8. Balance
  const total = (pick: (person: EstPerson) => Cents | undefined) => sum(persons.map((person) => pick(person) ?? 0))
  const refund = farm.reduction - averaged
  const withheld = {
    incomeTax: refund + euroUp(total((x) => x.withheldAtSource?.tax)) + euroUp(total((x) => (x.employment?.wageTax ?? 0) + sum((x.employment?.border ?? []).map((b) => borderWages(b).credit)))) + euroUp(total((x) => x.capital?.withheldTax)) + (prepaid.incomeTax ?? 0),
    soli: total((x) => x.withheldAtSource?.soli) + total((x) => x.employment?.soli) + total((x) => x.capital?.withheldSoli) + (prepaid.soli ?? 0),
    churchTax: total((x) => x.employment?.churchTax) + total((x) => x.capital?.withheldChurchTax) + (prepaid.churchTax ?? 0),
  }
  const balance = { incomeTax: incomeTax - withheld.incomeTax, soli: soliTax - withheld.soli, churchTax: church - withheld.churchTax, total: 0 }
  const claims21 = persons.flatMap((person, i) => (person.mobility ? [{ wages: incomes[i]!.farDistance, costs: incomes[i]!.jobCosts, business: person.mobility.business }] : []))
  const { premium } = mobilityPremium(claims21, p.employeeLumpSum, taxableIncome, factor * basicAllowance)
  if (claims21.length && !premium) warnings.push('Eine Mobilitätsprämie ergibt sich nicht: Das Einkommen liegt über dem Grundfreibetrag, der Weg zur Arbeit bringt mit den übrigen Kosten nicht mehr als den Pauschbetrag, oder es wären weniger als 10 € (§§ 101, 105 EStG).')
  balance.incomeTax -= premium
  balance.total = balance.incomeTax + balance.soli + balance.churchTax
  const paid = withheld.incomeTax + withheld.soli + withheld.churchTax
  if (paid - refund) add('Steuerabzug und Vorauszahlungen', '§ 36 Abs. 2, 3 EStG', refund - paid)
  if (refund) add('Tarifermäßigung über der tariflichen Steuer', '§ 36 Abs. 2 Nr. 4 EStG', -refund)
  if (premium) add('Mobilitätsprämie', '§§ 101, 105 EStG', -premium)
  add(balance.total >= 0 ? 'Nachzahlung' : 'Erstattung', '§ 36 Abs. 4 EStG', balance.total)

  const base = positive(taxableIncome)
  return {
    year,
    law,
    joint,
    sumOfIncome,
    totalIncome,
    income,
    taxableIncome,
    tariffTax: tariff,
    capitalTax: flatTax,
    credits: { foreign: used.foreign + used.capital, tradeTax: used.tradeTax, party: used.party, household: used.household, energy: used.energy },
    childAllowanceFor,
    childBenefitAdded,
    incomeTax,
    soli: soliTax,
    churchTax: church,
    churchTaxCapped: capped,
    capitalMode: mode,
    withheld,
    retained,
    foreignLosses,
    farm,
    mobilityPremium: premium,
    balance,
    averageRate: base ? tariff / base : 0,
    marginalRate: (taxOn(taxableIncome + 100_000) - tariff) / 100_000,
    warnings,
    steps,
    burden: incomeTax + soliTax + church,
  }
}

/** Income tax assessment for one person or two jointly assessed persons with all seven types of income. */
export function computeEst(input: EstInput): EstResult {
  const hasCapital = input.persons.some((person) => person.capital?.other || person.capital?.shares || person.capital?.funds)
  const wanted = input.capitalMode ?? 'auto'
  const { burden: flatBurden, ...flat } = assess(input, wanted === 'tariff' ? 'tariff' : 'flat')
  if (wanted !== 'auto' || !hasCapital) return flat
  const { burden: tariffBurden, ...regular } = assess(input, 'tariff')
  const best = tariffBurden < flatBurden ? regular : flat
  best.steps.push({ step: best.steps.length + 1, label: 'Günstigerprüfung Kapitalerträge: Vorteil des tariflichen Ansatzes', law: '§ 32d Abs. 6 EStG', amount: positive(flatBurden - tariffBurden) })
  return best
}
