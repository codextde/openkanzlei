import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Module } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { clientOf, file } from './files.ts'
import { confirmationPdf } from './requestConfirmation.ts'
import { listRequests } from './requests.ts'

export function requestsPdf(db: Db, client: Client, ids: number[]): Promise<Uint8Array> {
  const list = listRequests(db, client).filter((r) => ids.includes(r.id))
  if (!list.length) throw new AppError('Bitte Bescheinigungen auswählen.')
  return reportPdf(db, client, {
    title: list.length === 1 ? list[0]!.title : 'Bescheinigungen', subtitle: `Stand ${formatDate(today())}`,
    content: [
      { text: 'Zum Eingeben im SV-Meldeportal (sv-meldeportal.de). Dieses Blatt ist keine Übermittlung.', style: 'muted', margin: [0, 0, 0, 6] },
      ...list.flatMap((r, i): Content[] => [
        { text: `${r.name}: ${r.code} ${r.title}`.replace('A1 A1-', 'A1-'), style: 'h2', ...(i && { pageBreak: 'before' as const }) },
        { text: r.submittedAt ? `Abgegeben am ${formatDate(r.submittedAt)}${r.ticket ? `, Ticket ${r.ticket}` : ''}` : r.until, style: 'muted', margin: [0, 0, 0, 4] },
        { table: { widths: [230, '*'], body: r.fields.map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v]) }, layout: plainTable },
        ...r.tables.map((t): Content => ({
          margin: [0, 8, 0, 0], unbreakable: t.rows.length < 40,
          stack: [
            ...(t.title ? [{ text: t.title, bold: true, margin: [0, 0, 0, 3] } as Content] : []),
            { table: { headerRows: 1, widths: ['*', ...t.columns.slice(1).map(() => (t.columns.length > 5 ? 46 : 80))], body: [t.columns.map((c, n): TableCell => ({ text: c, style: 'th', alignment: n ? 'right' : 'left' })), ...t.rows.map((row) => t.columns.map((_, n): TableCell => ({ text: row[n] ?? '', alignment: n ? 'right' : 'left', fontSize: t.columns.length > 5 ? 7.5 : 9 })))] }, layout: plainTable },
          ],
        })),
        ...[...r.gaps.map((g) => `Es fehlt noch: ${g}`), ...r.warnings].map((text): Content => ({ text, color: '#a23b2a', margin: [0, 3, 0, 0] })),
      ]),
    ],
  })
}

export const requestRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/request-confirmation': (c) => {
    const client = clientOf(c)
    return file(confirmationPdf(c.db, client, Number(c.url.searchParams.get('id'))), `Antragsbestätigung ${client.name}.pdf`)
  },
  'GET /payroll/:clientId/requests': (c) => {
    const client = clientOf(c)
    const ids = (c.url.searchParams.get('ids') ?? '').split(',').map(Number)
    return file(requestsPdf(c.db, client, ids), `Bescheinigungen ${client.name}.pdf`)
  },
}
