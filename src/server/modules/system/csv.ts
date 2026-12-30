import { csvText } from '../../../core/csv.ts'

export type Cell = string | number | bigint | null | undefined | Uint8Array

/** Numbers stay bare; text is always quoted and never starts a formula. */
const quote = (v: Cell): string => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number' || typeof v === 'bigint') return String(v)
  return csvText(typeof v === 'string' ? v : Buffer.from(v).toString('base64'))
}

/** CSV with semicolons and BOM, as a German Excel opens it. */
export const csv = (header: string[], rows: Cell[][]): string => `\ufeff${[header, ...rows].map((r) => r.map(quote).join(';')).join('\r\n')}\r\n`
