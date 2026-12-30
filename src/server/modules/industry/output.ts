import type { Db } from '../../db.ts'
import { type Client, fileResponse } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { xlsx, xlsxMime } from '../../xlsx.ts'
import { type Report, sheetContent } from '../costing/output.ts'

export type { Report } from '../costing/output.ts'

/** Line and account numbers in front need little room when a text column can take the rest. */
function narrow(s: Report['sheets'][number]): Report['sheets'][number] {
  const [first, ...rest] = s.columns
  const short = first && (first.type ?? 'text') === 'text' && s.rows.every((r) => String(r[0] ?? '').length < 10) && rest.some((c) => (c.type ?? 'text') === 'text' && (c.width ?? 24) > 26)
  return short ? { ...s, columns: [{ ...first, width: 6 }, ...rest], rows: s.rows.map(([label, ...cells]) => [typeof label === 'string' ? label.replaceAll(' ', '\u00a0') : label!, ...cells]) } : s
}

/** Sends a report as PDF, or as a workbook with ?format=xlsx. */
export async function sendReport(db: Db, client: Pick<Client, 'name' | 'number'>, report: Report, format: string | null): Promise<Response> {
  const name = `${report.file}_${client.number}`.replace(/[^\p{L}\p{N}_-]+/gu, '_')
  if (format === 'xlsx') return fileResponse(xlsx(report.sheets), `${name}.xlsx`, xlsxMime)
  const content = report.content ?? report.sheets.filter((s) => s.rows.length).map((s, i) => sheetContent(narrow(s), { heading: report.sheets.length > 1, breakBefore: i > 0 && s.rows.length > 14 }))
  return fileResponse(await reportPdf(db, client, { title: report.title, subtitle: report.subtitle, content, landscape: report.landscape }), `${name}.pdf`, 'application/pdf', true)
}
