import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth, localDay } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import type { Person } from './people.ts'
import { type Expense, expenseKinds, type Trip, type TripResult } from './trips.ts'

const time = (local: string) => `${formatDate(local.slice(0, 10))}, ${local.slice(11)} Uhr`
const head = (labels: string[], numbers: number[]): TableCell[] => labels.map((text, i) => ({ text, style: 'th', alignment: numbers.includes(i) ? 'right' : 'left' }))
const sumRow = (label: string, cents: number, columns: number): TableCell[] => [{ text: label, bold: true, colSpan: columns - 1 }, ...Array.from({ length: columns - 2 }, () => ''), moneyCell(cents, { bold: true })]

/** Reisekostenabrechnung: everything the tax office asks for on one or two pages. */
export function tripPdf(db: Db, p: Person, trip: Trip, expenses: Expense[], r: TripResult): Promise<Uint8Array> {
  const meals = r.days.map((d): TableCell[] => [
    formatDate(d.date), [d.country, d.place].filter(Boolean).join(', '), { full: 'ganzer Tag', part: trip.start.slice(0, 10) === trip.end.slice(0, 10) || !trip.overnight ? 'über 8 Stunden' : d.date === trip.start.slice(0, 10) ? 'Anreise' : 'Abreise', none: d.note ?? 'keine Pauschale' }[d.kind],
    moneyCell(d.base), [d.breakfast && 'Frühstück', d.lunch && 'Mittag', d.dinner && 'Abend'].filter(Boolean).join(', '), moneyCell(d.cut ? -d.cut : null), moneyCell(d.amount),
  ])
  const receipts = expenses.map((e, i): TableCell[] => [
    String(i + 1), formatDate(e.day),
    { stack: [[expenseKinds[e.kind].label, e.text].filter(Boolean).join(': '), ...(e.kind === 'hospitality' ? [{ text: `Ort: ${e.place}. Anlass: ${e.occasion}. Teilnehmer: ${e.guests}.`, style: 'muted', fontSize: 7.5 }] : []), ...(e.fxAmount ? [{ text: `${formatCents(e.fxAmount)} ${e.currency}, Kurs ${String(e.fxRate).replace('.', ',')}`, style: 'muted', fontSize: 7.5 }] : [])] },
    e.abroad ? 'Ausland' : e.rates.map((x) => `${x.rate} %: ${formatCents(x.gross)}`).join('\n') || 'ohne USt', e.paidBy === 'company' ? 'Firma' : 'privat', moneyCell(e.amount),
  ])
  const content: Content = [
    {
      columns: [
        { stack: [{ text: 'Anlass', style: 'muted', fontSize: 8 }, { text: trip.purpose, bold: true }, ...(trip.site ? [{ text: `Einsatzort: ${trip.site}` }] : [])] },
        { stack: [{ text: 'Beginn und Ende', style: 'muted', fontSize: 8 }, time(trip.start), time(trip.end)] },
        { stack: [{ text: 'Mitarbeiter', style: 'muted', fontSize: 8 }, p.name, `Personalnummer ${p.e.number}`] },
      ],
      margin: [0, 0, 0, 6],
    },
    { text: 'Verpflegung', style: 'h2' },
    { table: { headerRows: 1, widths: [54, '*', 88, 44, 84, 44, 50], body: [head(['Tag', 'Ort', 'Pauschale für', 'Satz', 'Gestellte Mahlzeiten', 'Kürzung', 'Betrag'], [3, 5, 6]), ...meals, sumRow('Verpflegungspauschalen', r.meals, 7)] }, layout: plainTable, fontSize: 8 },
    ...(r.nights || trip.km ? [{ text: 'Fahrt und Übernachtung pauschal', style: 'h2' } as Content, { table: { widths: ['*', 70], body: [...(trip.km ? [[`${trip.km} km × ${formatEuro(r.kmRate)} (${trip.vehicle === 'car' ? 'privates Auto' : 'Motorrad, Roller'}): ${trip.route}`, moneyCell(r.km)]] : []), ...(r.nights ? [[`Übernachtungspauschale für ${r.days.filter((d) => d.nightAmount).length} Nächte ohne Rechnung`, moneyCell(r.nights)]] : [])] }, layout: plainTable, fontSize: 8 } as Content] : []),
    ...(receipts.length ? [{ text: 'Belege', style: 'h2' } as Content, { table: { headerRows: 1, widths: [16, 54, '*', 74, 44, 56], body: [head(['Nr.', 'Tag', 'Ausgabe', 'Umsatzsteuer', 'Bezahlt', 'Betrag'], [5]), ...receipts, sumRow('Vom Mitarbeiter bezahlt', r.receipts, 6)] }, layout: plainTable, fontSize: 8 } as Content] : []),
    { table: { widths: ['*', 90], body: [[{ text: 'Erstattung', bold: true, fontSize: 11 }, moneyCell(r.total, { bold: true, fontSize: 11 })]] }, layout: 'noBorders', fillColor: ink.soft, margin: [0, 14, 0, 10] },
    ...r.notes.map((text): Content => ({ text: `Hinweis: ${text}`, style: 'muted', fontSize: 8 })),
    { text: [trip.submittedAt ? `Eingereicht am ${formatDate(localDay(trip.submittedAt))}. ` : 'Entwurf. ', trip.status === 'approved' && trip.decidedAt ? `Genehmigt am ${formatDate(localDay(trip.decidedAt))}, Auszahlung ${trip.payout === 'bank' ? 'per Überweisung' : `mit der Lohnabrechnung ${formatMonth(trip.payMonth!)}`}.` : ''], style: 'muted', fontSize: 8, margin: [0, 6, 0, 0] },
    { text: `Sätze: ${[...new Set(r.days.filter((d) => d.country !== 'Deutschland').map((d) => d.date.slice(0, 4)))].length ? 'BMF-Schreiben zu den Pauschbeträgen für Auslandsreisen, ' : ''}§ 9 Abs. 4a EStG`, style: 'muted', fontSize: 7.5 },
  ]
  return reportPdf(db, p.client, { title: 'Reisekostenabrechnung', subtitle: `${p.name}, ${formatDate(trip.start.slice(0, 10))} bis ${formatDate(trip.end.slice(0, 10))}`, content })
}
