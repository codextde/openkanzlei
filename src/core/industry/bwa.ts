import { type BwaScheme, type SchemeRow, standardScheme } from '../reports/scheme.ts'
import type { BwaDetail } from './types.ts'

/** The standard BWA with some of its rows broken down. The row itself becomes the sum, so all results stay the same. */
export function refineBwa(detail: BwaDetail): BwaScheme {
  const rows = standardScheme.rows.flatMap((row): SchemeRow[] => {
    const parts = detail[row.id]
    if (!parts) return [row]
    const rest = `${row.id}_uebrig`
    return [
      ...parts.map((p): SchemeRow => ({ id: `${row.id}_${p.id}`, kind: 'accounts', label: p.label, side: row.side, ranges: p.ranges })),
      { ...row, id: rest, label: `Übrige ${row.label}` },
      { id: row.id, kind: 'sum', label: row.label, parts: [...parts.map((p) => ({ row: `${row.id}_${p.id}`, sign: 1 as const })), { row: rest, sign: 1 }], ...(row.side === 'S' ? { cost: true } : {}) },
    ]
  })
  return { ...standardScheme, rows }
}
