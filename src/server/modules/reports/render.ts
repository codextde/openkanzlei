import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatCents, formatWhole } from '../../../core/money.ts'
import { chartRow, type PdfChart, pageWidth } from '../../charts.ts'
import { ink } from '../../pdf.ts'
import type { Sheet } from '../../xlsx.ts'

/** One description of a table; page and workbook are made from it. */
export interface GridColumn {
  label: string
  /** whole: cents, printed as whole euros. text by default. */
  type?: 'text' | 'money' | 'whole' | 'percent' | 'number'
  width?: number | '*' | 'auto'
}
export interface GridRow {
  cells: (string | number | null | undefined)[]
  /** sum: bold with a rule above. account: small, below its row. heading: bold, no figures. */
  look?: 'sum' | 'account' | 'heading' | 'plain'
  depth?: number
}
export interface Section {
  heading?: string
  text?: string[]
  columns?: GridColumn[]
  rows?: GridRow[]
  /** Two in a row, below the table. */
  charts?: PdfChart[]
  /** Starts on a new page. */
  newPage?: boolean
}
export interface Printout {
  title: string
  subtitle: string
  landscape?: boolean
  sections: Section[]
}

const show = (value: string | number | null | undefined, type: GridColumn['type']): string => {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'string') return value
  if (type === 'money') return formatCents(value)
  if (type === 'whole') return formatWhole(value)
  if (type === 'percent') return value.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return value.toLocaleString('de-DE')
}

/** First column that carries the indentation. */
const labelColumn = (columns: GridColumn[]) => Math.max(0, columns.findIndex((c) => c.width === '*'))

export function sectionContent(section: Section, wide = false): Content[] {
  const content: Content[] = []
  if (section.heading) content.push({ text: section.heading, style: 'h2' })
  for (const text of section.text ?? []) content.push({ text, margin: [0, 0, 0, 4] })
  const { columns, rows } = section
  const breaks = section.newPage ? { pageBreak: 'before' as const } : {}
  const charts = chartRows(section.charts ?? [], wide)
  if (!columns || !rows) return [{ stack: [...content, ...charts], ...breaks }]
  const fontSize = wide ? 6.8 : columns.length > 7 ? 7.4 : 8.5
  const at = labelColumn(columns)
  const right = (c: GridColumn) => c.type !== undefined && c.type !== 'text'
  const body: TableCell[][] = [
    columns.map((c) => ({ text: c.label, style: 'th', fontSize: Math.min(8, fontSize), alignment: right(c) ? 'right' : 'left' })),
    ...rows.map((row): TableCell[] => columns.map((c, i) => ({
      text: show(row.cells[i], c.type), alignment: right(c) ? 'right' : 'left', noWrap: right(c), bold: row.look === 'sum' || row.look === 'heading',
      ...(row.look === 'account' ? { color: ink.muted, fontSize: fontSize - 0.8 } : {}), ...(i === at && row.depth ? { margin: [row.depth * 9, 0, 0, 0] as [number, number, number, number] } : {}),
    }))),
  ]
  content.push({
    fontSize,
    table: { headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: columns.map((c) => c.width ?? 'auto'), body },
    layout: {
      hLineWidth: (i: number) => (i === 1 ? 0.8 : i > 1 && i <= rows.length && rows[i - 1]?.look === 'sum' ? 0.6 : i > 1 && i <= rows.length ? 0.2 : 0),
      vLineWidth: () => 0, hLineColor: () => ink.line,
      paddingLeft: (i: number) => (i === 0 ? 0 : 3), paddingRight: (i: number) => (i === columns.length - 1 ? 0 : 3), paddingTop: () => (wide ? 2 : 2.4), paddingBottom: () => (wide ? 2 : 2.4),
    },
    margin: [0, 0, 0, 10],
  })
  // Short tables stay on one page together with their heading.
  return [{ stack: content, unbreakable: rows.length <= 15, ...breaks }, ...charts]
}

export const chartRows = (charts: PdfChart[], wide = false): Content[] =>
  Array.from({ length: Math.ceil(charts.length / 2) }, (_, i) => chartRow(charts.slice(2 * i, 2 * i + 2), pageWidth[wide ? 'landscape' : 'portrait']))

export const printoutContent = (p: Printout): Content[] => p.sections.flatMap((s) => sectionContent(s, p.landscape))

/** One sheet per table of the report. */
export function printoutSheets(p: Printout, client: string): Sheet[] {
  return p.sections.flatMap((s, index) => {
    const { columns, rows } = s
    if (!columns || !rows) return []
    const at = labelColumn(columns)
    return [{
      name: s.heading ?? (index === 0 ? p.title : `${p.title} ${index + 1}`),
      title: [p.title, client, p.subtitle, ...(s.heading ? [s.heading] : [])],
      columns: columns.map((c, i) => ({ label: c.label, type: c.type === 'money' || c.type === 'whole' ? 'money' : c.type === 'percent' || c.type === 'number' ? 'number' : 'text', width: i === at ? 52 : c.type === undefined || c.type === 'text' ? 12 : 15 })),
      rows: rows.map((r) => r.cells.map((v, i) => (i === at && typeof v === 'string' && r.depth ? `${'  '.repeat(r.depth)}${v}` : v))),
      bold: rows.flatMap((r, i) => (r.look === 'sum' || r.look === 'heading' ? [i] : [])),
    }]
  })
}
