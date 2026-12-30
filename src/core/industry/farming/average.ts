import { type Cents, percentOf, round, sum } from '../../money.ts'
import { farmRate, specialUses } from './data.ts'

export interface AverageInput {
  /** Last day of the fiscal year; decides the figures in force. */
  date: string
  /** Agricultural area farmed on 15 May, without special uses. */
  hectares: number
  /** Vieheinheiten. */
  units: number
  /** Hectares of forest. */
  forest: number
  /** Size of each special use in its own unit. */
  special: Record<string, number>
  /** Has to keep books by law. */
  books: boolean
  /** Applied for another method (§ 13a Abs. 2), bound for four years. */
  optedOut: boolean
  wood: Cents
  standingWood: Cents
  replanting: Cents
  /** Income from services and other commercial work that still counts as farming. */
  services: Cents
  /** Sondergewinne of § 13a Abs. 7 Nr. 1, 2 and 4, already net. */
  gains: Cents
  rent: Cents
  capital: Cents
}
export interface AverageProfit {
  allowed: boolean
  conditions: { key: string; label: string; ok: boolean; text: string }[]
  lines: { key: string; label: string; detail: string; amount: Cents }[]
  profit: Cents
}

const number = (n: number, digits = 2) => n.toLocaleString('de-DE', { maximumFractionDigits: digits })

/** Profit by average rates, § 13a with Anlage 1a EStG and § 51 EStDV, and whether the farm may use them. */
export function averageProfit(i: AverageInput): AverageProfit {
  const rate = (key: string) => farmRate(key, i.date)
  const used = specialUses.flatMap((u) => (i.special[u.key] ? [{ ...u, size: i.special[u.key]! }] : []))
  const tooBig = used.filter((u) => u.size > u.limit)
  const onlySpecial = i.hectares === 0 && used.length > 0
  const conditions = [
    { key: 'books', label: 'Keine Pflicht zur Buchführung', ok: !i.books, text: i.books ? 'Das Finanzamt hat zur Buchführung aufgefordert' : 'Keine Aufforderung eingetragen' },
    { key: 'optedOut', label: 'Kein Antrag auf eine andere Gewinnermittlung', ok: !i.optedOut, text: i.optedOut ? 'Der Antrag bindet vier Wirtschaftsjahre' : 'Kein Antrag eingetragen' },
    { key: 'area', label: 'Landwirtschaftliche Fläche am 15. Mai', ok: onlySpecial || (i.hectares > 0 && i.hectares <= rate('averageArea')), text: `${number(i.hectares, 4)} von höchstens ${number(rate('averageArea'))} ha` },
    { key: 'units', label: 'Tierbestand', ok: i.units <= rate('averageUnits'), text: `${number(i.units)} von höchstens ${number(rate('averageUnits'))} Vieheinheiten` },
    { key: 'forest', label: 'Forst', ok: i.forest <= rate('averageForest'), text: `${number(i.forest, 4)} von höchstens ${number(rate('averageForest'))} ha` },
    { key: 'special', label: 'Sondernutzungen', ok: tooBig.length === 0, text: tooBig.length ? tooBig.map((u) => `${u.label} ${number(u.size, 4)} über ${number(u.limit, 4)} ${u.unit}`).join(', ') : used.length ? 'Alle innerhalb der Grenzen' : 'Keine' },
  ]
  const more = Math.max(0, i.units - rate('freeUnits'))
  const counted = used.filter((u) => u.size > u.small)
  const forest = i.wood - percentOf(i.wood, rate('woodCut')) + i.standingWood - percentOf(i.standingWood, rate('woodStanding')) - i.replanting
  const lines = [
    { key: 'area', label: 'Grundbetrag', detail: `${number(i.hectares, 4)} ha zu ${number(rate('perHectare') / 100)} €`, amount: round(i.hectares * rate('perHectare')) },
    { key: 'units', label: 'Zuschlag für Tiere', detail: `${number(more)} Vieheinheiten über ${number(rate('freeUnits'))} zu ${number(rate('perUnit') / 100)} €`, amount: round(more * rate('perUnit')) },
    { key: 'forest', label: 'Forst', detail: `Holz nach Abzug von ${rate('woodCut')} % oder ${rate('woodStanding')} % Ausgaben und der Wiederaufforstung`, amount: forest },
    { key: 'special', label: 'Sondernutzungen', detail: counted.map((u) => u.label).join(', '), amount: counted.length * rate('perSpecialUse') },
    { key: 'services', label: 'Dienste und Nebengeschäfte', detail: `Einnahmen nach Abzug von ${rate('serviceCosts')} % Ausgaben`, amount: i.services - percentOf(i.services, rate('serviceCosts')) },
    { key: 'gains', label: 'Sondergewinne', detail: 'Verkäufe, Entschädigungen, aufgelöste Rücklagen', amount: i.gains },
    { key: 'rent', label: 'Miete und Pacht', detail: 'Volle Einnahmen', amount: i.rent },
    { key: 'capital', label: 'Kapitalerträge', detail: 'Soweit sie zum Betrieb gehören', amount: i.capital },
  ].filter((l) => l.amount !== 0)
  return { allowed: conditions.every((c) => c.ok), conditions, lines, profit: sum(lines.map((l) => l.amount)) }
}
