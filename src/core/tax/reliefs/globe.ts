import data from '../../../data/steuer/meldungen.json'
import { allocate, type Cents, percentOf, round, sum } from '../../money.ts'
import { globeItems, type ItemGroup, type ItemId } from './globeItems.ts'
import type { HarbourResult } from './minimumTax.ts'

/** Full calculation of the minimum tax under the MinStG: unit, state, group. */
const rules = data.minimumTax
export const unitKinds = {
  company: 'Geschäftseinheit', minority: 'Im Minderheitseigentum, § 55', venture: 'Joint Venture, § 67', investment: 'Investmenteinheit, § 72', stateless: 'Staatenlos, § 53 Abs. 2', excluded: 'Ausgeschlossene Einheit, § 5',
} as const
export type UnitKind = keyof typeof unitKinds
/** How a unit is treated for tax, and what makes one an excluded unit. */
export const unitForms = { plain: 'Eigenständige Gesellschaft', main: 'Stammhaus einer Betriebsstätte', branch: 'Betriebsstätte', transparent: 'Steuertransparent', reverse: 'Umgekehrt hybrid', hybrid: 'Hybrid' } as const
export const excludedForms = { state: 'Staatliche Einheit', international: 'Internationale Organisation', nonprofit: 'Ohne Erwerbszweck', pension: 'Pensionseinheit', fund: 'Investmentfonds als oberste Muttergesellschaft', property: 'Immobilieninvestmentvehikel als oberste Muttergesellschaft', held: 'Vermögen einer ausgeschlossenen Einheit, § 5 Abs. 2 Nr. 1', exempt: 'Ausgenommene Erträge, § 5 Abs. 2 Nr. 2' } as const
export interface Correction {
  item: ItemId
  amount: Cents
  /** The other unit the income or tax comes from or goes to. */
  other: string
  note: string
}
export interface Holding {
  unit: string
  /** Percent of the profit rights. */
  share: number
}
export interface GlobeUnit {
  id: string
  name: string
  country: string
  tin: string
  kind: UnitKind
  form: keyof typeof unitForms | keyof typeof excludedForms
  /** Name of the group in minority ownership or of the joint venture; empty: the unit stands for itself. */
  part: string
  /** Who of the group holds it; empty for the ultimate parent. */
  holders: Holding[]
  revenue: Cents
  /** Net income before consolidation, after taxes (§ 15). */
  income: Cents
  /** Income taxes in it, current and deferred (§ 19). */
  taxExpense: Cents
  current: Cents
  deferred: Cents
  /** Rate at which the deferred taxes are booked. */
  deferredRate: number
  corrections: Correction[]
  payroll: Cents
  /** Average of the book values at both ends of the year. */
  assets: Cents
  employees: number
  /** Income in the year that is calculated again, for the case without income this year (§ 54 Abs. 4 Satz 2). */
  earlier: Cents
}
export const recalculationLaws = { property: '§ 36 Abs. 1: Verkauf von Grundbesitz', deferred: '§ 50a: Nachversteuerte latente Steuern', less: '§ 52 Abs. 2, 3: Weniger Steuern, Verlustrücktrag', unpaid: '§ 52 Abs. 6: Nach drei Jahren nicht bezahlt', deemed: '§ 71 Abs. 5: Offene fiktive Ausschüttungssteuer', leaving: '§ 71 Abs. 7: Ausscheiden einer Einheit' } as const
/** An earlier year that has to be calculated again (§ 57 Abs. 1). */
export interface Recalculation {
  year: number
  law: keyof typeof recalculationLaws
  income: Cents
  taxes: Cents
  allowance: Cents
  incomeChange: Cents
  taxChange: Cents
}
export interface GlobeState {
  country: string
  /** Rules that are recognised there for the year (§ 99 Abs. 5). */
  iir: boolean
  utpr: boolean
  /** Recognised national top-up tax of the state: counted against the amount (§ 54 Abs. 2) or safe harbour (§ 81). */
  nationalRule: 'none' | 'credit' | 'harbour'
  national: Cents
  /** Accounting standard of the national tax, empty: the one of the group. */
  standard: string
  /** Request for the country report test (§ 84), as long as it was made without a gap. */
  report: boolean
  /** Request for the de-minimis exclusion (§ 56). */
  small: boolean
  /** The two years before; null: no unit there. */
  before: ({ revenue: Cents; income: Cents; result: Cents } | null)[]
  /** No substance allowance (§ 58 Abs. 2). */
  noAllowance: boolean
  /** § 46: pay the additional amount now or carry it forward. */
  payLoss: boolean
  /** Negative taxes carried forward from earlier years (§ 46 Abs. 3, § 54 Abs. 3). */
  carried: Cents
  /** Deferred claim from the loss election (§ 51) at the start of the year; null: not chosen. */
  lossClaim: Cents | null
  recalculations: Recalculation[]
}
export const filingRoles = { GIR401: 'Oberste Muttergesellschaft, Austausch mit anderen Staaten', GIR402: 'Beauftragte Einheit, Austausch mit anderen Staaten', GIR403: 'Für Deutschland beauftragte Einheit', GIR404: 'Geschäftseinheit für sich', GIR405: 'Andere' } as const
/** Definition of the group accounts, § 7 Abs. 21 MinStG and Article 10.1 of the model rules. */
export const accountBases = { GIR501: 'Konzernabschluss nach anerkanntem Standard', GIR502: 'Einzelabschluss mit Betriebsstätten im Ausland', GIR503: 'Anderer Standard, angepasst', GIR504: 'Kein Abschluss, fiktiv aufgestellt' } as const
/** Head of the Mindeststeuer-Bericht. */
export interface Filing {
  unit: string
  role: keyof typeof filingRoles
  group: string
  basis: keyof typeof accountBases
  standard: string
  info: string
}
export interface Globe {
  filing: Filing
  units: GlobeUnit[]
  states: GlobeState[]
  /** Transition for minor activity abroad is used (§ 83). */
  minor: boolean
  /** The state of the parent has a recognised side-by-side (§ 81a) or parent regime (§ 81b, § 89). */
  parentRegime: 'none' | 'side' | 'parent'
  /** Nominal rate of the state of the parent in percent, for § 89. */
  parentRate: number
}
export const emptyUnit = (id: string, country = 'DE'): GlobeUnit => ({ id, name: '', country, tin: '', kind: 'company', form: 'plain', part: '', holders: [], revenue: 0, income: 0, taxExpense: 0, current: 0, deferred: 0, deferredRate: 30, corrections: [], payroll: 0, assets: 0, employees: 0, earlier: 0 })
export const emptyGlobeState = (country: string): GlobeState => ({ country, iir: country === 'DE', utpr: country === 'DE', nationalRule: country === 'DE' ? 'credit' : 'none', national: 0, standard: '', report: false, small: false, before: [null, null], noAllowance: false, payLoss: false, carried: 0, lossClaim: null, recalculations: [] })
export const emptyGlobe = (): Globe => ({ filing: { unit: '', role: 'GIR401', group: '', basis: 'GIR501', standard: 'HGB', info: '' }, units: [], states: [], minor: false, parentRegime: 'none', parentRate: 0 })
export const minimumRate = rules.rate

export const itemSum = (corrections: Correction[], ...groups: ItemGroup[]): Cents => sum(corrections.filter((c) => groups.includes(globeItems[c.item][0])).map((c) => c.amount))
export interface UnitFigures {
  income: Cents
  taxes: Cents
  /** Adjusted deferred taxes in the taxes (§ 50) and what the recast to 15 % took away. */
  deferred: Cents
  recast: Cents
}
/** Income of a unit (§§ 15 to 43) and its adjusted covered taxes (§§ 44 to 52). */
export function unitFigures(u: GlobeUnit, lossElection = false): UnitFigures {
  const base = lossElection ? 0 : u.deferred + itemSum(u.corrections, 'before')
  const recast = u.deferredRate > minimumRate ? base - round((base * minimumRate) / u.deferredRate) : 0
  const deferred = lossElection ? 0 : base - recast + itemSum(u.corrections, 'after')
  return { income: u.income + u.taxExpense + itemSum(u.corrections, 'base', 'income'), taxes: u.current + itemSum(u.corrections, 'moved', 'current') + deferred, deferred, recast }
}
/** Four decimals, § 53 Abs. 1 Satz 2: 0.1234. */
export const effectiveRate = (income: Cents, taxes: Cents): number => (income > 0 ? round(taxes / income, 4) : 0)
const topUpOf = (income: Cents, taxes: Cents, allowance: Cents) => {
  const rate = Math.max(0, round(minimumRate / 100 - effectiveRate(income, Math.max(0, taxes)), 4))
  return income > 0 ? round(rate * Math.max(0, income - allowance)) : 0
}

export type Relief = 'report' | 'small' | 'national' | null
export interface BlockResult {
  key: string
  country: string
  kind: UnitKind
  name: string
  /** `extra`: part of the top-up amount from the additional amounts. */
  units: { unit: GlobeUnit; income: Cents; taxes: Cents; topUp: Cents; extra: Cents }[]
  revenue: Cents
  income: Cents
  taxes: Cents
  /** § 53: null without income. */
  rate: number | null
  topUpRate: number
  payroll: Cents
  assets: Cents
  allowance: Cents
  excess: Cents
  /** § 54 Abs. 2 before additions. */
  regular: Cents
  /** Additional amounts, § 46 and § 57. */
  additional: Cents
  recalculated: Cents
  national: Cents
  relief: Relief
  topUp: Cents
  /** Carried into the next year: negative taxes and the claim from the loss election. */
  carry: Cents
  carryNew: Cents
  carryUsed: Cents
  lossClaim: Cents | null
  average: { revenue: Cents; income: Cents } | null
}
/** Share of one unit in the profit of another along all lines of holdings, 0 to 1. */
export function shareIn(units: GlobeUnit[], holder: string, unit: string, seen: string[] = []): number {
  if (holder === unit) return 1
  if (seen.includes(unit)) return 0
  return sum((units.find((u) => u.id === unit)?.holders ?? []).map((h) => (h.share / 100) * shareIn(units, holder, h.unit, [...seen, unit])))
}
/** Share of a parent in the top-up amount of a unit, from its share in the profit. The amount of an investment unit counts only the share of the group (§ 72 Abs. 1, 2), so of that a parent has the part that runs through it. */
export function inclusion(units: GlobeUnit[], parent: string, unit: GlobeUnit, share: number): number {
  const top = parentOf(units)
  if (unit.kind !== 'investment' || !top) return share
  return (share * shareIn(units, top.id, parent)) / (shareIn(units, top.id, unit.id) || 1)
}
export const parentOf = (units: GlobeUnit[]): GlobeUnit | undefined => units.find((u) => u.holders.length === 0 && u.kind !== 'excluded')
const blockKey = (u: GlobeUnit) => [u.country, u.kind, u.kind === 'investment' ? '' : u.kind === 'company' ? '' : u.part || u.id].join('|')

const own = (g: Globe, country: string): GlobeState => {
  const s = g.states.find((x) => x.country === country)
  return { ...emptyGlobeState(country), nationalRule: s?.nationalRule === 'harbour' ? 'harbour' : 'none', standard: s?.standard ?? '' }
}
/** Rate and top-up amount of the units of a state that are calculated together. */
function block(g: Globe, key: string, units: GlobeUnit[], year: number, harbour: HarbourResult | null): BlockResult {
  const { country, kind, part: name } = units[0]!
  // The state's own typed figures belong to its ordinary units; the others are calculated as if they were a group of their own.
  const s = kind === 'company' ? (g.states.find((x) => x.country === country) ?? emptyGlobeState(country)) : own(g, country)
  const top = parentOf(g.units)
  const portion = (u: GlobeUnit) => (kind === 'investment' && top ? shareIn(g.units, top.id, u.id) : 1)
  const rows = units.map((unit) => {
    const f = unitFigures(unit, s.lossClaim !== null)
    return { unit, income: round(f.income * portion(unit)), taxes: round(f.taxes * portion(unit)), topUp: 0, extra: 0 }
  })
  const income = sum(rows.map((r) => r.income))
  const revenue = sum(units.map((u) => u.revenue))
  let taxes = sum(rows.map((r) => r.taxes))
  let lossClaim = s.lossClaim
  if (lossClaim !== null) {
    const used = income > 0 ? Math.min(lossClaim, percentOf(income, minimumRate)) : percentOf(income, minimumRate)
    taxes += Math.max(0, used)
    lossClaim -= used
  }
  let carry = 0
  let additional = 0
  const carryUsed = income > 0 && taxes > 0 ? Math.min(s.carried, taxes) : 0
  if (income > 0) {
    if (taxes < 0) [carry, taxes] = [-taxes, 0]
    taxes -= carryUsed
  } else {
    const missing = percentOf(income, minimumRate) - taxes
    if (taxes < 0 && missing > 0 && s.payLoss) additional = missing
    else if (taxes < 0 && missing > 0) [carry, taxes] = [missing, taxes + missing]
  }
  const payroll = round(sum(units.map((u) => u.payroll * portion(u))))
  const assets = round(sum(units.map((u) => u.assets * portion(u))))
  const allowance = s.noAllowance ? 0 : substance(payroll, assets, year)
  const topUpRate = income > 0 ? Math.max(0, round(minimumRate / 100 - effectiveRate(income, taxes), 4)) : 0
  const regular = topUpOf(income, taxes, allowance)
  const recalculated = sum(s.recalculations.map((r) => Math.max(0, topUpOf(r.income + r.incomeChange, r.taxes + r.taxChange, r.allowance) - topUpOf(r.income, r.taxes, r.allowance))))
  const years = [{ revenue, income }, ...s.before.filter((b) => b !== null)]
  const average = { revenue: round(sum(years.map((y) => y.revenue)) / years.length), income: round(sum(years.map((y) => y.income)) / years.length) }
  const small = s.small && kind !== 'stateless' && kind !== 'investment' && average.revenue < rules.small.revenue * 100 && average.income < rules.small.profit * 100
  // A tax of Germany itself does not count against its own amount (§ 93).
  const national = country === 'DE' || s.nationalRule !== 'credit' ? 0 : s.national
  const relief: Relief = s.report && kind === 'company' && harbour?.ok ? 'report' : small ? 'small' : s.nationalRule === 'harbour' && country !== 'DE' ? 'national' : null
  const total = Math.max(0, regular + recalculated + additional - national)
  const topUp = relief ? 0 : total
  // § 54 Abs. 4 and § 57 Abs. 3: by income, the amount after a loss by the missing taxes.
  const late = Math.min(additional, topUp)
  const byIncome = rows.map((r) => Math.max(0, r.income))
  const main = allocate(topUp - late, income > 0 || !recalculated ? byIncome : units.map((u) => Math.max(0, u.earlier)))
  const byLoss = allocate(late, rows.map((r) => (r.taxes < 0 ? Math.max(0, percentOf(r.income, minimumRate) - r.taxes) : 0)))
  const extra = allocate(Math.min(recalculated, topUp - late), main)
  rows.forEach((r, n) => {
    r.topUp = main[n]! + byLoss[n]!
    r.extra = extra[n]! + byLoss[n]!
  })
  return {
    key, country, kind, name, units: rows, revenue, income, taxes, rate: income > 0 ? effectiveRate(income, taxes) : null, topUpRate, payroll, assets, allowance, excess: Math.max(0, income - allowance), regular, additional, recalculated,
    national, relief, topUp, carry: carry + s.carried - carryUsed, carryNew: carry, carryUsed, lossClaim, average: s.small ? average : null,
  }
}
/** Substance allowance with the rates of the year in which the financial year begins, §§ 58, 62 MinStG. */
export function substance(payroll: Cents, assets: Cents, year: number): Cents {
  const rate = (list: Record<string, number>) => list[year] ?? 5
  return percentOf(payroll, rate(rules.payroll)) + percentOf(assets, rate(rules.assets))
}

export interface Charge {
  parent: GlobeUnit
  block: string
  unit: GlobeUnit
  /** Share of the parent after what a parent further down is charged with (§§ 9, 10). */
  share: number
  amount: Cents
}
export interface GlobeResult {
  blocks: BlockResult[]
  /** National top-up tax of Germany, § 90. */
  national: Cents
  /** Charges of all parents with a recognised rule; those in Germany make the primary tax. */
  charges: Charge[]
  primary: Cents
  /** What no parent is charged with, § 11, in all and by block. */
  rest: Cents
  restBy: Record<string, Cents>
  /** Share of Germany in it, § 12. */
  quota: number
  secondary: Cents
  /** Tax of each unit in Germany. */
  payable: { unit: GlobeUnit; national: Cents; primary: Cents; secondary: Cents }[]
  total: Cents
}

/** Which parents are charged, § 8: the ultimate one first, those in partial ownership always, others if nobody above them is. */
export function chargedParents(g: Globe): GlobeUnit[] {
  const recognised = (country: string) => country === 'DE' || g.states.some((s) => s.country === country && s.iir)
  const share = (a: string, b: string) => shareIn(g.units, a, b)
  const top = parentOf(g.units)
  if (!top) return []
  const parents = g.units.filter((u) => ['company', 'minority'].includes(u.kind) && recognised(u.country) && (u === top || g.units.some((x) => x.holders.some((h) => h.unit === u.id))))
  const partial = (u: GlobeUnit) => u !== top && share(top.id, u.id) < 0.8 - 1e-9
  const charged = parents.filter((u) => u === top)
  // From the top down: a parent counts only if none that controls it is charged already.
  const down = parents.filter((u) => u !== top).toSorted((a, b) => depth(g.units, a) - depth(g.units, b))
  for (const u of down) {
    const above = charged.filter((p) => (partial(u) ? partial(p) && share(p.id, u.id) > 1 - 1e-9 : !partial(p) && (p === top || share(p.id, u.id) > 0.5)))
    if (!above.length) charged.push(u)
  }
  return charged
}
const depth = (units: GlobeUnit[], u: GlobeUnit, seen: string[] = []): number =>
  seen.includes(u.id) || !u.holders.length ? 0 : 1 + Math.max(...u.holders.map((h) => { const p = units.find((x) => x.id === h.unit); return p ? depth(units, p, [...seen, u.id]) : 0 }))

/** The whole calculation; `harbours`: tests with the country report by state. */
export function calculateGlobe(g: Globe, year: number, harbours: Record<string, HarbourResult> = {}): GlobeResult {
  const groups = Map.groupBy(g.units.filter((u) => u.kind !== 'excluded'), blockKey)
  const blocks = [...groups].map(([key, units]) => block(g, key, units, year, harbours[units[0]!.country] ?? null)).toSorted((a, b) => a.country.localeCompare(b.country) || a.key.localeCompare(b.key))
  const top = parentOf(g.units)
  const charged = chargedParents(g)
  const ids = new Set(charged.map((p) => p.id))
  // Share of a parent in a unit without the lines on which another charged parent stands in between (§ 10).
  const direct = (parent: string, unit: string, seen: string[] = []): number =>
    parent === unit ? 1 : ids.has(unit) || seen.includes(unit) ? 0 : sum((g.units.find((u) => u.id === unit)?.holders ?? []).map((h) => (h.share / 100) * direct(parent, h.unit, [...seen, unit])))
  const foreign = (b: BlockResult) => b.country !== 'DE'
  const side = g.parentRegime === 'side' && year >= 2026
  // Germany's own amount is the national tax; with § 93 nothing of it is left for the primary tax.
  const low = blocks.filter((b) => foreign(b) && b.topUp > 0).flatMap((b) => b.units.filter((r) => r.topUp > 0).map((r) => ({ block: b, unit: r.unit, amount: side ? r.extra : r.topUp, extra: r.extra })))
  const charges = charged.flatMap((parent) => low.flatMap((r): Charge[] => {
    const share = inclusion(g.units, parent.id, r.unit, direct(parent.id, r.unit.id))
    return share > 0 && r.amount > 0 ? [{ parent, block: r.block.key, unit: r.unit, share, amount: round(r.amount * share) }] : []
  }))
  const primary = sum(charges.filter((c) => c.parent.country === 'DE').map((c) => c.amount))
  const home = blocks.filter((b) => !foreign(b))
  const national = g.minor ? 0 : sum(home.map((b) => b.topUp))
  // § 11 Abs. 2: nothing is left where every line of the ultimate parent runs through a charged parent.
  const restBy: Record<string, Cents> = {}
  if (!g.minor && year >= 2025 && top && !ids.has(top.id)) for (const r of low) {
    if (direct(top.id, r.unit.id) < 1e-9) continue
    const amount = r.block.country === top.country && g.parentRegime === 'parent' ? r.extra : r.amount
    const left = (r.block.kind === 'venture' ? round(amount * shareIn(g.units, top.id, r.unit.id)) : amount) - sum(charges.filter((c) => c.unit === r.unit).map((c) => c.amount))
    if (left > 0) restBy[r.block.key] = (restBy[r.block.key] ?? 0) + left
  }
  const rest = sum(Object.values(restBy))
  const active = (u: GlobeUnit) => !['investment', 'excluded', 'venture'].includes(u.kind)
  const states = new Set(['DE', ...g.states.filter((s) => s.utpr).map((s) => s.country)])
  const there = g.units.filter((u) => active(u) && states.has(u.country))
  const here = there.filter((u) => u.country === 'DE')
  const quote = (some: GlobeUnit[], all: GlobeUnit[]) => {
    const [people, things] = [sum(all.map((u) => u.employees)), sum(all.map((u) => u.assets))]
    return (people ? sum(some.map((u) => u.employees)) / people : 0) * 0.5 + (things ? sum(some.map((u) => u.assets)) / things : 0) * 0.5
  }
  const quota = quote(here, there)
  const secondary = round(rest * quota)
  const parts = allocate(secondary, here.map((u) => quote([u], here)))
  const units = g.units.filter((u) => u.country === 'DE' && u.kind !== 'excluded')
  const payable = units.map((unit) => ({
    unit, national: g.minor ? 0 : sum(home.flatMap((b) => b.units.filter((r) => r.unit === unit).map((r) => r.topUp))), primary: sum(charges.filter((c) => c.parent === unit).map((c) => c.amount)), secondary: here.includes(unit) ? (parts[here.indexOf(unit)] ?? 0) : 0,
  }))
  return { blocks, national, charges, primary, rest, restBy, quota, secondary, payable, total: national + primary + secondary }
}
