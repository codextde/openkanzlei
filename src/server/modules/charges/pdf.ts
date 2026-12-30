import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { chargeKinds } from './kinds.ts'
import type { ChargeRow } from './store.ts'
import type { Report } from './report.ts'

const right = (text: string): TableCell => ({ text, alignment: 'right', noWrap: true })

export function chargePdf(db: Db, owner: Client, row: ChargeRow, report: Report): Promise<Uint8Array> {
  const difference = row.assessed !== null && report.amount !== null ? row.assessed - report.amount : null
  const facts: [string, string][] = [
    [report.label, report.amount === null ? 'nach Ermessen des Finanzamts' : formatEuro(report.amount)],
    ...(row.assessed !== null ? [[`Festgesetzt${row.assessedOn ? ` am ${formatDate(row.assessedOn)}` : ''}`, formatEuro(row.assessed)] as [string, string]] : []),
    ...(difference ? [['Unterschied', formatEuro(difference)] as [string, string]] : []),
    ...report.facts,
  ]
  const content: Content = [
    { table: { widths: [230, '*'], body: facts.map(([k, v], i) => [{ text: k, style: 'muted' }, { text: v, bold: i === 0 }]) }, layout: plainTable },
    ...report.groups.filter((g) => g.lines.length).map((g): Content => ({
      stack: [
        { text: g.title, style: 'h2' },
        {
          table: {
            headerRows: 1, widths: ['*', 52, 52, 40, 62, 42, 62],
            body: [
              [{ text: 'Vorgang', style: 'th' }, ...['Von', 'Bis', 'Monate', 'Betrag', 'Satz', 'Ergebnis'].map((text) => ({ text, style: 'th', alignment: 'right' as const }))],
              ...g.lines.map((l) => [l.text, right(formatDate(l.from)), right(formatDate(l.to)), right(l.from ? (l.months ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 2 }) : ''), moneyCell(l.base), right(l.rate === null ? '' : `${(l.rate / 100).toLocaleString('de-DE')} %`), moneyCell(l.cents)]),
            ],
          },
          layout: plainTable,
        },
      ],
    })),
    { ul: report.notes, margin: [0, 14, 0, 0] },
    ...(row.note ? [{ text: 'Notiz', style: 'h2' }, { text: row.note }] as Content[] : []),
  ]
  return reportPdf(db, owner, { title: row.title, subtitle: `${chargeKinds[row.kind].label}, ${report.law}`, content })
}
