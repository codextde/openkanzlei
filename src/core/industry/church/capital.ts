import { addMonths, makeDate, year as yearOf } from '../../dates.ts'
import { type Cents, round, sum } from '../../money.ts'
import { mulDiv } from '../../tax/est.ts'

interface Kind {
  label: string
  sign: 1 | -1
  part: 'grundstock' | 'verbrauch'
  hint: string
}
export const capitalKinds = {
  stiftung: { label: 'Gewidmetes Vermögen', sign: 1, part: 'grundstock', hint: 'Aus dem Stiftungsgeschäft, § 83b Abs. 2 Nr. 1 BGB' },
  zustiftung: { label: 'Zustiftung', sign: 1, part: 'grundstock', hint: 'Zuwendung in den Grundstock, § 83b Abs. 2 Nr. 2 BGB' },
  widmung: { label: 'Von der Stiftung zum Grundstock bestimmt', sign: 1, part: 'grundstock', hint: '§ 83b Abs. 2 Nr. 3 BGB' },
  zufuehrung: { label: 'Zuführung aus Überschüssen', sign: 1, part: 'grundstock', hint: '§ 62 Abs. 4 AO, nur im Jahr der Errichtung und den drei Jahren danach' },
  entnahme: { label: 'Verbrauch von Grundstock', sign: -1, part: 'grundstock', hint: 'Nur wenn die Satzung es erlaubt, § 83c Abs. 2 BGB' },
  aufstockung: { label: 'Wiederaufstockung', sign: 1, part: 'grundstock', hint: 'Pflicht nach einem Verbrauch, § 83c Abs. 2 BGB' },
  verbrauchsvermoegen: { label: 'Verbrauchsvermögen', sign: 1, part: 'verbrauch', hint: 'Sonstiges Vermögen, das für den Zweck verbraucht wird' },
  verbrauch: { label: 'Verbrauch', sign: -1, part: 'verbrauch', hint: 'Für den Zweck ausgegebenes Verbrauchsvermögen' },
} as const satisfies Record<string, Kind>
export type CapitalKind = keyof typeof capitalKinds
export const capitalKindIds = Object.keys(capitalKinds) as [CapitalKind, ...CapitalKind[]]

export interface Movement {
  date: string
  kind: CapitalKind
  /** Always positive; the kind says which way it goes. */
  amount: Cents
}
export type PriceIndex = Record<number, number>
export interface CapitalTarget {
  nominal: Cents
  /** null while an index value is missing. */
  real: Cents | null
  missing: number[]
}

const upTo = (moves: Movement[], day: string, part: Kind['part']) => moves.filter((m) => m.date <= day && capitalKinds[m.kind].part === part)
export const capitalOf = (moves: Movement[], day: string, part: Kind['part']): Cents => sum(upTo(moves, day, part).map((m) => capitalKinds[m.kind].sign * m.amount))

/** What the Grundstock has to be worth on a day: the plain sum, and every movement carried forward with the index from its year to the year of the day. */
export function capitalTarget(moves: Movement[], index: PriceIndex, day: string): CapitalTarget {
  const list = upTo(moves, day, 'grundstock')
  const now = yearOf(day)
  const missing = [...new Set(list.length ? [...list.map((m) => yearOf(m.date)), now] : [])].filter((y) => !index[y]).sort((a, b) => a - b)
  return {
    nominal: capitalOf(moves, day, 'grundstock'),
    real: missing.length ? null : sum(list.map((m) => capitalKinds[m.kind].sign * mulDiv(m.amount, round(index[now]! * 1000), round(index[yearOf(m.date)]! * 1000)))),
    missing,
  }
}

/** § 62 Abs. 4 AO: the year of foundation and the calendar years after it. */
export const openWindow = (foundedOn: string, years: number): { from: string; to: string } => ({ from: makeDate(yearOf(foundedOn), 1, 1), to: makeDate(yearOf(foundedOn) + years, 12, 31) })

/** Even use of what is left up to the last year, and whether the time is long enough for § 82 Satz 2 BGB. */
export function consumption(i: { foundedOn: string; until: number; left: Cents; year: number; atLeast: number }): { years: number; perYear: Cents | null; tooShort: boolean } {
  const years = Math.max(0, i.until - i.year + 1)
  return { years, perYear: years ? round(i.left / years) : null, tooShort: makeDate(i.until, 12, 31) < addMonths(i.foundedOn, i.atLeast * 12) }
}
