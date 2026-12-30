import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { ink, plainTable, reportPdf } from '../../pdf.ts'
import { csv } from '../system/csv.ts'

/** Rows of an official form: amounts in cents, everything else as text. Rows without a value are left out. */
export interface FormSection {
  title: string
  rows: { label: string; value: string | number }[]
}
type Row = [label: string, value: string | number | null | undefined | false]
export const section = (title: string, ...rows: (Row | false | null)[]): FormSection => ({
  title,
  rows: rows.filter((r): r is Row => Array.isArray(r)).flatMap(([label, value]) => (value === null || value === undefined || value === false || value === '' ? [] : [{ label, value }])),
})
const text = (value: string | number) => (typeof value === 'number' ? `${formatCents(value)} €` : value)

export const formCsv = (sections: FormSection[]): string => csv(['Abschnitt', 'Angabe', 'Wert'], sections.flatMap((s) => s.rows.map((r) => [s.title, r.label, typeof r.value === 'number' ? formatCents(r.value) : r.value])))

export function formPdf(db: Db, owner: Client, o: { title: string; subtitle: string; note: string; sections: FormSection[]; /** Sentences instead of figures: values left-aligned in the wide column. */ prose?: boolean }): Promise<Uint8Array> {
  const content: Content = [
    { text: o.note, style: 'muted', margin: [0, 0, 0, 10] },
    ...o.sections.filter((s) => s.rows.length).map((s): Content => ({
      unbreakable: s.rows.length <= 24, margin: [0, 0, 0, 10],
      table: { headerRows: 1, widths: o.prose ? [150, '*'] : ['*', 210], dontBreakRows: true, body: [[{ text: s.title, colSpan: 2, bold: true, fillColor: ink.soft }, ''], ...s.rows.map((r): TableCell[] => [{ text: r.label }, { text: text(r.value), alignment: o.prose ? 'left' : 'right' }])] }, layout: plainTable,
    })),
  ]
  return reportPdf(db, owner, { title: o.title, subtitle: o.subtitle, content })
}
