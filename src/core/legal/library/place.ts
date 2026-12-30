import { type IsoDate, isDate, makeDate, monthNames } from '../../dates.ts'
import { bounded, escaped, findCitation } from './citation.ts'
import type { WorkKind } from './paper.ts'

/** What a quotation can name: a law, a decree or a letter of the library. */
export interface Work {
  slug: string
  /** "UStG", "UStAE", "BMF v. 15.10.2024", "GoBD" */
  abbr: string
  kind: WorkKind
  issuer: string
  issued: IsoDate | null
  fileNumber: string
}
export interface Place<W extends Work> {
  /** More than one when several letters of an authority carry the same date. */
  works: W[]
  /** As `splitPaper` names it: "§ 17", "Abschn. 15.2a", "zu § 122", "R 7.1", "Rz. 12". */
  key: string | null
  /** Absatz or, in the AEAO, the number below the paragraph. */
  part: string | null
}

const months = monthNames.join('|')
const written = new RegExp(`(\\d{1,2})\\.\\s?(?:(\\d{1,2})\\.\\s?|(${months})\\s+)(\\d{4}|\\d{2}(?!\\d))`, 'g')
const datesOf = (text: string) =>
  [...text.matchAll(written)].flatMap((m) => {
    const date = makeDate(m[4]!.length === 2 ? 2000 + Number(m[4]) : Number(m[4]), m[2] ? Number(m[2]) : monthNames.indexOf(m[3] as (typeof monthNames)[number]) + 1, Number(m[1]))
    return isDate(date) ? [{ date, at: m.index, end: m.index + m[0].length }] : []
  })
const plain = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '')
/** Without the running number behind the colon, which hardly anybody quotes. */
const numberOf = (w: Work) => plain(w.fileNumber.slice(0, 80).replace(/\s*:\d+$/, ''))
/** "OFD Frankfurt am Main" is quoted as "OFD Frankfurt". */
const shortIssuer = (w: Work) => w.issuer.split(/\s+/).slice(0, 2).join(' ')
const ownName = (w: Work) => !/ v\. \d/.test(w.abbr)

/** Where the text quotes this letter, by its date, its name or its file number; a place ends behind the quotation. */
function* lettersIn(text: string, w: Work): Generator<{ at: number; end: number }> {
  if (w.issued && w.issuer) {
    const issuer = bounded(shortIssuer(w))
    for (const d of datesOf(text)) {
      if (d.date !== w.issued) continue
      const before = text.slice(Math.max(0, d.at - 70), d.at)
      const at = before.search(issuer)
      if (at >= 0) yield { at: d.at - before.length + at, end: d.end }
    }
  }
  const no = numberOf(w)
  for (const name of [ownName(w) && bounded(w.abbr, 'g'), no.length >= 8 && new RegExp([...no].join('[^A-Za-z0-9]{0,4}'), 'gi')])
    if (name) for (const m of text.matchAll(name)) yield { at: m.index, end: m.index + m[0].length }
}
const letterAt = (text: string, w: Work) => lettersIn(text, w).next().value ?? null
const margin = /(?:Rz|Rn|Tz|Rdnr|Rdn|Randnr|Randnummer|Randziffer|Textziffer)\.?\s*(\d+(?:\.\d+)*)/
const margins = new RegExp(margin, 'g')

function decreeKey(text: string, named: boolean): { key: string; part: string | null } | null {
  const part = (rest: string) => /^[\s,]*(?:AO[\s,]*)?(?:Abs(?:\.|atz)|Nr\.?|Nummer|Tz\.?)\s*(\d+[a-z]?(?:\.\d+)*)/.exec(rest)?.[1] ?? null
  const after = (m: RegExpExecArray) => part(text.slice(m.index + m[0].length))
  const section = /(?:Abschn(?:itte?|\.)?|(?<![\p{L}\d])A)\s*(\d{1,3}[a-z]{0,2}(?:\.\d{1,2}[a-z]?){1,2})/u.exec(text)
  if (section) return { key: `Abschn. ${section[1]}`, part: after(section) }
  if (!named) return null
  const guide = /(?<![\p{L}\d])([RH])\s?(\d{1,3}[a-z]{0,2}(?:\.\d{1,2}[a-z]?)?)/u.exec(text)
  if (guide) return { key: `${guide[1]} ${guide[2]}`, part: after(guide) }
  const about = /§\s*(\d+\s?[a-z]?)(?![a-z\d])/i.exec(text)
  return about && { key: `zu § ${about[1]!.replace(/\s/g, '').toLowerCase()}`, part: after(about) }
}

/** Finds "BMF v. 15.10.2024, Rz. 12", "Abschn. 15.2a Abs. 2 UStAE", "AEAO zu § 122 Nr. 1.7" or "§ 8 KAG NRW" in a text. Letters come first: they often name the paragraph they are about. */
export function findPlace<W extends Work>(text: string, works: readonly W[]): Place<W> | null {
  const letters = works.filter((w) => w.kind === 'letter').flatMap((w) => {
    const found = letterAt(text, w)
    return found ? [{ w, end: found.end }] : []
  })
  if (letters.length) {
    const no = margin.exec(text.slice(letters[0]!.end))?.[1] ?? margin.exec(text)?.[1]
    return { works: letters.map((l) => l.w), key: no ? `Rz. ${no}` : null, part: null }
  }
  const decrees = works.filter((w) => w.kind === 'decree').sort((a, b) => b.abbr.length - a.abbr.length)
  const named = decrees.find((w) => bounded(w.abbr).test(text))
  const at = decreeKey(text, Boolean(named))
  if (at && (named || decrees.length)) return { works: named ? [named] : decrees, ...at }
  const laws = works.filter((w) => w.kind === 'federal' || w.kind === 'state')
  const quote = findCitation(text, laws.map((l) => l.abbr))
  const law = quote && laws.find((l) => l.abbr === quote.law)
  if (law) return { works: [law], key: quote.key, part: quote.part }
  return named ? { works: [named], key: null, part: null } : null
}
/** "BMF v. 15.10.2024" in a text, for a letter the library does not have. */
export function findLetterDate(text: string): string | null {
  const [, issuer] = /(?<![\p{L}])(BMF|OFD\s+\p{Lu}[\p{L}-]+|LfSt\s+\p{Lu}[\p{L}-]+|FinMin\s+\p{Lu}[\p{L}-]+)/u.exec(text) ?? []
  const date = issuer && datesOf(text).find((d) => /(?:v\.|vom)\s*$/.test(text.slice(Math.max(0, d.at - 10), d.at)))
  return date ? `${issuer} v. ${text.slice(date.at, date.end)}` : null
}
/** What is left of a search after the quotation. */
export const withoutPlace = (text: string, works: readonly Work[]): string =>
  works.reduce((rest, w) => {
    const letter = w.kind === 'letter' ? letterAt(rest, w) : null
    return letter ? rest.slice(0, letter.at) + rest.slice(letter.end) : rest.replace(bounded(w.abbr, 'g'), ' ')
  }, text)
    .replace(/(?:Abschn(?:itte?|\.)?|(?:Rz|Rn|Tz|Rdnr|Randnr)\.?|(?<![\p{L}\d])[ARH](?=\s?\d)|zu\s+§|§§?)\s*\d[\da-z.]*(?:[\s,]*(?:Abs(?:\.|atz)|S(?:\.|atz)|Nr\.?|Buchst\.?)\s*[\da-z.]+)*/giu, ' ')

/** Paragraph numbers named right before the short name of a law: "§§ 14 bis 15a, § 17 Abs. 2". */
function namesNumber(before: string, no: string): boolean {
  const bare = before.replace(/(?:Abs(?:\.|ätze|atz)|S(?:\.|ätze|atz)|Nrn?\.?|Nummern?|Buchst(?:\.|abe)|Halbs(?:\.|atz)|Alt\.|\()\s*\d*[a-z]{0,2}(?:\s*(?:,|und|bis|\))\s*\d+[a-z]?(?=\s*(?:Abs|S\.|Satz|Nr|\)|,|und|$)))*\)?/g, ' ')
  const value = (n: string) => Number.parseInt(n, 10) * 100 + (/[a-z]$/.test(n) ? n.charCodeAt(n.length - 1) - 96 : 0)
  for (const m of bare.matchAll(/(?:§§?|\bArt(?:ikel|\.)?)((?:[\s,;]|und|oder|bis|\d+\s?[a-z]?(?![\p{L}\d]))+)/gu)) {
    // "§ 17 EStG und § 15" before "UStG": the first one belongs to another law.
    if (/^\p{Lu}\p{L}*\p{Lu}(?!\p{L})/u.test(bare.slice(m.index + m[0].length))) continue
    const tokens = m[1]!.match(/\d+\s?[a-z]?(?![\p{L}])|bis/gu)?.map((t) => t.replace(/\s/g, '')) ?? []
    for (const [n, t] of tokens.entries()) {
      if (t === no) return true
      if (t === 'bis' && tokens[n - 1] && tokens[n + 1] && value(no) >= value(tokens[n - 1]!) && value(no) <= value(tokens[n + 1]!)) return true
    }
  }
  return false
}

/** Where a note or a letter quotes the work or, with `key`, this place of it; -1 when it does not. */
export function quotedAt(text: string, w: Work, key: string | null): number {
  if (w.kind === 'letter') {
    const no = key && /\d[\d.]*$/.exec(key)?.[0]
    for (const found of lettersIn(text, w)) if (!no || [...text.slice(found.end, found.end + 90).matchAll(margins)].some((m) => m[1] === no)) return found.at
    return -1
  }
  const name = bounded(w.abbr, 'g')
  const no = key?.replace(/^\D*/, '')
  const place = key && no && (w.kind === 'decree'
    ? new RegExp(`(?:${key.startsWith('zu') ? '§§?' : /^[RH]/.test(key) ? `(?<![\\p{L}\\d])${key[0]}` : '(?:Abschn(?:itte?|\\.)?|(?<![\\p{L}\\d])A)'})\\s*${escaped(no)}(?![\\da-z]|\\.\\d)`, 'u')
    : new RegExp(`^\\s*§\\s*${escaped(no)}(?![\\da-z])`))
  let start = 0
  for (const m of text.matchAll(name)) {
    if (!place) return m.index
    const before = text.slice(Math.max(start, m.index - 140), m.index).replace(/\s+/g, ' ')
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 60)
    if (place.test(after) || (w.kind === 'decree' ? place.test(before) : namesNumber(before, no))) return m.index
    start = m.index + m[0].length
  }
  return -1
}
/** "§ 17 Abs. 2 UStG", "AEAO zu § 122 Nr. 1.7", "BMF v. 15.10.2024, Rz. 12" */
export function quoteOf(w: Pick<Work, 'abbr' | 'kind'>, key: string | null, part: string | null = null): string {
  if (!key) return w.abbr
  if (w.kind === 'letter') return `${w.abbr}, ${key}`
  return key.startsWith('zu ') ? `${w.abbr} ${key}${part ? ` Nr. ${part}` : ''}` : `${key}${part ? ` Abs. ${part}` : ''} ${w.abbr}`
}
