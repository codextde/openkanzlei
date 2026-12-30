import { type Cents, parseCents } from '../money.ts'

/** A pay table copied from a spreadsheet or a CSV file: one row for each group, one column for each step. */
export interface Grid {
  /** Empty when the first column holds amounts already. */
  groups: string[]
  amounts: (Cents | null)[][]
  problems: string[]
}
const isAmount = (cell: string) => /\d[.,]\d\d\D*$/.test(cell)
const isBlank = (cell: string) => /^[-–\s]*$/.test(cell)

export function readGrid(text: string): Grid {
  const lines = text.split(/\r?\n/).flatMap((l, i) => (l.trim() ? [{ line: i + 1, text: l }] : []))
  const mark = ['\t', ';'].find((m) => lines.some((l) => l.text.includes(m))) ?? '\t'
  const rows = lines.map((l) => ({ line: l.line, cells: l.text.split(mark).map((c) => c.trim().replace(/^"(.*)"$/, '$1')) }))
  // Names of the steps on top.
  if (rows.length > 1 && rows[0]!.cells.slice(1).every((c) => isBlank(c) || (!isAmount(c) && /[a-zäöü]/i.test(c)))) rows.shift()
  const named = !rows.every((r) => isAmount(r.cells[0]!) || isBlank(r.cells[0]!))
  const grid: Grid = { groups: [], amounts: [], problems: [] }
  for (const { line, cells } of rows) {
    if (named) {
      const group = cells.shift()!
      if (!group || grid.groups.includes(group)) {
        grid.problems.push(group ? `Zeile ${line}: Die Gruppe ${group} steht zweimal in der Liste.` : `Zeile ${line}: Die Gruppe fehlt.`)
        continue
      }
      grid.groups.push(group)
    }
    grid.amounts.push(cells.map((c) => {
      if (isBlank(c)) return null
      const cents = parseCents(c.replace(/EUR/i, ''))
      if (cents === null) grid.problems.push(`Zeile ${line}: „${c}“ ist kein Betrag.`)
      return cents
    }))
  }
  const steps = Math.max(0, ...grid.amounts.map((r) => r.findLastIndex((a) => a !== null) + 1))
  grid.amounts = grid.amounts.map((r) => Array.from({ length: steps }, (_, n) => r[n] ?? null))
  return grid
}
