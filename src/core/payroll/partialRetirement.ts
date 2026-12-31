import law from '../../data/lohn/versorgung-altersteilzeit.json' with { type: 'json' }
import { discountRate, presentValue } from '../closing/provisions.ts'
import { endOfMonth, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { CalcInput } from './calculate.ts'
import type { LineInput } from './lines.ts'
import type { MonthDays } from './month.ts'
import { type PartialRetirement, type RetirementPhase, retirementPhases } from './partialRetirementKinds.ts'
import { inProfessionalFund } from './professionalFunds.ts'
import type { EmployeeRecord } from './record.ts'
import { line, type PayLine, type RetirementPay, sumLines, type SvLineYear } from './slip.ts'
import { anteiligeBbg, svBeitraege, type SvInput, type SvParams, svParams, type SvYear } from './sv.ts'
import { standardWageType } from './wagetypes.ts'

const law80 = law.rentenbeitragMindest
const percentText = (n: number) => `${String(round(n, 3)).replace('.', ',')} %`

/** Where the month lies in the agreement; it runs in whole months. */
export function retirementPhase(e: Pick<EmployeeRecord, 'partialRetirement'>, month: string): RetirementPhase | null {
  const p = e.partialRetirement
  if (!p || p.start > endOfMonth(`${month}-01`) || p.end < `${month}-01`) return null
  return p.model === 'continuous' ? 'continuous' : p.leave && p.leave <= `${month}-01` ? 'leave' : 'work'
}

/** Half of the pay for the hours before. Pay by the hour becomes the same amount every month. */
export function retirementBase(i: LineInput, base: PayLine | null): PayLine | null {
  const phase = retirementPhase(i.employee, i.month)
  if (!phase) return base
  const p = i.employee.partialRetirement!
  const hourly = i.employee.payKind === 'hourly'
  const rate = i.segments.at(-1)!.salary
  const full = hourly ? round((p.hours * 13 * rate) / 3) : (base?.amount ?? 0)
  if (!full) return null
  const how = hourly ? [`${String(p.hours).replace('.', ',')} Wochenstunden × 13 ÷ 3 × ${formatEuro(rate)} = ${formatEuro(full)}`] : base!.how
  return line(i.wageType('1095') ?? standardWageType('1095'), round(full / 2), [...how, `${retirementPhases[phase]}: die Hälfte des bisherigen Entgelts`], { full })
}

/** Extra base for the pension insurance (§ 3 Abs. 1 Nr. 1b AltTZG, § 163 Abs. 5 SGB VI). An agreed higher share goes up to the ceiling. */
export function extraPensionBase(regular: Cents, ceiling: Cents, percent: number): Cents {
  const least = Math.min(percentOf(regular, law80), percentOf(ceiling, law.rentenbeitragGrenze) - regular)
  return Math.max(0, least, percent > law80 ? Math.min(percentOf(regular, percent), ceiling - regular) : 0)
}
/** Extra base for the days with Krankengeld or Krankentagegeld, where the agreement promises it. `regular`: the usual Regelarbeitsentgelt of a month. */
export function sickPensionBase(e: EmployeeRecord, month: string, days: Pick<MonthDays, 'states' | 'whole' | 'calendar'>, regular: Cents): Cents {
  const sick = days.states.sickPay?.calendar ?? 0
  const phase = retirementPhase(e, month)
  if (!sick || !phase || phase === 'leave' || !e.partialRetirement!.sickPension || !(e.contributionGroup[1] === '1' || inProfessionalFund(e))) return 0
  const share = days.whole && sick === days.calendar ? 30 : Math.min(30, sick)
  return round((extraPensionBase(regular, anteiligeBbg(svParams(Number(month.slice(0, 4)) as SvYear).bbgRvAlvJahr, 30), e.partialRetirement!.pension) * share) / 30)
}
/** R 3.28 Abs. 3 LStR: free of tax as far as pay and top-up do not exceed the net pay without partial retirement. */
export function topUpParts(topUp: Cents, netFull: Cents, netHalf: Cents): { free: Cents; taxed: Cents } {
  const free = Math.min(topUp, Math.max(0, netFull - netHalf))
  return { free, taxed: topUp - free }
}

const oneTime = (l: PayLine) => l.tax === 'sonstig' || l.sv === 'einmal' || l.nr === '6052'
/** Overtime and extra pay for nights and Sundays are no regular pay (circular 2.2.4). */
const extraWork = (l: PayLine) => /^1(1[012]|2[0-4])\d$/.test(l.nr)
const conversion = (l: PayLine) => /^510[03]$/.test(l.nr)

/** Employer's share of the contributions on a credit, in percent (§ 7d Abs. 1 SGB IV); subsidies to a voluntary or private insurance are none. */
export function employerRate(i: Pick<CalcInput, 'employee' | 'insurer' | 'state'>, params: SvParams): number {
  const [kv, ...rest] = i.employee.contributionGroup
  const half = (rate: number) => rate / 2
  const own = kv === '0' || kv === '9'
  return (own ? 0 : half(kv === '3' ? params.kvErmaessigt : params.kvAllgemein) + half(i.insurer?.supplement ?? params.kvZusatzDurchschnitt)) + (own || rest[2] === '0' ? 0 : half(params.pv - (i.state === 'SN' ? 1 : 0))) + (rest[0] === '0' ? 0 : half(params.rv)) + (rest[1] === '0' ? 0 : half(params.alv))
}

/** What calculate() needs to know about the month. */
export interface RetirementMonth {
  phase: RetirementPhase
  extraBase: Cents
  /** The same for a professional pension scheme. */
  schemeBase: Cents
  regular: Cents
  paidOut: Cents
  before: Dated[]
  carried: PartialRetirement['carried']
}
type Dated = { month: string; pay: RetirementPay }

/** Adds the top-up to the pay lines. `net` works out the net pay for given lines. */
export function retirementMonth(i: CalcInput, net: (i: CalcInput) => Cents): { input: CalcInput; pay: RetirementPay } | null {
  const e = i.employee
  const phase = retirementPhase(e, i.month)
  const base = i.lines.find((l) => l.full !== undefined)
  const paidOut = sumLines(i.lines, (l) => l.nr === '6052')
  // A credit may be paid out in a month after the last pay.
  if (!phase || (!base && !paidOut)) return null
  const [full, halfPay] = [base?.full ?? 0, base?.amount ?? 0]
  const p = e.partialRetirement!
  const params = svParams(Number(i.month.slice(0, 4)) as SvYear)
  const ceiling = anteiligeBbg(params.bbgRvAlvJahr, i.days.svDays)
  const counts = (l: PayLine) => (l.kind === 'earning' || l.kind === 'benefit' || /^51[34]0$/.test(l.nr)) && l.sv === 'laufend' && !extraWork(l) && !l.irregular
  const regular = Math.min(ceiling, Math.max(0, sumLines(i.lines, counts) - sumLines(i.lines, conversion)))
  const unhalved = p.all ? 0 : sumLines(i.lines, (l) => counts(l) && (l.kind !== 'earning' || l.nr === '5000'))
  const extra = extraPensionBase(regular, ceiling, p.pension)
  const extraBase = e.contributionGroup[1] === '1' ? extra : 0

  const lines = i.lines.filter((l) => !oneTime(l))
  const month = { ...i, claims: [], loans: [], lateTaxable: 0, settle: null }
  const netHalf = net({ ...month, lines })
  const more = full - halfPay
  const [kv, ...rest] = e.contributionGroup
  const netFull = net({
    ...month, lines: lines.map((l) => (l === base ? { ...l, amount: l.full! } : l)), usualPay: i.usualPay + more, usualTaxable: i.usualTaxable + more,
    employee: { ...e, partialRetirement: null, personGroup: '101', contributionGroup: [kv === '3' ? '1' : kv, ...rest].join('') },
  })
  const wanted = percentOf(regular - unhalved, p.topUp)
  const guaranteed = p.net ? Math.max(0, Math.ceil(round((netFull * p.net) / 100, 4)) - netHalf) : 0
  const { free, taxed } = topUpParts(Math.max(wanted, guaranteed), netFull, netHalf)

  const how = [
    guaranteed > wanted ? `Netto-Zusage: ${percentText(p.net!)} aus ${formatEuro(netFull)}, davon ab ${formatEuro(netHalf)} Netto aus dem halben Entgelt` : `${percentText(p.topUp)} aus dem Regelarbeitsentgelt von ${formatEuro(regular - unhalved)} (§ 3 Abs. 1 Nr. 1a AltTZG)`,
    `Steuerfrei bis zum Netto ohne Altersteilzeit von ${formatEuro(netFull)}, mit Progressionsvorbehalt (§ 3 Nr. 28, § 32b EStG, R 3.28 LStR)`,
  ]
  const share = employerRate(i, params)
  const credit = !base ? 0 : phase === 'work' ? more + p.moreCredit : phase === 'leave' ? -halfPay - p.moreCredit : 0
  return {
    input: {
      ...i, u1: phase === 'leave' ? null : i.u1,
      lines: [...i.lines, ...(free ? [line(standardWageType('6050'), free, how)] : []), ...(taxed ? [line(standardWageType('6051'), taxed, [`Entgelt und Aufstockung liegen ${formatEuro(taxed)} über dem Netto ohne Altersteilzeit von ${formatEuro(netFull)}: steuer- und beitragspflichtig (R 3.28 Abs. 3 LStR)`])] : [])],
      retirement: { phase, extraBase, schemeBase: inProfessionalFund(e) ? extra : 0, regular, paidOut, before: i.retirementBefore ?? [], carried: p.carried },
    },
    pay: { phase, full, half: halfPay, regular, extraBase, topUp: free, taxed, netFull, netHalf, credit, share: round(share, 4), paidOut, room: { health: 0, unemployment: 0, pension: 0 } },
  }
}

export interface CreditState {
  credit: Cents
  health: Cents
  unemployment: Cents
  pension: Cents
}
/** Credit and room for contributions (circular 3.8.2.1). The room of a calendar year never falls below zero. */
export function creditState(list: Dated[], carried: CreditState | null = null): CreditState {
  const start = carried ?? { credit: 0, health: 0, unemployment: 0, pension: 0 }
  const room = { health: start.health, unemployment: start.unemployment, pension: start.pension }
  for (const months of Map.groupBy(list, (x) => x.month.slice(0, 4)).values()) {
    for (const key of ['health', 'unemployment', 'pension'] as const) room[key] += Math.max(0, months.reduce((n, x) => n + x.pay.room[key], 0))
  }
  return { credit: Math.max(0, list.reduce((n, x) => n + x.pay.credit - x.pay.paidOut, start.credit)), ...room }
}

/** Room up to the ceilings in one month: health, care and unemployment only while working, pension in both phases. */
function roomOf(r: RetirementMonth, params: SvParams, days: number, counted: { kv: Cents; rvAlv: Cents }, oncePension: Cents): RetirementPay['room'] {
  if (r.phase === 'continuous') return { health: 0, unemployment: 0, pension: 0 }
  const works = r.phase === 'work'
  const ceiling = anteiligeBbg(params.bbgRvAlvJahr, days)
  return { health: works ? anteiligeBbg(params.bbgKvJahr, days) - counted.kv : 0, unemployment: works ? ceiling - counted.rvAlv : 0, pension: Math.min(2 * r.regular, ceiling) - r.regular - r.extraBase - oncePension }
}

export interface SecurityInput {
  params: SvParams
  common: Omit<SvInput, 'params' | 'svTage' | 'laufend' | 'einmal'>
  regular: Cents
  once: Cents
  counted: { kv: Cents; pv: Cents; rvAlv: Cents }
}
/** Contributions on a credit that is paid out: each branch up to the room it has (§ 10 Abs. 5 AltTZG, § 23b Abs. 2a SGB IV). */
export function creditPayout(paidOut: Cents, room: RetirementPay['room'], x: SecurityInput, year: number): { lines: SvLineYear[]; how: string[] } {
  const base = (n: Cents) => Math.min(paidOut, Math.max(0, n))
  const at = (once: { kv: Cents; pv: Cents; rvAlv: Cents }, levy: boolean) => {
    const { u1: _, u2: __, ...common } = x.common
    return svBeitraege({ ...common, params: x.params, svTage: 0, laufend: 0, einmal: once, insolvenzgeldumlage: levy && x.common.insolvenzgeldumlage }).zeilen
  }
  const health = base(room.health)
  const lines = [
    ...at({ kv: health, pv: health, rvAlv: base(room.unemployment) }, false).filter((l) => l.branch !== 'rv'),
    ...at({ kv: 0, pv: 0, rvAlv: base(room.pension) }, true).filter((l) => l.branch === 'rv' || l.branch === 'insolvenzgeld'),
  ].filter((l) => l.gesamt).map((l) => ({ ...l, year, credit: true as const }))
  return { lines, how: [`Wertguthaben ${formatEuro(paidOut)} ausgezahlt. Beitragspflichtig sind in der Kranken- und Pflegeversicherung ${formatEuro(health)}, in der Arbeitslosenversicherung ${formatEuro(base(room.unemployment))}, in der Rentenversicherung ${formatEuro(base(room.pension))} (§ 10 Abs. 5 AltTZG, § 23b Abs. 2 SGB IV)`] }
}

/** Contributions beside those for the pay itself: the extra pension base, and a credit that is paid out. */
export function retirementSecurity(i: CalcInput, lines: SvLineYear[], x: SecurityInput): { lines: SvLineYear[]; room: RetirementPay['room']; how: Record<string, string[]> } {
  const r = i.retirement!
  const year = Number(i.month.slice(0, 4))
  const { params, counted } = x
  const how: Record<string, string[]> = {}
  const result = [...lines]
  // The extra base comes first; overtime and one-time pay fill what is left below the ceiling (circular 3.1.3.2 and 3.8, example 2).
  const own = Math.min(x.regular, anteiligeBbg(params.bbgRvAlvJahr, i.days.svDays) - r.extraBase)
  const left = anteiligeBbg(params.bbgRvAlvJahr, i.year.svDays + i.days.svDays) - i.year.counted.rvAlv - (i.year.extraPension ?? 0) - own - r.extraBase
  const once = Math.min(x.once, Math.max(0, left))
  const rv = result.findIndex((l) => l.branch === 'rv' && l.year === year)
  if (r.extraBase && rv >= 0) {
    if (own + once < result[rv]!.basis) {
      const each = percentOf(own + once, params.rv / 2)
      result[rv] = { ...result[rv]!, basis: own + once, basisArbeitnehmer: own + once, arbeitnehmer: each, arbeitgeber: each, gesamt: 2 * each }
    }
    const amount = 2 * percentOf(r.extraBase, params.rv / 2)
    result.push({ year, branch: 'rv', gruppe: '0100', basis: r.extraBase, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount, alone: true })
    how.rv = [`Zusätzlich auf ${formatEuro(r.extraBase)}: Altersteilzeit, der Arbeitgeber trägt ${formatEuro(amount)} allein, steuerfrei (§ 3 Abs. 1 Nr. 1b AltTZG, § 163 Abs. 5 SGB VI)`]
  }
  const room = roomOf(r, params, i.days.svDays, { kv: counted.kv, rvAlv: counted.rvAlv }, once)
  if (r.paidOut) {
    const paid = creditPayout(r.paidOut, creditState([...r.before, { month: i.month, pay: { room, credit: 0, paidOut: 0 } as RetirementPay }], r.carried), x, year)
    result.push(...paid.lines)
    how.sv = paid.how
  }
  return { lines: result, room, how }
}

export interface CreditStep {
  month: string
  phase: RetirementPhase
  full: Cents
  half: Cents
  /** Work beyond the pay, or a later raise that fills a gap at the end (circular 3.8.2.2). */
  added: Cents
  used: Cents
  balance: Cents
  /** Employer's share on the balance at the rates of the month. */
  share: Cents
}
/** The credit month by month (§ 8 Abs. 1 Nr. 7 BVV). */
export function creditSteps(list: Dated[], p: Pick<PartialRetirement, 'carried' | 'end'>): CreditStep[] {
  let balance = p.carried?.credit ?? 0
  return [...list].sort((a, b) => a.month.localeCompare(b.month)).map(({ month, pay }) => {
    const used = Math.max(0, -pay.credit) + pay.paidOut
    const added = Math.max(0, pay.credit) + Math.max(0, used - balance - Math.max(0, pay.credit))
    balance += added - used
    return { month, phase: pay.phase, full: pay.full, half: pay.half, added, used, balance, share: percentOf(balance, pay.share) }
  })
}

const monthsBetween = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7))
/** Whole years, six months are rounded down (BMF 28.03.2007, below table 2). */
const years = (months: number) => Math.ceil(months / 12 - 0.5)

export interface Provision {
  /** Months of the leave phase still to be paid. */
  months: number
  /** Share of them earned by work, at the prices of the day. */
  earned: Cents
  duration: number
  rest: number
  factor: number
  tax: Cents
  commercial: Cents
  rate: number
}
/** Provision for the pay of the leave phase at the end of a year. `monthly`: pay, top-up and employer's contributions of one month. */
export function provision(p: PartialRetirement, monthly: Cents, date: IsoDate): Provision {
  const none: Provision = { months: 0, earned: 0, duration: 0, rest: 0, factor: 0, tax: 0, commercial: 0, rate: 0 }
  if (p.model !== 'block' || !p.leave || p.start > date || p.end <= date) return none
  const last = `${p.end.slice(0, 7)}-01`
  const total = monthsBetween(p.leave, last) + 1
  const working = monthsBetween(p.start, p.leave)
  const done = monthsBetween(p.start, date) + 1
  const left = Math.min(total, monthsBetween(date, last))
  const earned = done < working ? round((total * monthly * done) / working) : left * monthly
  const duration = Math.max(2, Math.min(10, years(working + total)))
  const rest = Math.min(duration, years(monthsBetween(date, last)))
  const factor = (law.barwertfaktoren as Record<string, Record<string, number>>)[String(rest)]![String(duration)]!
  // Commercial value: discounted from the middle of the payments (§ 253 Abs. 2 HGB).
  const term = (monthsBetween(date, last) - left / 2) / 12
  const { rate } = discountRate(date, term)
  return { months: left, earned, duration, rest, factor, tax: percentOf(earned, factor), commercial: presentValue(earned, term, rate), rate: term > 1 ? rate : 0 }
}
