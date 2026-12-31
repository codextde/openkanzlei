import raw from '../../data/kanzlei/gvkostg.json'
import { type Cents, sum } from '../money.ts'
import type { BailiffChoice } from './forms/orderForms.ts'

interface FeeRule {
  no: number
  label: string
  fee: Cents
  repeat?: boolean
  timed?: boolean
  remote?: boolean
  instead?: number
}
/** Numbers of the Kostenverzeichnis to the GvKostG that come up in the work of a law firm. */
export const bailiffFeeRules: FeeRule[] = raw.fees.value
/** The schedule holds for orders from this day on (§ 18 GvKostG). */
export const scheduleSince = raw.version.inForceSince
export const travelSteps = ['keine Fahrt', 'bis 10 km', 'bis 20 km', 'bis 30 km', 'bis 40 km', 'über 40 km']

export interface BailiffItem {
  no: number
  count: number
}
export interface BailiffWork {
  items: BailiffItem[]
  /** On the spot. */
  hours: number
  /** Step of the travel allowance, 0 for none; as the crow flies. */
  distance: number
  /** On request at night or on Saturday, Sunday or a holiday (§ 11 GvKostG). */
  double: boolean
  /** Paid to others in full: locksmith, transport, postal service. */
  other: Cents
}
export interface BailiffLine {
  no: number | null
  label: string
  count: number
  amount: Cents
}

export function bailiffBill(work: BailiffWork): { lines: BailiffLine[]; fees: Cents; total: Cents } {
  const { time, travel, lumpSum } = raw
  const done = work.items.filter((i) => i.count > 0).map((i) => ({ ...i, rule: bailiffFeeRules.find((r) => r.no === i.no)! }))
  const factor = work.double ? 2 : 1
  const lines: BailiffLine[] = done.map(({ no, count, rule }) => ({ no, label: rule.label, count, amount: rule.fee * count * factor }))
  const overtime = done.some((i) => i.rule.timed) ? Math.max(0, Math.ceil(work.hours - time.value.freeHours)) : 0
  if (overtime) lines.push({ no: 500, label: 'Zeitzuschlag je angefangene Stunde', count: overtime, amount: overtime * time.value.perHour * factor })
  const fees = sum(lines.map((l) => l.amount))
  if (fees) lines.push({ no: 716, label: 'Auslagenpauschale', count: 1, amount: Math.min(lumpSum.value.max, Math.max(lumpSum.value.min, Math.round((fees * lumpSum.value.percent) / 100))) })
  const way = travel.value[work.distance - 1]
  if (way && done.some((i) => !i.rule.remote)) lines.push({ no: 711, label: `Wegegeld, ${travelSteps[work.distance]}`, count: 1, amount: way })
  if (work.other) lines.push({ no: null, label: 'Auslagen an Dritte', count: 1, amount: work.other })
  return { lines, fees, total: sum(lines.map((l) => l.amount)) }
}

type Order = Pick<BailiffChoice, 'serve' | 'settlement' | 'seizure' | 'disclosure' | 'notice' | 'findAddress' | 'askEmployer' | 'askBanks' | 'askVehicles'>
/** What the bailiff will charge for an order; `failed`: nothing was there to seize. An arrest is an order of its own (§ 3 Abs. 1 GvKostG) and not in here. */
export function expectedItems(o: Order, failed: boolean): BailiffItem[] {
  const force = o.settlement !== 'only'
  const disclosed = force && (o.disclosure === 'direct' || (o.disclosure === 'after' && failed))
  const count = (no: number, n: number | boolean): BailiffItem[] => (n ? [{ no, count: Number(n) }] : [])
  return [
    // The title, the summons to a disclosure without a seizure first (Vorbemerkung 1 Abs. 2) and the notice to a third party.
    ...count(100, Number(o.serve) + Number(force && o.disclosure === 'direct') + Number(force && o.notice)),
    ...(o.settlement === 'only' ? count(207, 1) : count(208, o.settlement === 'rates')),
    ...count(200, force && o.notice), ...(force && o.seizure ? count(failed ? 604 : 205, 1) : []), ...count(260, disclosed),
    ...count(440, disclosed && Number(o.askEmployer) + Number(o.askBanks) + Number(o.askVehicles)), ...count(441, o.findAddress),
  ]
}

const one = (...nos: number[]): BailiffItem[] => nos.map((no) => ({ no, count: 1 }))
/** Common orders, to begin an estimate with. */
export const bailiffCases = {
  serve: { label: 'Zustellung', items: one(100) }, settlement: { label: 'Gütliche Erledigung', items: one(207) }, seizure: { label: 'Pfändung', items: one(205) }, disclosure: { label: 'Vermögensauskunft', items: one(100, 260) },
  eviction: { label: 'Räumung', items: one(240) }, emptyRooms: { label: 'Räumung ohne Wegschaffen der Sachen', items: one(241) },
} as const satisfies Record<string, { label: string; items: BailiffItem[] }>
export type BailiffCase = keyof typeof bailiffCases
