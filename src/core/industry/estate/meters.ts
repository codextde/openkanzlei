import table from '../../../data/industry/estate-degree-days.json'
import { addDays, daysInMonth, diffDays, endOfMonth, makeDate, month, year } from '../../dates.ts'
import { sum } from '../../money.ts'

export type MeterKind = 'heat' | 'hotWater' | 'water'
export interface Meter {
  id: number
  unitId: number
  kind: MeterKind
  readings: { date: string; value: number }[]
}
export interface Stay {
  unitId: number
  from: string
  to: string
}

/** Heat demand per day: 1,000 parts make a year. */
const perDay = (y: number, m: number): number => {
  const group = table.months.find((g) => g.months.includes(m))!
  return group.value / sum(group.months.map((n) => daysInMonth(y, n)))
}
export function degreeDays(from: string, to: string): number {
  let total = 0
  for (let day = from; day <= to; ) {
    const [y, m] = [year(day), month(day)]
    const end = endOfMonth(makeDate(y, m, 1)) < to ? endOfMonth(makeDate(y, m, 1)) : to
    total += perDay(y, m) * (diffDays(day, end) + 1)
    day = addDays(end, 1)
  }
  return total
}

/** A reading counts for a day when it was taken within a month of it. */
const tolerance = 31
function readingAt(m: Meter, day: string): number | null {
  const near = m.readings.map((r) => ({ ...r, gap: Math.abs(diffDays(day, r.date)) })).filter((r) => r.gap <= tolerance).sort((a, b) => a.gap - b.gap)[0]
  return near?.value ?? null
}
function used(meters: Meter[], stay: Stay): number | null {
  let total = 0
  for (const m of meters) {
    const [start, end] = [readingAt(m, addDays(stay.from, -1)), readingAt(m, stay.to)]
    if (start === null || end === null || end < start) return null
    total += end - start
  }
  return meters.length ? total : null
}

export interface Consumption {
  values: number[]
  /** Units without a usable reading: average of the building, § 9a Abs. 1 HeizkostenV. */
  estimated: number[]
  /** Units where nobody read the meter when the tenant changed, § 9b Abs. 3 HeizkostenV. */
  noInterim: number[]
}

/** Consumption of every stay in the period. The stays of a unit must cover the period without a gap. */
export function consumption(meters: Meter[], stays: Stay[], kind: MeterKind, units: { id: number; area: number }[]): Consumption {
  const values = stays.map(() => 0)
  const estimated: number[] = []
  const noInterim: number[] = []
  const weight = (s: Stay) => (kind === 'heat' ? degreeDays(s.from, s.to) : diffDays(s.from, s.to) + 1)
  const spread = (list: { s: Stay; i: number }[], whole: number) => {
    const all = sum(list.map(({ s }) => weight(s)))
    for (const { s, i } of list) values[i] = all ? (whole * weight(s)) / all : 0
  }
  const byUnit = Map.groupBy(stays.map((s, i) => ({ s, i })), ({ s }) => s.unitId)
  const known: { area: number; value: number }[] = []
  for (const u of units) {
    const list = byUnit.get(u.id) ?? []
    if (!list.length || u.area === 0) continue
    const own = meters.filter((m) => m.unitId === u.id && m.kind === kind)
    const whole = used(own, { unitId: u.id, from: list[0]!.s.from, to: list.at(-1)!.s.to })
    if (whole === null) {
      estimated.push(u.id)
      continue
    }
    known.push({ area: u.area, value: whole })
    const parts = list.map(({ s }) => used(own, s))
    if (parts.every((p) => p !== null)) list.forEach(({ i }, k) => (values[i] = parts[k]!))
    else {
      noInterim.push(u.id)
      spread(list, whole)
    }
  }
  const average = sum(known.map((k) => k.area)) ? sum(known.map((k) => k.value)) / sum(known.map((k) => k.area)) : 0
  for (const id of estimated) spread(byUnit.get(id)!, average * units.find((u) => u.id === id)!.area)
  return { values, estimated, noInterim }
}
