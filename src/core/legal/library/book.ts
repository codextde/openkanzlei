/** A piece of a licensed work, small enough to quote. */
export interface BookPart {
  /** Printed number of the page, or "Blatt 12" when only the count of the file is known; empty without pages. */
  page: string
  /** Randnummer */
  margin: string
  /** Heading above it, usually the paragraph a commentary explains. */
  heading: string
  text: string
}
export type BookUnit = 'page' | 'margin' | 'section'
export const mostBook = { letters: 40_000_000, parts: 60_000, piece: 1500 }
export const bookTooLong = 'Der Text ist zu lang für ein Werk. Bitte in Bänden hochladen.'

const margin = /^(?:\[(\d{1,4}[a-z]?)\]|(\d{1,4}[a-z]?))(?=\s+[\p{Lu}„(§]|$)\s*/u
const heading = /^(?:#\s+\S|(?:§§?|Art\.?|Artikel|Kapitel|Teil|Abschnitt|Abschn\.)\s*[\dIVX]+[a-z]?(?=[\s.:]|$))/u
const isHeading = (line: string) => line.length < 140 && heading.test(line) && !/[,;]$/.test(line)

/** Randnummern count up by one and start again with the next paragraph; other numbers in front of a line do not. */
function marginsOf(lines: { page: string; line: string }[]): Map<number, string> {
  const found = new Map<number, string>()
  let last = 0
  for (const [n, { line }] of lines.entries()) {
    const m = margin.exec(line)
    const no = m?.[1] ?? m?.[2]
    if (!no) continue
    const value = Number.parseInt(no)
    if (value === last + 1 || (value === last && /[a-z]$/.test(no)) || value === 1) {
      found.set(n, no)
      last = value
    }
  }
  return found
}
/** At the end of a paragraph, else of a sentence, else of a word. */
function piecesOf(text: string): string[] {
  const pieces: string[] = []
  let rest = text.trim()
  while (rest.length > mostBook.piece) {
    const part = rest.slice(0, mostBook.piece)
    const end = [part.lastIndexOf('\n'), part.lastIndexOf('. ') + 1, part.lastIndexOf(' ')].find((at) => at > mostBook.piece / 3) ?? mostBook.piece
    pieces.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  return rest ? [...pieces, rest] : pieces
}

/** Takes a work apart where people quote it. Without a wish it looks for Randnummern, then pages, then headings. */
export function splitBook(pages: { page: string; text: string }[], wish?: BookUnit): { by: BookUnit; parts: BookPart[] } {
  if (pages.reduce((n, p) => n + p.text.length, 0) > mostBook.letters) throw new RangeError(bookTooLong)
  const lines = pages.flatMap(({ page, text }) => text.split('\n').flatMap((line) => (line.trim() ? [{ page, line: line.trim() }] : [])))
  const margins = marginsOf(lines)
  const by = wish ?? (margins.size >= Math.max(10, pages.length / 3) ? 'margin' : pages.some((p) => p.page) ? 'page' : 'section')
  const parts: BookPart[] = []
  let open: BookPart = { page: lines[0]?.page ?? '', margin: '', heading: '', text: '' }
  const close = () => {
    for (const text of piecesOf(open.text)) {
      if (parts.length === mostBook.parts) throw new RangeError(bookTooLong)
      parts.push({ ...open, text })
    }
  }
  for (const [n, { page, line }] of lines.entries()) {
    const title = isHeading(line) ? line.replace(/^#\s+/, '').slice(0, 160) : null
    const no = by === 'margin' ? margins.get(n) : undefined
    if (no || title !== null || (by === 'page' && page !== open.page)) {
      close()
      open = { page, margin: no ?? '', heading: title ?? open.heading, text: '' }
      if (title !== null) continue
    }
    open.text += `${no ? line.replace(margin, '') : line}\n`
  }
  close()
  return { by, parts }
}

/** Where a piece stands: "§ 15, Rz. 12" or "S. 123". */
export function bookPlace(p: Pick<BookPart, 'page' | 'margin' | 'heading'>): string {
  const page = p.page && (/^Blatt/.test(p.page) ? p.page : `S. ${p.page}`)
  if (!p.margin) return page || p.heading
  const paragraph = /^(?:§§?|Art(?:ikel|\.)?)\s*\d+[a-z]?/.exec(p.heading)?.[0]
  return [paragraph, `Rz. ${p.margin}`].filter(Boolean).join(', ')
}
