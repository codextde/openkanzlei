import type { Content } from 'pdfmake/interfaces'
import { type ChartSpec, chartSvg } from '../core/reports/chart.ts'

export interface PdfChart extends ChartSpec {
  title?: string
  /** A sentence below, in grey. */
  note?: string
}

/** Text width of our A4 pages, see reportPdf(). */
export const pageWidth = { portrait: 507, landscape: 754 } as const

/** A chart for any pdfmake document: chart({ title: 'Umsatz', kind: 'columns', labels, series }). Amounts in cents. */
export function chart({ title, note, ...spec }: PdfChart): Content {
  const width = spec.width ?? pageWidth.portrait
  return {
    unbreakable: true, margin: [0, 0, 0, 12],
    stack: [
      ...(title ? [{ text: title, bold: true, fontSize: 9.5, margin: [0, 0, 0, 5] as [number, number, number, number] }] : []),
      { svg: chartSvg({ ...spec, width }), width },
      ...(note ? [{ text: note, style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] as [number, number, number, number] }] : []),
    ],
  }
}

/** Charts side by side, sharing the width of the page. */
export function chartRow(charts: PdfChart[], total: number = pageWidth.portrait, gap = 22): Content {
  const width = (total - gap * (charts.length - 1)) / charts.length
  return { columns: charts.map((c) => ({ width, stack: [chart({ height: 130, ...c, width })] })), columnGap: gap }
}
