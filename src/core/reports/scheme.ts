import standard from '../../data/bwa.json' with { type: 'json' }
import type { ChartName } from '../ledger/types.ts'
import { type AccountRanges, parseRanges } from './custom.ts'

/** A row of a BWA: accounts, a sum of rows above it, or a heading. */
export interface SchemeRow {
  id: string
  kind: 'accounts' | 'sum' | 'heading'
  label: string
  /** accounts: rows of the standard BWA whose accounts are shown here. */
  takes?: string[]
  /** accounts: "8200-8299, 8310" for a chart; goes before `takes` of any other row. */
  ranges?: Partial<Record<ChartName, string>>
  /** accounts: H for income, S for costs. Both are shown as positive amounts. */
  side?: 'S' | 'H'
  parts?: { row: string; sign: 1 | -1 }[]
  /** sum: more of it lowers the result. */
  cost?: boolean
}
export interface BwaScheme {
  rows: SchemeRow[]
  /** The rows that are 100 % in the columns with shares, and the one with the result. */
  base: { output: string; costs?: string; personnel?: string; goods?: string; result: string }
}

interface Raw {
  id: string
  label: string
  type: string
  side?: string
  formula?: string
}
const rows = standard as Raw[]
const costSums = new Set(['gesamtkosten', 'neutr_aufwand_summe'])
const partsOf = (formula: string): NonNullable<SchemeRow['parts']> => {
  const tokens = `+ ${formula}`.split(/\s+/)
  return tokens.flatMap((t, i) => (t === '+' || t === '-' ? [{ row: tokens[i + 1]!, sign: t === '-' ? (-1 as const) : (1 as const) }] : []))
}
export const standardScheme: BwaScheme = {
  rows: rows.map((r): SchemeRow => (r.formula ? { id: r.id, kind: 'sum', label: r.label, parts: partsOf(r.formula), ...(costSums.has(r.id) ? { cost: true } : {}) } : { id: r.id, kind: 'accounts', label: r.label, side: r.side === 'credit' ? 'H' : 'S', takes: [r.id] })),
  base: { output: 'gesamtleistung', costs: 'gesamtkosten', personnel: 'personal', goods: 'material', result: 'vorl_ergebnis' },
}
/** What `takes` can name: the rows with accounts of the standard BWA. */
export const standardParts = new Map(standardScheme.rows.filter((r) => r.kind === 'accounts').map((r) => [r.id, r]))

/** How often each account row counts in a row, through all sums in between. */
export function countedIn(scheme: BwaScheme, id: string | undefined): Map<string, number> {
  const result = new Map<string, number>()
  const add = (row: string, factor: number) => {
    const found = scheme.rows.find((r) => r.id === row)
    if (found?.kind === 'accounts') result.set(row, (result.get(row) ?? 0) + factor)
    else for (const p of found?.parts ?? []) add(p.row, factor * p.sign)
  }
  if (id) add(id, 1)
  return result
}

export const rangesOf = (row: SchemeRow, chart: ChartName): AccountRanges => parseRanges(row.ranges?.[chart] ?? '') ?? []

/** Why a scheme cannot be used. */
export function schemeProblems({ rows, base }: BwaScheme): string[] {
  const problems: string[] = []
  const above = new Set<string>()
  const taken = new Map<string, string>()
  rows.forEach((row, i) => {
    const say = (text: string) => problems.push(`Zeile ${i + 1}: ${text}`)
    if (!row.label.trim()) say('Die Bezeichnung fehlt.')
    if (above.has(row.id)) say('Die Kennung gibt es schon.')
    if (row.kind === 'accounts') {
      const ranges = Object.values(row.ranges ?? {}).filter((r) => r.trim())
      if (ranges.some((r) => !parseRanges(r))) say('Die Konten bitte so angeben: 8000-8999, 2700.')
      else if (!row.takes?.length && !ranges.length) say('Welche Konten gehören hierher?')
      for (const id of row.takes ?? []) {
        const name = standardParts.get(id)?.label
        if (!name) say(`„${id}“ kennt die Standard-BWA nicht.`)
        else if (taken.has(id)) problems.push(`„${name}“ steht in zwei Zeilen: „${taken.get(id)}“ und „${row.label}“.`)
        else taken.set(id, row.label)
      }
    }
    if (row.kind === 'sum') {
      if (!row.parts?.length) say('Welche Zeilen zählen zur Summe?')
      else if (row.parts.some((p) => !above.has(p.row))) say('Rechnen geht nur mit Zeilen, die weiter oben stehen.')
    }
    if (row.kind !== 'heading') above.add(row.id)
  })
  if (!above.has(base.output)) problems.push('Welche Zeile ist die Leistung, also 100 %?')
  if (!above.has(base.result)) problems.push('Welche Zeile zeigt das Ergebnis?')
  if ([base.costs, base.personnel, base.goods].some((id) => id && !above.has(id))) problems.push('Eine Bezugszeile für Kosten, Personal oder Waren gibt es nicht mehr.')
  return problems
}

/** What makes its result differ from the books; it can still be used. */
export function schemeRemarks(scheme: BwaScheme): string[] {
  const taken = new Set(scheme.rows.flatMap((r) => r.takes ?? []))
  const missing = [...standardParts.values()].filter((r) => !taken.has(r.id)).map((r) => r.label)
  const counted = countedIn(scheme, scheme.base.result)
  return [
    ...(missing.length ? [`Ohne Zeile sind: ${missing.join(', ')}.`] : []),
    ...scheme.rows.flatMap((r) => {
      if (r.kind !== 'accounts') return []
      const times = counted.get(r.id) ?? 0
      if (times === (r.side === 'H' ? 1 : -1)) return []
      return [times === 0 ? `„${r.label}“ zählt nicht zum Ergebnis.` : Math.abs(times) > 1 ? `„${r.label}“ zählt mehrfach zum Ergebnis.` : `„${r.label}“ zählt mit falschem Vorzeichen zum Ergebnis.`]
    }),
  ]
}
