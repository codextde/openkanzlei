import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../../core/dates.ts'
import { formatEuro } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../../pdf.ts'
import type { FiscalYear } from '../../clients/index.ts'
import type { FormAnnex, FormRow } from './form.ts'
import { entryText, isFilled } from './filing.ts'
import { partnerRows } from './partnerRows.ts'
import { eurReturn } from './return.ts'

const cell = (text: string, more: Record<string, unknown> = {}): TableCell => ({ text, ...more })

/** One table for each section, so that no page ends with a bare heading. */
function annexContent(annex: FormAnnex, formYear: string, first: boolean): Content[] {
  const sections = annex.sections.filter((s) => s.rows.some((r) => r.text || r.amount))
  return [
    { text: annex.person ? annex.title.replace(',', ` ${formYear},`) : `${annex.title} ${formYear}`, style: 'h2', fontSize: 13, ...(first ? {} : { pageBreak: 'before' as const }) },
    ...(sections.length ? [] : [{ text: 'Keine Angaben.', style: 'muted' }]),
    ...sections.map((s): Content => {
      const rows = s.rows.filter(isFilled)
      const lineOf = (r: FormRow): TableCell[] => {
        const bold = r.kind === 'sum'
        const text = r.text !== undefined
        const label = cell(r.label, text ? {} : { bold })
        return [cell(String(r.line ?? ''), { color: ink.muted }), cell(r.kz ?? '', { color: ink.muted }), r.note ? { stack: [label, cell(r.note, { style: 'muted' })] as Content[] } : label, cell(r.sign ?? '', { color: ink.muted }), text ? cell(entryText(r), { alignment: 'right' }) : moneyCell(r.amount, { bold })]
      }
      const head: TableCell[] = [cell('Zeile', { style: 'th' }), cell('Kz', { style: 'th' }), cell(s.title, { bold: true }), '', cell('Eintrag', { style: 'th', alignment: 'right' })]
      return { unbreakable: rows.length <= 24, margin: [0, 0, 0, 10], table: { headerRows: 1, widths: [26, 40, '*', 10, 90], dontBreakRows: true, body: [head, ...rows.map(lineOf)] }, layout: plainTable }
    }),
  ]
}

/** The return with its annexes, for the file, for the client and for typing it into Mein ELSTER. */
export function eurPdf(db: Db, client: Client, fy: FiscalYear): Promise<Uint8Array> {
  const r = eurReturn(db, client, fy)
  const partners = r.interest?.partners ? partnerRows(r.interest) : null
  return reportPdf(db, client, {
    title: `Einnahmenüberschussrechnung ${r.year}`,
    subtitle: [`${formatDate(fy.start)} bis ${formatDate(fy.end)}`, client.taxNumber && `Steuernummer ${client.taxNumber}`].filter(Boolean).join(', '),
    content: [
      { text: `Zeilen und Kennzahlen des amtlichen Vordrucks ${r.formYear}. Die Werte werden von Hand in Mein ELSTER eingetragen, diese Aufstellung ist nicht die Übermittlung.`, style: 'muted' },
      ...r.annexes.flatMap((a, i) => annexContent(a, r.formYear, i === 0)),
      ...(partners
        ? [
            { text: 'Nicht abziehbare Schuldzinsen je Gesellschafter (§ 4 Abs. 4a EStG)', style: 'h2' },
            { table: { headerRows: 1, widths: ['*', ...r.interest!.people.map(() => 74)], body: [[cell('', { style: 'th' }), ...r.interest!.people.map((p) => cell(p.name, { style: 'th', alignment: 'right' }))], ...partners.map((row) => [cell(row.label, { bold: row.strong }), ...row.amounts.map((a) => moneyCell(a, { bold: row.strong }))])] }, layout: plainTable },
          ]
        : []),
      { text: `Steuerpflichtiger Gewinn: ${formatEuro(r.taxable)}`, bold: true, alignment: 'right', margin: [0, 12, 0, 0] },
    ],
  })
}
