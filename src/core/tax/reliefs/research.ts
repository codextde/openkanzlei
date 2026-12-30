import rates from '../../../data/steuer/zulagen-forschung.json' with { type: 'json' }
import { addDays, formatDate, type IsoDate, makeDate, year as yearOf } from '../../dates.ts'
import { allocate, type Cents, sum } from '../../money.ts'
import { mulDiv } from '../est.ts'

export const researchLaw = rates
const euro = (n: number): Cents => n * 100

/** A stretch of a fiscal year with one cap, one hourly rate and one funding rate. */
export interface Segment {
  from: IsoDate
  to: IsoDate
  cap: Cents
  /** Euro per hour of own work. */
  hour: number
  /** Extra percentage points for small and medium-sized firms. */
  smePercent: number
}
export interface FiscalPeriod {
  start: IsoDate
  end: IsoDate
}
export const segmentsOf = (fy: FiscalPeriod): Segment[] =>
  rates.periods
    .map((p, i) => ({ from: i === 0 || p.from < fy.start ? fy.start : p.from, to: [fy.end, rates.periods[i + 1] ? addDays(rates.periods[i + 1]!.from, -1) : fy.end].sort()[0]!, cap: euro(p.cap), hour: p.hour, smePercent: p.smePercent }))
    .filter((s) => s.from <= s.to)

export type CostKind = 'wages' | 'own' | 'partner' | 'assets' | 'contract'
export const costKinds: Record<CostKind, string> = { wages: 'Löhne und Zukunftssicherung', own: 'Eigenleistung des Einzelunternehmers', partner: 'Tätigkeitsvergütung der Mitunternehmer', assets: 'Wertminderung von Wirtschaftsgütern', contract: 'Auftragsforschung' }

export interface Project {
  id: number
  /** Day the work began. */
  start: IsoDate
  /** State aid already granted for this project, research allowances of earlier years included. */
  aid: Cents
}
/** Somebody who does research, within one segment (named by its first day). */
export interface Person {
  kind: 'wages' | 'own' | 'partner'
  segment: IsoDate
  /** Wages with employer contributions (§ 3 Nr. 62 EStG), or the pay agreed with a partner. */
  amount: Cents
  /** Massgebliche vereinbarte Jahresarbeitszeit in hours; wages only. */
  agreed: number
  /** Months of own work, for the cap of 1/12 of 2,080 hours each. */
  months: number
  /** Hours by project. */
  hours: Record<number, number>
}
export interface Contract {
  project: number
  segment: IsoDate
  ordered: IsoDate
  /** Without VAT that can be deducted. */
  fee: Cents
}
export interface Asset {
  project: number
  segment: IsoDate
  acquired: IsoDate
  /** Cost in the first year, later the book value at the end of the year before. */
  opening: Cents
  /** Book value at the end of the year, or on the day it left. */
  closing: Cents
  /** Full months of the year in which the conditions were not met. */
  idle: number
  /** Share of its use that falls on the project. */
  percent: number
}
/** Costs another grant pays for (§ 7 Abs. 2 FZulG). For contract research: the part of the fee. */
export interface Funding {
  project: number
  segment: IsoDate
  kind: CostKind
  costs: Cents
}
export interface ResearchInput {
  year: FiscalPeriod
  projects: Project[]
  persons: Person[]
  contracts: Contract[]
  assets: Asset[]
  fundings: Funding[]
  sme: boolean
  /** Share of the cap agreed with affiliated companies (§ 3 Abs. 6 FZulG). */
  capShare: Cents | null
  /** De minimis aid of the last three years. */
  deMinimis: Cents
}

/** Weekly hours over the weeks of the year, less days of leave, sickness and public holidays (BMF Rn. 116). */
export const wageHours = (w: { weekHours: number; weekDays: number; weeks: number; absent: number }): number =>
  Math.max(0, Math.round((w.weekHours * w.weeks - (w.weekHours / w.weekDays) * w.absent) * 100) / 100)

interface PersonPart {
  project: number
  hours: number
  /** Share of the working year, two decimals. */
  percent: number | null
  amount: Cents
}
export interface PersonResult {
  amount: Cents
  /** More hours than count. */
  capped: boolean
  limit: number
  parts: PersonPart[]
}
const hundredths = (hours: number) => Math.round(hours * 100)

function personResult(p: Person, hour: number): PersonResult {
  const worked = Object.entries(p.hours).map(([project, hours]) => ({ project: Number(project), h: hundredths(hours) })).filter((x) => x.h > 0)
  const total = sum(worked.map((x) => x.h))
  const limit = p.kind === 'wages' ? hundredths(p.agreed) : Math.round((rates.ownHoursPerYear * 100 * p.months) / 12)
  const capped = total > limit
  const counted = capped ? allocate(limit, worked.map((x) => x.h)) : worked.map((x) => x.h)
  const parts = (amounts: Cents[], percents: number[] | null = null) => worked.map((x, i): PersonPart => ({ project: x.project, hours: counted[i]! / 100, percent: percents ? percents[i]! / 100 : null, amount: amounts[i]! }))
  let result: PersonPart[]
  if (p.kind === 'wages') {
    const full = limit > 0 && total >= limit
    const shares = limit === 0 ? worked.map(() => 0) : full ? allocate(10_000, counted) : counted.map((h) => mulDiv(h, 10_000, limit))
    result = parts(full ? allocate(p.amount, counted) : shares.map((s) => mulDiv(p.amount, s, 10_000)), shares)
  } else {
    const most = sum(counted) * hour
    result = parts(p.kind === 'partner' && p.amount < most ? allocate(p.amount, counted) : counted.map((h) => h * hour))
  }
  return { amount: sum(result.map((r) => r.amount)), capped, limit: limit / 100, parts: result }
}

const contractPercent = (c: Contract, fy: FiscalPeriod) => (c.ordered >= rates.contract.newOrdersFrom && c.segment >= rates.contract.newOrdersFrom && fy.start >= rates.contract.newYearsFrom ? rates.contract.newPercent : rates.contract.percent)
const before = (date: IsoDate) => formatDate(addDays(date, -1))

export interface AssetResult {
  amount: Cents
  reason: string | null
}
function assetResult(a: Asset, project: Project | undefined, fy: FiscalPeriod): AssetResult {
  const reason =
    fy.start < rates.assets.yearsFrom ? `Zählt erst für Wirtschaftsjahre, die nach dem ${before(rates.assets.yearsFrom)} beginnen.`
    : a.acquired < rates.assets.acquiredFrom ? `Zählt nicht: nicht nach dem ${before(rates.assets.acquiredFrom)} angeschafft.`
    : !project || project.start < rates.assets.projectsFrom ? `Zählt nicht: Das Vorhaben hat nicht nach dem ${before(rates.assets.projectsFrom)} begonnen.`
    : null
  if (reason) return { amount: 0, reason }
  return { amount: mulDiv(mulDiv(Math.max(0, a.opening - a.closing), 12 - a.idle, 12), Math.round(a.percent * 100), 10_000), reason: null }
}

type Costs = Record<CostKind, Cents>
const noCosts = (): Costs => ({ wages: 0, own: 0, partner: 0, assets: 0, contract: 0 })
const kinds = Object.keys(noCosts()) as CostKind[]

export interface ProjectResult {
  id: number
  /** Eligible costs after deducting what others fund, contract research at 60 or 70 percent. */
  costs: Costs & { overhead: Cents }
  funded: Costs
  total: Cents
  allowance: Cents
  /** Ceiling of all state aid for the project, and what it takes away. */
  limit: Cents
  cut: Cents
}
export interface SegmentResult extends Segment {
  costs: Cents
  /** What this segment adds to the assessment base under its cap. */
  base: Cents
  percent: number
  allowance: Cents
}
export interface ResearchResult {
  segments: SegmentResult[]
  persons: PersonResult[]
  contracts: { percent: number; amount: Cents }[]
  assets: AssetResult[]
  projects: ProjectResult[]
  costs: Cents
  base: Cents
  /** Before the limits for de minimis aid and for each project. */
  gross: Cents
  deMinimis: { value: Cents; room: Cents; cut: Cents }
  allowance: Cents
}

/** Caps grow over time and include what the earlier part of the year has used (BMF Rn. 169, 173). */
function underCaps(segments: Segment[], costs: Cents[], sme: boolean, capShare: Cents | null): SegmentResult[] {
  let used = 0
  return segments.map((s, i) => {
    const next = Math.max(used, Math.min(used + costs[i]!, s.cap, capShare ?? s.cap))
    const base = next - used
    used = next
    const percent = rates.ratePercent + (sme ? s.smePercent : 0)
    return { ...s, costs: costs[i]!, base, percent, allowance: mulDiv(base, percent, 100) }
  })
}

export function research(i: ResearchInput): ResearchResult {
  const segments = segmentsOf(i.year)
  const segmentOf = (from: IsoDate) => segments.find((s) => s.from === from) ?? segments[0]!
  const persons = i.persons.map((p) => personResult(p, segmentOf(p.segment).hour))
  const contracts = i.contracts.map((c) => ({ percent: contractPercent(c, i.year) }))
  const assets = i.assets.map((a) => assetResult(a, i.projects.find((p) => p.id === a.project), i.year))
  /** Own work of a sole trader is de minimis aid; pay of partners was until March 2024. */
  const small = (kind: CostKind) => kind === 'own' || (kind === 'partner' && i.year.end < rates.deMinimis.partnersUntil)

  const cells = i.projects.flatMap((project) => segments.map((segment) => {
    const here = (x: { project: number; segment: IsoDate }) => x.project === project.id && segmentOf(x.segment) === segment
    const funded = noCosts()
    for (const f of i.fundings) if (here(f)) funded[f.kind] += f.costs
    const costs = noCosts()
    i.persons.forEach((p, n) => segmentOf(p.segment) === segment && persons[n]!.parts.forEach((x) => x.project === project.id && (costs[p.kind] += x.amount)))
    i.assets.forEach((a, n) => here(a) && (costs.assets += assets[n]!.amount))
    for (const kind of ['wages', 'own', 'partner', 'assets'] as const) {
      funded[kind] = Math.min(funded[kind], costs[kind])
      costs[kind] -= funded[kind]
    }
    const orders = i.contracts.map((c, n) => ({ ...c, percent: contracts[n]!.percent })).filter(here)
    const fees = sum(orders.map((c) => c.fee))
    funded.contract = Math.min(funded.contract, fees)
    const paidByOthers = allocate(funded.contract, orders.map((c) => c.fee))
    costs.contract = sum(orders.map((c, n) => mulDiv(c.fee - paidByOthers[n]!, c.percent, 100)))
    const lump = project.start >= rates.overhead.projectsFrom ? rates.overhead.percent : 0
    const own = sum(kinds.filter(small).map((k) => costs[k]))
    const rest = sum(kinds.map((k) => costs[k])) - own
    const overhead = { own: mulDiv(own, lump, 100), rest: mulDiv(rest, lump, 100) }
    return { project: project.id, segment, costs, funded, overhead: overhead.own + overhead.rest, total: own + rest + overhead.own + overhead.rest, own: own + overhead.own }
  }))

  const ladder = (of: (c: (typeof cells)[number]) => Cents) => underCaps(segments, segments.map((s) => sum(cells.filter((c) => c.segment === s).map(of))), i.sme, i.capShare)
  const result = ladder((c) => c.total)
  const gross = sum(result.map((s) => s.allowance))
  const value = gross - sum(ladder((c) => c.total - c.own).map((s) => s.allowance))
  const room = Math.max(0, euro(rates.deMinimis.limit) - i.deMinimis)
  const cut = Math.max(0, value - room)

  const limit = euro(rates.aidLimit.findLast((l) => l.from <= i.year.end)!.limit)
  const weights = i.projects.map((p) => sum(cells.filter((c) => c.project === p.id).map((c) => c.total * (rates.ratePercent + (i.sme ? c.segment.smePercent : 0)))))
  const shares = allocate(gross - cut, weights)
  const projects = i.projects.map((p, n): ProjectResult => {
    const own = cells.filter((c) => c.project === p.id)
    const add = (key: 'costs' | 'funded') => Object.fromEntries(kinds.map((k) => [k, sum(own.map((c) => c[key][k]))])) as Costs
    const allowance = Math.min(shares[n]!, Math.max(0, limit - p.aid))
    return { id: p.id, costs: { ...add('costs'), overhead: sum(own.map((c) => c.overhead)) }, funded: add('funded'), total: sum(own.map((c) => c.total)), allowance, limit, cut: shares[n]! - allowance }
  })
  return {
    segments: result, persons, assets, projects, gross, contracts: i.contracts.map((c, n) => ({ ...contracts[n]!, amount: mulDiv(c.fee, contracts[n]!.percent, 100) })),
    costs: sum(result.map((s) => s.costs)), base: sum(result.map((s) => s.base)), deMinimis: { value, room, cut }, allowance: sum(projects.map((p) => p.allowance)),
  }
}

/** The allowance counts in full against the next first assessment and is paid out beyond it; on request the prepayments of that year go down first (§ 10 Abs. 1, 2a FZulG). */
export function credit(i: { tax: Cents; prepaid: Cents; allowance: Cents; reduce: boolean }): { prepaid: Cents; refundNow: Cents; /** Negative: paid back. */ payable: Cents } {
  const refundNow = i.reduce ? Math.min(i.prepaid, i.allowance) : 0
  const prepaid = i.prepaid - refundNow
  return { prepaid, refundNow, payable: i.tax - prepaid - i.allowance }
}

export interface Certificate {
  applied: IsoDate | null
  /** Final decision of the BSFZ. */
  decided: IsoDate | null
}
/** Rule in force since December 2026 for every period that had not lapsed by then (§ 16 Abs. 4 FZulG). */
const extensionFrom = '2026-12-31'
/** Last day to apply for a fiscal year. `open`: a certificate applied for in time is undecided, and the period does not end before that. */
export function filingDeadline(end: IsoDate, certificates: Certificate[]): { due: IsoDate; open: boolean } {
  const due = makeDate(yearOf(end) + rates.filing.years, 12, 31)
  const inTime = due < extensionFrom ? [] : certificates.filter((c) => c.applied && c.applied <= due)
  const later = inTime.filter((c) => c.decided).map((c) => makeDate(yearOf(c.decided!) + rates.filing.afterDecision, 12, 31))
  return { due: [due, ...later].sort().at(-1)!, open: inTime.some((c) => !c.decided) }
}
