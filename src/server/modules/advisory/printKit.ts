import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatWhole } from '../../../core/money.ts'
import { ink, moneyCell, plainTable } from '../../pdf.ts'

export const pct = (n: number | null, digits = 1): string => (n === null ? '' : `${n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`)
export const euro = (cents: number): string => `${formatWhole(cents)} €`

/** Numbers are cents; strings that begin with a digit and end with a unit stand right as well. */
export function table(head: string[], rows: (string | number | null)[][], o: { bold?: number[]; widths?: (string | number)[]; size?: number } = {}): Content {
  const right = head.map((_, i) => i > 0 && rows.some((r) => typeof r[i] === 'number' || /^((ab|bis) )?[-−]?\d[\d.,]*( (%|€|Monate|Jahre|Tage|von \d+))?$/.test(String(r[i] ?? ''))))
  return {
    fontSize: o.size ?? 8.5,
    table: {
      headerRows: 1, dontBreakRows: true, widths: o.widths ?? head.map((_, i) => (i === 0 ? '*' : 'auto')),
      body: [
        head.map((text, i): TableCell => ({ text, style: 'th', ...(right[i] ? { alignment: 'right', noWrap: true } : {}) })),
        ...rows.map((row, r) => head.map((_, i): TableCell => {
          const bold = o.bold?.includes(r) ?? false
          const value = row[i]
          return typeof value === 'number' ? moneyCell(value || 0, { bold }) : { text: value ?? '', bold, ...(right[i] ? { alignment: 'right', noWrap: true } : {}) }
        })),
      ],
    },
    layout: { ...plainTable, fillColor: (r: number) => (o.bold?.includes(r - 1) ? ink.soft : null) },
  }
}
export const h2 = (text: string): Content => ({ text, style: 'h2' })
export const small = (text: string): Content => ({ text, style: 'muted', fontSize: 7.5, margin: [0, 4, 0, 0] })
export const facts = (rows: [string, string][]): Content => {
  const half = Math.ceil(rows.length / 2)
  const block = (list: [string, string][]) => ({ width: '*', table: { widths: [125, '*'], body: list.map(([k, v]) => [{ text: k, style: 'muted' }, { text: v }]) }, layout: 'noBorders', fontSize: 8.5 })
  return { columns: rows.length > 4 ? [block(rows.slice(0, half)), block(rows.slice(half))] : [block(rows)], columnGap: 20 }
}

const isHeading = (c: Content) => typeof c === 'object' && 'text' in c && (('style' in c && c.style === 'h2') || ('bold' in c && c.bold === true))
/** Headings stay on the page of what follows them; tables of more than half a page may still break. */
export function keep(list: Content[]): Content[] {
  const out: Content[] = []
  let heads: Content[] = []
  for (const item of list) {
    if (isHeading(item)) heads.push(item)
    else {
      const long = typeof item === 'object' && 'table' in item && (item.table?.body.length ?? 0) > 24
      out.push(...(heads.length && !long ? [{ unbreakable: true, stack: [...heads, item] }] : [...heads, item]))
      heads = []
    }
  }
  return [...out, ...heads]
}
