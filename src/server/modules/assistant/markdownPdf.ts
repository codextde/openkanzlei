import type { Content, TableCell } from 'pdfmake/interfaces'
import { type Block, blocks, type Inline } from '../../../core/handbook/markdown.ts'
import { plainTable } from '../../pdf.ts'

const run = (parts: Inline[]): Content[] => parts.map((p) => (p.type === 'strong' ? { text: p.text, bold: true } : { text: p.text }))
function block(b: Block): Content {
  if (b.type === 'title') return { text: run(b.content), bold: true, margin: [0, 6, 0, 3] }
  if (b.type === 'text') return { text: run(b.content), margin: [0, 0, 0, 6] }
  if (b.type === 'list') return { [b.ordered ? 'ol' : 'ul']: b.items.map((i) => ({ text: run(i), margin: [0, 0, 0, 2] })), margin: [0, 0, 0, 6] } as unknown as Content
  const cell = (parts: Inline[], i: number, head = false): TableCell => ({ text: run(parts), alignment: b.right[i] ? 'right' : 'left', ...(head && { style: 'th' }) })
  return { table: { headerRows: 1, widths: b.head.map((_, i) => (b.right[i] || b.head.length === 1 ? 'auto' : i === b.head.length - 1 && !b.right.some(Boolean) ? '*' : 'auto')), body: [b.head.map((c, i) => cell(c, i, true)), ...b.rows.map((r) => r.map((c, i) => cell(c, i)))] }, layout: plainTable, margin: [0, 2, 0, 8] }
}
/** An answer or a chapter for a PDF; links keep their text. */
export const markdownContent = (source: string): Content[] => blocks(source).map(block)
