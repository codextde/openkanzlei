import { formatDate, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { CalcInput } from './calculate.ts'
import { type CasualPart, casualLimits, casualShares } from './casual.ts'
import { careFeatures } from './childCount.ts'
import { type OtherJobs, shareOnce, splitJobs } from './jobs.ts'
import { stateLines } from './infection.ts'
import { farmFamily, farmMember, farmPremium } from './farm.ts'
import { keyProblem, twoOffices } from './keys.ts'
import { insurerRates, type InsurerRates, MINIJOB_CENTER, yearParams } from './params.ts'
import { retirementSecurity } from './partialRetirement.ts'
import { inProfessionalFund } from './professionalFunds.ts'
import { isProtected, protectedDecember, protectedInput, protectedLines } from './protectedWork.ts'
import type { EmployeeRecord } from './record.ts'
import { addPeriod, ceilingTimes, insuredIn, type PayLine, type PayPeriod, type RetirementPay, type SchemePay, type Slip, type SvLineYear, type SvPart, wasInsured, type YearState } from './slip.ts'
import { anteiligeBbg, type Branch, type ByBranch, byBranch, einmalzahlung, inBranch, svBeitraege, type SvInput, type SvLine, svParams, type SvYear } from './sv.ts'
import { creditSecurity, hasCredit } from './timeCredit.ts'

/** What the rules of December apply to: its contribution group and the insurer that collected then, and the figures of that year. */
export interface LastYear extends Pick<EmployeeRecord, 'personGroup' | 'contributionGroup' | 'insurer'> {
  state: YearState
  /** Months of that year are not in the program and not entered either. */
  missing: boolean
  /** Pay of that month, one-time pay in it, and its SV days. */
  december?: { pay: Cents; regular: Cents; days: number }
}
/** A period of the month with its own insurer or group, or after a gap in the insurance. */
export interface MonthPart {
  from: IsoDate
  to: IsoDate
  employee: EmployeeRecord
  svDays: number
  minimumDays: number
  insurer: InsurerRates | null
  u1: number | null
  jobs: OtherJobs | null
  usualPay: Cents
  /** Days in it the state pays for. */
  compensated: number
  /** What was earned in it, to share the pay of the month. */
  weight: number
  /** The days of the job in it, insured or not. */
  span: PayPeriod
  /** Days with a benefit of a fund, which count when contributions are due for them (§ 23c SGB IV); `paidDays`: SV days without them. */
  benefitDays: number
  paidDays?: number
  /** A job of less than a week. */
  casual?: CasualPart['casual']
}
export interface Security {
  sv: Slip['sv']
  subsidy: Slip['subsidy']
  /** What of the subsidy for health is for a voluntary member who pays the insurer himself. */
  selfPaid?: Cents
  how: Slip['how']
  /** Partial retirement: room below the ceilings. */
  room?: RetirementPay['room'] | undefined
  /** Levies that go to a fund of the trade. */
  fund?: SvLineYear[]
  /** One-time pay by the end of March beyond the ceiling of this year. */
  march?: Cents | undefined
}

export const noSv = (insurer: string | null): Slip['sv'] => ({ insurer, regular: 0, once: { kv: 0, pv: 0, rvAlv: 0, total: 0 }, counted: { kv: 0, pv: 0, rvAlv: 0 }, midijob: false, lowPay: false, marchRule: false, childless: false, children: 0, lines: [], employee: 0, employer: 0, levies: 0, flatTax: 0 })
const add = (a: ByBranch, b: ByBranch | null): ByBranch => (b ? byBranch((k) => inBranch(a, k) + inBranch(b, k)) : a)

/** A month with insurance on every day has thirty of them, however many periods (§ 1 Abs. 1 BVV). The days February lacks go to the last one with more than a single day (GemRS Meldeverfahren 2.2.3); the one too many of a long month comes from the longest, where pay and ceiling stay closest together. */
export function monthOf30(parts: MonthPart[], calendar: number): MonthPart[] {
  const sum = parts.reduce((n, p) => n + p.svDays, 0)
  const longest = Math.max(...parts.map((p) => p.svDays))
  const at = sum === calendar ? parts.findLastIndex((p) => (sum > 30 ? p.svDays === longest : p.svDays > 1)) : -1
  return parts.map((p, n) => {
    const svDays = p.svDays + (n === at ? 30 - sum : 0)
    return { ...p, svDays, minimumDays: p.minimumDays === p.svDays ? svDays : Math.min(p.minimumDays, svDays) }
  })
}
/** The periods with the days a benefit was paid beside the pay. */
export const withBenefits = (parts: MonthPart[], calendar: number): MonthPart[] => monthOf30(parts.map((p) => ({ ...p, ...(p.benefitDays ? p.span : {}), svDays: p.svDays + p.benefitDays, paidDays: p.svDays })), calendar)

/** An amount of the month shared among its periods by what was earned in them; the last one takes the cents that are left. `lines`: pay in the amount, of which some may be for certain days. */
export function sharePay(parts: MonthPart[], amount: Cents, lines: PayLine[] = []): Cents[] {
  const pay = parts.map(() => 0)
  const share = (sum: Cents, among: MonthPart[]) => {
    const total = among.reduce((n, p) => n + p.weight, 0)
    let left = sum
    among.forEach((p, n) => {
      const own = n === among.length - 1 ? left : total ? round((sum * p.weight) / total) : 0
      left -= own
      pay[parts.indexOf(p)]! += own
    })
  }
  let rest = amount
  for (const l of lines) {
    const own = l.period ? parts.filter((p) => p.span.from <= l.period!.to && p.span.to >= l.period!.from) : []
    if (!own.length) continue
    share(l.amount, own)
    rest -= l.amount
  }
  share(rest, parts)
  return pay
}
/** One-time pay belongs to the last period with insurance (§ 23a Abs. 1 Satz 3 and Abs. 2 SGB IV); a short-term job has days, but none. */
export const paidPart = (parts: MonthPart[]): number => {
  const last = (test: (p: MonthPart) => boolean) => parts.findLastIndex((p) => p.svDays > 0 && test(p))
  const insured = last((p) => p.employee.contributionGroup !== '0000')
  return Math.max(0, insured < 0 ? last(() => true) : insured)
}

/** Insured by its keys, but not on a single day of the month: after the end of the job, or while it rests. */
export const restsAll = (i: CalcInput): boolean => !i.parts && i.days.svDays === 0 && !['official', 'companyPension'].includes(i.employee.kind) && !i.foreign && i.employee.personGroup !== '' && i.employee.contributionGroup !== '0000'

/** Free pay of a short-term job. */
export const isShortTerm = (l: PayLine): boolean => /^106[01]$/.test(l.nr) && l.sv === 'frei'

/** `hours`: part of the one-time pay that comes from a time account and bears the levies as well. */
export function socialSecurity(i: CalcInput, regular: Cents, once: Cents, hours: Cents = 0): Security {
  if (!i.parts) return periodSecurity(i, regular, once, hours)
  const days = i.parts.reduce((n, p) => n + p.compensated, 0)
  const stateLast = i.parts.findLastIndex((p) => p.compensated > 0)
  let left = i.compensation?.gross ?? 0
  const state = i.parts.map((p, n) => {
    const own = n === stateLast ? left : days ? round(((i.compensation?.gross ?? 0) * p.compensated) / days) : 0
    left -= own
    return own
  })
  // Pay beside a benefit belongs to its days.
  const charged = i.replacement?.charged ? sharePay(i.parts.map((p) => ({ ...p, weight: p.benefitDays })), i.replacement.charged) : null
  const [pay, lost, short, last] = [sharePay(i.parts, regular - (i.replacement?.charged ?? 0), i.lines.filter((l) => l.sv === 'laufend' || l.sv === 'pauschal')), sharePay(i.parts, i.fictive), sharePay(i.parts, i.shortTerm ?? 0, i.lines.filter(isShortTerm)), paidPart(i.parts)]
  let year = i.year
  const casual = i.parts.some((p) => p.casual) ? casualShares(i.parts, pay, i.month, svParams(Number(i.month.slice(0, 4)) as SvYear)) : null
  const results = i.parts.map((p, n) => {
    const premium = (monthly: Cents) => round(casual ? monthly * casual[n]!.premium.fund : (monthly * Math.min(30, p.svDays)) / 30)
    const employee = { ...p.employee, pensionFund: premium(p.employee.pensionFund) }
    const r = periodSecurity({ ...i, employee, days: { ...i.days, from: p.from, to: p.to, svDays: p.svDays, minimumDays: p.minimumDays, strikeDays: n ? 0 : i.days.strikeDays }, insurer: p.insurer, u1: p.u1, jobs: p.jobs, usualPay: p.usualPay, ...(casual ? { casual: casual[n]!, usualPay: casual[n]!.usualPay } : {}), fictive: lost[n]!, ...(charged ? { paidDays: p.paidDays!, replacement: { ...i.replacement!, charged: charged[n]! } } : {}), compensation: state[n] ? { ...i.compensation!, gross: state[n] } : null, shortTerm: short[n]!, sickPension: n ? 0 : i.sickPension, year }, pay[n]! + (charged?.[n] ?? 0), n === last ? once : 0, n === last ? hours : 0)
    year = addPeriod(year, { contributionGroup: p.employee.contributionGroup, days: p.svDays, ...(casual ? { ceilingDays: casual[n]!.days } : {}), counted: r.sv.counted }, r.lost, n ? 0 : i.days.strikeDays)
    return r
  })
  const end = results.at(-1)!.sv
  const sum = (pick: (r: Security) => Cents) => results.reduce((n, r) => n + pick(r), 0)
  const branches = (pick: (r: Security) => ByBranch) => byBranch((k) => sum((r) => inBranch(pick(r), k)))
  const how: Slip['how'] = {}
  results.forEach((r, n) => {
    const p = i.parts![n]!
    for (const [key, text] of Object.entries(r.how)) (how[key] ??= []).push(`${formatDate(p.from)} bis ${formatDate(p.to)}, ${p.svDays} SV-Tage, Gruppe ${p.employee.contributionGroup}:`, ...text)
  })
  const elsewhere = results.some((r) => r.sv.elsewhere) ? { kv: sum((r) => r.sv.elsewhere?.kv ?? 0), pv: sum((r) => r.sv.elsewhere?.pv ?? 0), rvAlv: sum((r) => r.sv.elsewhere?.rvAlv ?? 0) } : null
  return {
    sv: {
      ...end, regular, once: { ...branches((r) => r.sv.once), total: once }, counted: branches((r) => r.sv.counted), ...(elsewhere ? { elsewhere } : {}),
      midijob: results.some((r) => r.sv.midijob), lowPay: results.some((r) => r.sv.lowPay), marchRule: results.some((r) => r.sv.marchRule),
      // The statement of a period goes to the insurer that collects for it.
      lines: results.flatMap((r, n) => r.sv.lines.map((l) => ({ ...l, part: n, ...(l.insurer || !r.sv.insurer || r.sv.insurer === end.insurer ? {} : { insurer: r.sv.insurer }) }))),
      parts: results.map((r, n): SvPart => {
        const p = i.parts![n]!
        const { insurer, regular: own, once: extra, counted, midijob, lowPay, marchRule, scheme } = r.sv
        return { from: p.from, to: p.to, insurer, personGroup: p.employee.personGroup, contributionGroup: p.employee.contributionGroup, days: p.svDays, ...(casual ? { ceilingDays: casual[n]!.days } : {}), regular: own, once: extra, counted, midijob, lowPay, marchRule, ...(scheme ? { scheme } : {}) }
      }),
      employee: sum((r) => r.sv.employee), employer: sum((r) => r.sv.employer), levies: sum((r) => r.sv.levies), flatTax: sum((r) => r.sv.flatTax),
    },
    subsidy: { kv: sum((r) => r.subsidy.kv), pv: sum((r) => r.subsidy.pv), fund: sum((r) => r.subsidy.fund) }, selfPaid: sum((r) => r.selfPaid ?? 0),
    how, march: results.find((r) => r.march)?.march, fund: results.flatMap((r) => r.fund ?? []),
  }
}

/** Prescribed internship or dual study without pay: 1 percent of the Bezugsgröße counts in the pension and unemployment insurance (§ 162 Nr. 1 and 3a SGB VI, § 344 SGB III). */
const trainees = ['102', '105', '121', '122', '141', '144']
const unpaidTraining = (i: CalcInput, regular: Cents, once: Cents) => trainees.includes(i.employee.personGroup) && regular + once + i.fictive + (i.compensation?.gross ?? 0) === 0 && i.usualPay === 0 && i.days.svDays > 0 && /^0(1.|.1)/.test(i.employee.contributionGroup)
/** Lower contributions of a voluntary member during short-time work: from the application to the end of that year, in months with the benefit. */
const lowered = (i: CalcInput): boolean => {
  const from = i.employee.voluntary?.reducedFrom
  return i.employee.contributionGroup[0] === '9' && i.fictive > 0 && Boolean(from && from.slice(0, 7) <= i.month && from.slice(0, 4) === i.month.slice(0, 4))
}
const voluntaryGroups: Record<string, string> = { '1000': '9000', '3000': '9000', ZBP: 'ZBF', '0001': 'PVF' }

/** Voluntary members beside a benefit: the ceiling for the days with pay, what is charged for the others, and one-time pay for what the year left open. */
function beside(i: CalcInput, p: ReturnType<typeof svParams>, once: Cents): { base?: { kv: Cents; pv: Cents } } {
  const of = (year: Cents, open = 0) => {
    const whole = anteiligeBbg(year, i.days.svDays)
    const base = i.paidDays === undefined ? whole : Math.min(whole, anteiligeBbg(year, i.paidDays) + (i.replacement?.charged ?? 0))
    return base + Math.min(once, open + whole - base)
  }
  return i.paidDays === undefined && !(once && i.year.open?.kv) ? {} : { base: { kv: of(p.bbgKvJahr, i.year.open?.kv), pv: of(p.bbgPvJahr, i.year.open?.pv) } }
}

/** Farmers with a job, their families, and people with disabilities follow the general rules, with least bases of their own. */
const likeEmployees = ['112', '113', '114', '107', '111', '117', '118', '127']

function periodSecurity(i: CalcInput, regular: Cents, once: Cents, hours: Cents): Security & { lost: ByBranch | null } {
  const e = i.employee
  const year = Number(i.month.slice(0, 4)) as SvYear
  const none = { kv: 0, pv: 0, fund: 0 }
  if (e.kind === 'official') {
    const { kinderlos, kinder } = careFeatures(e, i.month)
    return { lost: null, sv: { ...noSv(null), childless: kinderlos, children: kinder }, subsidy: { ...none, kv: i.lines.length ? (e.official?.aid ?? 0) : 0 }, how: { sv: ['Beamte sind versicherungsfrei: keine Beiträge (§ 5 Abs. 1 Nr. 1 SGB VI, § 6 Abs. 1 Nr. 2 SGB V, § 27 Abs. 1 Nr. 1 SGB III)'] } }
  }
  if (e.personGroup === '') return { lost: null, sv: noSv(null), subsidy: none, how: { sv: [i.foreign ? 'Im Ausland versichert: keine Beiträge zur deutschen Sozialversicherung' : 'Nicht sozialversicherungspflichtig'] } }
  const unknown = keyProblem(e)
  if (unknown) return { lost: null, sv: noSv(e.insurer), subsidy: none, how: { sv: [unknown.text] } }
  const params = svParams(year)
  const features = careFeatures(e, i.month)
  const mini = e.personGroup === '109'
  const [kv] = e.contributionGroup
  const split = i.jobs && !mini && e.contributionGroup !== '0000' ? splitJobs(i.jobs, regular + i.fictive + (i.compensation?.gross ?? 0), i.days.svDays, params) : null
  const casual = i.casual ?? null
  const limits = casual ? casualLimits(params, casual.base, i.days.svDays) : (split?.params ?? params)
  const ceiling = casual?.base ?? byBranch((k) => anteiligeBbg(k === 'kv' ? limits.bbgKvJahr : k === 'pv' ? limits.bbgPvJahr : limits.bbgRvAlvJahr, i.days.svDays))
  const counted = { kv: Math.min(regular, ceiling.kv), pv: Math.min(regular, ceiling.pv), rvAlv: Math.min(regular, ceiling.rvAlv) }
  // Lost pay of short-time work comes next, one-time pay gets what is left.
  const idle = i.fictive > 0 ? byBranch((k) => Math.min(i.fictive, Math.max(0, inBranch(ceiling, k) - (i.beside ?? inBranch(counted, k))))) : null
  const used = add(counted, idle)
  const state = i.compensation ? byBranch((k) => Math.min(i.compensation!.gross, inBranch(ceiling, k) - inBranch(used, k))) : null
  const lost = idle ?? state ? add(state ?? byBranch(() => 0), idle) : null
  const elsewhere = casual?.elsewhere ?? (split ? { kv: split.kv.elsewhere, pv: split.pv.elsewhere, rvAlv: split.rvAlv.elsewhere } : null)
  const how: Slip['how'] = split ? { ...(split.how.kv.length ? { kv: [...split.how.kv], pv: [...split.how.kv] } : {}), ...(split.how.rv.length ? { rv: [...split.how.rv], alv: [...split.how.rv] } : {}) } : casual ? { ...(casual.how.kv.length ? { kv: [...casual.how.kv], pv: [...casual.how.kv] } : {}), rv: [...casual.how.rv] } : {}

  let oncePart = byBranch(() => once)
  let marchRule = false
  let march = 0
  const last = year > 2025 ? i.lastYear : null
  if (once > 0 && !mini) {
    const stand = (y: YearState, group: string, here?: { days: ByBranch; pay: ByBranch }) => {
      const { days, pay } = ceilingTimes(y, group)
      const more = (x: ByBranch | null | undefined, k: Branch) => (x ? inBranch(x, k) : 0)
      // Periods of one month are counted by the calendar, a whole year still has 360 days.
      return { svTage: byBranch((k) => Math.min(360, inBranch(days, k) + (here ? inBranch(here.days, k) : 0) + (here && (k === 'kv' || k === 'pv') ? i.days.strikeDays : 0))), entgelt: byBranch((k) => inBranch(pay, k) + more(y.elsewhere, k) + (here ? inBranch(here.pay, k) + more(elsewhere, k) : 0)) }
    }
    const own = stand(i.year, e.contributionGroup, { days: casual?.days ?? byBranch(() => i.days.svDays), pay: add(counted, lost) })
    const before = own.entgelt
    const result = einmalzahlung({
      // A time account paid out in a year without insurance belongs to the last period, whatever the month.
      betrag: once, monat: hours && Math.max(...Object.values(own.svTage)) === 0 ? 1 : Number(i.month.slice(5)), kvPflichtig: kv === '1' || kv === '3' || kv === '5', rvPflichtig: insuredIn(e.contributionGroup).rvAlv || !insuredIn(e.contributionGroup).alv,
      jahr: { params, ...own },
      ...(last && wasInsured(last.state) ? { vorjahr: { params: svParams((year - 1) as SvYear), ...stand(last.state, last.contributionGroup) } } : {}),
    })
    if (last && result.exceeds) march = once
    oncePart = result.beitragspflichtig
    const answer = i.jobs?.answer
    if (answer && !result.maerzklausel && elsewhere) {
      const shares = (k: 'kv' | 'pv' | 'rvAlv', reported: Cents | null) => {
        const room = Math.max(0, result.bbg[k] - before[k])
        const own = reported ?? shareOnce(once, answer.otherOnce, room)
        elsewhere[k] += Math.min(answer.otherOnce, Math.max(0, room - own))
        return own
      }
      const unemployment = answer.onceRv ?? shareOnce(once, answer.otherOnce, Math.max(0, inBranch(result.bbg, 'alv') - inBranch(before, 'alv')))
      const parts = { kv: shares('kv', answer.onceKv), pv: shares('pv', answer.onceKv), rvAlv: shares('rvAlv', answer.onceRv), alv: unemployment }
      oncePart = byBranch((k) => parts[k])
    }
    marchRule = result.maerzklausel
    // Voluntary members pay from the ceiling of the month whatever they earn: for one of December the March clause leaves health and care insurance alone.
    if (marchRule && last!.contributionGroup[0] === '9') oncePart = { ...oncePart, kv: 0, pv: 0 }
    how.once = marchRule
      ? [`Märzklausel (§ 23a Abs. 4 SGB IV): ${formatEuro(once)} passen nicht mehr unter die anteilige Grenze und zählen zum Dezember des Vorjahres`, `Beitragsgruppe im Dezember ${year - 1}: ${last!.contributionGroup}. Beitragspflichtig KV/PV ${formatEuro(oncePart.kv)}, ${pensionText(oncePart)}`]
      : [`Einmalzahlung ${formatEuro(once)}: anteilige Grenzen bis ${i.month.slice(5)}/${year} KV ${formatEuro(result.bbg.kv)}, RV ${formatEuro(result.bbg.rvAlv)}`, `Beitragspflichtig KV/PV ${formatEuro(oncePart.kv)}, ${pensionText(oncePart)}`]
  }

  const levied = e.kind !== 'intern'
  const service = e.kind === 'volunteer' || e.personGroup === '123'
  const allJobs = i.usualPay + (split?.regular ?? 0)
  // Without the pay of another job nobody knows whether all of them together stay in the Übergangsbereich.
  const unknownJob = e.otherJobs && !e.jobs?.length
  // In a month without pay the lost pay and the one-time pay together decide (circular of 20.12.2022, 4.3.5).
  const inZone = (jobs: Cents) => !i.ordinary && !unknownJob && jobs > params.geringfuegigkeitsgrenze && jobs + (i.days.svDays || regular || i.lastPeriod ? 0 : once) <= params.midijobObergrenze
  /** With several jobs the formulas take the pay of all in the days any of them covers, and each job its proportion (4.3.4). */
  const fraction = (others: Cents, own: Cents) => {
    const [all, frame, once] = [regular + others, i.jobs!.frame, marchRule ? 0 : (i.jobs!.answer?.otherOnce ?? 0)]
    return { monatsentgelt: round((all * 30) / frame), zaehler: (regular + own) * frame, nenner: (all + own + once) * 30, einmal: once, umlage: { zaehler: regular * frame, nenner: all * 30 } }
  }
  const paidOnce = (k: Branch) => (marchRule ? 0 : inBranch(oncePart, k))
  const several = i.days.svDays > 0 && regular > 0
  const premium = split ? split.kv.base / Math.max(1, split.kv.base + split.kv.elsewhere) : 1
  const trainee = e.personGroup === '102' || e.personGroup === '122'
  const low = trainee && regular <= params.geringverdiener && regular > 0
  const training = unpaidTraining(i, regular, once)
  const lower = lowered(i)
  const common = {
    // Pensioners in a voluntary service are charged like the others in it.
    personengruppe: likeEmployees.includes(e.personGroup) ? '101' : service ? '123' : low || training ? '121' : trainee ? '102' : e.personGroup, beitragsgruppe: lower ? `${e.privateSickPay ? 1 : 3}${e.contributionGroup.slice(1)}` : e.contributionGroup,
    kinderlos: features.kinderlos, kinder: features.kinder, sachsen: i.state === 'SN',
    ...(levied && !training && !service && !e.fundedTraining && i.u1 !== null ? { u1: i.u1 } : {}), ...(levied && !training && !e.fundedTraining && i.insurer ? { u2: i.insurer.u2 } : {}), insolvenzgeldumlage: levied && !training && i.insolvency,
  } satisfies Partial<SvInput>
  const voluntary = kv === '9' ? !lower : Boolean(e.voluntary?.selfPays) && kv === '0' && !e.privateHealth
  const minis = i.jobs?.mini ?? 0
  const amounts = farmMember(e, i.insurer) ? farmPremium(e, year, features, i.state === 'SN', i.days.svDays) : null
  // Half of what the insurance costs for the days with pay (§ 257 Abs. 2 Satz 2, § 223 Abs. 1 and 2 SGB V, § 61 Abs. 2 SGB XI).
  const covered = (monthly: Cents) => round(casual ? monthly * casual.premium.health : (monthly * premium * (Math.min(30, i.days.svDays) || 30)) / 30)
  const schemes: Partial<SvInput> = {
    ...(e.privateHealth > 0 ? { pkv: { kv: covered(e.privateHealth), pv: covered(e.privateCare), krankengeld: e.privateSickPay } } : {}),
    ...(e.pensionFund > 0 ? { versorgungswerk: e.pensionFund } : {}),
  }
  const sheltered = isProtected(e)
  const current = svBeitraege({
    ...common, params: limits, svTage: i.days.svDays, laufend: training ? round((yearParams(year).grenzen.bezugsgroesseMonat * i.days.svDays) / 3000) : regular + (e.personGroup === '110' ? (i.shortTerm ?? 0) : 0), einmal: marchRule ? 0 : oncePart, uebergangsbereich: inZone(allJobs),
    ...(several && split?.now ? { teilmonat: fraction(split.now, paidOnce('rvAlv')) } : {}),
    // Each job has its proportion of the month.
    ...(casual?.total && regular ? { teilmonat: { monatsentgelt: casual.total, zaehler: regular + paidOnce('rvAlv'), nenner: casual.total + paidOnce('rvAlv'), umlage: { zaehler: regular, nenner: casual.total } } } : {}),
    ...(split?.unemployment ? { arbeitslos: { uebergangsbereich: inZone(i.usualPay + split.unemployment.regular), ...(several && split.unemployment.now ? { teilmonat: fraction(split.unemployment.now, paidOnce('alv')) } : {}) } } : {}),
    ...(i.lastPeriod ? { davor: i.lastPeriod } : {}),
    zusatzbeitrag: i.insurer?.supplement ?? params.kvZusatzDurchschnitt,
    pauschsteuer: mini && e.taxMode === 'flat2' && (i.taxedOnce ? 'regular' : true),
    // Another insured job makes the minimum base superfluous, other Minijobs share it (§ 163 Abs. 8 SGB VI).
    mindestbeitragRv: !i.jobs?.list.some((j) => j.pension), minijobAnderswo: minis, mindestTage: Math.min(i.days.svDays, i.days.minimumDays),
    ...schemes,
    ...(voluntary ? { freiwillig: { ...beside(i, params, marchRule ? 0 : once), byCeiling: e.voluntary?.subsidy === 'ceiling' && !i.year.shortTime, reduced: !e.privateSickPay, ...(amounts ? { amounts } : {}) } } : {}),
    ...(i.fictive > 0 && !lower ? { fiktiv: i.fictive } : {}),
    ...(sheltered && i.days.svDays ? protectedInput(e, i.days, { params: limits, year, regular, once: marchRule ? byBranch(() => 0) : oncePart }) : {}),
    // Earlier one-time pay does not lower the base of the levies.
    ...(hours ? { zeitguthaben: Math.min(hours, Math.max(0, anteiligeBbg(params.bbgRvAlvJahr, Math.min(360, i.year.svDays + i.days.svDays)) - i.year.counted.rvAlv + (i.year.once ?? 0) - counted.rvAlv)) } : {}),
  })
  const subsidy = { ...current.zuschuss }
  let lines: SvLineYear[] = current.zeilen.map((z) => ({ ...z, year }))
  if (sheltered && i.days.svDays) {
    const work = protectedLines(e, i.days, lines, { params, year, regular: counted.rvAlv, once: marchRule ? 0 : oncePart.rvAlv, childless: features.kinderlos, rates: common })
    lines = work.lines
    how.rv = work.how
  }
  if (i.openedOn) {
    // By paid days, like the pay in the notice for the time up to the day before (GemRS Meldeverfahren 1.1.7).
    const own = [[...i.days.paidDates], i.days.insured.map((d) => d.date)].map((days) => days.filter((d) => d >= i.days.from && d <= i.days.to))
    const days = own.find((d) => d.length) ?? []
    const before = days.filter((d) => d < i.openedOn!).length
    lines = lines.map((l): SvLineYear => {
      if (l.branch !== 'insolvenzgeld') return l
      const basis = round(((l.basis - (marchRule ? 0 : Math.min(l.basis, oncePart.rvAlv))) * before) / Math.max(1, days.length))
      const levy = percentOf(basis, params.insolvenzgeldumlage)
      return { ...l, basis, basisArbeitnehmer: basis, arbeitgeber: levy, gesamt: levy }
    }).filter((l) => l.branch !== 'insolvenzgeld' || l.gesamt)
  }
  if (service && e.serviceAfterJob && i.days.svDays) {
    const basis = round((yearParams(year).grenzen.bezugsgroesseMonat * i.days.svDays) / 30)
    const amount = 2 * percentOf(basis, params.alv / 2)
    lines = lines.map((l) => (l.branch === 'alv' ? { ...l, basis, basisArbeitnehmer: basis, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount } : l))
    how.alv = ['Dienst im Anschluss an eine versicherungspflichtige Beschäftigung: Die monatliche Bezugsgröße zählt (§ 344 Abs. 2 SGB III)']
  }
  if (marchRule && last) {
    const moved = last.insurer && last.insurer !== i.insurer?.id ? insurerRates(last.insurer, `${year - 1}-12-31`) : null
    if (moved) how.once!.push(`Die Beiträge stehen im Beitragsnachweis für ${moved.name}, die Krankenkasse im Dezember (§ 28i SGB IV)`)
    const old = svParams((year - 1) as SvYear)
    const insurer = last.insurer ?? i.insurer?.id
    const supplement = insurer ? insurerRates(insurer, `${year - 1}-12-31`)?.supplement : undefined
    const then = careFeatures(e, `${year - 1}-12`)
    const before = svBeitraege({ ...common, ...schemes, personengruppe: likeEmployees.includes(last.personGroup) ? '101' : last.personGroup, beitragsgruppe: last.contributionGroup, kinderlos: then.kinderlos, kinder: then.kinder, ...(i.openedOn ? { insolvenzgeldumlage: false } : {}), params: old, svTage: 0, laufend: 0, einmal: oncePart, zusatzbeitrag: supplement ?? old.kvZusatzDurchschnitt, ...(hours ? { zeitguthaben: Math.min(hours, oncePart.rvAlv) } : {}), ...(isProtected(last) ? protectedDecember(last.personGroup, year - 1, last.december ?? { pay: 0, regular: 0, days: 30 }, oncePart, old.kvZusatzDurchschnitt) : {}) })
    // The insolvency levy follows the real pay, whatever the least base covers.
    const levy = (z: SvLine): SvLine => (z.branch === 'insolvenzgeld' && isProtected(last) ? { ...z, basis: oncePart.rvAlv, basisArbeitnehmer: oncePart.rvAlv, arbeitgeber: percentOf(oncePart.rvAlv, old.insolvenzgeldumlage), gesamt: percentOf(oncePart.rvAlv, old.insolvenzgeldumlage) } : z)
    lines.push(...before.zeilen.map((z) => ({ ...levy(z), year: year - 1, ...(moved ? { insurer: moved.id } : {}) })))
    // The subsidies follow the one-time pay too, never above half of what is paid (§ 172a SGB VI, § 257 Abs. 2 SGB V).
    for (const [key, paid] of [['kv', schemes.pkv?.kv], ['pv', schemes.pkv?.pv], ['versorgungswerk', schemes.versorgungswerk]] as const) if (paid) subsidy[key] = Math.min(Math.floor(paid / 2), subsidy[key] + before.zuschuss[key])
  }
  if (idle) lines.push(...fictiveLines(i, common.beitragsgruppe, idle, params, year))
  if (state) lines.push(...stateLines(state, { group: e.contributionGroup, year, params, supplement: i.insurer?.supplement ?? params.kvZusatzDurchschnitt, childless: features.kinderlos, levies: i.compensation!.levies && common }))
  if (i.sickPension && e.contributionGroup[1] === '1') {
    const amount = 2 * percentOf(i.sickPension, params.rv / 2)
    lines.push({ year, branch: 'rv', gruppe: '0100', basis: i.sickPension, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount, credit: 'sickPay', alone: true })
    how.rv = ['Altersteilzeit: zusätzliche Rentenbeiträge auch während des Krankengelds, der Arbeitgeber trägt sie allein (§ 163 Abs. 5 Satz 2 SGB VI)']
  }
  if (lower) lines = lines.map((l) => ({ ...l, gruppe: voluntaryGroups[l.gruppe] ?? l.gruppe }))
  if (twoOffices(e)) lines = lines.map((l) => (l.gruppe === '6000' ? { ...l, insurer: MINIJOB_CENTER } : l))
  // The agricultural fund collects the contributions, another insurer the levies.
  const { levies: levyInsurer } = i.insurer ?? {}
  if (levyInsurer) lines = lines.map((l) => (l.branch === 'u1' || l.branch === 'u2' ? { ...l, insurer: levyInsurer } : l))
  const secure = i.retirement ? retirementSecurity : hasCredit(i) ? creditSecurity : null
  const retirement = secure?.(i, lines, { params, common: { ...common, zusatzbeitrag: i.insurer?.supplement ?? params.kvZusatzDurchschnitt }, regular, once: marchRule ? 0 : once, counted: { kv: counted.kv + (marchRule ? 0 : oncePart.kv), pv: counted.pv, rvAlv: counted.rvAlv + (marchRule ? 0 : oncePart.rvAlv) } })
  if (retirement) lines = retirement.lines
  const scheme = inProfessionalFund(e) && (idle || i.sickPension || i.retirement?.schemeBase) ? schemePay(i, regular, once, hours, idle?.rvAlv ?? 0) : null
  if (scheme && e.pensionFund) subsidy.versorgungswerk = Math.min(Math.floor(e.pensionFund / 2), scheme.employer) + scheme.alone
  const elsewhereLevied = (z: SvLineYear) => (z.branch === 'u1' && Boolean(i.levyFund?.u1)) || (z.branch === 'u2' && Boolean(i.levyFund?.u2))
  const fund = lines.filter(elsewhereLevied)
  if (fund.length) lines = lines.filter((z) => !elsewhereLevied(z))

  for (const z of lines) {
    if (z.arbeitnehmer === 0 && z.arbeitgeber === 0) continue
    const base = z.basis === z.basisArbeitnehmer ? formatEuro(z.basis) : `${formatEuro(z.basis)} (Mitarbeiter ${formatEuro(z.basisArbeitnehmer)})`
    ;(how[z.branch] ??= []).push(`Beitragspflichtig ${base}${z.year === year ? '' : ` im Vorjahr ${z.year}`}: Mitarbeiter ${formatEuro(z.arbeitnehmer)}, Arbeitgeber ${formatEuro(z.arbeitgeber)}`)
  }
  if (farmFamily(e.contributionGroup)) how.rv?.push('Mitarbeitende Familienangehörige in der Landwirtschaft: Kranken- und Pflegeversicherung rechnet die landwirtschaftliche Krankenkasse mit dem Unternehmer ab, nicht über den Lohn')
  else if (kv === '5') how.kv?.push('Landwirt mit befristeter Beschäftigung: Der Arbeitgeber zahlt die Hälfte des allgemeinen Beitragssatzes')
  else if (amounts) how.kv?.push('Beitrag nach der Beitragsklasse der landwirtschaftlichen Krankenkasse, die Firma trägt die Hälfte')
  else if (kv === '9' && !lower) how.kv?.push('Freiwillig versichert: Der Beitrag kommt immer von der Beitragsbemessungsgrenze, Einmalzahlungen ändern ihn nicht (§ 240 SGB V)')
  if (training) how.rv?.push('Ohne Entgelt zählt 1 % der Bezugsgröße, der Betrieb trägt die Beiträge allein (§ 162 Nr. 1 SGB VI, § 344 Abs. 2 SGB III)')
  if (how.kvZusatz && i.insurer) how.kvZusatz.push(`Satz ${year}, ${i.insurer.name}: ${String(i.insurer.supplement).replace('.', ',')} %, je zur Hälfte`)
  if (how.pv) how.pv.push(features.kinderlos ? 'Mit Zuschlag für Kinderlose' : features.kinder > 1 ? `Mit Abschlag für ${features.kinder} Kinder unter 25` : 'Ohne Zuschlag: Elterneigenschaft oder unter 23 Jahre')
  for (const [key, text] of Object.entries(retirement?.how ?? {})) (how[key] ??= []).push(...text)
  if (how.rv && current.uebergangsbereich && !sheltered) how.rv.push(`Übergangsbereich bis ${formatEuro(params.midijobObergrenze)}: verminderte Beiträge des Mitarbeiters (§ 20 Abs. 2a SGB IV)`)

  const total = (pick: (z: SvLineYear) => Cents, test: (z: SvLineYear) => boolean) => lines.reduce((n, z) => (test(z) ? n + pick(z) : n), 0)
  const levy = (z: SvLineYear) => z.branch === 'u1' || z.branch === 'u2' || z.branch === 'insolvenzgeld'
  return {
    sv: {
      insurer: i.insurer?.id ?? e.insurer, regular, once: { ...oncePart, total: once },
      counted: marchRule ? counted : add(counted, oncePart),
      ...(elsewhere ? { elsewhere } : {}),
      midijob: current.uebergangsbereich, lowPay: current.geringverdiener && !sheltered, marchRule, childless: features.kinderlos, children: features.kinder, lines, ...(scheme ? { scheme: scheme.pay } : {}),
      employee: total((z) => z.arbeitnehmer, () => true),
      employer: total((z) => z.arbeitgeber, (z) => !levy(z) && z.branch !== 'pauschsteuer'),
      levies: total((z) => z.gesamt, levy),
      flatTax: total((z) => z.gesamt, (z) => z.branch === 'pauschsteuer'),
    },
    subsidy: { kv: subsidy.kv, pv: subsidy.pv, fund: subsidy.versorgungswerk }, selfPaid: schemes.pkv ? 0 : subsidy.kv,
    how, room: retirement?.room, march, lost, fund,
  }
}

const pensionText = (x: ByBranch) => (x.alv === undefined ? `RV/ALV ${formatEuro(x.rvAlv)}` : `RV ${formatEuro(x.rvAlv)}, ALV ${formatEuro(x.alv)}`)
/** What has to be known or checked before a one-time payment goes to the year before. */
export function marchHints(last: LastYear, charged: boolean, once: Cents, year: number): string[] {
  if (last.missing) return [`Die Einmalzahlung von ${formatEuro(once)} übersteigt die anteilige Beitragsbemessungsgrenze ${year} und zählt damit zum Dezember ${year - 1} (§ 23a Abs. 4 SGB IV). Die Werte von ${year - 1} fehlen, die Beiträge stimmen noch nicht. Bitte beim Mitarbeiter unter „Mehr“, „Vortrag aus anderem Lohnprogramm“ für ${year - 1} eintragen.`]
  return charged && last.personGroup === '109' ? [`Die Einmalzahlung zählt zum Dezember ${year - 1}. Damals war es ein Minijob: Bitte die Beiträge prüfen.`] : []
}

/** Assumed pay of somebody exempt from the pension insurance: what would be due without the exemption is what the scheme gets (§ 172a SGB VI; ABV-Rundschreiben Meldeverfahren, 4.3.2.5 and 4.9). */
function schemePay(i: CalcInput, regular: Cents, once: Cents, hours: Cents, lost: Cents): { pay: SchemePay; employer: Cents; alone: Cents } {
  const { contributionGroup: g } = i.employee
  const year = Number(i.month.slice(0, 4)) as SvYear
  const params = svParams(year)
  const { insured: _, ...before } = i.year
  const { sv } = periodSecurity({ ...i, employee: { ...i.employee, pensionFund: 0, pensionFundOffice: null, contributionGroup: `${g[0]}1${g.slice(2)}` }, year: before, ...(i.retirement ? { retirement: { ...i.retirement, extraBase: i.retirement.schemeBase } } : {}) }, regular, once, hours)
  const lines = sv.lines.filter((l) => l.branch === 'rv' && l.year === year && l.credit !== true)
  const sum = (list: SvLineYear[], pick: (l: SvLineYear) => Cents) => list.reduce((n, l) => n + pick(l), 0)
  const [assumed, own] = [lines.filter((l) => l.alone && !l.borne), lines.filter((l) => !l.alone)]
  const base = sum(assumed, (l) => l.basis)
  const extra = base - lost
  const alone = percentOf(base, params.rv)
  const reduced = sv.midijob || sv.marchRule
  return {
    pay: {
      regular: (sv.midijob ? sum(own, (l) => l.basis) : regular) + base, once: reduced ? 0 : once, counted: reduced ? 0 : Math.max(0, sum(own, (l) => l.basis) - Math.min(regular, Math.max(0, anteiligeBbg(params.bbgRvAlvJahr, i.days.svDays) - extra))),
      due: sum(lines.filter((l) => !l.alone || l.borne), (l) => l.gesamt) + alone, lost, extra,
    },
    employer: sum(own, (l) => l.arbeitgeber), alone,
  }
}

/** Short-time work: the employer alone bears health, care and pension contributions from 80 percent of the lost pay. */
function fictiveLines(i: CalcInput, group: string, lost: ByBranch, params: ReturnType<typeof svParams>, year: number): SvLineYear[] {
  const [kv, rv, , pv] = group as unknown as string[]
  const own = (branch: SvLineYear['branch'], gruppe: string, basis: Cents, rate: number): SvLineYear[] => {
    const amount = 2 * percentOf(basis, rate / 2)
    return amount ? [{ year, branch, gruppe, basis, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount, alone: true }] : []
  }
  const half = kv === '5' ? percentOf(lost.kv, params.kvAllgemein / 2) : 0
  return [
    ...(half ? [{ year, branch: 'kv' as const, gruppe: '1000', basis: lost.kv, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: half, gesamt: half, alone: true as const }] : []),
    ...(kv === '1' || kv === '3' ? [...own('kv', `${kv}000`, lost.kv, kv === '3' ? params.kvErmaessigt : params.kvAllgemein), ...own('kvZusatz', 'ZBP', lost.kv, i.insurer?.supplement ?? params.kvZusatzDurchschnitt)] : []),
    ...(pv === '1' && kv !== '9' && kv !== '4' ? own('pv', '0001', lost.pv, params.pv) : []),
    ...(rv === '1' ? own('rv', '0100', lost.rvAlv, params.rv) : []),
  ]
}
