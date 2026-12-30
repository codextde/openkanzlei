import { makeDate, monthNames, type IsoDate } from '../../dates.ts'
import type { LawNorm } from './law.ts'
import { deepest } from './markup.ts'

/** What the library holds beside decisions. Everything has versions and places one can quote. */
export const workKinds = { federal: 'Bundesgesetz', state: 'Landesrecht', decree: 'Anwendungserlass oder Richtlinie', letter: 'Schreiben oder Verfügung' } as const
export type WorkKind = keyof typeof workKinds

interface Heading {
  key: string
  title: string
  line: number
}
/** Tabs for the level, then words with single spaces: with nothing else in a line the patterns below never try the same thing twice. */
const linesIn = (text: string): string[] =>
  text.split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/).map((l) => /^\t*/.exec(l)![0].slice(0, deepest) + l.trim().replace(/\s+/g, ' '))
const plainLine = (line: string) => line.replace(/^\t+|^# /g, '').trim()
/** "§ 17 Abs. 2 gilt" at the start of a line goes on with a sentence; a heading has a title or nothing. */
const goesOn = /^(?:(?:Abs|Absatz|Satz|Nr|Nummer|Buchst|Halbsatz|Alternative|AO|\p{L}*G)(?!\p{L})|[,;.()]|\p{Ll})/u

function headingsOf(lines: string[], kind: WorkKind): Heading[] {
  const found: Heading[] = []
  for (const [line, raw] of lines.entries()) {
    const text = plainLine(raw)
    if (!text || text.length > 240 || text.includes(' | ')) continue
    if (kind === 'decree') {
      const section = /^(?:Abschnitt\s+)?(\d{1,3}[a-z]{0,2}(?:\.\d{1,2}[a-z]?){1,2})\.\s+([\p{Lu}–-].*)$/u.exec(text)
      const guide = /^([RH])\s?(\d{1,3}[a-z]{0,2}(?:\.\d{1,2}[a-z]?)?)\.?(?:\s*\((\d+)\))?(?:\s+(\p{Lu}.*))?$/u.exec(text)
      const about = /^(?:AEAO\s+)?zu\s+§§?\s*(\d+[a-z]?)((?:\s*(?:bis|,|und)\s*\d+[a-z]?)*)\s*(?:AO)?\s*(?:[-–:]\s*(.*?):?)?$/iu.exec(text)
      if (section) found.push({ key: `Abschn. ${section[1]}`, title: section[2]!, line })
      else if (guide) found.push({ key: `${guide[1]} ${guide[2]}`, title: guide[4] ?? '', line })
      else if (about) found.push({ key: `zu § ${about[1]}${about[2]!.replace(/\s+/g, ' ')}`, title: about[3] ?? '', line })
      continue
    }
    const [, sign, no, title = ''] = /^(§|Art(?:ikel|\.)?)\s*(\d+\s?[a-z]?)(?![\p{L}\d])\s*(.*)$/u.exec(text) ?? []
    const annex = /^(Anlage\s*\d*[a-z]?)(?:\s+(?=[(\p{Lu}])(.*))?$/u.exec(text)
    if (sign && !goesOn.test(title)) found.push({ key: `${sign === '§' ? '§' : 'Art'} ${no!.replace(/\s/g, '')}`, title, line })
    else if (annex) found.push({ key: annex[1]!.trim(), title: annex[2] ?? '', line })
  }
  return found
}

/** Margin numbers count up by one; the first number that breaks the row is something else, for example a date or a page. */
function marginsOf(lines: string[]): Heading[] {
  const found: Heading[] = []
  for (const [line, raw] of lines.entries()) {
    const [, no, rest] = /^(?:(?:Rz|Rn|Tz)\.?\s*)?\[?(\d{1,3})\]?(?:\s+(.*))?$/.exec(plainLine(raw)) ?? []
    if (no && Number(no) === found.length + 1 && !/^(?:%|€|Euro|Prozent|\.|Nr|\d)/.test(rest ?? '')) found.push({ key: `Rz. ${no}`, title: '', line })
  }
  return found.length >= 3 ? found : []
}
const numbered = (lines: string[]): Heading[] =>
  lines.flatMap((raw, line) => {
    const [, no, title] = /^(\d{1,2}(?:\.\d{1,2}){0,6})\.?\s+(\p{Lu}.{2,160})$/u.exec(plainLine(raw)) ?? []
    return no ? [{ key: `Tz. ${no}`, title: title!, line }] : []
  })

/** What portals put between the paragraphs: buttons for printing and copying. */
const button = /^(?:Paragraph ausdrucken|Paragraph Link kopieren|Link kopiert|Der Link zum Pragraph wurde kopiert|Zum Textanfang|Nichtamtliches Inhaltsverzeichnis)$/
/** Some print the heading of a paragraph in a line of its own below the number. */
function titleBelow(lines: string[], h: Heading): Heading {
  const next = plainLine(lines[h.line + 1] ?? '')
  return !h.title && /^\p{Lu}.{2,140}$/u.test(next) && !/[.;:,!?]$/.test(next) && !goesOn.test(next) ? { ...h, title: next, line: h.line + 1 } : h
}

const leads = (line: string) => /\.{5,}\s*\d*$/.test(line.slice(-40))
/** The table of contents names every place once before; its lines lead to a page number by a row of dots, now and then after a line without. */
function withoutContents(lines: string[]): string[] {
  const at = lines.flatMap((l, n) => (leads(l) ? [n] : []))
  const [from, to] = [at[0] ?? 0, at.at(-1) ?? 0]
  return at.length >= 5 && at.length > (to - from) * 0.3 ? lines.toSpliced(from, to - from + 1) : lines.filter((l) => !leads(l))
}
const isHeading = (line: string) => /^(?:# |[IVX]+\.|[A-Z]\.|\d{1,2}(?:\.\d{1,2})*\.?|[a-z]{1,2}\))\s*\p{Lu}.{2,180}$/u.test(line) && !/[.;,:]$/.test(line)
/** Short lines right above an Absatz are its heading: "Rechnungsaussteller" before "(2)". */
const markHeadings = (text: string): string =>
  text.split('\n').map((l, n, all) => (/^\(\d+[a-z]?\)/.test(all[n + 1] ?? '') && /^\p{Lu}.{2,140}$/u.test(l) && !/[.;:,!?]$/.test(l) ? `# ${l}` : l)).join('\n')
/** The heading of the next margin number stands at the end of the one before. */
function moveHeadings(parts: LawNorm[]): LawNorm[] {
  let above: string[] = []
  return parts.map((p) => {
    const lines = p.text.split('\n')
    let end = lines.length
    while (end > 1 && isHeading(lines[end - 1]!)) end--
    const moved = { ...p, section: above.join('\n'), text: lines.slice(0, end).join('\n') }
    above = lines.slice(end)
    return moved
  })
}

/** Takes a text apart at the places people quote: paragraphs, sections of a decree, margin numbers of a letter. A text without such places stays whole. */
export function splitPaper(text: string, kind: WorkKind): LawNorm[] {
  const whole = linesIn(text)
  const lines = withoutContents(kind === 'state' ? whole.filter((l) => !button.test(plainLine(l))) : whole)
  let headings = kind === 'letter' ? marginsOf(lines) : headingsOf(lines, kind)
  const byMargin = kind === 'letter' && headings.length > 0
  if (kind === 'letter' && !byMargin) headings = numbered(lines)
  const starts = headings.map((h) => h.line)
  if (kind === 'state') headings = headings.map((h) => titleBelow(lines, h))
  const parts = headings.map((h, n) => {
    const own = byMargin ? plainLine(lines[h.line]!).replace(/^(?:(?:Rz|Rn|Tz)\.?\s*)?\[?\d+\]?\s*/, '') : ''
    return { key: h.key, title: h.title, section: '', text: [own, ...lines.slice(h.line + 1, starts[n + 1])].filter((l) => l.trim()).join('\n') }
  })
  // A line that begins like a heading in the middle of another section, or contents without dots: the longest text is the place itself.
  const best = new Map<string, LawNorm>()
  for (const p of parts) if (!best.has(p.key) || p.text.length > best.get(p.key)!.text.length) best.set(p.key, p)
  const kept = parts.filter((p) => best.get(p.key) === p)
  const before = lines.slice(0, starts[0]).filter((l) => l.trim()).join('\n')
  if (!kept.length) return [{ key: 'Text', title: '', section: '', text: whole.join('\n').trim() }]
  const all = before.length > 40 ? [{ key: 'Einleitung', title: '', section: '', text: before }, ...kept] : kept
  return byMargin ? moveHeadings(all) : kind === 'decree' ? all.map((p) => ({ ...p, text: markHeadings(p.text) })) : all
}

export interface PaperFacts {
  issuer: string
  title: string
  fileNumber: string
  date: IsoDate | null
  /** "Stand 13. November 2026" */
  stand: IsoDate | null
}
const day = `(\\d{1,2})\\.\\s?(?:(\\d{1,2})\\.|(${monthNames.join('|')}))\\s?((?:19|20)\\d{2})`
/** The first day behind the label. */
function dayAfter(text: string, label: string): IsoDate | null {
  const m = new RegExp(`${label}${day}`, 'iu').exec(text)
  return m ? makeDate(Number(m[4]), m[2] ? Number(m[2]) : monthNames.findIndex((n) => n.toLowerCase() === m[3]!.toLowerCase()) + 1, Number(m[1])) : null
}
/** What the head of a letter says about itself, as a proposal for the form. */
export function readFacts(text: string): PaperFacts {
  const head = linesIn(text.slice(0, 100_000)).slice(0, 80).map(plainLine)
  const joined = head.join('\n')
  const after = (label: RegExp) => head.map((l) => label.exec(l)?.[1]?.trim()).find(Boolean) ?? ''
  // A letter has its date in the head; what stands behind "Betreff" is about other days.
  const date = dayAfter(joined, '(?:^|\\n)(?:DATUM|Datum:?|.{0,40},\\s*(?:den\\s)?)?\\s*') ?? dayAfter(joined, '(?:vom|v\\.)\\s*') ?? dayAfter(joined, '')
  const issuer = /Bundesministerium der Finanzen|bundesfinanzministerium/i.test(joined) ? 'BMF' : (/(Oberfinanzdirektion\s+[\p{Lu}][\p{L}-]+|OFD\s+[\p{Lu}][\p{L}-]+|(?:Bayerisches\s+)?Landesamt für Steuern(?:\s+[\p{Lu}][\p{L}-]+)?|Finanzministerium[\p{L} -]{0,40}|Ministerium der Finanzen[\p{L} -]{0,40})/u.exec(joined)?.[1]?.trim() ?? '')
  return { issuer, title: after(/^BETREFF\s+(.+)/i) || after(/^(?:Betreff|Betr\.):?\s+(.+)/i), fileNumber: after(/^(?:Geschäftszeichen|Aktenzeichen|Az\.?|GZ):?\s+(.+)/i), date, stand: dayAfter(joined, '(?:Stand:?|gültig ab:?|Gültigkeit vom|Text gilt ab:?|Fassung gilt ab:?)\\s*(?:vom\\s*)?') }
}
