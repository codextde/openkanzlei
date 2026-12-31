import type { Cents } from '../money.ts'
import type { ChartName } from '../ledger/types.ts'
import type { FundMonth } from './construction.ts'
import type { ShortTimeFigures } from './shortTime.ts'
import type { RetirementPhase } from './partialRetirementKinds.ts'
import type { MonthShare } from './pensionRhythm.ts'
import type { ReplacementPay } from './replacement.ts'
import type { Church, EmployeeRecord } from './record.ts'
import { anteiligeBbg, type Branch, type ByBranch, byBranch, inBranch, type SvBranch, svParams, type SvYear } from './sv.ts'
import type { AttachKind, SvKind, TaxKind, Unit, WageKind, WageType } from './wagetypes.ts'

/** Where a kept-back amount goes. */
export interface Payee {
  name: string
  iban: string | null
  bic: string | null
  reference: string | null
  /** One payment for all people, as pension funds want it. */
  pooled?: boolean
  /** Which of the client's pension funds, the pay it is due from, and the part of it above the limit (§ 82 Abs. 2 VBLS). Payslips of earlier versions do not have it. */
  fund?: { key: string; pay: Cents; above: Cents }
}

/** What goes to one place in one sum. */
export const payeeKey = (p: Payee): string => [p.iban, p.reference, p.name].join('|')

/** Days of a month with their own kind of basic pay. */
export interface PayPeriod {
  from: string
  to: string
}

export interface PayLine {
  nr: string
  name: string
  kind: WageKind
  tax: TaxKind
  sv: SvKind
  unit: Unit
  quantity: number | null
  rate: Cents | null
  percent: number
  /** Deductions are positive numbers too; the kind says what they do. */
  amount: Cents
  attach: AttachKind
  minWage: boolean
  lstb: string | null
  accounts: Record<ChartName, string>
  cost: string | null
  text: string | null
  how: string[]
  payee?: Payee
  /** Value with VAT that the VAT is taken from; it can differ from the value for wage tax. */
  vatValue?: Cents
  /** Part of it at 7 percent: food. */
  vat7?: Cents
  /** Co-payment the employee transfers; until then it is owed. */
  owed?: Cents
  /** Pension contribution that does not count for the limits of § 3 Nr. 63 EStG. */
  outside63?: boolean
  /** Entgeltumwandlung out of one-time pay: it lowers that and not the regular pay. */
  fromOnce?: true
  /** File number of the company pension it belongs to. */
  pension?: string
  /** A pension paid for several months at once: what each of them had. */
  shares?: MonthShare[]
  /** Mark of the wage type for the accident insurance, when it differs from the law. */
  accident?: boolean
  /** Paid now and then: no Regelarbeitsentgelt of partial retirement (§ 6 Abs. 1 Satz 2 AltTZG). */
  irregular?: true
  /** Pay for the hours before partial retirement, of which this is half. */
  full?: Cents
  /** Figures behind short-time work, for the claim to the Agentur für Arbeit. */
  shortTime?: ShortTimeFigures
  /** Part of a Jahressonderzahlung that a pension fund does not count: months without levies. */
  unfunded?: Cents
  /** Pay that counts for the pension fund in place of the amount (Anlage 3 Satz 3 ATV). */
  funded?: Cents
  /** Basic pay for a part of the month, when the job turned into another one inside it. */
  period?: PayPeriod
  /** Subsidy of a member who pays the insurer himself, in a month in which the firm pays for other days. */
  selfPays?: true
  /** Garnishment or loan behind the line. */
  claimId?: number
  loanId?: number
}

export const line = (w: WageType, amount: Cents, how: string[] = [], extra: Partial<PayLine> = {}): PayLine => ({
  nr: w.nr, name: w.name, kind: w.kind, tax: w.tax, sv: w.sv, unit: w.unit, quantity: null, rate: null, percent: w.percent, amount, attach: w.pfaendbar, minWage: w.mindestlohn, lstb: w.lstb, accounts: w.accounts, cost: null, text: null, how, ...(w.accident === undefined ? {} : { accident: w.accident }), ...extra,
})

export interface FlatTaxLine {
  rate: number
  /** Wage types the base comes from. */
  nr: string
  base: Cents
  wage: Cents
  soli: Cents
  church: Cents
  /** The employee pays it. */
  passedOn: boolean
}

export interface SvLineYear {
  /** Year whose rates apply; the previous one after the Märzklausel. */
  year: number
  branch: SvBranch
  gruppe: string
  basis: Cents
  basisArbeitnehmer: Cents
  arbeitnehmer: Cents
  arbeitgeber: Cents
  gesamt: Cents
  /** The insurer of December, when another one collects the pay charged to the previous year (§ 28i Satz 1 SGB IV). */
  insurer?: string
  /** On a base nobody earned, which the employer alone pays for: lost pay of short-time work or a quarantine, the extra base of partial retirement, the least base in a workshop. */
  alone?: true
  /** Borne by the employer for the state, which refunds it (§ 57 IfSG). */
  borne?: true
  /** Reported on their own: contributions on a credit that is paid out (reason 55), and on the extra pension base beside Krankengeld (56). */
  credit?: true | 'sickPay'
  /** Place in `parts` of a month with several periods. */
  part?: number
}

/** A period of a month with its own insurer or group, or after a gap in the insurance: each has its own days, ceilings and report. */
export interface SvPart {
  from: string
  to: string
  /** Who collects the contributions. */
  insurer: string | null
  personGroup: string
  contributionGroup: string
  /** SV days: calendar days when the month has several periods. */
  days: number
  /** Days its ceilings stand for in the year, when they are not those of the period: jobs of less than a week. */
  ceilingDays?: ByBranch
  regular: Cents
  once: ByBranch & { total: Cents }
  counted: ByBranch
  midijob: boolean
  lowPay: boolean
  marchRule: boolean
  scheme?: SchemePay
}
/** What a professional pension scheme counts in a month with pay that is only assumed, as if its member were in the pension insurance (§ 163 Abs. 5 and 6, § 172a SGB VI). */
export interface SchemePay {
  /** Regular pay with the assumed part, not cut at the ceiling. */
  regular: Cents
  once: Cents
  /** Part of the one-time pay below the ceiling. */
  counted: Cents
  /** Whole contribution; the employer alone bears the share on the assumed part. */
  due: Cents
  /** Assumed: lost pay of short-time work, and the extra base of partial retirement. */
  lost: Cents
  extra: Cents
}

/** A month of partial retirement: the pay for the hours before, what is paid of it, and what happens to the credit. */
export interface RetirementPay {
  phase: RetirementPhase
  full: Cents
  half: Cents
  /** Regelarbeitsentgelt (§ 6 Abs. 1 AltTZG) and the extra base for pension contributions (§ 163 Abs. 5 SGB VI). */
  regular: Cents
  extraBase: Cents
  /** Top-up free of tax, and the part above the full net pay. */
  topUp: Cents
  taxed: Cents
  netFull: Cents
  netHalf: Cents
  /** Put into the credit (positive) or taken out of it. */
  credit: Cents
  /** Employer's share of the contributions on the credit, in percent (§ 7d Abs. 1 SGB IV). */
  share: number
  /** Credit paid out because the agreement ended early. */
  paidOut: Cents
  /** Room up to the ceilings: contributions the credit can still take when it ends early (SV-Luft). */
  room: { health: Cents; unemployment: Cents; pension: Cents }
}

/** A month with a Wertguthaben (§ 7b SGB IV): what goes into it and comes out of it. */
export interface TimeCreditPay {
  saved: Cents
  /** Pay for a leave, and what is paid out for other reasons. */
  used: Cents
  paidOut: Cents
  room: RetirementPay['room']
  /** Employer's share of the contributions on the credit, in percent. */
  share: number
  /** Pay due in the month, for the comparison with the pay of a leave. */
  pay?: Cents
}

/** A month at sea: the average pay the contributions follow, the real pay with board, and the Seemannskasse. */
export interface SeaPay {
  key: string
  average: Cents
  base: Cents
  pay: Cents
  days: number
  fund: Cents
  own: Cents
  firm: Cents
  /** Wage tax that stays with the company (§ 41a Abs. 4 EStG). */
  taxKept?: Cents
}

/** Pay of a month from one company pension, with the facts for the Versorgungsfreibetrag. */
export interface PensionPay {
  ref: string
  /** Year the allowance follows; null: taxed like wages, before the age limit. */
  year: number | null
  /** Bemessungsgrundlage: twelve times the first full month and the extra pay. */
  base: Cents
  firstMonth: Cents
  extras: Cents
  amount: Cents
  once: Cents
  /** Death benefits and lump sums. */
  single: Cents
  /** Months the regular pay is for, when it is not only this one. */
  shares?: MonthShare[]
}

/** Pay of a stay abroad that is free of German tax, and social security abroad. */
export interface AbroadPay {
  /** Doppelbesteuerungsabkommen: line 16a of the certificate. */
  treaty: { regular: Cents; once: Cents }
  /** Auslandstätigkeitserlass: line 16b. */
  decree: { regular: Cents; once: Cents }
  /** Working days the regular pay was split by. */
  days: { abroad: number; total: number; basis: 'month' | 'year' | 'final' }
  countries: string[]
  /** All pay is exempt, not the days abroad. */
  reason?: 'commuter' | 'inbound'
  /** Part of the paid working days without German social security: 1 for a whole month. */
  foreign: number
}

/** The complete calculation of one employee for one month. */
export interface Slip {
  month: string
  /** Place in a pay table: "A 10, Stufe 6". */
  grade?: string
  /** What the employee's record said, as far as the pay slip shows it. */
  person: Pick<EmployeeRecord, 'firstName' | 'lastName' | 'title' | 'street' | 'zip' | 'city' | 'country' | 'birthDate' | 'start' | 'end' | 'kind' | 'svNumber' | 'taxIdNumber' | 'taxMode' | 'taxClass' | 'factor' | 'childAllowance' | 'church' | 'spouseChurch' | 'allowance' | 'addition' | 'insurer' | 'personGroup' | 'contributionGroup' | 'parent' | 'otherJobs' | 'iban' | 'bic' | 'accountHolder' | 'payBy' | 'costs' | 'mainJob'> & { addressExtra?: string | null | undefined }
  days: { from: string; to: string; tax: number; sv: number; workdays: number; paidWorkdays: number; hours: number; paidHours: number; vacation: number; sick: number; sickCalendar: number; gapU: number; notes: string[]; /** Paid working days of a release for good, for the accident insurance. */ released?: number; /** Its share of the paid calendar days. */ releasedPart?: number; /** Days with nothing but the membership of the health insurance. */ strike?: number }
  lines: PayLine[]
  gross: Cents
  taxable: { regular: Cents; once: Cents; free: Cents }
  /** Pay for an earlier year that is taxed in this month; negative: pay of this month that was taxed later. */
  late?: Cents
  tax: { regular: { wage: Cents; soli: Cents; church: Cents }; once: { wage: Cents; soli: Cents; church: Cents }; churches: { church: Church; amount: Cents }[]; flat: FlatTaxLine[]; /** Paid back in December by the Lohnsteuer-Jahresausgleich (§ 42b EStG). */ settled: { wage: Cents; soli: Cents; church: Cents } }
  sv: {
    insurer: string | null
    regular: Cents
    once: ByBranch & { total: Cents }
    /** Pay up to the ceilings, for the ceiling of later one-time pay. */
    counted: ByBranch
    /** Contributable pay of the same month in other jobs. */
    elsewhere?: { kv: Cents; pv: Cents; rvAlv: Cents }
    midijob: boolean
    lowPay: boolean
    marchRule: boolean
    childless: boolean
    children: number
    lines: SvLineYear[]
    scheme?: SchemePay
    /** Only when the month has several periods; `svParts` reads both. */
    parts?: SvPart[]
    employee: Cents
    employer: Cents
    levies: Cents
    flatTax: Cents
  }
  /** Gross pay minus statutory deductions. */
  net: Cents
  /** Subsidies for private or voluntary health insurance and professional schemes. */
  subsidy: { kv: Cents; pv: Cents; fund: Cents }
  payout: Cents
  /** What the month costs the employer, benefits in kind left out. */
  cost: Cents
  /** Part of the pay that can be attached, when there are claims. */
  attachable: Cents | null
  warnings: string[]
  partialRetirement?: RetirementPay
  timeCredit?: TimeCreditPay
  sea?: SeaPay
  /** Recipients of a company pension; `reported`: the insurer gets a statement, also for a month without contributions. */
  pension?: { parts: PensionPay[]; reported: boolean }
  /** How the calculated amounts came about: "wage", "church", "kv", … */
  how: Record<string, string[]>
  /** What the month reports to a fund of the building trades. */
  construction?: FundMonth
  abroad?: AbroadPay
  /** Pay of the employer beside a benefit, and the part with contributions (§ 23c SGB IV). */
  replacement?: ReplacementPay
  /** What the program cannot settle: the month cannot be approved before. */
  problems?: string[]
}

/** Tax kept back, by kind: regular and one-time pay, less what the yearly settlement gives back. */
export const taxOf = ({ tax: t }: Pick<Slip, 'tax'>) => ({ wage: t.regular.wage + t.once.wage - t.settled.wage, soli: t.regular.soli + t.once.soli - t.settled.soli, church: t.regular.church + t.once.church - t.settled.church })
/** Taxed by the tax features, at least in part: the kind of job can change inside the month, and the record is that of its end. */
export const taxedByFeatures = (s: Pick<Slip, 'person' | 'taxable'>): boolean => s.person.taxMode === 'elstam' || s.taxable.regular + s.taxable.once !== 0
export const slipTax = (s: Pick<Slip, 'tax'>): Cents => {
  const t = taxOf(s)
  return t.wage + t.soli + t.church
}
/** Tax the employer declares but does not hand over: 30 percent of a contribution for low pay (§ 100 EStG), and the tax of a ship's crew (§ 41a Abs. 4 EStG). */
export const keptTax = (s: Pick<Slip, 'lines' | 'sea'>) => ({ support: Math.round(sumLines(s.lines, (l) => l.nr === '5131') * 0.3), ship: s.sea?.taxKept ?? 0 })
/** Contributions of voluntary members the firm pays: health, additional rate and care. */
export const voluntaryLine = (l: Pick<SvLineYear, 'gruppe'>): boolean => ['9000', 'ZBF', 'PVF'].includes(l.gruppe)
export const sumLines = (lines: PayLine[], test: (l: PayLine) => boolean): Cents => lines.reduce((n, l) => (test(l) ? n + l.amount : n), 0)
/** Kept back from the gross pay before tax: Entgeltumwandlung. */
export const isConversion = (l: Pick<PayLine, 'nr'>) => /^510[0-3]$/.test(l.nr)
/** Employer's additions to benefits of the social security funds belong to the gross pay (§ 1 Abs. 3 EBV). */
export const inGross = (l: PayLine) => l.kind === 'earning' || l.kind === 'benefit' || l.nr === '6020' || l.nr === '6050'

interface Insured {
  days: ByBranch
  pay: ByBranch
}
/** What earlier months of a year add up to. */
export interface YearState {
  svDays: number
  /** Pay up to the ceilings, insured or not. */
  counted: ByBranch
  /** The times insured in each branch: one-time pay has the ceilings of these only (§ 23a Abs. 3 SGB IV). */
  insured?: Insured
  taxRegular: Cents
  taxOnce: Cents
  /** Tax-free pension contributions, and the part free of social security. */
  pensionTaxFree: Cents
  pensionSvFree: Cents
  /** Days with a trip to work valued at 0.002 percent; 180 a year count. */
  carTrips?: number
  /** Contributable pay in other jobs. */
  elsewhere?: { kv: Cents; pv: Cents; rvAlv: Cents }
  /** Company pensions taxed as Versorgungsbezüge, without death benefits and lump sums, and the months with one. */
  pension?: { amount: Cents; months: number }
  /** Extra pension base of partial retirement: it uses up the ceiling as well. */
  extraPension?: Cents
  /** One-time pay in `counted` of the pension insurance. */
  once?: Cents
  /** What a voluntary member left open below the ceiling in months with a benefit: one-time pay fills it. */
  open?: { kv: Cents; pv: Cents }
  /** There was short-time work: from then on the subsidy of voluntary members follows the pay. */
  shortTime?: boolean
  /** Contributions to a Direktversicherung from before 2005 taxed at 20 percent, and pay converted for a Unterstützungskasse free of contributions. */
  oldInsurance?: Cents
  support?: Cents
  /** Contributions of the employer with a Förderbetrag (§ 100 EStG). */
  supported?: Cents
  /** Months with a levy to a pension fund: its tax-free part, and the contributions free by § 3 Nr. 63 EStG in them. */
  levy?: { months: number; free: Cents; funded: Cents }
}
export const emptyYear = (): YearState => ({ svDays: 0, counted: { kv: 0, pv: 0, rvAlv: 0 }, taxRegular: 0, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0 })
/** The days stand on both lines when a part of the value is taxed at 15 percent. */
const carTrips = (s: Slip) => Math.max(0, ...s.lines.map((l) => (l.nr === '3003' || l.nr === '3004' ? (l.quantity ?? 0) : 0)))
/** § 40b EStG as it was until 2004. */
const oldInsurance = (l: PayLine) => (l.nr === '5102' || l.nr === '5130') && l.tax === 'pauschal20'
const pensionLine = (l: PayLine) => ['5100', '5101', '5120', '5130'].includes(l.nr) && l.tax === 'frei' && !l.outside63
function pensionSum(y: { amount: Cents; months: number }, s: Slip) {
  const paid = s.pension?.parts.filter((p) => p.year !== null).reduce((n, p) => n + p.amount + p.once, 0) ?? 0
  return paid ? { amount: y.amount + paid, months: y.months + Math.max(1, ...s.pension!.parts.map((p) => p.shares?.length ?? 1)) } : y
}
function levySum(y: { months: number; free: Cents; funded: Cents }, s: Slip) {
  if (!s.lines.some((l) => l.nr === '5140')) return y
  return { months: y.months + 1, free: y.free + sumLines(s.lines, (l) => (l.nr === '5140' || l.nr === '5142') && l.tax === 'frei'), funded: y.funded + sumLines(s.lines, pensionLine) }
}
/** Branches with compulsory or voluntary insurance; the flat contributions of a Minijob (groups 6 and 5) are none. */
export function insuredIn(group: string): Record<Branch, boolean> {
  const [kv = '0', rv = '0', alv = '0', pv = '0'] = group
  return { kv: '1359'.includes(kv), pv: pv !== '0' && kv !== '4', rvAlv: rv === '1' || rv === '3', alv: alv !== '0' }
}
/** Figures typed for a year have one number of days: a branch without pay was not insured. */
const insuredOf = (y: YearState): Insured => y.insured ?? { days: byBranch((k) => (Object.values(y.counted).some(Boolean) && !inBranch(y.counted, k) ? 0 : y.svDays)), pay: y.counted }
/** Adds a period to the days and the pay that later one-time pay is compared with. Lost pay of short-time work uses up the ceilings as well. */
export function addPeriod(y: YearState, p: Pick<SvPart, 'contributionGroup' | 'days' | 'ceilingDays' | 'counted'>, lost: ByBranch | null = null, strike = 0): YearState {
  const [before, here] = [insuredOf(y), insuredIn(p.contributionGroup)]
  const pay = (k: Branch) => inBranch(p.counted, k) + (lost ? inBranch(lost, k) : 0)
  return {
    ...y, svDays: y.svDays + p.days, counted: byBranch((k) => inBranch(y.counted, k) + pay(k)),
    insured: { days: byBranch((k) => inBranch(before.days, k) + (here[k] ? (p.ceilingDays ? inBranch(p.ceilingDays, k) : p.days) + (k === 'kv' || k === 'pv' ? strike : 0) : 0)), pay: byBranch((k) => inBranch(before.pay, k) + (here[k] ? pay(k) : 0)) },
  }
}
/** Months stored before the mark: no share of the employee means such a base, but in the Übergangsbereich the first line of a branch is the pay itself. */
function marked(p: SvPart, lines: SvLineYear[]): SvLineYear[] {
  if (lines.some((l) => l.alone)) return lines
  const first = (l: SvLineYear) => p.midijob && p.regular + p.once.total > 0 && lines.find((x) => x.branch === l.branch && x.year === l.year) === l
  return lines.map((l) => (l.arbeitnehmer === 0 && l.basisArbeitnehmer === 0 && l.basis > 0 && !first(l) ? { ...l, alone: true } : l))
}
/** The periods of a month: one for each insurer, group and time of insurance. A normal month has one. */
export const svParts = (s: Pick<Slip, 'days' | 'person' | 'sv'>): (SvPart & { lines: SvLineYear[] })[] => {
  const { insurer, regular, once, counted, midijob, lowPay, marchRule, lines, parts, scheme } = s.sv
  const whole = { from: s.days.from, to: s.days.to, insurer, personGroup: s.person.personGroup, contributionGroup: s.person.contributionGroup, days: s.days.sv, regular, once, counted, midijob, lowPay, marchRule, ...(scheme ? { scheme } : {}) }
  return (parts ?? [whole]).map((p, n) => ({ ...p, lines: marked(p, parts ? lines.filter((l) => l.part === n) : lines) }))
}
/** Base of the contributions the employer alone bears for the lost pay of short-time work or a quarantine. */
export function lostPay(s: Pick<Slip, 'lines' | 'partialRetirement'>, { lines, scheme }: { lines: SvLineYear[]; scheme?: SchemePay }): ByBranch | null {
  if (!s.lines.some((l) => /^60(00|01|06|70)$/.test(l.nr)) && !lines.some((l) => l.borne)) return null
  const base = (branch: SvBranch) => lines.reduce((n, l) => (l.branch === branch && l.alone && !l.credit ? n + l.basis : n), 0)
  // Out of the pension insurance the lost pay counts for the scheme alone.
  if (scheme) return { kv: base('kv'), pv: base('pv'), rvAlv: scheme.lost, alv: base('alv') }
  return { kv: base('kv'), pv: base('pv'), rvAlv: Math.max(0, (base('rv') || base('alv')) - (s.partialRetirement?.extraBase ?? 0)) }
}
export const wasInsured = (y: YearState): boolean => Object.values(insuredOf(y).days).some((n) => n > 0)
/** What uses up the yearly ceilings: the times insured in a branch. Somebody not insured in it now has all times: subsidies and Insolvenzgeldumlage ask what it would be. */
export function ceilingTimes(y: YearState, group: string): Insured {
  const [insured, now] = [insuredOf(y), insuredIn(group)]
  return { days: byBranch((k) => (now[k] ? inBranch(insured.days, k) : y.svDays)), pay: byBranch((k) => inBranch(now[k] ? insured.pay : y.counted, k)) }
}
/** One-time pay of the new year that was charged to this one (§ 23a Abs. 4 SGB IV). */
export function chargedTo(y: YearState, once: ByBranch[], group: string): YearState {
  const sum = (k: Branch) => once.reduce((n, o) => n + inBranch(o, k), 0)
  const [insured, then] = [insuredOf(y), insuredIn(group)]
  return { ...y, counted: byBranch((k) => inBranch(y.counted, k) + sum(k)), insured: { ...insured, pay: byBranch((k) => inBranch(insured.pay, k) + (then[k] ? sum(k) : 0)) } }
}
/** Voluntary members pay from the ceiling, but not on days with a benefit (§ 23c SGB IV). */
function openRoom(s: Slip): { kv: Cents; pv: Cents } {
  const p = svParams(Number(s.month.slice(0, 4)) as SvYear)
  const left = (gruppe: string, ceiling: Cents) => Math.max(0, anteiligeBbg(ceiling, s.days.sv) - s.sv.lines.reduce((n, l) => (l.gruppe === gruppe && l.year === Number(s.month.slice(0, 4)) ? n + l.basis : n), 0))
  return s.replacement?.charged && s.person.contributionGroup[0] === '9' ? { kv: left('9000', p.bbgKvJahr), pv: left('PVF', p.bbgPvJahr) } : { kv: 0, pv: 0 }
}
export function yearState(slips: Slip[], carried: YearState = emptyYear()): YearState {
  return slips.reduce(
    (y, s) => ({
      ...svParts(s).reduce((state, p, n) => addPeriod(state, p, lostPay(s, p), n ? 0 : s.days.strike), y),
      taxRegular: y.taxRegular + s.taxable.regular,
      taxOnce: y.taxOnce + s.taxable.once,
      pensionTaxFree: y.pensionTaxFree + sumLines(s.lines, pensionLine),
      pensionSvFree: y.pensionSvFree + sumLines(s.lines, (l) => pensionLine(l) && l.sv === 'frei'),
      oldInsurance: (y.oldInsurance ?? 0) + sumLines(s.lines, oldInsurance),
      support: (y.support ?? 0) + sumLines(s.lines, (l) => l.nr === '5103' && l.sv === 'frei'),
      supported: (y.supported ?? 0) + sumLines(s.lines, (l) => l.nr === '5131'),
      carTrips: (y.carTrips ?? 0) + carTrips(s),
      elsewhere: { kv: (y.elsewhere?.kv ?? 0) + (s.sv.elsewhere?.kv ?? 0), pv: (y.elsewhere?.pv ?? 0) + (s.sv.elsewhere?.pv ?? 0), rvAlv: (y.elsewhere?.rvAlv ?? 0) + (s.sv.elsewhere?.rvAlv ?? 0) },
      pension: pensionSum(y.pension ?? { amount: 0, months: 0 }, s),
      once: (y.once ?? 0) + (s.sv.marchRule ? 0 : s.sv.once.rvAlv),
      open: { kv: (y.open?.kv ?? 0) + openRoom(s).kv, pv: (y.open?.pv ?? 0) + openRoom(s).pv },
      shortTime: y.shortTime || s.lines.some((l) => /^60(00|01|06|70)$/.test(l.nr)),
      extraPension: (y.extraPension ?? 0) + (s.partialRetirement?.extraBase ?? 0) + svParts(s).reduce((n, p) => n + (p.scheme?.extra ?? 0), 0),
      levy: levySum(y.levy ?? { months: 0, free: 0, funded: 0 }, s),
    }),
    carried,
  )
}
