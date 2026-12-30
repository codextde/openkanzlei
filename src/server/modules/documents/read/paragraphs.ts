import type { Cell, Layout, Row } from './layout.ts'

const digits = '⁰¹²³⁴⁵⁶⁷⁸⁹'
/** Small numbers above the line count sentences or lead to a footnote; next to a word they must not look like a part of it. */
function textOf(cell: Cell): string {
  const height = Math.max(...cell.items.map((i) => i.h))
  if (!cell.items.some((i) => i.h < 0.8 * height && /^\d+$/.test(i.text.trim()))) return cell.text
  let text = ''
  let end = cell.x
  for (const i of cell.items) {
    text += (i.x - end > 0.12 * i.h && !text.endsWith(' ') ? ' ' : '') + (i.h < 0.8 * height && /^\d+$/.test(i.text.trim()) ? i.text.trim().replace(/\d/g, (d) => digits[Number(d)]!) : i.text)
    end = i.x + i.w
  }
  return text.replace(/\s+/g, ' ').trim()
}
const pageNo = /^(?:[-–]\s*)?(?:Seite\s+\d+(?:\s*(?:von|\/)\s*\d+)?|\d+\s*[-–]|[-–]\s*\d+|\d+\s*\/\s*\d+)$/
const begins = /^(?:(?:DATUM|BETREFF|Betreff|BEZUG|Bezug|GZ|DOK)[\s:]|\(\d+[a-z]?\)|\d+[a-z]?\.(?:\d+[a-z]?\.?)*\s|\d{0,2}[a-z]{1,2}\)|[–•▪-]\s|§\s*\d+[a-z]?\s+\p{Lu}|(?:Artikel|Art\.?|Anlage)\s+\d+|[RH]\s\d+)/u
/** The page number often stands in the margin beside the first line. */
function withoutPageMark(c: Cell, page: number): Cell[] {
  const texts = c.items.map((i) => i.text.trim())
  const items = texts[0] === `Seite ${page}` ? c.items.slice(1) : texts[0] === 'Seite' && texts[1] === String(page) ? c.items.slice(2) : c.items
  return items === c.items ? [c] : items.length ? [{ ...c, x: items[0]!.x, items, text: items.map((i) => i.text).join(' ').replace(/\s+/g, ' ').trim() }] : []
}
const ends = /[.:;!?“"]\s*[⁰¹²³⁴⁵⁶⁷⁸⁹]*$/
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0

/** Before the number of a page when a text keeps its pages apart. */
export const pageMark = '\ue000'
/** Long texts as they are meant: broken lines put together again, page numbers and running heads gone, footnotes behind their paragraph, " | " between the cells of a table. */
export function paragraphsOf(l: Layout, byPage = false): string {
  const pages = l.pages.map((_, page) => l.rows.filter((r) => r.page === page))
  const size = middle(l.rows.map((r) => r.h))
  const steps = pages.flatMap((rows) => rows.slice(1).map((r, n) => r.y - rows[n]!.y).filter((d) => d > 0.5 * size && d < 3 * size))
  const count = new Map<number, number>()
  for (const d of steps) count.set(Math.round(d * 2) / 2, (count.get(Math.round(d * 2) / 2) ?? 0) + 1)
  // The usual distance between two lines of the same paragraph; in a short paper the most frequent one may be that between paragraphs.
  const pitch = Math.min([...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? size * 1.2, size * 1.75)
  const head = (r?: Row) => r?.text.replace(/\d+/g, '#') ?? ''
  const heads = new Map<string, number>()
  for (const rows of pages) for (const text of new Set([head(rows[0]), head(rows.at(-1))])) if (text) heads.set(text, (heads.get(text) ?? 0) + 1)
  const runs = (r: Row) => pages.length > 3 && heads.get(head(r))! > pages.length / 2

  const lines: string[] = []
  let [open, notes]: [string, string[]] = ['', []]
  const flush = () => {
    if (open) lines.push(open)
    lines.push(...notes)
    ;[open, notes] = ['', []]
  }
  for (const [page, all] of pages.entries()) {
    if (byPage) (flush(), lines.push(`${pageMark}${page + 1}`))
    const rows = all
      .filter((r, n) => (n > 0 && n < all.length - 1) || !runs(r))
      .map((r) => ({ ...r, cells: r.cells.flatMap((c) => withoutPageMark(c, page + 1)).filter((c) => !pageNo.test(c.text)) }))
      .filter((r, n, list) => r.cells.length && !(n === list.length - 1 && /^\d+$/.test(r.cells[0]!.text) && Math.abs(Number(r.cells[0]!.text) - page) <= 1))
    let foot = rows.length
    while (foot > 0 && rows[foot - 1]!.h < 0.88 * size) foot--
    if (foot > 0 && !/^\d+\s/.test(rows[foot]?.cells[0]?.text ?? '')) foot = rows.length
    for (const [n, r] of rows.entries()) {
      const before = rows[n - 1]
      const texts = r.cells.map(textOf)
      const text = texts.length > 2 && !/^\S{1,4}$/.test(texts[0]!) ? texts.join(' | ') : texts.join(' ')
      if (n >= foot) {
        if (/^\d+\s/.test(text) || !notes.length) notes.push(text.replace(/^(\d+)\s/, '[$1] '))
        else notes[notes.length - 1] += ` ${text}`
        continue
      }
      const gap = before ? r.y - before.y : null
      const margin = r.cells.length === 2 && /^\d{1,3}$/.test(texts[0]!)
      const end = open.slice(-40)
      const fresh = !open || margin || /\.{5,}\s*\d+$/.test(end) || text.includes(' | ') || open.includes(' | ') || (begins.test(text) && (gap === null || gap > 1.05 * pitch || r.cells[0]!.x !== before!.cells[0]!.x || ends.test(end))) || (gap === null ? ends.test(end) : gap > 1.28 * pitch || gap < 0 || Math.abs(r.h - before!.h) > 0.15 * size)
      if (fresh) (flush(), (open = text))
      else if (/\p{Ll}-$/u.test(end) && /^\p{Ll}/u.test(text) && !/^(?:und|oder|bzw|sowie)\b/.test(text)) open = open.slice(0, -1) + text
      else open += (open.endsWith('-') ? '' : ' ') + text
    }
  }
  flush()
  return lines.join('\n')
}
