import type { IsoDate } from '../dates.ts'
import { type Cents, percentOf, round } from '../money.ts'
import type { EmployeeRecord } from './record.ts'
import type { Tariff } from './tariff.ts'

/** Pay of civil servants beside the basic pay. The laws come as data (besoldung.json): no tables in here. */

/** Entry level of the career: einfacher, mittlerer, gehobener, höherer Dienst. */
export const careers = { e: 'Einfacher Dienst, Laufbahngruppe 1.1', m: 'Mittlerer Dienst, Laufbahngruppe 1.2', g: 'Gehobener Dienst, Laufbahngruppe 2.1', h: 'Höherer Dienst, Laufbahngruppe 2.2' } as const
export type Career = keyof typeof careers
export type Official = NonNullable<EmployeeRecord['official']>

interface FamilyRule {
  /** `child`: for the n-th child, `from` ≤ n ≤ `to`. All rules that fit are added up. */
  part: 'single' | 'partner' | 'child'
  from?: number
  to?: number
  groups?: string[]
  amount?: Cents
  /** By Mietenstufe or Ortsklasse I to VII. */
  regions?: Cents[]
  /** By group and step. */
  steps?: Record<string, Cents[]>
  careers?: Career[]
}
type Share = { groups?: string[]; candidates?: boolean }
export interface OfficialVersion {
  from: IsoDate
  /** Paid under reserve: no law yet. */
  pending?: boolean
  hours?: number
  amounts: Record<string, (Cents | null)[]>
  candidates: Record<string, Cents[]>
  family: FamilyRule[]
  structural: { name: string; careers?: Career[]; groups?: string[]; amount: Cents }[]
  posts: { id: string; group: string; note: string; amount: Cents }[]
}
export interface MonthlyBonus {
  kind: 'monthly'
  name: string
  rule: string
  percent: { percent: number }[]
  /** `base`: basic pay and Amtszulage; `all`: with family and structural supplement. */
  of: 'base' | 'all'
  perChild?: Cents
  july?: { groups: string[]; amount: Cents }
}
export interface YearlyBonus {
  kind: 'yearly'
  month: number
  name: string
  rule: string
  /** A twelfth of the pay of every month, in percent; `family` for the family supplement. */
  percent?: (Share & { percent: number })[]
  family?: number
  plus?: (Share & { amount: Cents })[]
  perChild?: Cents
  /** Or fixed amounts. */
  fixed?: (Share & { amount: Cents })[]
  children?: { from: number; to?: number; amount: Cents }[]
}
export interface OfficialLaw {
  id: string
  state: string
  name: string
  law: string
  hours: number
  regions?: 'Mietenstufe' | 'Ortsklasse'
  /** The amount for the first child contains that of the partner. */
  stages?: boolean
  months: number[]
  capacity: { percent: number; perFiveYears?: number; most?: number; rule: string } | null
  bonus?: MonthlyBonus | YearlyBonus
  savings?: Cents
  savingsCandidates?: Cents
  sources: { name: string; url: string }[]
  notes: string[]
  versions: OfficialVersion[]
}

export const newOfficial = (): Official => ({ career: 'm', partner: 'none', children: 0, before: 0, region: null, uncut: false, structural: true, post: null, capacity: null, health: 'private', aid: 0, levy: null })
export const isCandidate = (group: string): boolean => group.startsWith('Anwärter')
export const lawVersion = (law: OfficialLaw, date: IsoDate): OfficialVersion | undefined => law.versions.findLast((v) => v.from <= date)

export function lawTariff(l: OfficialLaw): Tariff {
  const versions = l.versions.map((v) => ({ from: v.from, ...(v.hours ? { hours: v.hours } : {}), ...(v.pending ? { pending: true } : {}), amounts: { ...v.amounts, ...v.candidates } }))
  return { id: l.id, name: l.name, unit: 'month', agreement: null, official: true, groups: Object.keys(versions.at(-1)!.amounts), steps: [{ months: l.months }], stepFrom: 'month', up: 'keep', timeUp: 'keep', hours: l.hours, versions, note: l.notes.join(' '), source: l.sources[0]! }
}

/** "Besoldungsgruppe A 9, Stufe 5"; groups of the B table and candidates have no steps. */
export const officialPlace = (group: string, step: number): string => (isCandidate(group) ? group : `Besoldungsgruppe ${group}${group.startsWith('B') ? '' : `, Stufe ${step}`}`)

const fits = <T>(list: T[] | undefined, value: T) => !list || list.includes(value)
const pick = <R extends Share>(rules: R[] | undefined, group: string): R | undefined => rules?.find((r) => (r.candidates ? isCandidate(group) : r.groups ? r.groups.includes(group) : true))

interface Place {
  group: string
  step: number
}
/** Family supplement of a full-time post: for the spouse, and for the children paid here. */
export function familySupplement(law: OfficialLaw, v: OfficialVersion, o: Official, { group, step }: Place): { partner: Cents; children: Cents } {
  const rules = v.family.filter((r) => fits(r.groups, group) && fits(r.careers, o.career))
  const worth = (r: FamilyRule) => r.regions?.[(o.region ?? 1) - 1] ?? r.steps?.[group]?.[step - 1] ?? r.amount ?? 0
  const sum = (test: (r: FamilyRule) => boolean) => rules.reduce((n, r) => (test(r) ? n + worth(r) : n), 0)
  const own = sum((r) => r.part === (o.partner === 'none' ? 'single' : 'partner'))
  let children = 0
  for (let n = o.before + 1; n <= o.before + o.children; n++) children += sum((r) => r.part === 'child' && (r.from ?? 1) <= n && n <= (r.to ?? Infinity))
  return { partner: law.stages && !o.before && o.children ? 0 : o.partner === 'half' ? round(own / 2) : own, children }
}
export const needsRegion = (v: OfficialVersion): boolean => v.family.some((r) => r.regions)

/** Percentage of the lost pay that somebody of limited capacity gets on top. */
export function capacityPercent(law: OfficialLaw, years: number): number | null {
  const c = law.capacity
  return c && c.percent + Math.min(c.most ?? 0, Math.floor(years / 5) * (c.perFiveYears ?? 0))
}

export interface OfficialPart {
  nr: '1470' | '1471' | '1472' | '1473' | '1476'
  name: string
  amount: Cents
}
/** Everything a month brings beside the basic pay; `share`: hours of a full-time post. */
export function officialParts(law: OfficialLaw, o: Official, place: Place, date: IsoDate, share: number): OfficialPart[] {
  const v = lawVersion(law, date)
  if (!v) return []
  const family = familySupplement(law, v, o, place)
  const full = Math.min(share, 1)
  const parts: (OfficialPart & { whole: Cents })[] = []
  const add = (nr: OfficialPart['nr'], name: string, whole: Cents, part = full) => void (whole && parts.push({ nr, name, whole, amount: round(whole * part) }))
  add('1470', 'Familienzuschlag', family.partner, o.uncut && o.partner === 'half' ? 1 : full)
  add('1471', o.children === 1 ? 'Familienzuschlag für ein Kind' : `Familienzuschlag für ${o.children} Kinder`, family.children, o.uncut ? 1 : full)
  if (o.structural && !isCandidate(place.group)) for (const s of v.structural) if (fits(s.careers, o.career) && fits(s.groups, place.group)) add('1472', s.name, s.amount)
  add('1473', 'Amtszulage', v.posts.find((p) => p.id === o.post && p.group === place.group)?.amount ?? 0)
  const percent = o.capacity ? capacityPercent(law, o.capacity.years) : null
  if (percent && full < 1) {
    const basic = v.amounts[place.group]?.[place.step - 1] ?? 0
    const lost = parts.reduce((n, p) => n + p.whole - p.amount, basic - round(basic * full))
    parts.push({ nr: '1476', name: 'Zuschlag bei begrenzter Dienstfähigkeit', whole: 0, amount: percentOf(lost, percent) })
  }
  return parts.map(({ whole: _, ...p }) => p)
}

const childBonus = (o: Official, amount: Cents) => o.children * amount
/** Special payment of a month from the pay it is taken from; `paid`: share of the month with pay. */
export function monthlyBonus(b: MonthlyBonus, o: Official, group: string, pay: { base: Cents; rest: Cents }, month: string, share: number, paid: number): { amount: Cents; how: string[] } {
  const { percent } = b.percent[0]!
  const base = b.of === 'all' ? pay.base + pay.rest : pay.base
  const children = round(childBonus(o, b.perChild ?? 0) * paid)
  const july = month.endsWith('-07') && b.july?.groups.includes(group) ? round(b.july.amount * Math.min(1, share)) : 0
  const euro = (n: Cents) => `${(n / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`
  return { amount: percentOf(base, percent) + children + july, how: [`${percent.toLocaleString('de-DE')} % von ${euro(base)}`, ...(children ? [`Kinder: ${euro(children)}`] : []), ...(july ? [`Festbetrag im Juli: ${euro(july)}`] : []), b.rule] }
}

/** What a month counts for in the yearly special payment. */
export interface BonusMonth {
  group: string
  /** Basic pay and supplements, and the family supplement. */
  pay: Cents
  family: Cents
  children: number
  /** Paid on every day. */
  whole: boolean
  share: number
}
export function yearlyBonus(b: YearlyBonus, o: Official, months: BonusMonth[], last: { group: string; share: number }): { amount: Cents; how: string[] } {
  const euro = (n: Cents) => `${(n / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`
  if (b.fixed) {
    const own = round((pick(b.fixed, last.group)?.amount ?? 0) * Math.min(1, last.share))
    let children = 0
    for (let n = o.before + 1; n <= o.before + o.children; n++) children += b.children?.find((c) => c.from <= n && n <= (c.to ?? Infinity))?.amount ?? 0
    children = round(children * (o.uncut ? 1 : Math.min(1, last.share)))
    return { amount: own + children, how: [`Festbetrag ${euro(own)}`, ...(children ? [`Kinder: ${euro(children)}`] : []), b.rule] }
  }
  // Every percentage applies to the sum of its months, so that cents are rounded once.
  const sums = new Map<number, Cents>()
  let [plus, children] = [0, 0]
  for (const m of months) {
    const percent = pick(b.percent, m.group)?.percent ?? 0
    sums.set(percent, (sums.get(percent) ?? 0) + m.pay)
    if (b.family) sums.set(b.family, (sums.get(b.family) ?? 0) + m.family)
    if (m.whole) plus += round((b.plus?.find((r) => (r.candidates ? isCandidate(m.group) : r.groups?.includes(m.group)))?.amount ?? 0) * Math.min(1, m.share))
    if (m.pay || m.family) children += m.children * (b.perChild ?? 0)
  }
  const parts = [...sums].filter(([, sum]) => sum)
  return {
    amount: parts.reduce((n, [percent, sum]) => n + round((sum * percent) / 1200), 0) + plus + children,
    how: [...parts.map(([percent, sum]) => `${percent.toLocaleString('de-DE')} % von einem Zwölftel aus ${euro(sum)}`), ...(plus ? [`Erhöhungsbetrag: ${euro(plus)}`] : []), ...(children ? [`Kinder: ${euro(children)}`] : []), b.rule],
  }
}
