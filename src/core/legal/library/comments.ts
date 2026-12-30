import { findCitation, findFileNumber } from './citation.ts'
import { findPlace, type Work } from './place.ts'

/** A note of the firm on one place: "§ 15 Abs. 1 UStG", "UStAE Abschn. 15.2a", "BFH V R 7/24". */
export interface CommentDraft {
  place: string
  title: string
  text: string
}
export const mostComment = { place: 120, title: 200, text: 40_000, entries: 2000 }

/** Up to here a line names its place; what follows is the title of the note. */
const placeEnd = /^(?:zu\s+)?.{0,60}?(?:§§?|Art(?:ikel|\.)?|Abschn(?:itt|\.)?|[RH](?=\s?\d))\s*\d[\da-z.]*(?:[\s,]*(?:(?:Abs(?:\.|atz)|S(?:\.|atz)|Nr\.?|Buchst\.?|Rz\.?|Rn\.?)\s*[\da-z.]+|\(\d+[a-z]?\)))*/iu

/** Place and title of a heading such as "§ 15 Abs. 1 UStG: Vorsteuer aus Gemeinschaftspraxen", or null for a line of the text itself. */
export function commentHeading(line: string, works: readonly Work[], laws: readonly string[]): { place: string; title: string } | null {
  const head = line.replace(/^(?:#\s*|\d+(?:\.\d+)*[.)]?\s+(?=§|Art))/, '').trim()
  if (head.length < 4 || head.length > 200 || /[.;,]$/.test(head)) return null
  const tidy = (text: string) => text.replace(/^[\s:,|–-]+|[\s:|–-]+$/g, '')
  const number = findFileNumber(head.slice(0, 90))
  const at = number ? head.indexOf(number) : -1
  if (number && at < 45 && !/§/.test(head.slice(0, at))) return { place: tidy(head.slice(0, at + number.length)), title: tidy(head.slice(at + number.length)) }
  const start = placeEnd.exec(head.slice(0, 160))?.[0]
  const names = [...works.map((w) => w.abbr), ...laws]
  if (start) {
    // The name of the law may stand behind the paragraph.
    const behind = names.filter((n) => head.slice(start.length).trimStart().toLowerCase().startsWith(n.toLowerCase())).sort((a, b) => b.length - a.length)[0]
    const place = behind ? head.slice(0, head.toLowerCase().indexOf(behind.toLowerCase(), start.length) + behind.length) : start
    if (!findPlace(place, works)?.key && !findCitation(place, laws)) return null
    const title = head.slice(place.length)
    // "§ 15 UStG verlangt eine Rechnung" is a sentence, not a heading.
    return /^\s*(?:$|[:|–-])/.test(title) ? { place: tidy(place), title: tidy(title) } : null
  }
  const whole = findPlace(head, works)
  if (whole?.works[0]?.kind !== 'letter') return null
  const [name = '', ...rest] = head.split(/:\s|\s\|\s|\s[–-]\s/)
  return findPlace(name, works) ? { place: tidy(name), title: tidy(rest.join(', ')) } : null
}

/** A file of notes, taken apart at the lines that name a place. `before` counts the lines nobody can place. */
export function splitComments(text: string, works: readonly Work[], laws: readonly string[]): { entries: CommentDraft[]; before: number } {
  const entries: { place: string; title: string; lines: string[] }[] = []
  let before = 0
  for (const line of text.split('\n')) {
    // A table with the place in its first column.
    const [cell, ...cells] = line.split(' | ')
    const row = cells.length ? commentHeading(cell!, works, laws) : null
    const head = row ?? commentHeading(line, works, laws)
    if (head) {
      if (entries.length === mostComment.entries) break
      const title = (cells.length > 1 && row ? cells.shift()! : head.title).slice(0, mostComment.title)
      entries.push({ place: head.place, title, lines: row ? [cells.join('\n')] : [] })
    } else if (entries.length) entries.at(-1)!.lines.push(line)
    else if (line.trim()) before++
  }
  return { entries: entries.map(({ lines, ...e }) => ({ ...e, place: e.place.slice(0, mostComment.place), text: lines.join('\n').trim().slice(0, mostComment.text) })).filter((e) => e.text || e.title), before }
}
