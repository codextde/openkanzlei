import type { Row } from './rows.ts'

const above = /^(?:samt|verbands)gemeinde|^amt/i
const title = '(?:Landeshauptstadt|Kreisfreie Stadt|(?:Große )?Kreisstadt|Hansestadt|Universitätsstadt|Klingenstadt|Stadt|Ortsgemeinde|Samtgemeinde|Verbandsgemeinde|Einheitsgemeinde|Gemeinde|Markt|Flecken|Amt)'
const particle = '(?:am|an|im|in|bei|ob|vor|auf|a\\.|b\\.|d\\.|i\\.|v\\.|der|dem|den|die|das|und)'
const letterhead = new RegExp(`(?:^|\\s)(${title}(?:verwaltung|kasse|kämmerei)?)\\s+(?:der\\s+(?:Stadt|Gemeinde)\\s+)?(\\p{Lu}[\\p{L}.-]*(?:\\s(?:${particle}\\s)*(?:\\p{Lu}[\\p{L}.-]*|\\([\\p{L} .-]+\\)))*)`, 'u')
/** Words behind the name, or instead of one. */
const office = /(?:^|\s)(?:\S*(?:[Aa]mt|[Kk]asse|[Vv]erwaltung|[Kk]ämmerei|[Bb]ereich|[Aa]bteilung|[Dd]ienst|[Bb]üro|[Zz]entrum|[Ss]teuern?|[Ss]atz|[Bb]etrag|[Bb]escheid|[Nn]ummer|[Ss]traße|[Pp]latz)|Finanzen|Postfach|Telefon|Datum|Herrn?|Frau|Firma|Der|Die|\S*[Bb]ürgermeister\S*|Magistrat|Rathaus|Fach|Team)(?=\s|$).*$/u
/** "STADT NEUSTADT AN DER WEIDE" */
const readable = (cell: string) => (cell === cell.toUpperCase() ? cell.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase()).replace(/ (?:An|Am|Im|In|Bei|Der|Dem|Den|Ob|Vor)(?= )/g, (w) => w.toLowerCase()) : cell)

/** The town that sent the notice, from the head of its letter. The place it collects for goes before the association of towns that writes. */
export function townIn(rows: Row[]): string | null {
  const found = rows.slice(0, 15).flatMap((r) => r.cells).flatMap((cell) => {
    const m = readable(cell).split(/[,;·•|–]| - /)[0]!.match(letterhead)
    const name = m?.[2]!.replace(office, '').trim()
    return m && name && name.length > 2 ? [{ name, above: above.test(m[1]!) }] : []
  })
  return (found.find((f) => !f.above) ?? found[0])?.name ?? null
}

export interface Word {
  text: string
  /** Cut short: "Westf." or "a." */
  cut: boolean
}
/** The name of a town for comparing, whatever is written between its words. */
export const wordsOf = (name: string): Word[] => [...name.toLowerCase().replace(/ß/g, 'ss').matchAll(/([\p{L}\d]+)(\.?)/gu)].map((m) => ({ text: m[1]!, cut: m[2] === '.' }))
/** "Westf." stands for "Westfalen", "OPf." for "Oberpfalz": the first letter, then others in their order. */
const stands = (short: string, long: string): boolean => {
  if (short[0] !== long[0]) return false
  let at = 0
  for (const c of long) if (c === short[at]) at++
  return at === short.length
}
const alike = (a: Word, b: Word) => a.text === b.text || (a.cut && stands(a.text, b.text)) || (b.cut && stands(b.text, a.text))

export const sameName = (a: Word[], b: Word[]): boolean => a.length > 0 && a.length === b.length && a.every((w, i) => w.text === b[i]!.text)
/** Whether `long` can be the whole name of a town called `short`: "Halle" is Halle (Saale) and Halle (Westf.), "Halle (Westfalen)" only the second one. */
export const extendsName = (short: Word[], long: Word[]): boolean => short.length > 0 && short.length <= long.length && short.every((w, i) => alike(w, long[i]!))
