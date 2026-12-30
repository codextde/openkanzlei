import { join } from 'node:path'
import pdfmake from 'pdfmake'
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces'
import { formatDate, today } from '../core/dates.ts'
import { formatCents } from '../core/money.ts'
import type { Db } from './db.ts'
import type { Client } from './module.ts'
import { type FirmProfile, getSetting } from './modules/system/settings.ts'

const fonts = join(import.meta.dir, '../../node_modules/pdfmake/fonts/Roboto')
const printer = pdfmake as unknown as {
  setFonts(fonts: unknown): void
  setUrlAccessPolicy(policy: (url: string) => boolean): void
  setLocalAccessPolicy(policy: (path: string) => boolean): void
  createPdf(doc: TDocumentDefinitions): { getBuffer(): Promise<Uint8Array> }
}
const faces = { normal: join(fonts, 'Roboto-Regular.ttf'), bold: join(fonts, 'Roboto-Medium.ttf'), italics: join(fonts, 'Roboto-Italic.ttf'), bolditalics: join(fonts, 'Roboto-MediumItalic.ttf') }
printer.setFonts({ Roboto: faces })
printer.setUrlAccessPolicy(() => false)
printer.setLocalAccessPolicy((path) => Object.values(faces).includes(path))

export const ink = { text: '#1b1c1f', muted: '#62646b', line: '#d3d3cc', accent: '#23366f', soft: '#f3f3f0' }

/** Renders any pdfmake document with our type and margins. */
export async function renderPdf(doc: TDocumentDefinitions): Promise<Uint8Array> {
  const buffer = await printer
    .createPdf({
      pageSize: 'A4',
      pageMargins: [48, 56, 40, 52],
      ...doc,
      info: { creator: 'OpenKanzlei', producer: 'OpenKanzlei', ...doc.info },
      defaultStyle: { font: 'Roboto', fontSize: 9, color: ink.text, lineHeight: 1.15, ...doc.defaultStyle },
      styles: { title: { fontSize: 16, bold: true }, h2: { fontSize: 11, bold: true, margin: [0, 12, 0, 4] }, muted: { color: ink.muted }, th: { color: ink.muted, fontSize: 8 }, sum: { bold: true }, ...doc.styles },
    })
    .getBuffer()
  return new Uint8Array(buffer)
}

/** Thin rules between rows, nothing vertical. */
export const plainTable = { hLineWidth: (i: number, node: { table: { headerRows?: number } }) => (i === (node.table.headerRows ?? 0) ? 0.8 : 0.4), vLineWidth: () => 0, hLineColor: () => ink.line, paddingLeft: () => 3, paddingRight: () => 3, paddingTop: () => 2.5, paddingBottom: () => 2.5 }

/** Right-aligned amount for a table cell. */
export const moneyCell = (cents: number | null | undefined, extra: Record<string, unknown> = {}): TableCell => ({ text: cents === null || cents === undefined ? '' : formatCents(cents), alignment: 'right', noWrap: true, ...extra })

/** A report about a client: header with name, number and period on every page, page numbers below. */
export function reportPdf(db: Db, client: Pick<Client, 'name' | 'number'>, options: { title: string; subtitle?: string; content: Content; landscape?: boolean; draft?: boolean; /** Goes out in the client's own name: without the firm and its number. */ outside?: boolean }): Promise<Uint8Array> {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return renderPdf({
    ...(options.draft ? { watermark: { text: 'Entwurf', color: '#8a8a8a', opacity: 0.12, bold: true, angle: -52 } } : {}),
    pageOrientation: options.landscape ? 'landscape' : 'portrait',
    pageMargins: [48, 84, 40, 48],
    info: { title: `${options.title} ${client.name}` },
    header: () => ({
      margin: [48, 30, 40, 0],
      columns: [
        { stack: [{ text: options.title, fontSize: 14, bold: true }, { text: options.subtitle ?? '', style: 'muted' }] },
        { stack: [{ text: client.name, bold: true }, ...(options.outside ? [] : [{ text: `Mandant ${client.number}`, style: 'muted' }])], alignment: 'right' },
      ],
    }),
    footer: (page: number, pages: number) => ({ margin: [48, 14, 40, 0], columns: [{ text: `${options.outside ? client.name : firm.name}  ·  Stand ${formatDate(today())}`, style: 'muted', fontSize: 7.5 }, { text: `Seite ${page} von ${pages}`, alignment: 'right', style: 'muted', fontSize: 7.5 }] }),
    content: options.content,
  })
}

export interface LetterOptions {
  /** Sender: the firm by default, or a client (dunning letters, invoices, payslips). */
  from?: { name: string; street?: string | null; zip?: string | null; city?: string | null; email?: string | null; phone?: string | null; lines?: string[] }
  to: { name: string; contact?: string | null; street?: string | null; zip?: string | null; city?: string | null; country?: string | null }
  date?: string
  subject: string
  /** Right column beside the address: [['Kundennummer', '10001']]. */
  facts?: [string, string][]
  content: Content
}

/** Letter after DIN 5008, form B, fits a window envelope. */
export function letterPdf(db: Db, o: LetterOptions): Promise<Uint8Array> {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const from = o.from ?? { ...firm, lines: [firm.chamber ?? ''] }
  const logo = o.from ? null : getSetting<string | null>(db, 'firm.logo', null)
  const mm = 72 / 25.4
  const bottom = [
    [from.name, from.street, [from.zip, from.city].filter(Boolean).join(' ')],
    [from.phone, from.email],
    ...(o.from ? [o.from.lines ?? []] : [[firm.bank, firm.iban, firm.bic], [firm.taxNumber && `Steuernummer ${firm.taxNumber}`, firm.vatId && `USt-IdNr. ${firm.vatId}`]]),
  ]
  return renderPdf({
    pageMargins: [25 * mm, 27 * mm, 20 * mm, 30 * mm],
    info: { title: o.subject },
    header: (page: number) => (page === 1 ? { margin: [25 * mm, (logo ? 10 : 14) * mm, 20 * mm, 0], ...(logo ? { image: logo, fit: [70 * mm, 18 * mm] } : { text: from.name, fontSize: 13, bold: true, color: ink.accent }) } : { margin: [25 * mm, 14 * mm, 20 * mm, 0], text: `${o.subject}  ·  Seite ${page}`, style: 'muted' }),
    footer: () => ({ margin: [25 * mm, 6 * mm, 20 * mm, 0], columns: bottom.map((lines) => ({ stack: lines.filter(Boolean).map((text) => ({ text: String(text) })), fontSize: 7, color: ink.muted })) }),
    content: [
      { absolutePosition: { x: 25 * mm, y: 50 * mm }, text: [from.name, from.street, [from.zip, from.city].filter(Boolean).join(' ')].filter(Boolean).join(' · '), fontSize: 6.5, color: ink.muted },
      { absolutePosition: { x: 25 * mm, y: 55 * mm }, stack: [o.to.name, o.to.contact, o.to.street, [o.to.zip, o.to.city].filter(Boolean).join(' '), o.to.country && o.to.country !== 'DE' ? new Intl.DisplayNames('de', { type: 'region' }).of(o.to.country) : ''].filter(Boolean).map((t) => ({ text: String(t), fontSize: 10 })) },
      { absolutePosition: { x: 125 * mm, y: 55 * mm }, table: { widths: [28 * mm, 34 * mm], body: [['Datum', formatDate(o.date ?? today())], ...(o.facts ?? [])].map(([k, v]) => [{ text: k!, style: 'muted' }, { text: v! }]) }, layout: 'noBorders' },
      { text: o.subject, bold: true, fontSize: 11, margin: [0, 72 * mm, 0, 10] },
      o.content,
    ],
  })
}
