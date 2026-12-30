import type { Cents } from '../money.ts'
import { type Position, placeOf, type Row } from './state.ts'

/** Amounts by account number, debit minus credit. */
export type Amounts = Map<string, Cents>

/** Fills a statement: every account in its row, then the sums. Income and receipts are positive, expenses and payments as well. */
export function fillRows(rows: Row[], amounts: Amounts, incomeIsDebit = false): Record<string, Cents> {
  const values: Record<string, Cents> = Object.fromEntries(rows.map((r) => [r.nr, 0]))
  for (const [nr, amount] of amounts) {
    const row = rows[placeOf(rows, nr)]
    if (row) values[row.nr]! += (row.kind === 'in') === incomeIsDebit ? amount : -amount
  }
  for (const row of rows) if (row.of) values[row.nr] = row.of.reduce((n, part) => n + (part.startsWith('-') ? -(values[part.slice(1)] ?? 0) : (values[part] ?? 0)), 0)
  for (const key in values) values[key] ||= 0
  return values
}


/** Sums positions upwards: "1.2.1.1" counts in "1.2.1", "1.2" and "1". */
export function fillPositions(positions: Position[], amounts: Amounts, sign: 1 | -1): Record<string, Cents> {
  const values: Record<string, Cents> = Object.fromEntries(positions.map((p) => [p.id, 0]))
  for (const [nr, amount] of amounts) {
    const place = positions[placeOf(positions, nr)]
    if (!place) continue
    const parts = place.id.split('.')
    for (let i = parts.length; i > 0; i--) {
      const id = parts.slice(0, i).join('.')
      if (id in values) values[id]! += sign * amount
    }
  }
  for (const key in values) values[key] ||= 0
  return values
}
export const topSum = (positions: Position[], values: Record<string, Cents>): Cents => positions.filter((p) => !p.id.includes('.')).reduce((n, p) => n + values[p.id]!, 0)
