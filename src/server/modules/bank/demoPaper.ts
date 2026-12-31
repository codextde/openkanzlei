import type { TableCell } from 'pdfmake/interfaces'
import { formatIban } from '../../../core/checks.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { renderPdf } from '../../pdf.ts'
import type { DemoStatement } from './demoStatement.ts'

const right = (text: string, bold = false): TableCell => ({ text, bold, alignment: 'right', noWrap: true })

/** A statement on paper of a bank that does not exist, as it lies in the folder of a client. */
export function paperStatement(s: DemoStatement): Promise<Uint8Array> {
  const closing = s.lines.reduce((n, l) => n + l.amount, s.opening)
  const signed = (cents: number) => `${cents < 0 ? '-' : '+'}${formatCents(Math.abs(cents))}`
  return renderPdf({
    defaultStyle: { fontSize: 9 },
    content: [
      { text: 'Musterbank Hohenlohe', fontSize: 15, bold: true },
      { text: s.owner, margin: [0, 12, 0, 0] },
      { text: `Kontoauszug Nr. ${s.number} vom ${formatDate(s.from)} bis ${formatDate(s.to)}`, fontSize: 12, margin: [0, 12, 0, 2] },
      { text: `IBAN ${formatIban(s.iban)}`, margin: [0, 0, 0, 12] },
      { layout: 'lightHorizontalLines', table: { headerRows: 1, widths: [56, 56, '*', 80], body: [
        ['Buchungstag', 'Wertstellung', 'Vorgang', right('Betrag in EUR', true)],
        ['', '', { text: 'Alter Kontostand', bold: true }, right(formatCents(s.opening), true)],
        ...s.lines.map((l): TableCell[] => [formatDate(l.date), formatDate(l.date), { stack: [l.type ?? (l.amount > 0 ? 'Gutschrift' : 'Überweisung'), ...[l.name, l.text, l.iban && `IBAN: ${l.iban}`].filter((x): x is string => Boolean(x))] }, right(signed(l.amount))]),
        ['', '', { text: 'Neuer Kontostand', bold: true }, right(formatCents(closing), true)],
      ] } },
    ],
  })
}
