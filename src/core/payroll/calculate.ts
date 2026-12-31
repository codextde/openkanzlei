import { diffDays, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import { hypoTax, keepsHypoTax } from './hypoTax.ts'
import { checkMinimumWage } from './minimumWage.ts'
import { abroadHow, allExempt, type ForeignCover, insuredPay, noExempt, splitPay, taxableRest } from './abroad.ts'
import type { AbroadMonth } from './abroadDays.ts'
import { type Claim, exemptBonus, shareClaims } from './attach.ts'
import { careFeatures } from './childCount.ts'
import { casualProblem, type CasualShare, sumTaxes } from './casual.ts'
import { CAP } from './commuter.ts'
import { PAID_ABROAD } from './inbound.ts'
import type { OtherJobs } from './jobs.ts'
import type { Compensation } from './infection.ts'
import { farmFamily, farmMember, farmPremium } from './farm.ts'
import { keyProblem, twoOffices } from './keys.ts'
import type { MonthDays } from './month.ts'
import type { PensionPart } from './pensionKinds.ts'
import { pensionContributions, pensionDuty, pensionForTax, pensionPay, pensionSupplement, pensionTax } from './pension.ts'
import { type Deductions, netMonth } from './netPay.ts'
import { type InsurerRates, yearParams, successorOf } from './params.ts'
import { type RetirementMonth, retirementMonth } from './partialRetirement.ts'
import { type ClaimKind } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import type { ReplacementPay } from './replacement.ts'
import { isShortTerm, type LastYear, type MonthPart, marchHints, noSv, restsAll, type Security, sharePay, socialSecurity, withBenefits } from './security.ts'
import { KEPT_UNTIL, seaGroup, seaPay, type SeaMonth } from './sea.ts'
import { creditOf, creditWarnings, hasCredit, type CreditMonth } from './timeCredit.ts'
import { isConversion, inGross, type PayLine, type PensionPay, type RetirementPay, type Slip, slipTax, sumLines, type SvLineYear, voluntaryLine, type YearState } from './slip.ts'
import { svParams, type SvYear } from './sv.ts'
import { cut, flatTax, type InsuranceForTax, wageTax, yearlyTax } from './tax.ts'
import { forWork, standardWageType } from './wagetypes.ts'

export interface Loan {
  id: number
  text: string
  /** Monthly instalment and what is still owed. */
  rate: Cents
  open: Cents
}

export interface CalcInput {
  month: string
  employee: EmployeeRecord
  days: MonthDays
  lines: PayLine[]
  /** Lost pay of short-time work, 80 percent. */
  fictive: Cents
  /** What the lost pay is added to below the ceilings, when it is not the pay of the month. */
  beside?: Cents
  /** Days off under the Infektionsschutzgesetz: the employer bears the contributions for the state. */
  compensation?: Compensation | null
  /** State of the workplace. */
  state: string
  insurer: InsurerRates | null
  /** Contribution rate for U1; null when the employer is too large or the job too short. */
  u1: number | null
  insolvency: boolean
  /** Day in this month on which an insolvency opened: only the regular pay for the days before bears the levy (§ 358 SGB III). */
  openedOn?: IsoDate | null
  /** A fund of the trade that takes U1 and U2 instead of the insurers; its rates are already in `u1` and `insurer`. */
  levyFund?: { name: string; member: string; iban: string; u1: number; u2: number } | null
  /** Insured jobs with other employers in this month. */
  jobs?: OtherJobs | null
  /** Share of a job of less than a week in the ceilings of the month; set by socialSecurity(). */
  casual?: CasualShare
  /** Set by calculate() when the month has pay with tax features beside flat-taxed pay: one-time pay goes with the first. */
  taxedOnce?: boolean
  /** Free pay of a short-term job; the levies count it, as the pension insurance would (§ 7 Abs. 2 AAG, § 358 Abs. 2 SGB III). */
  shortTerm?: Cents
  /** One-time pay after the end of the job: what the last period of the year had. */
  lastPeriod?: { entgelt: Cents; tage: number } | null
  /** The month falls into periods with different insurers or groups, or with a gap in the insurance. */
  parts?: MonthPart[] | null
  /** Ordinary contributions also in the Übergangsbereich, as certificates want them. */
  ordinary?: boolean
  year: YearState
  /** The previous year with this employer, for the Märzklausel; null without employment then. */
  lastYear: LastYear | null
  /** Regular taxable pay and contributable pay of a normal month, with a twelfth of the yearly one-time pay for the latter. */
  usualTaxable: Cents
  usualPay: Cents
  /** Months of the year after this one in which the job goes on. */
  monthsLeft: number
  /** What goes on from the employer while a fund pays (§ 23c SGB IV). */
  replacement?: ReplacementPay | null
  /** SV days without those of the benefit; set by calculate() when the payments beside it are charged. */
  paidDays?: number
  claims: Claim[]
  loans: Loan[]
  /** Pay for an earlier year, taxed now: its contributions are in the corrected month. */
  lateTaxable: Cents
  /** December: tax kept back since January, when the employer settles the year (§ 42b EStG). */
  settle: { wage: Cents; soli: Cents; church: Cents } | null
  /** Hours the basic pay does not cover: short-time work, and leave a building fund pays. */
  offHours?: number
  /** Minimum wage of the trade, above the general one. */
  tradeMinimum?: { cents: Cents; text: string } | null
  /** Earlier months of partial retirement, for a credit that is paid out. */
  retirementBefore?: { month: string; pay: RetirementPay }[]
  /** Earlier months of a Wertguthaben. */
  creditBefore?: CreditMonth[]
  /** Earlier months at sea with the same employer. */
  seaBefore?: SeaMonth[]
  /** Work abroad: what splits the pay for the wage tax, and days insured abroad. */
  abroad?: AbroadMonth | null
  foreign?: ForeignCover | null
  /** People living or employed abroad: all pay is exempt here, or the tax stops at 4.5 percent. */
  special?: { tax: 'exempt'; reason: 'commuter' | 'inbound'; country: string } | { tax: 'cap' } | null
  /** Set by calculate() itself. */
  retirement?: RetirementMonth
  /** What has to be settled before the month can be approved. */
  problems?: string[]
  warnings: string[]
  /** Partial retirement: extra pension base on the days with Krankengeld. */
  sickPension?: Cents
  /** First month of a pension contract, or of a year: is the employer's part on top of converted pay high enough? */
  checkSubsidy?: boolean
}

const flatRates: Record<string, number> = { pauschal15: 15, pauschal20: 20, pauschal25: 25, pauschal30: 30 }
const claimTypes: Record<ClaimKind, string> = { normal: '8130', insolvency: '8130', assignment: '8131', support: '8132' }

interface Statutory extends Security {
  gross: Cents
  taxable: Slip['taxable']
  tax: Slip['tax']
  net: Cents
  sea: ReturnType<typeof seaPay>
  split?: ReturnType<typeof splitPay> | null
  /** Tax days, null for a whole month. */
  taxDays: number | null
}

function insuranceForTax(i: CalcInput, childless: boolean, children: number, subsidy: Cents): InsuranceForTax {
  const e = i.employee
  const [, rv, alv] = e.contributionGroup
  const cover = e.kind === 'companyPension' ? (e.pension?.cover ?? 'compulsory') : null
  // BMF 14.08.2025: no part for pension and unemployment insurance (Rn. 11, 22), a typical one for voluntary members (Rn. 14), otherwise the premiums (Rn. 20).
  const official = e.kind === 'official' ? (e.official?.health === 'voluntary' ? 'statutory' : e.privateHealth + e.privateCare > 0 ? 'private' : 'none') : null
  if (i.foreign && !i.foreign.insured) return { pension: i.foreign.pension, unemployment: false, health: 'none', supplement: 0, childless, discounts: 0, premium: 0, subsidy: 0 }
  return {
    // Employees after the Regelaltersgrenze pay no pension and unemployment contributions of their own (groups 3 and 2).
    pension: rv === '1' || e.pensionFund > 0,
    unemployment: alv === '1',
    health: official ?? (e.privateHealth > 0 || cover === 'private' ? 'private' : e.personGroup === '109' || e.personGroup === '110' || twoOffices(e) || farmFamily(e.contributionGroup) ? 'none' : 'statutory'),
    supplement: cover === 'compulsory' ? pensionSupplement(e.insurer, i.month) : i.insurer?.supplement ?? yearParams(Number(i.month.slice(0, 4))).sv.kv.zusatzbeitragDurchschnitt,
    childless, discounts: Math.max(0, Math.min(4, children - 1)) as 0 | 1 | 2 | 3 | 4,
    premium: e.privateHealth + e.privateCare, subsidy,
  }
}

/** Contributions the payer of a company pension keeps back for the insurer. */
function pensionSecurity(i: CalcInput, parts: PensionPay[]): Security {
  const e = i.employee
  const cover = e.pension?.cover ?? 'compulsory'
  const features = careFeatures(e, i.month, '1950-01-01')
  const pick = (part?: PensionPart) => ({ answer: part?.answer ?? null, byLaw: (part?.origin ?? 'company') !== 'company' })
  const paid = parts.map((p) => ({ ref: p.ref, amount: p.amount + p.once, shares: p.shares, ...pick(e.pension?.list.find((x) => x.ref === p.ref)) }))
  const r = pensionContributions({ month: i.month, parts: paid, cover, insurer: e.insurer, childless: features.kinderlos, children: features.kinder, days: i.days.svDays })
  const employee = r.lines.reduce((n, l) => n + l.arbeitnehmer, 0)
  const own = cover === 'private' ? 'Privat versichert: keine Beiträge auf die Betriebsrente' : paid.every((p) => pensionDuty(cover, p.answer) === 'none') ? 'Die Krankenkasse holt die Beiträge selbst: Es wird nichts einbehalten (§ 256 Abs. 1 SGB V)' : null
  return {
    sv: { ...noSv(e.insurer && successorOf(e.insurer, `${i.month}-01`)), regular: paid.reduce((n, p) => n + p.amount, 0), counted: { ...r.counted, rvAlv: 0 }, childless: features.kinderlos, children: features.kinder, lines: r.lines, employee },
    subsidy: { kv: 0, pv: 0, fund: 0 }, how: own ? { sv: [own] } : r.how,
  }
}

/** Commuters from Switzerland: at most 4.5 percent of the taxable pay, and the relief goes to the solidarity surcharge first (§ 5 SolzG). */
function limited(cap: boolean, base: Cents, t: ReturnType<typeof wageTax>): ReturnType<typeof wageTax> {
  const most = cut(base, CAP)
  const full = [t.regular, t.once].reduce((n, x) => n + x.wage + x.soli + x.church, 0)
  if (!cap || full <= most) return t
  let left = most
  const take = (n: Cents) => {
    const part = Math.min(n, left)
    left -= part
    return part
  }
  const wages = [take(t.regular.wage), take(t.once.wage)]
  const solis = [take(t.regular.soli), take(t.once.soli)]
  return {
    ...t, regular: { wage: wages[0]!, soli: solis[0]!, church: 0 }, once: { wage: wages[1]!, soli: solis[1]!, church: 0 }, churches: [], howChurch: [],
    how: [...t.how, `Grenzgänger aus der Schweiz: höchstens ${String(CAP).replace('.', ',')} % von ${formatEuro(base)} = ${formatEuro(most)} statt ${formatEuro(full)} (Art. 15a DBA Schweiz)`],
  }
}

/** From the pay lines to the net pay. */
function statutory(i: CalcInput, lines: PayLine[]): Statutory {
  // A Minijob for part of the month: the rest is taxed by the tax features.
  const flatPart = i.parts?.map((p) => p.employee.taxMode !== 'elstam')
  const mixed = Boolean(flatPart?.includes(true) && flatPart.includes(false))
  const { employee: e, insurer } = mixed ? i.parts!.findLast((p) => p.employee.taxMode === 'elstam')! : i
  // Days with flat-taxed pay are neither days without pay nor days with the deduction of wage tax (R 39b.5 Abs. 2 Satz 3 and 4 LStR).
  const taxDays = mixed ? i.parts!.reduce((n, p, k) => (flatPart![k] ? n : n + diffDays(p.span.from, p.span.to) + 1), 0) : i.days.taxDays
  const year = Number(i.month.slice(0, 4))
  const counts = (l: PayLine) => l.kind === 'earning' || l.kind === 'benefit'
  const gross = sumLines(lines, inGross)
  const converted = (test: (l: PayLine) => boolean) => sumLines(lines, (l) => isConversion(l) && test(l))
  const employerPart = (test: (l: PayLine) => boolean) => sumLines(lines, (l) => l.kind === 'employer' && ['5130', '5140', '5142'].includes(l.nr) && test(l))

  let regular = sumLines(lines, (l) => counts(l) && l.tax === 'laufend') - converted((l) => l.tax !== 'laufend' && !l.fromOnce) + employerPart((l) => l.tax === 'laufend')
  let once = sumLines(lines, (l) => counts(l) && l.tax === 'sonstig') - converted((l) => l.tax !== 'laufend' && l.fromOnce === true) + Math.max(0, i.lateTaxable)
  regular += Math.min(0, i.lateTaxable)
  if (regular < 0) [regular, once] = [0, Math.max(0, once + regular)]
  let svRegular = sumLines(lines, (l) => counts(l) && (l.sv === 'laufend' || l.sv === 'pauschal')) - converted((l) => l.sv === 'frei' && !l.fromOnce) + employerPart((l) => l.sv === 'laufend')
  let svOnce = sumLines(lines, (l) => counts(l) && l.sv === 'einmal') - converted((l) => l.sv === 'frei' && l.fromOnce === true)
  if (i.replacement) svRegular += i.replacement.charged - i.replacement.inKind
  if (svRegular < 0) [svRegular, svOnce] = [0, Math.max(0, svOnce + svRegular)]
  if (i.foreign) svRegular = insuredPay(i.foreign, lines, svRegular)
  // A time account paid out after the end or while the job rests, and pay for time off beyond three months, count like one-time pay (circular of 31.03.2009, § 22 Abs. 1 SGB IV).
  let hours = restsAll(i) ? Math.min(svRegular, sumLines(lines, (l) => l.nr === '1120' && l.sv === 'laufend')) : 0
  hours += round((svRegular - hours) * i.days.beyond)
  svRegular -= hours
  svOnce += hours
  const sea = seaPay(e, { month: i.month, days: i.days, lines, before: i.seaBefore ?? [] })
  if (sea) [svRegular, svOnce] = [sea.sea.base, 0]

  const pensions = e.kind === 'companyPension' ? pensionPay(e, i.month, lines) : null
  const { sv, subsidy, selfPaid = 0, how, room, march, fund }: Security = pensions ? pensionSecurity(i, pensions) : socialSecurity({ ...i, ...(i.parts ? { lines, taxedOnce: mixed } : {}), ...(sea ? { usualPay: sea.sea.average } : {}), shortTerm: sumLines(lines, isShortTerm) }, svRegular, svOnce, hours)
  if (sea) how.sv = [...sea.how, ...(how.sv ?? [])]
  const flat: Slip['tax']['flat'] = []
  const addFlat = (nr: string, rate: number, base: Cents) => {
    if (base > 0) flat.push({ nr, rate, base, ...flatTax(base, rate, i.state), passedOn: false })
  }
  if (mixed) {
    const pay = sharePay(i.parts!, regular, lines.filter((l) => l.tax === 'laufend'))
    i.parts!.forEach(({ employee: { taxMode } }, n) => {
      if (!flatPart![n]) return
      if (taxMode !== 'flat2') addFlat(taxMode === 'flat20' ? '1052' : '1060', taxMode === 'flat20' ? 20 : 25, pay[n]!)
      regular -= pay[n]!
    })
  }
  const exempt = i.special?.tax === 'exempt' ? i.special : null
  const cap = i.special?.tax === 'cap'
  for (const l of lines) if (flatRates[l.tax] && !exempt) addFlat(l.nr, flatRates[l.tax]!, l.amount)

  let free = 0
  const flatMode = e.taxMode !== 'elstam' && !exempt
  const split = exempt ? { regular: 0, once: 0, days: 0, pay: allExempt(exempt.reason, exempt.country, { regular, once }) } : i.abroad && !flatMode ? splitPay(i.abroad, lines, { regular, once, late: i.lateTaxable, calendar: taxDays ?? 30 }) : null
  if (split) ({ regular, once } = split)
  if (flatMode) {
    if (e.taxMode !== 'flat2') addFlat(e.taxMode === 'flat20' ? '1052' : '1060', e.taxMode === 'flat20' ? 20 : 25, regular + once)
    how.wage = [e.taxMode === 'flat2' ? 'Einheitliche Pauschsteuer von 2 % an die Minijob-Zentrale (§ 40a Abs. 2 EStG)' : `Pauschal mit ${e.taxMode === 'flat20' ? 20 : 25} % versteuert (§ 40a EStG), der Arbeitgeber trägt die Steuer`]
    regular = once = 0
  } else if (e.activePension) {
    const limit = (yearParams(year).aktivrente as { steuerfreiMonat?: number }).steuerfreiMonat ?? 0
    free = Math.min(limit, regular + once)
    const fromRegular = Math.min(free, regular)
    regular -= fromRegular
    once -= free - fromRegular
    if (free) how.free = [`Aktivrente (§ 3 Nr. 21 EStG): ${formatEuro(free)} im Monat steuerfrei, höchstens ${formatEuro(limit)}`]
  }
  const zero = () => ({ wage: 0, soli: 0, church: 0 })
  const pension = pensions ? pensionForTax(pensions, { regular, once, before: i.year.pension ?? { amount: 0, months: 0 }, monthsLeft: i.monthsLeft, usual: i.usualTaxable }) : undefined
  // The flow chart takes the subsidy as an amount of a month, also for a part of one (PKPVAGZ); the aid for civil servants is one.
  const monthly = e.kind === 'official' ? 1 : 30 / (taxDays || 30)
  const insurance = insuranceForTax({ ...i, employee: e, insurer }, sv.childless, sv.children, round((subsidy.kv + subsidy.pv) * monthly))
  const asked = { year, days: split?.days ?? taxDays, regular, once, employee: e, state: i.state, yearly: i.year.taxRegular + i.year.taxOnce + regular + taxableRest(i.abroad, i.usualTaxable * i.monthsLeft), insurance, pension }
  // Every job of less than a week is an employment and a pay period of its own (§ 39b Abs. 2 EStG).
  const jobs = i.parts?.filter((p) => p.casual && p.employee.taxMode === 'elstam')
  const jobPay = jobs?.length ? sharePay(jobs, regular, lines.filter((l) => l.tax === 'laufend')) : []
  const tax = flatMode
    ? { regular: zero(), once: zero(), churches: [], how: how.wage!, howChurch: [] }
    : split?.days === 0
      ? { regular: zero(), once: zero(), churches: [], how: ['Kein steuerpflichtiger Lohn in diesem Monat'], howChurch: [] }
      : jobs?.length
        ? sumTaxes(jobs.map((p, n) => ({ span: p.span, tax: wageTax({ ...asked, days: diffDays(p.span.from, p.span.to) + 1, regular: jobPay[n]!, once: n === jobs.length - 1 ? once : 0 }) })))
        : limited(cap, regular + once, pensionTax(asked, pensions ?? [], i.month))
  if (cap) flat.splice(0, flat.length, ...flat.map((f) => (f.rate > CAP ? { ...f, rate: CAP, wage: cut(f.base, CAP), soli: 0, church: 0 } : f)))
  const settled = zero()
  if (i.settle && !flatMode) {
    const wages = i.year.taxRegular + i.year.taxOnce + regular + once
    const due = yearlyTax({ year, employee: e, state: i.state, insurance, yearlyWage: wages, pension: pension && { ...pension, yearly: pension.yearly + pension.once } })
    for (const k of ['wage', 'soli', 'church'] as const) settled[k] = Math.max(0, i.settle[k] + tax.regular[k] + tax.once[k] - due[k])
    how.settled = [`Jahresarbeitslohn ${formatEuro(wages)}: Jahreslohnsteuer ${formatEuro(due.wage)}`, `Einbehalten ${formatEuro(i.settle.wage + tax.regular.wage + tax.once.wage)}, zurück gehen ${formatEuro(settled.wage)} Lohnsteuer, ${formatEuro(settled.soli)} Solidaritätszuschlag und ${formatEuro(settled.church)} Kirchensteuer (§ 42b EStG)`]
  }
  if (sea && e.sea?.taxKept && !flatMode) {
    if (i.month > KEPT_UNTIL) sea.warnings.push('Den Einbehalt der Lohnsteuer durch den Reeder regelt das Gesetz nur für Löhne bis Mai 2027 (§ 52 Abs. 40a EStG). Das Programm führt die Lohnsteuer seitdem ganz ab.')
    else {
      // Classes V and VI count as class I (§ 41a Abs. 4 Satz 6 EStG).
      const base = (e.taxClass ?? 6) < 5 || split?.days === 0 ? tax : wageTax({ ...asked, employee: { ...e, taxClass: 1, factor: null } })
      sea.sea.taxKept = base.regular.wage + base.once.wage - settled.wage
    }
  }
  how.wage = split?.pay ? [...abroadHow(split.pay), ...tax.how] : tax.how
  if (sea?.sea.taxKept) how.wage = [...how.wage, `Davon behält der Reeder ${formatEuro(sea.sea.taxKept)} ein (§ 41a Abs. 4 EStG)`]
  if (tax.howChurch.length) how.church = tax.howChurch
  if (i.lateTaxable) how.wage.push(`Darin ${formatEuro(i.lateTaxable)} Nachzahlung für das Vorjahr, versteuert im Monat der Zahlung (R 39b.2 LStR)`)
  const taxes = { regular: tax.regular, once: tax.once, churches: tax.churches, flat, settled }
  return { sea, taxDays, gross, taxable: { regular, once, free }, tax: taxes, sv, subsidy, selfPaid, how, room, march, fund, split, net: gross - slipTax({ tax: taxes }) - ownContributions(sv) }
}

/** Contributions of voluntary members are paid for them after the net pay (§ 1 Abs. 2 Nr. 5 EBV). */
const ownContributions = (sv: Slip['sv']) => sv.employee - sv.lines.filter(voluntaryLine).reduce((n, z) => n + z.arbeitnehmer, 0)

const deductions = (s: Statutory): Deductions => ({ tax: slipTax(s), social: ownContributions(s.sv) })

/** Net pay for the insurers (§ 23c Abs. 1 SGB IV): less taxes, contributions and what the employee bears of a private, voluntary or professional scheme. */
export function certifiedNet(e: EmployeeRecord, s: Slip): Cents {
  const own = (e.privateHealth ? e.privateHealth + e.privateCare - s.subsidy.kv - s.subsidy.pv : 0) + (e.pensionFund ? e.pensionFund - s.subsidy.fund : 0)
  return s.net - (s.sv.employee - ownContributions(s.sv)) - sumLines(s.lines, isConversion) - own
}

const calc = (nr: string, amount: Cents, how: string[], extra: Partial<PayLine> = {}): PayLine => {
  const w = standardWageType(nr)
  return { nr, name: w.name, kind: w.kind, tax: 'frei', sv: 'frei', unit: 'amount', quantity: null, rate: null, percent: 100, amount, attach: w.pfaendbar, minWage: false, lstb: w.lstb, accounts: w.accounts, cost: null, text: null, how, ...extra }
}

/** Pay that counts for a garnishment, by the net method of the BAG (17.04.2013, 10 AZR 59/12). */
function attachableNet(i: CalcInput): Cents {
  let bonus = exemptBonus(i.month)
  const rest = i.lines.flatMap((l) => {
    if (l.kind !== 'earning' && l.kind !== 'benefit') return [l]
    if (l.nr === '2000') {
      const exempt = Math.min(bonus, l.amount)
      bonus -= exempt
      return [{ ...l, amount: l.amount - exempt }]
    }
    return l.attach === 'nein' ? [] : l.attach === 'halb' ? [{ ...l, amount: l.amount - Math.floor(l.amount / 2) }] : [l]
  })
  const s = statutory(i, rest)
  const e = i.employee
  const privateNet = s.subsidy.kv + s.subsidy.pv - (e.privateHealth + e.privateCare)
  const unpaidShare = s.sv.employee - ownContributions(s.sv)
  return Math.max(0, s.net - unpaidShare - sumLines(rest, isConversion) - sumLines(rest, (l) => l.nr === '5141') + sumLines(rest, (l) => l.kind === 'net' && !inGross(l) && l.attach === 'voll') + (e.privateHealth ? privateNet : 0))
}

/** 15 percent on top of converted pay, as far as the employer saves contributions by it (§ 1a Abs. 1a BetrAVG). */
function subsidyHint(i: CalcInput, s: Statutory): string[] {
  const isOwn = (l: PayLine) => /^510[01]$/.test(l.nr) && l.payee !== undefined && !l.payee.pooled
  const converted = sumLines(i.lines, isOwn)
  const paid = sumLines(i.lines, (l) => l.nr === '5130' && !l.outside63 && !l.payee?.pooled)
  const whole = percentOf(converted, 15)
  if (paid >= whole) return []
  const firm = (x: Statutory) => x.sv.employer + x.subsidy.kv + x.subsidy.pv + x.subsidy.fund
  const due = Math.min(whole, firm(statutory(i, i.lines.filter((l) => !isOwn(l)))) - firm(s))
  return paid >= due ? [] : [`Zur Entgeltumwandlung von ${formatEuro(converted)} zahlt die Firma ${formatEuro(paid)}, vorgeschrieben sind ${formatEuro(due)}: 15 %, höchstens die ersparten Beiträge (§ 1a Abs. 1a BetrAVG). Ein Tarifvertrag kann es anders regeln (§ 19 Abs. 1 BetrAVG).`]
}

/** Pay the month cannot take: work is paid where there is insurance, and keys nobody can work with. */
function problemsOf(i: CalcInput): string[] {
  const keys = keyProblem(i.employee)
  const casual = casualProblem(i.employee)
  const rests = !i.days.beyond && restsAll(i)
  const worked = i.lines.filter((l) => rests && l.amount > 0 && (forWork(l) || (i.days.calendar === 0 && l.kind === 'earning' && (l.sv === 'laufend' || l.sv === 'pauschal') && l.nr !== '1120')))
  return [
    ...(i.problems ?? []), ...(keys ? [keys.text] : []), ...(casual ? [casual] : []), ...(farmMember(i.employee, i.insurer) && !farmPremium(i.employee, Number(i.month.slice(0, 4)), { kinderlos: false, kinder: 0 }, false, 30) ? ['Der Monatsbeitrag zur freiwilligen landwirtschaftlichen Krankenversicherung fehlt. Bitte unter „Sozialversicherung“ eintragen, was die Kasse mitgeteilt hat.'] : []),
    ...worked.map((l) => `„${l.name}“ von ${formatEuro(l.amount)} ist laufender Lohn, aber ${i.days.calendar ? 'im ganzen Monat besteht keine Versicherung' : 'das Arbeitsverhältnis ist schon zu Ende'}. Bitte in dem Monat erfassen, in dem dafür gearbeitet wurde. Ein ausgezahltes Zeitkonto gehört auf Lohnart 1120.`),
  ]
}

/** One employee, one month: from the pay lines to the payout, with everything the employer owes. */
export function calculate(given: CalcInput): Slip {
  // Days with a benefit count when contributions are due for them (§ 23c SGB IV).
  const covered = given.days.svDays + given.days.benefits.length
  const input = !given.replacement?.charged ? given : given.parts ? { ...given, parts: withBenefits(given.parts, given.days.whole ? given.days.calendar : 0) } : { ...given, paidDays: given.days.svDays, days: { ...given.days, svDays: given.days.whole && covered >= given.days.calendar ? 30 : covered } }
  const retirement = retirementMonth(input, (x) => statutory(x, x.lines).net)
  const saves = !retirement && hasCredit(input)
  const i = retirement?.input ?? (saves && input.lines.some((l) => l.nr === '6062') ? { ...input, u1: null } : null) ?? netMonth(input, (x) => deductions(statutory(x, x.lines))) ?? input
  const e = i.employee
  const s = statutory(i, i.lines)
  const warnings = [...i.warnings, ...(saves ? creditWarnings(i) : []), ...(i.checkSubsidy ? subsidyHint(i, s) : [])]
  if (s.march && i.lastYear) warnings.push(...marchHints(i.lastYear, s.sv.marchRule, s.march, Number(i.month.slice(0, 4))))
  const extra: PayLine[] = []
  if (s.split?.pay && keepsHypoTax(e, i.month)) {
    const hypo = hypoTax(statutory({ ...i, abroad: null }, i.lines).tax, s.tax, s.split.pay)
    s.split.pay = hypo.exempt
    if (hypo.amount) extra.push(calc('8017', hypo.amount, ['Steuer auf den ganzen Lohn wie in Deutschland, weniger die hier einbehaltene Steuer', 'Kein Arbeitslohn: mindert den steuerfreien Teil (BMF 12.12.2023, Rn. 321)']))
  }
  if (s.sea) {
    warnings.push(...s.sea.warnings)
    const { fund, own, firm } = s.sea.sea
    const payee = { name: 'Seemannskasse, Knappschaft-Bahn-See', iban: null, bic: null, reference: null, pooled: true as const }
    for (const [nr, amount] of [['8016', own], ['5170', firm]] as const) if (amount) extra.push(calc(nr, amount, [`Aus ${formatEuro(fund)} (§ 137b SGB VI)`], { payee }))
  }
  if (s.fund?.length && i.levyFund) {
    const { name, iban, member } = i.levyFund
    extra.push(calc('5180', s.fund.reduce((n, z) => n + z.gesamt, 0), s.fund.map((z) => `${z.branch.toUpperCase()}: ${formatEuro(z.gesamt)} aus ${formatEuro(z.basis)}`), { payee: { name, iban: iban || null, bic: null, reference: member || null, pooled: true } }))
  }
  if (s.sv.lines.some(voluntaryLine)) {
    const part = (pick: (z: SvLineYear) => Cents) => s.sv.lines.filter(voluntaryLine).reduce((n, z) => n + pick(z), 0)
    extra.push(calc('9020', part((z) => z.arbeitgeber), ['Was der Arbeitgeber für ein Pflichtmitglied trüge, höchstens die Hälfte des Beitrags, steuerfrei (§ 257 Abs. 1 SGB V)']), calc('8020', part((z) => z.gesamt), ['Ganzer Beitrag, der Arbeitgeber zahlt ihn an die Krankenkasse']))
  }
  if (e.kind === 'official' && s.subsidy.kv) extra.push(calc('9035', s.subsidy.kv, ['Zuschuss des Dienstherrn statt der individuellen Beihilfe, steuerfrei (§ 3 Nr. 62 EStG)'], { lstb: e.official?.health === 'voluntary' ? '24a' : '24b' }))
  else if (s.selfPaid) extra.push(calc('9020', s.selfPaid, ['Was der Arbeitgeber für ein Pflichtmitglied trüge, steuerfrei (§ 257 Abs. 1 SGB V). Den Beitrag überweist der Mitarbeiter selbst.'], extra.some((l) => l.nr === '8020') ? { selfPays: true } : {}))
  const premium = e.kind === 'official' ? 0 : s.subsidy.kv - (s.selfPaid ?? 0)
  if (premium) extra.push(calc('9010', premium, ['Hälfte der Prämie, höchstens der halbe Höchstbeitrag der gesetzlichen Kassen (§ 257 Abs. 2a SGB V)']))
  if (s.subsidy.pv) extra.push(calc('9011', s.subsidy.pv, ['Hälfte der Prämie, höchstens der halbe Beitrag zur sozialen Pflegeversicherung (§ 61 Abs. 2 SGB XI)']))
  if (s.subsidy.fund) {
    const assumed = (s.sv.parts ?? [s.sv]).reduce((n, p) => n + (p.scheme ? p.scheme.lost + p.scheme.extra : 0), 0)
    extra.push(calc('9030', s.subsidy.fund, ['Hälfte des Beitrags zum Versorgungswerk, höchstens wie in der Rentenversicherung (§ 172a SGB VI)', ...(assumed ? [`Dazu der ganze Beitrag auf ${formatEuro(assumed)} angenommenes Entgelt aus Kurzarbeit oder Altersteilzeit (§ 163 Abs. 5 und 6, § 168 Abs. 1 Nr. 1a und 6 SGB VI)`] : [])]))
  }
  if (i.lines.some((l) => l.nr === '6001') && e.construction?.staff === 'worker') {
    const lost = s.sv.lines.filter((z) => z.alone && !z.borne && /^(kv|kvZusatz|pv|rv)$/.test(z.branch)).reduce((n, z) => n + z.arbeitgeber, 0)
    if (lost) extra.push(calc('5230', -lost, ['Beiträge auf 80 % des ausgefallenen Lohns, die Agentur für Arbeit erstattet sie (§ 102 Abs. 4 SGB III)']))
  }
  const state = [...s.sv.lines, ...(s.fund ?? [])].reduce((n, z) => (z.borne ? n + z.gesamt : n), 0)
  if (state) extra.push(calc('5250', -state, [`Beiträge und Umlagen auf ${formatEuro(i.compensation!.gross)} ausgefallenen Lohn trägt das Land, die Behörde erstattet sie auf Antrag (§ 57 IfSG)`]))
  const benefits = sumLines(i.lines, (l) => l.kind === 'benefit')
  if (benefits) extra.push(calc('8140', benefits, [i.lines.some((l) => PAID_ABROAD.includes(l.nr)) ? 'Vom Arbeitgeber im Ausland gezahlt oder als Sachbezug gewährt: im Brutto enthalten, aber hier nicht ausgezahlt' : 'Sachbezüge sind im Brutto enthalten, werden aber nicht ausgezahlt']))
  const lines = [...i.lines, ...extra]
  const parts = e.kind === 'companyPension' ? pensionPay(e, i.month, i.lines) : null
  const cover = e.pension?.cover ?? 'compulsory'
  const fixed = s.net + sumLines(lines, (l) => l.kind === 'net' && !inGross(l)) - sumLines(lines, (l) => l.kind === 'deduction')
  let payout = fixed

  let attach: Cents | null = null
  if (i.claims.length) {
    attach = attachableNet(i)
    if (parts?.some((p) => p.shares)) warnings.push('Die Betriebsrente ist für mehrere Monate gezahlt. Der pfändbare Betrag ist aus der ganzen Zahlung gerechnet. Bitte prüfen: Die Pfändungsgrenzen gelten für jeden Monat (§ 850c ZPO).')
    for (const { claim, amount, how } of shareClaims(attach, Math.max(0, payout), i.claims, i.month, formatEuro)) {
      lines.push(calc(claimTypes[claim.kind], amount, how, { claimId: claim.id, text: claim.creditor, payee: { name: claim.creditor, iban: claim.iban, bic: claim.bic, reference: claim.reference } }))
      payout -= amount
    }
  }
  for (const loan of i.loans) {
    const amount = Math.min(loan.rate, loan.open, Math.max(0, payout))
    if (amount <= 0) continue
    lines.push(calc('8121', amount, [`Rate für „${loan.text}“, danach offen ${formatEuro(loan.open - amount)}`], { loanId: loan.id, text: loan.text }))
    payout -= amount
  }

  const problems = problemsOf(i)
  const flatTotal = s.tax.flat.reduce((n, f) => n + f.wage + f.soli + f.church, 0)
  const cash = sumLines(lines, (l) => l.kind === 'earning' || (l.kind === 'net' && !/^(153[01]|600[0126]|6040|81\d\d|90(1[01]|20|3[05]))$/.test(l.nr)) || l.kind === 'employer')
  const cost = cash + s.subsidy.kv + s.subsidy.pv + s.subsidy.fund + s.sv.employer + s.sv.levies + s.sv.flatTax + flatTotal - sumLines(lines, (l) => l.nr === '8017')
  if (payout < 0) warnings.push(`Der Auszahlungsbetrag ist negativ (${formatEuro(payout)}). Der Rest bleibt als Forderung an den Mitarbeiter stehen.`)
  checkMinimumWage(i, warnings)

  const { firstName, lastName, title, street, zip, city, country, birthDate, start, end, kind, svNumber, taxIdNumber, taxMode, taxClass, factor, childAllowance, church, spouseChurch, allowance, addition, insurer, contributionGroup, parent, otherJobs, iban, bic, accountHolder, payBy, costs, mainJob } = e
  const d = i.days
  return {
    month: i.month,
    person: { firstName, lastName, title, street, zip, city, country, birthDate, start, end, kind, svNumber, taxIdNumber, taxMode, taxClass, factor, childAllowance, church, spouseChurch, allowance, addition, insurer, personGroup: seaGroup(e), contributionGroup, parent, otherJobs, iban, bic, accountHolder, payBy, costs, mainJob, ...(e.addressExtra ? { addressExtra: e.addressExtra } : {}) },
    days: { from: d.from, to: d.to, tax: s.split?.days ?? s.taxDays ?? 30, sv: i.parts ? i.parts.reduce((n, p) => n + p.svDays, 0) : d.svDays, workdays: d.workdays, paidWorkdays: d.paidWorkdays, hours: d.hours, paidHours: d.paidHours, vacation: d.vacation, sick: d.sick.workdays, sickCalendar: d.sick.calendar, gapU: d.gapU, notes: d.notes, ...(d.strikeDays ? { strike: d.strikeDays } : {}) },
    lines: lines.sort((a, b) => a.nr.localeCompare(b.nr)), gross: s.gross, taxable: s.taxable, late: i.lateTaxable, tax: s.tax, sv: s.sv, net: s.net, subsidy: s.subsidy, payout, cost, attachable: attach, warnings, how: s.how,
    ...(s.split?.pay || i.foreign ? { abroad: { ...(s.split?.pay ?? noExempt), ...(e.inbound && i.foreign ? { reason: 'inbound' as const, countries: [e.inbound.country] } : {}), foreign: i.foreign ? 1 - i.foreign.insured / Math.max(1, i.foreign.total) : 0 } } : {}),
    ...(retirement && s.room ? { partialRetirement: { ...retirement.pay, room: s.room } } : {}),
    ...(i.replacement ? { replacement: i.replacement } : {}), ...(problems.length ? { problems } : {}),
    ...(s.sea ? { sea: s.sea.sea } : {}),
    ...(saves && s.room ? { timeCredit: { ...creditOf(i, s.room, svParams(Number(i.month.slice(0, 4)) as SvYear)), pay: s.sv.regular + s.sv.once.total } } : {}),
    ...(parts ? { pension: { parts, reported: Boolean(e.insurer) && parts.some((p) => pensionDuty(cover, e.pension?.list.find((x) => x.ref === p.ref)?.answer ?? null) !== 'none') } } : {}),
  }
}
