import scheme from '../../data/bwa.json' with { type: 'json' }

export interface BwaRow {
  id: string
  line: number | null
  label: string
  type: 'accounts' | 'sum'
  /** Side on which the row is positive. */
  side?: 'credit' | 'debit'
  formula?: string
}
export const bwaRows = scheme as BwaRow[]
export const bwaRow = (id: string): BwaRow | undefined => bwaRows.find((r) => r.id === id)

/** 1 when the row grows with credit postings, -1 when it grows with debit postings. */
export const rowSign = (row: BwaRow): 1 | -1 => (row.side === 'credit' ? 1 : -1)

const parts = (formula: string): { id: string; sign: 1 | -1 }[] => formula.split(/\s+(?=[+-])/).map((term) => ({ id: term.replace(/^[+-]\s*/, ''), sign: term.startsWith('-') ? -1 : 1 }))
const formulas = bwaRows.flatMap((r) => (r.formula ? [{ id: r.id, parts: parts(r.formula) }] : []))

/** Cost rows of the operating result, material first. */
export const costRows: string[] = ['material', ...formulas.find((f) => f.id === 'gesamtkosten')!.parts.map((p) => p.id)]
export const outputRows = ['umsatz', 'bestand', 'eigenleistungen', 'sonst_erloese']

/** Fills the sum rows, month by month. Values read as in the BWA: income positive, cost positive in its own row. */
export function withSums(rows: Record<string, number[]>, length: number): Record<string, number[]> {
  const all: Record<string, number[]> = {}
  for (const row of bwaRows) all[row.id] = row.type === 'accounts' ? Array.from({ length }, (_, i) => rows[row.id]?.[i] ?? 0) : []
  for (const f of formulas) all[f.id] = Array.from({ length }, (_, i) => f.parts.reduce((n, p) => n + p.sign * all[p.id]![i]!, 0))
  return all
}
