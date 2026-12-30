import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { plainTable, renderPdf } from '../../pdf.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

export interface FirmReport {
  title: string
  subtitle?: string
  head: string[]
  widths: (number | '*' | 'auto')[]
  rows: TableCell[][]
  landscape?: boolean
  /** Text above the table. */
  before?: Content
  /** Below the table, e.g. lines for signatures. */
  after?: Content
}

/** A list of the firm itself, across clients. */
export const firmReport = (db: Db, r: FirmReport): Promise<Uint8Array> =>
  firmPaper(db, {
    ...r,
    content: [
      ...(r.before ? ([r.before].flat() as Content[]) : []),
      { table: { headerRows: 1, widths: r.widths, body: [r.head.map((text) => ({ text, style: 'th' })), ...(r.rows.length ? r.rows : [[{ text: 'Keine Einträge', colSpan: r.head.length, style: 'muted' }, ...r.head.slice(1).map(() => '')]])], dontBreakRows: true }, layout: plainTable },
      ...(r.after ? [r.after].flat() as Content[] : []),
    ],
  })

/** A page of the firm with its name on top, for text of any kind. */
export function firmPaper(db: Db, r: Pick<FirmReport, 'title' | 'subtitle' | 'landscape'> & { content: Content[] }): Promise<Uint8Array> {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return renderPdf({
    pageOrientation: r.landscape ? 'landscape' : 'portrait',
    pageMargins: [48, 84, 40, 48],
    info: { title: r.title },
    header: () => ({ margin: [48, 30, 40, 0], columns: [{ stack: [{ text: r.title, fontSize: 14, bold: true }, { text: r.subtitle ?? '', style: 'muted' }] }, { text: firm.name, alignment: 'right', bold: true, width: 180 }] }),
    footer: (page: number, pages: number) => ({ margin: [48, 14, 40, 0], columns: [{ text: `Stand ${formatDate(today())}`, style: 'muted', fontSize: 7.5 }, { text: `Seite ${page} von ${pages}`, alignment: 'right', style: 'muted', fontSize: 7.5 }] }),
    content: r.content,
  })
}
