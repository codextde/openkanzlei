import type { PageText, Place, TextItem } from './types.ts'

/** Neighbouring pieces of text on one line, without a gap that marks a column. */
export interface Cell {
  text: string
  page: number
  x: number
  y: number
  w: number
  h: number
  items: TextItem[]
}
export interface Row {
  page: number
  y: number
  h: number
  cells: Cell[]
  text: string
}
export interface Layout {
  rows: Row[]
  pages: PageText[]
  text: string
}

/** Longest piece of text and longest cell. A line on paper is shorter; the patterns that read a cell may then look at it as often as they like. */
export const longest = 300
/** Same for a row: what is longer goes on as the next one. */
const mostCells = 60
const longestRow = 1500

/** Groups the pieces of a page into visual lines, left to right. */
function lines(items: TextItem[]): TextItem[][] {
  const found: { items: TextItem[]; y: number; h: number; places: Map<string, number[]> }[] = []
  for (const item of [...items].sort((a, b) => a.y + a.h - (b.y + b.h) || a.x - b.x)) {
    const line = found.slice(-4).findLast((l) => Math.min(l.y + l.h, item.y + item.h) - Math.max(l.y, item.y) > 0.55 * Math.min(l.h, item.h))
    if (!line) {
      found.push({ items: [item], y: item.y, h: item.h, places: new Map([[item.text, [item.x]]]) })
      continue
    }
    // Bold print is sometimes drawn twice.
    const places = line.places.get(item.text) ?? []
    if (places.slice(-40).some((x) => Math.abs(x - item.x) < 0.25 * item.h)) continue
    line.items.push(item)
    line.places.set(item.text, places)
    places.push(item.x)
  }
  return found.sort((a, b) => a.y + a.h - (b.y + b.h)).map((l) => l.items.sort((a, b) => a.x - b.x))
}

/** "R E C H N U N G  N r ." is written with gaps for looks. */
const tighten = (text: string) => (/^(\S\s){5,}/.test(text) ? text.split(/\s{2,}/).map((part) => (/^(\S\s)+\S?$/.test(part) ? part.replace(/\s/g, '') : part)).join(' ') : text)

function cells(items: TextItem[], page: number): Cell[] {
  const result: Cell[] = []
  for (const item of items) {
    const last = result.at(-1)
    const gap = last ? item.x - (last.x + last.w) : 0
    if (!last || gap > 1.3 * Math.max(item.h, last.h, 6) || last.text.length > longest) {
      result.push({ text: item.text, page, x: item.x, y: item.y, w: item.w, h: item.h, items: [item] })
      continue
    }
    last.text += (gap > 0.12 * item.h && !last.text.endsWith(' ') && !item.text.startsWith(' ') ? ' ' : '') + item.text
    last.w = item.x + item.w - last.x
    const bottom = Math.max(last.y + last.h, item.y + item.h)
    last.y = Math.min(last.y, item.y)
    last.h = bottom - last.y
    last.items.push(item)
  }
  for (const cell of result) cell.text = tighten(cell.text).replace(/\s+/g, ' ').trim()
  return result.filter((c) => c.text)
}

function rowsOf(all: Cell[]): Cell[][] {
  const rows: Cell[][] = []
  let letters = 0
  for (const cell of all) {
    letters += cell.text.length
    const last = rows.at(-1)
    if (last && last.length < mostCells && letters < longestRow) last.push(cell)
    else {
      rows.push([cell])
      letters = cell.text.length
    }
  }
  return rows
}

export function layout(pages: PageText[]): Layout {
  const rows = pages.flatMap((p, page) =>
    lines(p.items).flatMap((items) => rowsOf(cells(items, page))).map((row): Row => ({ page, y: Math.min(...row.map((c) => c.y)), h: Math.max(...row.map((c) => c.h)), cells: row, text: row.map((c) => c.text).join('  ') })),
  )
  return { rows, pages, text: pages.map((_, page) => rows.filter((r) => r.page === page).map((r) => r.text).join('\n')).join('\n\f') }
}

function piecesOf(cell: Cell, part = ''): TextItem[] {
  const wanted = part.replace(/\s/g, '')
  const hits = wanted ? cell.items.filter((i) => i.text.replace(/\s/g, '').includes(wanted) || (i.text.trim().length > 1 && wanted.includes(i.text.replace(/\s/g, '')))) : []
  return hits.length > 0 ? hits : cell.items
}

/** How well the pieces that carry `part` were recognised. */
export const sureOf = (cell: Cell, part?: string): number => Math.min(...piecesOf(cell, part).map((i) => i.sure))

/** The box around the pieces of a cell that carry `part`, or around the whole cell. */
export function placeOf(l: Layout, cell: Cell, part?: string): Place {
  const page = l.pages[cell.page]!
  const items = piecesOf(cell, part)
  const x = Math.min(...items.map((i) => i.x))
  const y = Math.min(...items.map((i) => i.y))
  const right = Math.max(...items.map((i) => i.x + i.w))
  const bottom = Math.max(...items.map((i) => i.y + i.h))
  const share = (value: number, whole: number) => Math.round((value / whole) * 10_000) / 10_000
  return { page: cell.page, box: [share(x, page.width), share(y, page.height), share(right - x, page.width), share(bottom - y, page.height)] }
}

export interface Hit {
  /** Text of the value side of a label. */
  text: string
  cell: Cell
}

/** What stands behind, right of or below a label, nearest first. */
export function behind(l: Layout, label: RegExp): Hit[] {
  const hits: Hit[] = []
  l.rows.forEach((row, r) => {
    row.cells.forEach((cell, c) => {
      const match = label.exec(cell.text)
      if (!match) return
      const rest = cell.text.slice(match.index + match[0].length).replace(/^[\s:.#–-]+/, '')
      if (rest) hits.push({ text: rest, cell })
      const right = row.cells[c + 1]
      if (right) hits.push({ text: right.text, cell: right })
      for (const below of l.rows.slice(r + 1, r + 3)) {
        if (below.page !== row.page || below.y - (row.y + row.h) > 2.4 * cell.h) break
        const under = below.cells.find((b) => b.x < cell.x + cell.w && b.x + b.w > cell.x - 4)
        if (under && !rest) hits.push({ text: under.text, cell: under })
      }
    })
  })
  return hits
}
