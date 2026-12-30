import { splitCsv } from '../bank/csv.ts'
import { type Cents, round } from '../money.ts'
import { type Bwa, bwaRow } from './bwa.ts'
import type { Ratio } from './ratios.ts'

/** Figures that do not depend on the size of a business; `bwa` rows are a share of the total output. */
export const compareFigures = {
  growth: { label: 'Umsatz gegenüber Vorjahr', unit: 'percent', good: 'up' },
  goodsShare: { label: 'Wareneinsatzquote', unit: 'percent', good: 'down', bwa: 'material' },
  grossMargin: { label: 'Rohertragsquote', unit: 'percent', good: 'up' },
  staffShare: { label: 'Personalquote', unit: 'percent', good: 'down' },
  roomShare: { label: 'Raumkostenquote', unit: 'percent', good: 'down', bwa: 'raum' },
  carShare: { label: 'Fahrzeugkostenquote', unit: 'percent', good: 'down', bwa: 'kfz' },
  travelShare: { label: 'Werbe- und Reisekostenquote', unit: 'percent', good: 'down', bwa: 'werbung_reise' },
  depreciationShare: { label: 'Abschreibungsquote', unit: 'percent', good: 'down', bwa: 'abschreibung' },
  interestShare: { label: 'Zinsquote', unit: 'percent', good: 'down', bwa: 'zinsaufwand' },
  margin: { label: 'Umsatzrendite', unit: 'percent', good: 'up' },
  equityRatio: { label: 'Eigenkapitalquote', unit: 'percent', good: 'up' },
  liquidity2: { label: 'Liquidität 2. Grades', unit: 'percent', good: 'up' },
  dso: { label: 'Kunden zahlen nach (DSO)', unit: 'days', good: 'down' },
  dpo: { label: 'Lieferanten bezahlt nach (DPO)', unit: 'days', good: 'down' },
} as const satisfies Record<string, { label: string; unit: 'percent' | 'days'; good: 'up' | 'down'; bwa?: string }>
export type CompareId = keyof typeof compareFigures
export const compareIds = Object.keys(compareFigures) as [CompareId]
export type OwnFigures = Partial<Record<CompareId, number | null>>

export interface Spread {
  /** A quarter of the businesses lies below, half of them, three quarters. */
  low: number | null
  mid: number
  high: number | null
}
/** `count`: businesses behind the figure; null when it comes from outside. */
export type GroupFigures = Partial<Record<CompareId, Spread & { count: number | null }>>
/** With fewer than this nobody stays anonymous. */
export const leastMembers = 5

export function ownFigures(ratios: Ratio[], bwa: Bwa): OwnFigures {
  const { cumulated: turnover, previousCumulated: before } = bwaRow(bwa, 'umsatz')
  const output = bwaRow(bwa, 'gesamtleistung').cumulated
  const share = (part: Cents) => (output > 0 ? round((part / output) * 100, 1) : null)
  return Object.fromEntries(compareIds.map((id): [CompareId, number | null] => {
    const figure = compareFigures[id]
    if (id === 'growth') return [id, before > 0 ? round(((turnover - before) / before) * 100, 1) : null]
    return [id, 'bwa' in figure ? share(bwaRow(bwa, figure.bwa).cumulated) : (ratios.find((r) => r.id === id)?.value ?? null)]
  }))
}

/** Quarters by linear interpolation, like QUARTILE.INC. */
export function quartiles(values: number[]): { low: number; mid: number; high: number } {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (part: number) => {
    const position = (sorted.length - 1) * part
    const below = sorted[Math.floor(position)]!
    return round(below + (sorted[Math.ceil(position)]! - below) * (position % 1), 2)
  }
  return { low: at(0.25), mid: at(0.5), high: at(0.75) }
}

export function spreadOf(members: OwnFigures[]): GroupFigures {
  return Object.fromEntries(compareIds.flatMap((id) => {
    const values = members.map((m) => m[id]).filter((v): v is number => typeof v === 'number')
    return values.length < leastMembers ? [] : [[id, { ...quartiles(values), count: values.length }]]
  }))
}

export interface ComparisonRow extends Spread {
  id: CompareId
  label: string
  unit: 'percent' | 'days'
  value: number | null
  count: number | null
  /** Outside the middle half; without quarters everything is within. */
  place: 'below' | 'within' | 'above' | null
  verdict: 'good' | 'bad' | 'even' | null
}

/** The client beside the group, in a fixed order; figures the group does not have are left out. */
export function compare(own: OwnFigures, group: GroupFigures): ComparisonRow[] {
  return compareIds.flatMap((id): ComparisonRow[] => {
    const spread = group[id]
    if (!spread) return []
    const { label, unit, good } = compareFigures[id]
    const value = own[id] ?? null
    const place = value === null ? null : spread.low !== null && value < spread.low ? 'below' : spread.high !== null && value > spread.high ? 'above' : 'within'
    const verdict = place === null ? null : place === 'within' ? 'even' : (place === 'above') === (good === 'up') ? 'good' : 'bad'
    return [{ id, label, unit, value, low: spread.low, mid: spread.mid, high: spread.high, count: spread.count, place, verdict }]
  })
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-zäöüß0-9]/g, '')
const byLabel = new Map(compareIds.flatMap((id) => [[plain(compareFigures[id].label), id], [plain(id), id]] as const))
function number(cell: string): number | null | undefined {
  const text = cell.replace(/%|Tage|\s/gi, '')
  if (!text) return null
  const value = Number(text.includes(',') ? text.replaceAll('.', '').replace(',', '.') : text)
  return Number.isFinite(value) ? value : undefined
}

export const comparisonHead = ['Kennzahl', 'Unteres Viertel', 'Mitte', 'Oberes Viertel']
/** Reads "Kennzahl; unteres Viertel; Mitte; oberes Viertel", in any order when there are headings. */
export function parseComparison(text: string): { figures: Partial<Record<CompareId, Spread>>; problems: string[] } {
  const first = text.split(/\r?\n/, 1)[0]!
  const separator = [';', '\t', ','].reduce((best, s) => (first.split(s).length > first.split(best).length ? s : best))
  const rows = splitCsv(text, separator)
  const figures: Partial<Record<CompareId, Spread>> = {}
  if (rows.length === 0) return { figures, problems: ['Die Datei ist leer.'] }
  const heads = rows[0]!.map((c) => c.toLowerCase())
  const column = (words: RegExp) => heads.findIndex((h) => words.test(h))
  const headed = column(/kennzahl/) >= 0
  const width = Math.max(...rows.map((r) => r.length))
  const place = headed ? { name: column(/kennzahl/), low: column(/unter/), mid: column(/mitte|median|durchschnitt/), high: column(/ober/) } : width > 2 ? { name: 0, low: 1, mid: 2, high: 3 } : { name: 0, low: -1, mid: 1, high: -1 }
  if (place.mid < 0) return { figures, problems: ['Es fehlt die Spalte „Mitte“.'] }
  const problems = rows.flatMap((row, index): string[] => {
    if (headed && index === 0) return []
    const line = `Zeile ${index + 1}`
    const id = byLabel.get(plain(row[place.name] ?? ''))
    if (!id) return [`${line}: Die Kennzahl „${row[place.name] ?? ''}“ gibt es hier nicht.`]
    const cells = [place.low, place.mid, place.high].map((i) => row[i] ?? '')
    if (cells.every((c) => !c)) return []
    const [low, mid, high] = cells.map(number)
    const wrong = cells.find((c) => number(c) === undefined)
    if (wrong !== undefined) return [`${line}: „${wrong}“ ist keine Zahl.`]
    if (mid === null) return [`${line}: Die Mitte fehlt.`]
    if ((low ?? mid!) > mid! || mid! > (high ?? mid!)) return [`${line}: Die drei Werte müssen vom kleinsten zum größten gehen.`]
    figures[id] = { low: low!, mid: mid!, high: high! }
    return []
  })
  return { figures, problems }
}

/** "3 Kennzahlen besser als die Mitte, 5 schlechter"; what looks equal does not count. */
export function comparisonTitle(rows: ComparisonRow[]): string {
  const known = rows.filter((r) => r.value !== null)
  if (known.length === 0) return 'Für diesen Mandanten fehlen die Zahlen'
  const gaps = known.map((r) => (round(r.value!, 1) - round(r.mid, 1)) * (compareFigures[r.id].good === 'up' ? 1 : -1))
  const [better, worse] = [gaps.filter((g) => g > 0).length, gaps.filter((g) => g < 0).length]
  const name = (n: number) => (n === 1 ? '1 Kennzahl' : `${n} Kennzahlen`)
  if (better + worse === 0) return 'So wie die Mitte'
  return better === 0 ? `${name(worse)} schlechter als die Mitte` : `${name(better)} besser als die Mitte${worse ? `, ${worse} schlechter` : ''}`
}
