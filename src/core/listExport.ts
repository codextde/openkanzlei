import { csvText } from './csv.ts'
import { formatDate, isDate } from './dates.ts'
import { round } from './money.ts'
import { type SheetColumn, xlsx } from './xlsx.ts'

export type ExportType = NonNullable<SheetColumn['type']>
export interface ExportColumn {
  label: string
  type: ExportType
}
export type ExportCell = string | number | null

const oneLine = (text: string) => text.split(/\s*\n\s*/).filter(Boolean).join(', ').replace(/\s+/g, ' ').trim()

/** "1.234,00 H", "−5,00 €": an amount to the cent, credit negative. */
function amountOf(text: string): number | null {
  const [, minus, euros, cents, side] = /^([-−–]?)\s*(\d{1,3}(?:\.\d{3})+|\d+),(\d\d)\s*(?:€|EUR)?\s*([SH]?)$/.exec(text) ?? []
  return euros === undefined ? null : (minus || side === 'H' ? -1 : 1) * Number(euros.replaceAll('.', '') + cents)
}

/** "138 Stk.", "1.234,57", "−12 %": the page shows this very number, perhaps rounded, and nothing but a unit with it. */
function isNumber(text: string, raw: number): boolean {
  const [, minus, whole, digits = ''] = /^([-−–]?)\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*[^\d:\s]*$/.exec(text) ?? []
  return whole !== undefined && round(raw, digits.length) === Number(`${minus ? '-' : ''}${whole.replaceAll('.', '')}.${digits || 0}`)
}

/** One cell of a list for a file. `shown` is what the page shows, null when it shows the bare value. What the page leaves out stays out. */
export function exportCell(type: ExportType, raw: unknown, shown: string | null): ExportCell {
  const text = shown === null ? null : oneLine(shown)
  if (text === '') return null
  const amount = type === 'money' && text !== null ? amountOf(text) : null
  if (amount !== null) return amount || 0
  if (type === 'number' && typeof raw === 'number' && text !== null) return isNumber(text, raw) ? raw : text
  const isValue = type === 'date' ? typeof raw === 'string' && isDate(raw) : type !== 'text' && typeof raw === 'number'
  if (isValue && (text === null || /\d/.test(text))) return raw as string | number
  if (text !== null) return text
  if (typeof raw === 'boolean') return raw ? 'ja' : null
  return typeof raw === 'number' || (typeof raw === 'string' && raw !== '') ? raw : null
}

/** Amounts with a decimal comma, dates as people write them, text that cannot start a formula. */
export function listCsv(columns: ExportColumn[], rows: ExportCell[][]): string {
  const cell = (value: ExportCell, i: number): string => {
    const type = columns[i]!.type
    if (value === null) return ''
    if (typeof value === 'number') return (type === 'money' ? (value / 100).toFixed(2) : String(value)).replace('.', ',')
    return csvText(type === 'date' && isDate(value) ? formatDate(value) : value)
  }
  return `\ufeff${[columns.map((c) => csvText(c.label)), ...rows.map((r) => r.map(cell))].map((r) => r.join(';')).join('\r\n')}\r\n`
}

/** `bold` are the indexes of sums and headings. */
export const listXlsx = (name: string, columns: ExportColumn[], rows: ExportCell[][], bold: number[]): Uint8Array =>
  // A sentence in a column of dates or amounts stays text.
  xlsx([{ name, columns: columns.map((c, i) => (c.type === 'date' && rows.some((r) => typeof r[i] === 'string' && !isDate(r[i] as string)) ? { label: c.label } : c)), rows, bold }])

export const fileTitle = (parts: (string | null | undefined)[]): string => [...new Set(parts.map((p) => p?.replace(/[\\/:*?"<>|\n]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' ').slice(0, 120) || 'Liste'
