import type { Content, TableCell } from 'pdfmake/interfaces'
import { coins, notes, withBalance } from '../../../core/cash/lines.ts'
import { addDays, formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { getChart } from '../ledger/chart.ts'
import { csv } from '../system/csv.ts'
import { type Book, balanceAt } from './books.ts'
import { brokenDay, countsOf } from './closing.ts'
import { type CashEntry, entriesWhere } from './entries.ts'

export interface Closing {
  id: number
  date: string
  opening: number
  income: number
  expense: number
  balance: number
  countId: number | null
  hash: string
  closedAt: string
  closedBy: string | null
}
export const closingsOf = (db: Db, book: Book, from: string, to: string): Closing[] =>
  db.all<Closing>('SELECT c.id, c.date, c.opening, c.income, c.expense, c.balance, c.countId, c.hash, c.closedAt, u.name AS closedBy FROM cashClosings c LEFT JOIN users u ON u.id = c.closedBy WHERE c.bookId = ? AND c.date BETWEEN ? AND ? ORDER BY c.date DESC', [book.id, from, to])

export function linesOf(db: Db, book: Book, from: string, to: string): { opening: number; lines: (CashEntry & { balance: number })[] } {
  const opening = balanceAt(db, book, addDays(from, -1))
  return { opening, lines: withBalance(entriesWhere(db, 'bookId = ? AND date BETWEEN ? AND ?', [book.id, from, to]), opening) }
}

const stamp = (iso: string) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })

/** Cash report of a day or a longer time: every line, sums, count protocols, closings, signature. */
export function cashPdf(db: Db, client: Client, book: Book, from: string, to: string): Promise<Uint8Array> {
  const { opening, lines } = linesOf(db, book, from, to)
  const chart = getChart(db, client)
  const closings = closingsOf(db, book, from, to)
  const counts = countsOf(db, book, from, to)
  const income = lines.reduce((n, l) => n + Math.max(0, l.amount), 0)
  const expense = lines.reduce((n, l) => n - Math.min(0, l.amount), 0)
  const day = from === to
  const broken = brokenDay(db, book)
  const parts = (l: CashEntry): string => (l.splits.length > 1 ? l.splits.map((s) => `${s.text ?? chart.get(s.account ?? '')?.name ?? 'offen'} ${formatCents(s.amount)}`).join('; ') : '')
  const accounts = (l: CashEntry): string => [...new Set(l.splits.map((s) => s.account ?? 'offen'))].join(', ')
  const content: Content[] = [
    { layout: 'noBorders', table: { widths: ['*', '*', '*', '*'], body: [['Anfangsbestand', 'Einnahmen', 'Ausgaben', 'Endbestand'].map((text) => ({ text, style: 'muted' })), [opening, income, expense, opening + income - expense].map((n) => ({ text: formatEuro(n), bold: true, fontSize: 12 }))] }, margin: [0, 0, 0, 10] },
    {
      layout: plainTable,
      table: {
        headerRows: 1, widths: [24, 50, 48, '*', 56, 52, 52, 56],
        body: [
          [th('Nr.'), th('Datum'), th('Beleg'), th('Text'), th('Konto'), th('Einnahme', true), th('Ausgabe', true), th('Bestand', true)],
          [{ text: '' }, formatDate(from), '', { text: 'Anfangsbestand', style: 'muted' }, '', '', '', moneyCell(opening)],
          ...lines.map((l): TableCell[] => [
            l.number === null ? '' : String(l.number), formatDate(l.date), l.receipt ?? '',
            { stack: [l.text, ...(parts(l) ? [{ text: parts(l), style: 'muted', fontSize: 7.5 }] : []), ...(l.reason ? [{ text: `Grund: ${l.reason}`, style: 'muted', fontSize: 7.5 }] : [])] },
            accounts(l), l.amount > 0 ? moneyCell(l.amount) : '', l.amount < 0 ? moneyCell(-l.amount) : l.amount === 0 ? moneyCell(0) : '', moneyCell(l.balance),
          ]),
          [{ text: 'Summe', colSpan: 5, style: 'sum' }, '', '', '', '', moneyCell(income, { bold: true }), moneyCell(expense, { bold: true }), moneyCell(opening + income - expense, { bold: true })],
        ],
      },
    },
  ]
  for (const count of day ? counts.slice(0, 1) : []) {
    const pieces = [...notes, ...coins].filter((v) => count.pieces[v])
    content.push({
      unbreakable: true, margin: [0, 14, 0, 0],
      stack: [
        { text: 'Zählprotokoll', style: 'h2' },
        { layout: plainTable, table: { headerRows: 1, widths: [90, 50, 70], body: [[th('Schein oder Münze'), th('Anzahl', true), th('Betrag', true)], ...pieces.map((v) => [formatEuro(v), { text: String(count.pieces[v]), alignment: 'right' as const }, moneyCell(v * count.pieces[v]!)]), [{ text: 'Gezählt', bold: true }, '', moneyCell(count.total, { bold: true })], ['Laut Kassenbuch', '', moneyCell(count.expected)], ['Differenz', '', moneyCell(count.total - count.expected)]] } },
        { text: `Gezählt von ${count.countedBy}, erfasst am ${stamp(count.createdAt)}${count.note ? `. ${count.note}` : ''}`, style: 'muted', margin: [0, 4, 0, 0] },
      ],
    })
  }
  if (!day && closings.length) {
    content.push({ text: 'Tagesabschlüsse', style: 'h2' }, {
      layout: plainTable,
      table: { headerRows: 1, widths: [58, 60, 60, 64, 64, 6, '*'], body: [[th('Tag'), th('Einnahmen', true), th('Ausgaben', true), th('Bestand', true), th('Gezählt', true), '', th('Abgeschlossen')], ...closings.toReversed().map((c): TableCell[] => [formatDate(c.date), moneyCell(c.income), moneyCell(c.expense), moneyCell(c.balance), moneyCell(counts.find((k) => k.id === c.countId)?.total ?? null), '', `${stamp(c.closedAt)}${c.closedBy ? `, ${c.closedBy}` : ''}`])] },
    })
  }
  const last = closings[0]
  content.push({
    unbreakable: true, margin: [0, 16, 0, 0],
    stack: [
      { text: last && last.date >= (lines.at(-1)?.date ?? from) ? `Abgeschlossen am ${stamp(last.closedAt)}${last.closedBy ? ` von ${last.closedBy}` : ''}. ${broken ? `Achtung: Die Prüfsumme ab dem ${formatDate(broken)} stimmt nicht.` : `Prüfsumme ${last.hash.slice(0, 16)}, Kette unverändert.`}` : 'Noch nicht abgeschlossen: Zeilen ohne Nummer können sich ändern.', style: 'muted' },
      { columns: [{ width: 220, stack: [{ canvas: [{ type: 'line', x1: 0, y1: 34, x2: 200, y2: 34, lineWidth: 0.5 }] }, { text: 'Datum, Unterschrift', style: 'muted', margin: [0, 3, 0, 0] }] }] },
    ],
  })
  return reportPdf(db, client, { title: day ? 'Kassenbericht' : 'Kassenbuch', subtitle: `${book.name}, Konto ${book.account}, ${day ? formatDate(from) : `${formatDate(from)} bis ${formatDate(to)}`}`, content })
}

const amount = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',')

/** One row per part of a line, so that accounts and tax can be read by other programs. */
export function cashCsv(db: Db, client: Client, book: Book, from: string, to: string): string {
  const { lines } = linesOf(db, book, from, to)
  const chart = getChart(db, client)
  const rows = lines.flatMap((l) => l.splits.map((s, i) => [
    book.name, book.account, l.number, formatDate(l.date), l.receipt, l.text, s.text ?? '', s.account, s.account ? (chart.get(s.account)?.name ?? '') : 'nicht zugeordnet', s.taxKey, s.amount > 0 ? amount(s.amount) : '', s.amount < 0 ? amount(-s.amount) : '', i === l.splits.length - 1 ? amount(l.balance) : '',
    l.closingId ? 'ja' : 'nein', stamp(l.createdAt).replace(',', ''),
  ]))
  return csv(['Kasse', 'Konto', 'Nr.', 'Datum', 'Beleg', 'Text', 'Teil', 'Gegenkonto', 'Bezeichnung', 'Steuerschlüssel', 'Einnahme', 'Ausgabe', 'Bestand', 'Abgeschlossen', 'Erfasst am'], rows)
}
