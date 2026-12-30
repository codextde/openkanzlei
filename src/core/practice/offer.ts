import { type Cents, percentOf, round, sum } from '../money.ts'
import { activityLabel, computeLine, type FeeLine, monthlyServices, type PlannedService } from './fee.ts'

export type Rhythm = 'month' | 'year' | 'once'
export const rhythms = { month: 'im Monat', year: 'im Jahr', once: 'einmalig' } as const
export interface OfferLine {
  title: string
  /** Kind of engagement it becomes. */
  kind: string
  orderTypeId?: number | null
  billing: 'stbvv' | 'hours' | 'flat' | 'monthly' | 'none'
  rhythm: Rhythm
  /** Agreed flat fee per rhythm. */
  fee: Cents | null
  hourlyRate: Cents | null
  /** Estimated time per rhythm. */
  minutes: number
  services: PlannedService[]
}
export interface OfferedLine {
  /** Fee per rhythm. */
  each: Cents
  parts: Pick<FeeLine, 'text' | 'law' | 'detail' | 'amount'>[]
  warnings: string[]
}

/** What one line of an offer costs; fees after StBVV in the version that counts on the day of the order. */
export function offerLine(l: OfferLine, date: string): OfferedLine {
  if (l.billing === 'none') return { each: 0, parts: [], warnings: [] }
  if (l.billing === 'flat' || l.billing === 'monthly') return { each: l.fee ?? 0, parts: [], warnings: l.fee ? [] : [`${l.title}: Die Pauschale fehlt.`] }
  if (l.billing === 'hours') return { each: round((l.minutes * (l.hourlyRate ?? 0)) / 60), parts: [], warnings: l.minutes && l.hourlyRate ? [] : [`${l.title}: Stunden oder Stundensatz fehlen.`] }
  const lines = l.services.filter((s) => s.service).map((s) => computeLine({ kind: 'stbvv', service: s.service, text: activityLabel(s.service), value: s.value, rate: s.rate, hectares: s.hectares, quantity: s.quantity, ordered: date, period: monthlyServices.includes(s.service) ? date.slice(0, 7) : null }))
  return { each: sum(lines.map((x) => x.amount)), parts: lines.map(({ text, law, detail, amount }) => ({ text, law, detail, amount })), warnings: lines.length ? lines.flatMap((x) => x.warnings.map((w) => `${x.text}: ${w}`)) : [`${l.title}: Es ist noch keine Gebühr gewählt.`] }
}

/** Running fees per year and single ones, each with tax. */
export function offerTotals(lines: OfferLine[], date: string, vatRate: number) {
  const each = lines.map((l) => ({ rhythm: l.rhythm, amount: offerLine(l, date).each }))
  const yearly = sum(each.map((l) => (l.rhythm === 'month' ? l.amount * 12 : l.rhythm === 'year' ? l.amount : 0)))
  const once = sum(each.filter((l) => l.rhythm === 'once').map((l) => l.amount))
  return { yearly, once, monthly: round(yearly / 12), yearlyGross: yearly + percentOf(yearly, vatRate), onceGross: once + percentOf(once, vatRate) }
}

/** How the firm is organised decides the insurance it must have (§ 52 Abs. 1 DVStB, § 55f Abs. 3, 4 StBerG). */
export const firmForms = { single: 'Einzelkanzlei', partners: 'Gesellschaft, in der die Partner persönlich haften', limited: 'Gesellschaft mit beschränkter Haftung (GmbH, PartG mbB)' } as const
export type FirmForm = keyof typeof firmForms
const minimum: Record<FirmForm, Cents> = { single: 25_000_000, partners: 50_000_000, limited: 100_000_000 }
/** § 67a Abs. 1 StBerG: the lowest limit agreed one by one, and the lowest one in general terms. */
export const liabilityLimits = (form: FirmForm): { agreed: Cents; terms: Cents } => ({ agreed: minimum[form], terms: 4 * minimum[form] })
