import { strToU8, zipSync } from 'fflate'
import { escapeXml } from './xml.ts'

export interface SheetColumn {
  label: string
  /** money: cents, written as euros. */
  type?: 'text' | 'money' | 'number' | 'date'
  width?: number
}
export interface Sheet {
  name: string
  /** Lines above the table: title, period. */
  title?: string[]
  columns: SheetColumn[]
  rows: (string | number | null | undefined)[][]
  /** Indexes of rows in bold (sums). */
  bold?: number[]
}

const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)))
const serial = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000)

/** A real .xlsx with number formats, frozen header and column widths. */
export function xlsx(sheets: Sheet[]): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  const add = (path: string, xml: string) => void (files[path] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${xml}`))
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  const names = sheets.map((s, i) => s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Blatt ${i + 1}`)
  sheets.forEach((sheet, index) => {
    const title = sheet.title ?? []
    const head = title.length + (title.length ? 2 : 1)
    const text = (ref: string, value: string, style = 0) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
    const lines = [
      ...title.map((t, i) => `<row r="${i + 1}">${text(`A${i + 1}`, t, i === 0 ? 1 : 0)}</row>`),
      `<row r="${head}">${sheet.columns.map((c, i) => text(letter(i) + head, c.label, 1)).join('')}</row>`,
      ...sheet.rows.map((row, r) => {
        const n = head + 1 + r
        const bold = sheet.bold?.includes(r)
        const cells = sheet.columns.map((c, i) => {
          const v = row[i]
          if (v === null || v === undefined || v === '') return ''
          const ref = letter(i) + n
          if (c.type === 'money' && typeof v === 'number') return `<c r="${ref}" s="${bold ? 5 : 2}"><v>${v / 100}</v></c>`
          if (c.type === 'date' && typeof v === 'string') return `<c r="${ref}" s="3"><v>${serial(v)}</v></c>`
          if (typeof v === 'number') return `<c r="${ref}" s="${bold ? 1 : 0}"><v>${v}</v></c>`
          return text(ref, String(v), bold ? 1 : 0)
        })
        return `<row r="${n}">${cells.join('')}</row>`
      }),
    ]
    const widths = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? (c.type === 'money' ? 15 : c.type === 'date' ? 12 : 24)}" customWidth="1"/>`).join('')
    add(`xl/worksheets/sheet${index + 1}.xml`, `<worksheet ${ns}><sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${lines.join('')}</sheetData></worksheet>`)
  })
  add('xl/styles.xml', `<styleSheet ${ns}><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="14" applyNumberFormat="1"/><xf/><xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`)
  add('xl/workbook.xml', `<workbook ${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`)
  add('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  add('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`)
  return zipSync(files)
}
export const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
