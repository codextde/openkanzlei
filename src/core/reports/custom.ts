import { type Cents, round, sum } from '../money.ts'

/** A report people build themselves: rows from account ranges, columns from periods. */
export interface CustomRow {
  id: string
  kind: 'accounts' | 'sum' | 'percent' | 'heading'
  label: string
  /** accounts: "8000-8999, 2700". */
  ranges?: string
  /** accounts: H shows credit balances as positive (income, liabilities), S debit balances. */
  side?: 'S' | 'H'
  /** sum: earlier rows and how they count. */
  parts?: { row: string; sign: 1 | -1 }[]
  /** percent: first row ÷ second row. */
  of?: [string, string]
}
export const columnKinds = {
  month: 'Monat',
  previousMonth: 'Vormonat',
  monthLastYear: 'Monat im Vorjahr',
  year: 'Jahr bis Monat',
  yearLastYear: 'Vorjahr bis Monat',
  fullLastYear: 'Ganzes Vorjahr',
  months: 'Alle Monate einzeln',
  balance: 'Saldo zum Monatsende',
  difference: 'Abweichung der zwei Beträge davor',
  differencePercent: 'Abweichung der zwei Beträge davor in %',
} as const
export type ColumnKind = keyof typeof columnKinds
export interface CustomColumn {
  id: string
  kind: ColumnKind
  label?: string
  cost1?: string | null
  cost2?: string | null
}
export interface CustomDefinition {
  rows: CustomRow[]
  columns: CustomColumn[]
}
export interface CustomTable {
  columns: { label: string; unit: 'money' | 'percent' }[]
  rows: { id: string; kind: CustomRow['kind']; label: string; values: (number | null)[]; accounts: { nr: string; name: string; values: (number | null)[] }[] }[]
}

export type AccountRanges = [from: string, to: string][]
/** "8000-8999, 2700" -> pairs; null when something is not an account number. */
export function parseRanges(text: string): AccountRanges | null {
  const ranges: AccountRanges = []
  for (const part of text.split(/[,;\s]+(?![-–])/).map((p) => p.trim()).filter(Boolean)) {
    const match = part.match(/^(\d{4,9})(?:\s*[-–]\s*(\d{4,9}))?$/)
    if (!match) return null
    const [, from, to = from] = match as unknown as [string, string, string?]
    if (from.length !== to!.length || from > to!) return null
    ranges.push([from, to!])
  }
  return ranges.length ? ranges : null
}
/** Four-digit ranges also fit clients with longer account numbers. */
export const inside = (nr: string, ranges: AccountRanges, length: number): boolean =>
  ranges.some(([from, to]) => (from.length === nr.length ? nr >= from && nr <= to : from.length < length && nr.length === length && nr >= from.padEnd(length, '0') && nr <= to.padEnd(length, '9')))

export interface CustomSource {
  accountLength: number
  /** Loads debit minus credit per account for one column; months of the year for `months`. */
  amounts(column: CustomColumn, monthIndex?: number): Map<string, Cents>
  name(nr: string): string
  label(column: CustomColumn, monthIndex?: number): string
  /** How many months the column "months" has. */
  months: number
}

export function computeCustom(definition: CustomDefinition, source: CustomSource): CustomTable {
  const columns = definition.columns.flatMap((c): { column: CustomColumn; index?: number }[] => (c.kind === 'months' ? Array.from({ length: source.months }, (_, i) => ({ column: c, index: i })) : [{ column: c }]))
  const data = columns.map(({ column, index }) => (column.kind.startsWith('difference') ? null : source.amounts(column, index)))
  const compared = columns.map((_, i) => data.flatMap((d, at) => (d && at < i ? [at] : [])).slice(-2))
  const derive = (values: (number | null)[]) => {
    columns.forEach(({ column }, i) => {
      if (!column.kind.startsWith('difference')) return
      const [a, b] = compared[i]!.length === 2 ? compared[i]!.map((at) => values[at] ?? null) as [number | null, number | null] : [null, null]
      values[i] = a === null || b === null ? null : column.kind === 'difference' ? a - b : b === 0 ? null : round(((a - b) / Math.abs(b)) * 100, 1)
    })
    return values
  }
  const done = new Map<string, (number | null)[]>()
  const rows = definition.rows.map((row) => {
    let values: (number | null)[] = columns.map(() => null)
    let accounts: CustomTable['rows'][number]['accounts'] = []
    if (row.kind === 'accounts') {
      const ranges = parseRanges(row.ranges ?? '') ?? []
      const sign = row.side === 'H' ? -1 : 1
      const numbers = [...new Set(data.flatMap((d) => (d ? [...d.keys()] : [])))].filter((nr) => inside(nr, ranges, source.accountLength)).sort()
      accounts = numbers.map((nr) => ({ nr, name: source.name(nr), values: derive(data.map((d) => (d ? sign * (d.get(nr) ?? 0) || 0 : null))) })).filter((a) => a.values.some((v) => v !== 0 && v !== null))
      values = derive(data.map((d, i) => (d ? sum(accounts.map((a) => a.values[i] ?? 0)) : null)))
    } else if (row.kind === 'sum') {
      values = derive(data.map((d, i) => (d ? sum((row.parts ?? []).map((p) => p.sign * (done.get(p.row)?.[i] ?? 0))) : null)))
    } else if (row.kind === 'percent') {
      const [a, b] = (row.of ?? ['', '']).map((id) => done.get(id))
      values = columns.map(({ column }, i) => (column.kind.startsWith('difference') || !a?.[i] || !b?.[i] ? null : round((a[i]! / b[i]!) * 100, 1)))
    }
    if (row.kind !== 'percent') done.set(row.id, values)
    return { id: row.id, kind: row.kind, label: row.label, values, accounts }
  })
  return { columns: columns.map(({ column, index }) => ({ label: column.label || source.label(column, index), unit: column.kind === 'differencePercent' ? 'percent' : 'money' })), rows }
}
