import { addDays, diffDays } from '../../dates.ts'
import { allocate, type Cents, percentOf, sum } from '../../money.ts'
import { co2Split, type Co2Split } from './co2.ts'
import type { CostKey } from './costs.ts'
import { consumption, degreeDays, type Meter, type Stay } from './meters.ts'
import { estateRate } from './rates.ts'

export interface StatementUnit {
  id: number
  nr: string
  area: number
  mea: number
}
export interface LeaseSpan {
  id: number
  unitId: number
  start: string
  end: string | null
  persons: number
}
/** Somebody in a unit, or nobody: then leaseId is null and the landlord pays. */
export interface Occupancy extends Stay {
  leaseId: number | null
  persons: number
}
export interface CostLine {
  id: string
  /** Number in § 2 BetrKV; null for costs of a WEG that no tenant pays. */
  kind: number | null
  text: string
  amount: Cents
  key: CostKey
  /** For the key "direct". */
  unitId: number | null
  /** Labour in it with VAT, § 35a EStG. */
  services: Cents
  craftsmen: Cents
}
export interface StatementInput {
  from: string
  to: string
  units: StatementUnit[]
  occupancies: Occupancy[]
  lines: CostLine[]
  meters: Meter[]
  /** Percent of the heating cost by consumption. */
  heatShare: number
  /** How the fixed part of the heating is split when tenants change, § 9b Abs. 2 HeizkostenV. */
  basis: 'degree' | 'time'
  co2: { kg: number; cost: Cents; shop: boolean; limits: 0 | 1 | 2 } | null
}
export interface LineResult extends CostLine {
  shares: Cents[]
  /** Quantity behind each share, in the unit of the key. */
  parts: number[]
  estimated: number[]
  noInterim: number[]
  /** § 9a Abs. 2 HeizkostenV: too much is estimated, only the area counts. */
  areaOnly: boolean
  /** CO2 cost the landlord takes before the split. */
  landlordCut: Cents
}
export interface StatementResult {
  occupancies: Occupancy[]
  lines: LineResult[]
  sums: { total: Cents; services: Cents; craftsmen: Cents }[]
  total: Cents
  /** Vacancy and CO2 share. */
  landlord: Cents
  co2: (Co2Split & { kg: number; cost: Cents }) | null
}

/** Who lived in each unit in the period, gaps included. */
export function occupancies(units: { id: number }[], leases: LeaseSpan[], from: string, to: string): Occupancy[] {
  return units.flatMap((u) => {
    const list: Occupancy[] = []
    let day = from
    for (const l of leases.filter((l) => l.unitId === u.id && l.start <= to && (l.end === null || l.end >= from)).sort((a, b) => a.start.localeCompare(b.start))) {
      const start = l.start > day ? l.start : day
      const end = l.end !== null && l.end < to ? l.end : to
      if (start > end) continue
      // Nobody lives there, yet the water runs and the bin is emptied: one person, see BGH 8.1.2013 – VIII ZR 180/12.
      if (start > day) list.push({ unitId: u.id, leaseId: null, from: day, to: addDays(start, -1), persons: 1 })
      list.push({ unitId: u.id, leaseId: l.id, from: start, to: end, persons: l.persons })
      day = addDays(end, 1)
    }
    if (day <= to) list.push({ unitId: u.id, leaseId: null, from: day, to, persons: 1 })
    return list
  })
}

const heatingKinds = [4, 6]
export function settle(i: StatementInput): StatementResult {
  const unit = new Map(i.units.map((u) => [u.id, u]))
  const days = (s: Stay) => diffDays(s.from, s.to) + 1
  const stays = i.occupancies
  const area = sum(i.units.map((u) => u.area))
  const co2 = i.co2 && i.co2.cost > 0 ? { ...co2Split({ ...i.co2, area, from: i.from, to: i.to }), kg: i.co2.kg, cost: i.co2.cost } : null
  const fuel = co2 ? i.lines.find((l) => l.key === 'heat' && heatingKinds.includes(l.kind ?? 0)) : undefined
  const weights = (key: CostKey, unitId: number | null): number[] =>
    stays.map((s) => {
      const u = unit.get(s.unitId)!
      if (key === 'units') return days(s)
      if (key === 'persons') return s.persons * days(s)
      if (key === 'mea') return u.mea * days(s)
      if (key === 'direct') return s.unitId === unitId ? days(s) : 0
      return u.area * days(s)
    })
  const lines = i.lines.map((l): LineResult => {
    const landlordCut = l === fuel ? Math.min(co2!.landlord, l.amount) : 0
    const amount = l.amount - landlordCut
    const base = { ...l, landlordCut, estimated: [] as number[], noInterim: [] as number[], areaOnly: false }
    if (l.key !== 'heat' && l.key !== 'hotWater' && l.key !== 'water') {
      const parts = weights(l.key, l.unitId)
      return { ...base, parts, shares: allocate(amount, parts) }
    }
    const c = consumption(i.meters, stays, l.key, i.units)
    const missing = sum(c.estimated.map((id) => unit.get(id)!.area))
    const areaOnly = sum(c.values) === 0 || missing * 100 > area * estateRate('estimatedArea', i.to)
    const found = { ...base, estimated: c.estimated, noInterim: c.noInterim, areaOnly }
    const byArea = l.key === 'heat' && i.basis === 'degree' ? stays.map((s) => unit.get(s.unitId)!.area * degreeDays(s.from, s.to)) : weights('area', null)
    if (areaOnly) return { ...found, parts: byArea, shares: allocate(amount, byArea) }
    if (l.key === 'water') return { ...found, parts: c.values, shares: allocate(amount, c.values) }
    const measured = percentOf(amount, i.heatShare)
    const [first, second] = [allocate(measured, c.values), allocate(amount - measured, byArea)]
    return { ...found, parts: c.values, shares: first.map((n, k) => n + second[k]!) }
  })
  const share = (part: 'services' | 'craftsmen') => lines.map((l) => (l[part] ? allocate(l[part], l.shares) : stays.map(() => 0)))
  const [services, craftsmen] = [share('services'), share('craftsmen')]
  const sums = stays.map((_, k) => ({ total: sum(lines.map((l) => l.shares[k]!)), services: sum(services.map((s) => s[k]!)), craftsmen: sum(craftsmen.map((s) => s[k]!)) }))
  return { occupancies: stays, lines, sums, co2, total: sum(lines.map((l) => l.amount)), landlord: sum(stays.map((s, k) => (s.leaseId === null ? sums[k]!.total : 0))) + sum(lines.map((l) => l.landlordCut)) }
}
