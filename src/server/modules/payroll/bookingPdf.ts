import type { TableCell } from 'pdfmake/interfaces'
import { endOfMonth, formatDate, formatMonth } from '../../../core/dates.ts'
import type { PostingItem } from '../../../core/payroll/posting.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { getChart } from '../ledger/chart.ts'
import { reconcile } from './booking.ts'
import type { RunRow } from './run.ts'

/** Lohnbuchungsbeleg: sums for each account without any name. */
export function bookingPdf(db: Db, client: Client, run: RunRow, items: PostingItem[]): Promise<Uint8Array> {
  const chart = getChart(db, client)
  const account = (nr: string): TableCell => `${nr} ${chart.get(nr)?.name ?? ''}`
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const checks = run.bookedAt ? reconcile(db, client, run).checks : []
  return reportPdf(db, client, {
    title: 'Lohnbuchungsbeleg', subtitle: `${formatMonth(run.month)}${run.no > 1 ? `, Korrektur ${run.no - 1}` : ''}, Buchungsdatum ${formatDate(endOfMonth(`${run.month}-01`))}`,
    content: [
      { table: { headerRows: 1, widths: ['*', '*', 90, 40, 66], body: [[th('Soll'), th('Haben'), th('Text'), th('KOST1'), th('Betrag', true)], ...items.map((i): TableCell[] => [account(i.debit), account(i.credit), i.text, i.cost ?? '', moneyCell(i.amount)])] }, layout: plainTable, fontSize: 8 },
      ...(checks.length
        ? [{ text: 'Abstimmung', style: 'h2' }, { table: { headerRows: 1, widths: ['*', 90, 90, 90], body: [[th('Wert'), th('Abrechnung', true), th('Buchführung', true), th('Unterschied', true)], ...checks.map((k): TableCell[] => [k.label, moneyCell(k.run), moneyCell(k.ledger), moneyCell(k.run - k.ledger)])] }, layout: plainTable }]
        : []),
    ],
  })
}
