import type { Ratio } from '../reports/ratios.ts'
import { round, sum } from '../money.ts'

/** Own point score. Limits from the best to the worst step, points 4 to 1, below that 0. */
export const ratingRules: { id: string; label: string; unit: 'percent' | 'factor' | 'days'; weight: number; better: 'up' | 'down'; steps: [number, number, number, number] }[] = [
  { id: 'equityRatio', label: 'Eigenkapitalquote', unit: 'percent', weight: 25, better: 'up', steps: [35, 25, 15, 5] },
  { id: 'debtYears', label: 'Entschuldungsdauer in Jahren', unit: 'factor', weight: 20, better: 'down', steps: [3, 5, 8, 12] },
  { id: 'interestCover', label: 'Zinsdeckung (EBIT ÷ Zinsen)', unit: 'factor', weight: 15, better: 'up', steps: [6, 4, 2, 1] },
  { id: 'margin', label: 'Umsatzrendite', unit: 'percent', weight: 15, better: 'up', steps: [8, 5, 2, 0] },
  { id: 'liquidity2', label: 'Liquidität 2. Grades', unit: 'percent', weight: 15, better: 'up', steps: [120, 100, 80, 50] },
  { id: 'dso', label: 'Kunden zahlen nach', unit: 'days', weight: 10, better: 'down', steps: [20, 30, 45, 60] },
]
export const ratingClasses: { from: number; label: string; text: string }[] = [
  { from: 80, label: 'Sehr gut', text: 'Die Zahlen tragen eine übliche Finanzierung ohne weiteres.' },
  { from: 60, label: 'Gut', text: 'Die Zahlen tragen eine übliche Finanzierung; schwache Kennzahlen lohnen ein Wort im Bankgespräch.' },
  { from: 40, label: 'Mittel', text: 'Die Bank wird Sicherheiten und eine Planung sehen wollen.' },
  { from: 20, label: 'Schwach', text: 'Neue Kredite werden schwer; zuerst die schwachen Kennzahlen angehen.' },
  { from: 0, label: 'Kritisch', text: 'Zahlungsfähigkeit und Eigenkapital zuerst prüfen (§ 102 StaRUG, §§ 17 bis 19 InsO).' },
]
export interface RatingLine {
  id: string
  label: string
  unit: 'percent' | 'factor' | 'days'
  value: number | null
  points: number | null
  weight: number
  /** Value from which the next step begins; null at the top. */
  next: number | null
}
export interface Rating {
  lines: RatingLine[]
  /** 0 to 100, null when less than half of the weight is known. */
  score: number | null
  label: string
  text: string
}

/** Values the score needs beside the ratios of the reports. */
export function ratingValues(ratios: Pick<Ratio, 'id' | 'value' | 'parts'>[], yearShare: number): Record<string, number | null> {
  const value = (id: string) => ratios.find((r) => r.id === id)?.value ?? null
  const part = (id: string, label: string) => ratios.find((r) => r.id === id)?.parts.find((p) => p.label === label)?.amount ?? null
  const debt = part('gearing', 'Fremdkapital')
  const money = part('liquidity1', 'Flüssige Mittel')
  const cash = value('cashflow')
  const interest = part('ebitda', 'Zinsaufwand')
  const profit = part('ebitda', 'Ergebnis vor Steuern')
  const yearly = cash === null ? null : cash / Math.max(0.05, yearShare)
  return {
    equityRatio: value('equityRatio'),
    debtYears: debt === null || yearly === null ? null : debt - (money ?? 0) <= 0 ? 0 : yearly <= 0 ? 99 : round((debt - (money ?? 0)) / yearly, 1),
    interestCover: interest === null || profit === null ? null : interest <= 0 ? 99 : round((profit + interest) / interest, 1),
    margin: value('margin'), liquidity2: value('liquidity2'), dso: value('dso'),
  }
}

export function rate(values: Record<string, number | null>): Rating {
  const lines = ratingRules.map((r): RatingLine => {
    const value = values[r.id] ?? null
    const reached = value === null ? -1 : r.steps.findIndex((s) => (r.better === 'up' ? value >= s : value <= s))
    const points = value === null ? null : reached < 0 ? 0 : 4 - reached
    return { id: r.id, label: r.label, unit: r.unit, value, points, weight: r.weight, next: points === null || points === 4 ? null : r.steps[3 - points]! }
  })
  const known = lines.filter((l) => l.points !== null)
  const weight = sum(known.map((l) => l.weight))
  if (!weight) return { lines, score: null, label: 'Keine Zahlen', text: 'Es fehlen Buchungen für die Kennzahlen.' }
  if (weight < 50) return { lines, score: null, label: 'Keine Punktzahl', text: 'Mehr als die Hälfte der Kennzahlen fehlt, meist weil es keine Bilanz gibt. Eine Punktzahl aus dem Rest wäre irreführend.' }
  const score = round((sum(known.map((l) => (l.points! / 4) * l.weight)) / weight) * 100)
  const cls = ratingClasses.find((c) => score >= c.from)!
  return { lines, score, label: cls.label, text: cls.text }
}
