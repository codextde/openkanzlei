import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../src/core/dates.ts'
import { formatCents } from '../../src/core/money.ts'
import { renderPdf } from '../../src/server/pdf.ts'

/** Statements of banks that do not exist, each printed another way. The IBANs are published test numbers. */
export const own = 'DE89370400440532013000'
export const customer = 'DE02120300000000202051'
export const landlord = 'DE02500105170137075030'

export interface PaperBooking {
  date: string
  valueDate?: string
  amount: number
  type: string
  name?: string
  text?: string[]
  iban?: string
}
export interface PaperData {
  number: number
  from: string
  to: string
  opening: number
  bookings: PaperBooking[]
}

const right = (text: string, extra = {}): TableCell => ({ text, alignment: 'right', noWrap: true, ...extra })
const plain = (cents: number) => formatCents(Math.abs(cents))
const grouped = own.replace(/(.{4})(?=.)/g, '$1 ')
const short = (date: string) => formatDate(date).slice(0, 6)
const closing = (d: PaperData) => d.bookings.reduce((n, b) => n + b.amount, d.opening)
const details = (b: PaperBooking) => [b.name, ...(b.text ?? []), b.iban && `IBAN: ${b.iban}`].filter((t): t is string => Boolean(t))
const table = (widths: (number | string)[], body: TableCell[][]): Content => ({ layout: 'noBorders', table: { headerRows: 1, widths, body } })

/** Dates with the year, one column with the sign in front, old and new balance above and below. */
export const signed = (d: PaperData): Content[] => [
  { text: 'Musterbank Nordwald', fontSize: 16 },
  { text: `Kontoauszug Nr. ${d.number} vom ${formatDate(d.from)} bis ${formatDate(d.to)}`, margin: [0, 10] },
  { text: `Girokonto  IBAN ${grouped}  BIC COBADEFFXXX`, margin: [0, 0, 0, 14] },
  table([62, 62, '*', 80], [
    ['Buchungstag', 'Wertstellung', 'Verwendungszweck', right('Betrag in EUR')],
    ['', '', { text: 'Alter Kontostand', bold: true }, right(formatCents(d.opening))],
    ...d.bookings.map((b): TableCell[] => [formatDate(b.date), formatDate(b.valueDate ?? b.date), { stack: [b.type, ...details(b)] }, right(`${b.amount < 0 ? '-' : '+'}${plain(b.amount)}`)]),
    ['', '', { text: 'Neuer Kontostand', bold: true }, right(formatCents(closing(d)))],
  ]),
  { text: 'Bitte prüfen Sie die Buchungen. Ihre Kreditlinie beträgt 5.000,00 EUR.', margin: [0, 20] },
]

/** Days without a year, S and H behind the amount, the balance carried over from page to page. */
export function carried(d: PaperData, perPage = 4): Content[] {
  const mark = (cents: number) => `${plain(cents)} ${cents < 0 ? 'S' : 'H'}`
  let balance = d.opening
  const pages = Array.from({ length: Math.ceil(d.bookings.length / perPage) }, (_, i) => d.bookings.slice(i * perPage, (i + 1) * perPage))
  return pages.flatMap((page, i): Content[] => {
    const first = balance
    for (const b of page) balance += b.amount
    const last = i === pages.length - 1
    return [
      { text: 'Beispielkasse Talheim eG, Marktplatz 1, 99999 Talheim', pageBreak: i ? 'before' : undefined },
      { columns: [`Konto ${own.slice(12)}`, `Auszug ${d.number}/${d.to.slice(0, 4)}`, `Blatt ${i + 1} von ${pages.length}`, `erstellt am ${formatDate(d.to)}`], margin: [0, 6, 0, 16] },
      ...(i ? [] : [{ text: `IBAN: ${grouped}`, margin: [0, 0, 0, 10] } as Content]),
      table([38, 38, '*', 90], [
        ['Bu-Tag', 'Wert', 'Vorgang', right('Betrag EUR')],
        ['', '', i ? `Übertrag von Blatt ${i}` : `alter Kontostand vom ${formatDate(d.from)}`, right(mark(first))],
        ...page.map((b): TableCell[] => [short(b.date), short(b.valueDate ?? b.date), { stack: [`${b.type} PN:931`, ...details(b)] }, right(mark(b.amount))]),
        ['', '', last ? `neuer Kontostand vom ${formatDate(d.to)}` : `Übertrag auf Blatt ${i + 2}`, right(mark(balance))],
      ]),
      { text: 'Beispielkasse Talheim eG · Vorstand: Erika Beispiel · Genossenschaftsregister 99', fontSize: 7, margin: [0, 30, 0, 0] },
    ]
  })
}

/** Debit and credit in columns of their own without any sign, sums in a box on top, balances named by their day. */
export const columns = (d: PaperData): Content[] => [
  { text: `Kontoauszug ${d.number}/${d.to.slice(0, 4)}`, fontSize: 14 },
  { text: `Kreditbank Beispielstadt · ${grouped}`, margin: [0, 4, 0, 12] },
  table(['*', '*', '*', '*'], [
    ['Anfangssaldo', 'Summe Belastungen', 'Summe Gutschriften', 'Endsaldo'],
    [formatCents(d.opening), plain(d.bookings.reduce((n, b) => n + Math.min(0, b.amount), 0)), plain(d.bookings.reduce((n, b) => n + Math.max(0, b.amount), 0)), formatCents(closing(d))],
  ]),
  { text: '', margin: [0, 10] },
  table([58, '*', 58, 74, 74], [
    ['Datum', 'Erläuterung', 'Valuta', right('Soll EUR'), right('Haben EUR')],
    ...d.bookings.map((b): TableCell[] => [formatDate(b.date), { stack: [b.name ?? b.type, ...details({ ...b, name: b.name && b.type })] }, formatDate(b.valueDate ?? b.date), right(b.amount < 0 ? plain(b.amount) : ''), right(b.amount > 0 ? plain(b.amount) : '')]),
  ]),
]

/** The booking day once above its bookings, the minus behind the amount. */
export function headed(d: PaperData): Content[] {
  const days = [...Map.groupBy(d.bookings, (b) => b.date)]
  const mark = (cents: number) => `${plain(cents)}${cents < 0 ? '-' : ''}`
  return [
    { text: 'Handelshaus Beispiel AG', bold: true },
    { text: `Kontoauszug vom ${formatDate(d.to)}`, margin: [0, 8] },
    { columns: [{ text: `Auszug-Nr.: ${d.number}` }, { text: `IBAN ${own}` }, { text: 'Kontowährung: Euro' }], margin: [0, 0, 0, 12] },
    table(['*', 50, 90, 90], [
      ['Angaben zu den Umsätzen', 'Valuta', right('zu Ihren Lasten'), right('zu Ihren Gunsten')],
      [`Kontostand vom ${formatDate(d.from)}`, '', right(d.opening < 0 ? mark(d.opening) : ''), right(d.opening < 0 ? '' : mark(d.opening))],
      ...days.flatMap(([day, list]): TableCell[][] => [
        [{ text: `Buchungsdatum: ${formatDate(day)}`, colSpan: 4 }, '', '', ''],
        ...list.map((b): TableCell[] => [{ stack: [b.name ?? b.type, ...details({ ...b, name: b.name && b.type })] }, short(b.valueDate ?? b.date), right(b.amount < 0 ? mark(b.amount) : ''), right(b.amount < 0 ? '' : mark(b.amount))]),
      ]),
      [`Kontostand vom ${formatDate(d.to)}`, '', right(closing(d) < 0 ? mark(closing(d)) : ''), right(closing(d) < 0 ? '' : mark(closing(d)))],
    ]),
  ]
}

/** The value day below the booking day, only outgoing money has a sign, a balance behind every booking, newest on top. */
export function running(d: PaperData): Content[] {
  let balance = d.opening
  const rows = d.bookings.map((b): TableCell[] => [
    { stack: [formatDate(b.date), formatDate(b.valueDate ?? b.date)] },
    { stack: [`${b.type} ${b.name ?? ''}`, (b.text ?? []).join(' ') || ' ', ...(b.iban ? [b.iban] : [])] },
    right(formatCents(b.amount)), right(formatCents((balance += b.amount))),
  ])
  return [
    { text: 'Direktbank Muster', fontSize: 15 },
    { text: `Auszugsnummer ${d.number}   Zeitraum ${formatDate(d.from)} - ${formatDate(d.to)}`, margin: [0, 8] },
    { text: `Kontonummer ${own.slice(12)}   BLZ ${own.slice(4, 12)}`, margin: [0, 0, 0, 12] },
    table([64, '*', 70, 70], [[{ stack: ['Buchung', 'Valuta'] }, 'Buchung / Verwendungszweck', right('Betrag (EUR)'), right('Saldo (EUR)')], ...rows.reverse()]),
  ]
}

export const paperPdf = (...parts: Content[][]): Promise<Uint8Array> =>
  renderPdf({ content: parts.map((content, i): Content => ({ stack: content, ...(i ? { pageBreak: 'before' as const } : {}) })) })
