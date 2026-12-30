import raw from '../../data/kanzlei/stbvv.json'
import { formatDate } from '../dates.ts'
import { round, sum, type Cents } from '../money.ts'

export type FeeTable = 'A' | 'B' | 'C' | 'Da' | 'Db'
/** A version of the StBVV, named by the day it came into force. */
export type Edition = '2020-07-01' | '2025-07-01'
const CURRENT: Edition = '2025-07-01'
const PREVIOUS: Edition = '2020-07-01'

export interface Activity {
  /** Paragraph, subsection and number, e.g. "24.1.1" for § 24 Abs. 1 Nr. 1. */
  id: string
  label: string
  /** Value fee: table and range in tenths. D is the sum of both parts. */
  table?: FeeTable | 'D'
  /** Tenths for value fees, cents for fees per piece. */
  min?: number
  max?: number
  /** Rule for the Gegenstandswert. */
  value?: string
  minimum?: Cents
  /** Fee per piece, e.g. employee and pay period (§ 34). */
  per?: string
  /** Time fee (§ 13). */
  time?: boolean
  note?: string
  /** Where the older version counts its paragraphs differently. */
  law?: string
}

interface TableData {
  steps: [number, number][]
  above: { to: number | null; per: number; fee: number }[]
}

type Tables = Record<FeeTable, { value: TableData }>
interface Rules {
  tables: Tables
  activities: readonly Activity[]
  time: { min: Cents; max: Cents; minutes: number }
}
export const ACTIVITIES: readonly Activity[] = raw.activities.value as Activity[]
const { without, changed } = raw.previous.activities as { without: string[]; changed: Record<string, Partial<Activity>> }
const RULES: Record<Edition, Rules> = {
  [CURRENT]: { tables: raw.tables as unknown as Tables, activities: ACTIVITIES, time: raw.time.value },
  [PREVIOUS]: { tables: raw.previous.tables as unknown as Tables, activities: ACTIVITIES.filter((x) => !without.includes(x.id)).map((x) => ({ ...x, ...changed[x.id] })), time: raw.previous.time },
}
export const timeFee = (edition: Edition = CURRENT): Rules['time'] => RULES[edition].time

/**
 * § 41 StBVV: a fee follows the version in force when the order was given. A standing order, billed by the month, keeps it
 * until the end of the year in which the change came.
 */
export function editionOf(ordered?: string | null, month?: string | null): Edition {
  const day = ordered ?? (month ? `${month}-01` : CURRENT)
  return day >= CURRENT || (month && month.slice(0, 4) > CURRENT.slice(0, 4)) ? CURRENT : PREVIOUS
}
/** Orders from before the oldest version we have. */
const tooOld = (ordered?: string | null, month?: string | null): boolean => Boolean(ordered && ordered < PREVIOUS && !(month && month.slice(0, 4) > PREVIOUS.slice(0, 4)))

/** "§ 24 Abs. 1 Nr. 1", "24 I 1" and "24.1.1" name the same activity. */
export function findActivity(paragraph: string, edition: Edition = CURRENT): Activity | undefined {
  const roman: Record<string, string> = { I: '1', II: '2', III: '3', IV: '4', V: '5', VI: '6', VII: '7' }
  const parts = paragraph
    .replace(/(Abs|Nr|Buchst)\.?/g, ' ')
    .replace(/\b(VII|VI|IV|V|III|II|I)\b/g, (x) => roman[x]!)
    .match(/\d+\s?[a-c]?(?![a-z])|\b[a-c]\b/g)
  if (!parts) return undefined
  const id = parts.map((x) => x.replace(/\s/g, '')).join('.').replace(/\.([a-c])$/, '$1')
  return RULES[edition].activities.find((x) => x.id === id)
}

/** Full fee (10/10). `value` in cents, for table Da in hectares. */
export function fullFee(table: FeeTable, value: number, edition: Edition = CURRENT): Cents {
  const { steps, above } = RULES[edition].tables[table].value
  const amount = table === 'Da' ? value : value / 100
  const step = steps.find(([to]) => amount <= to)
  if (step) return step[1] * 100
  let [low, fee] = steps.at(-1)!
  for (const { to, per, fee: extra } of above) {
    const end = to === null ? amount : Math.min(amount, to)
    if (end > low) fee += Math.ceil(round((end - low) / per, 9)) * extra
    if (to === null || amount <= to) break
    low = to
  }
  return round(fee * 100)
}

export interface FeeInput {
  paragraph: string
  /** Gegenstandswert in cents after the rule of the activity, e.g. 10 % of the turnover for a VAT return. */
  value?: Cents
  /** Tenths of the full fee, or cents per piece. The middle of the range when missing. */
  tenths?: number
  /** Hectares for table D (§ 39). */
  hectares?: number
  /** Pieces for fees per employee, months for monthly bookkeeping. */
  count?: number
  minutes?: number
  /** Day of the order and, for monthly work, the month: they decide which version counts (§ 41). */
  ordered?: string | null
  month?: string | null
  /** First consultation of a consumer (§ 21 Abs. 1 Satz 2). */
  firstConsultation?: boolean
}

export interface FeeResult {
  edition: Edition
  law: string
  label: string
  /** Value used, at least the minimum value. */
  value?: Cents
  fullFee?: Cents
  /** Tenths, cents per piece or cents per unit of time. */
  rate: number
  range: [number, number]
  count: number
  fee: Cents
  explanation: string
  warnings: string[]
}

const euros = (cents: Cents) => (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plain = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 4 })
const lawOf = (id: string) => {
  const [section, sub, no] = id.split('.')
  return `§ ${section}${sub ? ` Abs. ${sub}` : ''}${no ? ` Nr. ${no}` : ''} StBVV`
}

/** Fee of one activity under the StBVV. */
export function fee(input: FeeInput): FeeResult {
  const edition = editionOf(input.ordered, input.month)
  const activity = findActivity(input.paragraph, edition)
  if (!activity) throw new RangeError(`Keine Gebühr für ${input.paragraph} in der StBVV`)
  const law = activity.law ?? lawOf(activity.id)
  const cited = (text: string) => (edition === CURRENT ? text : `${text} (Fassung bis ${formatDate(raw.previous.until)})`)
  const warnings: string[] = activity.note ? [activity.note] : []
  if (tooOld(input.ordered, input.month)) warnings.push(`Für Aufträge vor dem ${formatDate(PREVIOUS)} gilt eine ältere Fassung der StBVV (§ 41 StBVV), die hier nicht hinterlegt ist. Bitte den Betrag als Pauschale eintragen.`)
  const count = input.count ?? 1

  if (activity.time) {
    const { min, max, minutes: unit } = timeFee(edition)
    if (input.minutes === undefined) throw new RangeError(`${law}: Zeitgebühr braucht die Minuten`)
    const units = Math.ceil(input.minutes / unit)
    const name = unit === 30 ? (units === 1 ? 'halbe Stunde' : 'halbe Stunden') : units === 1 ? 'Viertelstunde' : 'Viertelstunden'
    const rate = input.tenths ?? round((min + max) / 2)
    check(rate, min, max, warnings, law)
    return { edition, law: cited(`${law}, § 13 StBVV`), label: activity.label, rate, range: [min, max], count: units, fee: round(units * rate), explanation: `${units} angefangene ${name} x ${euros(rate)} Euro`, warnings }
  }

  const min = activity.min!
  const max = activity.max!
  const rate = input.tenths ?? round((min + max) / 2, activity.per ? 0 : 4)
  check(rate, min, max, warnings, law)
  if (activity.per) return { edition, law: cited(law), label: activity.label, rate, range: [min, max], count, fee: round(rate * count), explanation: `${count} x ${euros(rate)} Euro je ${activity.per}`, warnings }

  const value = Math.max(input.value ?? 0, activity.minimum ?? 0)
  const full =
    activity.table === 'D'
      ? fullFee('Da', input.hectares ?? 0, edition) + fullFee('Db', value, edition)
      : activity.table === 'Da'
        ? fullFee('Da', input.hectares ?? 0, edition)
        : fullFee(activity.table!, value, edition)
  if ((activity.table === 'D' || activity.table === 'Da') && input.hectares === undefined) warnings.push('Die Betriebsfläche fehlt (§ 39 Abs. 5 StBVV).')
  let one = round((full * rate) / 10)
  if (activity.id === '21.1' && input.firstConsultation && one > raw.firstConsultationMax.value) {
    one = raw.firstConsultationMax.value
    warnings.push('Auf 190 Euro begrenzt (§ 21 Abs. 1 Satz 2 StBVV).')
  }
  // § 9 Abs. 2 StBVV: the invoice names the values; the land is one of them (§ 39 Abs. 5).
  const land = `Betriebsfläche ${plain(input.hectares ?? 0)} ha`
  const basis = activity.table === 'Da' ? land : `${activity.table === 'D' ? `${land}, ` : ''}Wert ${euros(value)} Euro`
  return {
    edition,
    law: cited(law),
    label: activity.label,
    value,
    fullFee: full,
    rate,
    range: [min, max],
    count,
    fee: one * count,
    explanation: `${plain(rate)}/10 von ${euros(full)} Euro (Tabelle ${activity.table === 'Da' ? 'D Teil a' : activity.table}, ${basis})${count > 1 ? ` x ${count}` : ''}`,
    warnings,
  }
}

function check(rate: number, min: number, max: number, warnings: string[], law: string): void {
  if (rate < min || rate > max) warnings.push(`${law}: außerhalb des Rahmens, nur mit Vergütungsvereinbarung in Textform (§ 4 StBVV).`)
}

export interface ClosingFigures {
  /** Sum of the assets. */
  assets: Cents
  withdrawals?: Cents
  distributions?: Cents
  deposits?: Cents
  capitalIncreases?: Cents
  valueAdjustments?: Cents
  /** Betriebliche Jahresleistung. */
  output: Cents
  /** Betrieblicher Jahresaufwand including depreciation. */
  expenses: Cents
}

/** § 35 Abs. 2 StBVV: value of the annual accounts. */
export function closingValue(f: ClosingFigures): { balance: Cents; output: Cents; value: Cents } {
  const { outputCap, threshold } = raw.closingValue.value
  const balance = Math.abs(f.assets + (f.withdrawals ?? 0) + (f.distributions ?? 0) - (f.deposits ?? 0) - (f.capitalIncreases ?? 0) - (f.valueAdjustments ?? 0))
  const output = Math.max(f.output, f.expenses)
  if (output < threshold) return { balance, output, value: balance }
  if (balance < threshold) return { balance, output, value: output }
  const counted = Math.min(output, outputCap * balance)
  return { balance, output: counted, value: round((balance + counted) / 2) }
}

/** § 39 Abs. 6 StBVV: hectares that count for table D part a. */
export function farmArea(area: { fields: number; forest?: number; ponds?: number; leasedOut?: number }, turnover: Cents): number {
  const total = area.fields + (area.forest ?? 0) + (area.ponds ?? 0) + (area.leasedOut ?? 0)
  const perHectare = total ? turnover / 100 / total : 0
  return round(area.fields * Math.max(1, perHectare / 1000) + (area.forest ?? 0) / 2 + (area.ponds ?? 0) / 2 + (area.leasedOut ?? 0) / 4, 2)
}

export interface FeeInvoice {
  fees: Cents
  expenses: Cents
  net: Cents
  vat: Cents
  gross: Cents
}

/** Fees of one matter plus flat expenses (§ 16: 20 %, at most 20 euro) or actual expenses, and VAT (§ 15). */
export function invoice(fees: Cents[], options: { expenses?: 'flat' | Cents; vatPercent?: number } = {}): FeeInvoice {
  const total = sum(fees)
  const { percent, max } = raw.flatExpenses.value
  const { expenses: mode = 'flat', vatPercent = 19 } = options
  const expenses = mode === 'flat' ? Math.min(round((total * percent) / 100), max) : mode
  const net = total + expenses
  const vat = round((net * vatPercent) / 100)
  return { fees: total, expenses, net, vat, gross: net + vat }
}

/** § 18 StBVV: car and daily allowance of a business trip. */
export function travel(trip: { km?: number; hours?: number; abroad?: boolean }): { car: Cents; allowance: Cents } {
  const { perKm, absence, abroadPercent } = raw.travel.value
  const day = trip.hours ? absence.find((x) => x.hours === null || trip.hours! <= x.hours)!.amount : 0
  return { car: round((trip.km ?? 0) * perKm), allowance: trip.abroad ? round((day * (100 + abroadPercent)) / 100) : day }
}
