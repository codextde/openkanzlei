export interface Citation {
  /** As written in the list of known laws. */
  law: string
  /** "§ 15a" or "Art 3" */
  key: string
  /** Absatz: "2", "3a" */
  part: string | null
}
const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 }
export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
/** A name as a word of its own: "AO" is not in "AEAO". */
export const bounded = (name: string, flags = ''): RegExp => new RegExp(`(?<![\\p{L}\\d])${escaped(name)}(?![\\p{L}\\d])`, `iu${flags}`)

/** Finds "§ 17 Abs. 2 UStG", "§17 II UStG" or "UStG § 17 (2)" anywhere in a text; `laws` are the abbreviations one may mean. */
export function findCitation(text: string, laws: readonly string[]): Citation | null {
  const at = /(§§?|\bArt(?:ikel|\.)?)\s*(\d+\s?[a-z]?)(?![a-z\d])/i.exec(text)
  if (!at) return null
  const law = [...laws].sort((a, b) => b.length - a.length).find((l) => bounded(l).test(text))
  if (!law) return null
  const rest = text.slice(at.index + at[0].length).replace(new RegExp(`(?<![\\p{L}\\d])${escaped(law)}(?![\\p{L}\\d])[\\s\\S]*`, 'iu'), '')
  const part = /^\s*(?:Abs(?:\.|atz)?\s*|\()(\d+[a-z]?)/i.exec(rest)?.[1] ?? roman[/^\s*([IVX]+)(?![\p{L}\d])/u.exec(rest)?.[1] ?? '']?.toString() ?? null
  return { law, key: `${at[1]!.startsWith('§') ? '§' : 'Art'} ${at[2]!.replace(/\s/g, '').toLowerCase()}`, part }
}

/** What is left to search for once the quotation has led somewhere: "Vorsteuer § 15 Abs. 1 Satz 1 Nr. 1 UStG" is a search for "Vorsteuer". */
export const withoutCitation = (text: string, law: string): string =>
  text
    .replace(/(?:§§?|\bArt(?:ikel|\.)?)\s*\d+\s?[a-z]?(?![a-z\d])(?:\s*(?:(?:Abs(?:\.|atz)?|S(?:\.|atz)|Nr\.?|Nummer|Buchst(?:\.|abe)?)\s*[\da-z]+|\(\d+[a-z]?\)|[IVX]+(?![\p{L}\d])))*/giu, ' ')
    .replace(bounded(law, 'g'), ' ')

/** File number of a German court: "V R 12/23", "1 BvR 2742/09", "B 12 KR 3/20 R". */
export const findFileNumber = (text: string): string | null => /(?<![\p{L}\d])(?:[IVX]+\s|B?\s?\d+[a-z]?\s)?(?:[A-Z][A-Za-z]{0,5}\s?(?:\([A-Za-z]+\)\s?)?){1,3}\s?\d{1,5}\/\d{2}(?:\s?\([A-Z]+\)|\s[RSB](?![\p{L}\d]))?/u.exec(text)?.[0].trim() ?? null
export const sameFileNumber = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9/]/g, '')
/** Where a text names this file number, however its parts are spaced: "V R 7/24", "VR 7/24"; -1 when it does not. */
export function numberAt(text: string, fileNumber: string): number {
  const parts = fileNumber.slice(0, 60).split(/\s+/).filter(Boolean)
  const m = parts.length && text.includes(parts.at(-1)!) ? new RegExp(`(?<![\\p{L}\\d])${parts.map(escaped).join('\\s?')}(?!\\d)`, 'u').exec(text) : null
  return m?.index ?? -1
}
