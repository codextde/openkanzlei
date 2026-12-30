import { type IsoDate, isDate, makeDate, monthNames } from '../../dates.ts'
import { type Cents, parseCents, sum } from '../../money.ts'

/** Taxes a notice or a tax account can be about. */
export type NoticeTax = 'est' | 'kst' | 'gewst' | 'kapest' | 'ust' | 'lsta'
export interface Row {
  text: string
  /** The columns of the row; the lines of a drawn table keep empty ones. */
  cells: string[]
  amounts: Cents[]
  dates: IsoDate[]
  /** Something in the row looks like an amount and is none for sure: a letter among the digits, lost decimals, a gap inside a number. */
  spoiled: boolean
}

const percent = String.raw`\s?(?:%|v\.\s?H\b|Prozent)`
// "1.234,56", "-12,00", "45,00-" as some town halls print a refund; a scan confuses the point and the comma of long numbers.
const money = new RegExp(String.raw`(?<![\d.,])([-−–+]\s?)?(\d{1,3}(?:[.,]\d{3})+(?=[.,]\d{2}(?!\d))|\d+(?=,))[.,](\d{2})(?![\d])(?!${percent})(-(?!\S))?`, 'g')
export const amountsIn = (text: string): Cents[] => [...text.matchAll(money)].map((m) => parseCents(`${m[2]!.replace(/[.,]/g, '')},${m[3]}`)! * (/[-−–]/.test(m[1] ?? '') || m[4] ? -1 : 1))

const monthPattern = monthNames.map((m) => (m === 'März' ? 'M(?:ä|ae)rz?|Mrz' : `${m.slice(0, 3)}(?:${m.slice(3)}|\\.)?`)).join('|')
const monthOf = (name: string) => monthNames.findIndex((m) => m.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase().replace('mae', 'mär').replace('mrz', 'mär')) + 1
const wordDay = new RegExp(`(?<!\\d)(\\d{1,2})\\.\\s?(${monthPattern})\\s?(\\d{4})(?!\\d)`, 'giu')
const numberDay = /(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?![\d.]*,\d)(?!\d)/g
export function datesIn(text: string): IsoDate[] {
  return [...text.matchAll(numberDay)].map((m) => [m.index, makeDate(Number(m[3]!.length === 2 ? `20${m[3]}` : m[3]), Number(m[2]), Number(m[1]))] as const)
    .concat([...text.matchAll(wordDay)].map((m) => [m.index, makeDate(Number(m[3]), monthOf(m[2]!), Number(m[1]))] as const))
    .sort((a, b) => a[0] - b[0]).map(([, day]) => day).filter(isDate)
}

/** The longest letters have some sixty pages. Whatever goes beyond, in length or in the width of a line, is no letter and would only keep the program busy. */
const [mostText, mostLines, widest] = [400_000, 3_000, 1_500]
export const letterText = (text: string): string => text.slice(0, 4 * mostText).split(/\r?\n/, mostLines).map((line) => line.replace(/[^\S\n]{2,}/g, '  ').slice(0, widest)).join('\n').slice(0, mostText)

/** What a scan gets wrong in numbers and only can mean one thing: an O or an l among digits, "500,-" for whole euros. */
const repaired = (line: string): string =>
  line
    .replace(/(?<![\p{L}\d])[\dOo][\dOo.,]{2,}(?![\p{L}\d])/gu, (word) => (/\d/.test(word) || /^[Oo]+,[Oo]{2}$/.test(word) ? word.replace(/[Oo]/g, '0') : word))
    .replace(/(?<=\d[.,]?)[lI](?=[.,]?\d)/g, '1')
    .replace(/(?<=\d,\d)[lI](?![\p{L}\d])/gu, '1')
    .replace(/(?<=\d),\s?[-–—]{1,2}(?=\s|$)/g, ',00')

const doubtful = [
  // A letter or a stray sign stands where a digit was: "1.2S0,00", "l.234,56", "2.3?5,00".
  /(?<![\p{L}\d])(?=[\dSBZGlIOo.,]*\d)(?=[\dSBZGlIOo.,]*[SBZGlIOo])[\dSBZGlIOo]{1,3}(?:[.,][\dSBZGlIOo]{3})*,[\dSBZGlIOo]{2}(?![\p{L}\d])/u,
  /(?<![\p{L}\d.,])(?=[\dSBZGlIOo.]*\d)(?=[\dSBZGlIOo.]*[SBZGlIOo])[\dSBZGlIOo]{1,3}(?:\.[\dSBZGlIOo]{3})+(?![\p{L}\d.,])/u,
  /[?#*~^°$&@'’`´]\d*,\d{2}(?!\d)/, /\d[?#*~^°$&@'’`´][\d.]*,\d{2}(?!\d)/,
  // Decimals that are lost, too many or without their number: "12.345,0", "12.34500", " ,50".
  /\d,\d(?!\d)/, /(?<![\d.])\d{1,3}(?:\.\d{3})*, \d{2}\s*(?:€|EUR|Euro|$)/, /(?<![\d.])\d{1,3}\.\d{5}(?!\d)/, /\d,\d{3}(?!\d)/, /(?:^|\s),\d{2}(?!\d)/,
  // A gap or a comma among the thousands: "12 345,00", "1,675.445,00".
  /(?<![\d.,/])\d{1,3} \d{3}(?:\.\d{3})*,\d{2}(?!\d)/, /\d,\d{3}\.\d{3}/,
]
const share = new RegExp(String.raw`(?<!\d)\d{1,9}(?:[.,]\d{1,9})?${percent}`, 'g')
function isSpoiled(text: string): boolean {
  const plain = text.replace(share, ' ')
  if (doubtful.some((r) => r.test(plain))) return true
  // "211.05" with a point can only be an amount when there is no such day.
  return [...plain.replace(numberDay, ' ').matchAll(/(?<![\d.,/])(\d+)\.(\d{2})(?![\d.,])/g)].some(([, a, b]) => Number(a) > 31 || Number(b) > 12 || Number(b) < 1 || Number(a) < 1)
}

/** The lines of a notice, cleaned of rules, filling dots and spaced letters ("B e s c h e i d"). */
export function rowsOf(text: string): Row[] {
  return letterText(text).split('\n').flatMap((line) => {
    const drawn = /[│|]/.test(line)
    const parts = repaired(line)
      .replace(/[┌┐└┘├┤┬┴┼─═]+/g, '')
      .replace(/(?:\s*\.){3,}\s*/g, '  ')
      .replace(/_+|\.{2,}/g, ' ')
      .replace(/(?<!\S)(?:[\p{L}\d] ){3,}[\p{L}\d](?!\S)/gu, (m) => m.replaceAll(' ', ''))
      .split(drawn ? /[│|]/ : /\s{2,}/)
    const cells = parts.map((c) => c.replace(/\s+/g, ' ').trim())
    if (!cells.some(Boolean)) return []
    // The frame of a table is no column.
    if (drawn && !cells[0]) cells.shift()
    if (drawn && !cells.at(-1)) cells.pop()
    const all = (drawn ? cells : cells.filter(Boolean)).join('  ').trim()
    return [{ text: all.replace(/\s+/g, ' '), cells: drawn ? cells : cells.filter(Boolean), amounts: amountsIn(all), dates: datesIn(all), spoiled: parts.some(isSpoiled) }]
  })
}

export type Part = 'main' | 'soli' | 'church' | 'interest' | 'total'
const parts: [Part, RegExp][] = [['interest', /zins/i], ['total', /insgesamt|gesamt|summe/i], ['soli', /solidarit|^zuschlag|\bsolz/i], ['church', /kirch|evang|kath|\bkist/i], ['main', /(einkommen|körperschaft|umsatz|gewerbe|lohn)|\b(?:est|kst|gewst)\b/i]]
const partOf = (name: string): Part | null => parts.find(([, r]) => r.test(name))?.[0] ?? null

/** `exact`: each amount stands under its own name. `order`: the names are the right ones, but stand in several rows. Null: a column may be missing, so the names could have moved. */
interface Columns {
  names: Part[]
  fit: 'exact' | 'order' | null
}
/** The names above a row of amounts. `known`: an amount of the same notice that the total cannot be below. */
function namesAbove(rows: Row[], index: number, { amounts, cells }: Row, known = 0): Columns | null {
  const count = amounts.length
  const above: Row[] = []
  for (let i = index - 1; i >= 0 && above.length < 8; i--) {
    const row = rows[i]!
    if (!above.length && row.amounts.length === count) continue
    if (row.amounts.length || /^(Art der|Festsetzung$|Abrechnung|Sehr geehrte|Bescheid)/i.test(row.text)) break
    above.unshift(row)
  }
  // Of the names one more than of the amounts: the total at the end is missing, for the last amount is too small to be one.
  const withoutTotal = Math.abs(amounts.at(-1)!) < Math.max(Math.abs(known), Math.abs(sum(amounts.slice(0, -1))))
  const namesOf = (list: Row[], width: number) => Array.from({ length: width }, (_, n) => partOf(list.map((r) => r.cells[n]).join(' ')))
  // A drawn table keeps its empty cells, so every amount stands below its name.
  const drawn = cells.includes('') ? above.filter((r) => r.cells.length === cells.length) : []
  if (drawn.length) {
    const names = namesOf(drawn, cells.length).filter((_, n) => amountsIn(cells[n]!).length)
    if (names.length === count && names.every((n) => n !== null)) return { names, fit: 'exact' }
  }
  const full = above.filter((r) => r.cells.length === count || r.cells.length === count + 1)
  if (full.length && count > 1) {
    const width = Math.max(...full.map((r) => r.cells.length))
    const names = namesOf(full.filter((r) => r.cells.length === width), width)
    // The first column names the row, or the sum at the end was not recognised.
    const kept = width === count ? names : names[0] === null ? names.slice(1) : names.slice(0, count)
    if (kept.every((n) => n !== null)) return { names: kept, fit: width === count || names[0] === null || (names.at(-1) === 'total' && withoutTotal) ? 'exact' : null }
  }
  // "Einkommensteuer, Solidaritätszuschlag und Kirchensteuer" is the title, not a column.
  const seen = [...new Set(above.flatMap((r) => r.cells).flatMap((c) => (/,|\bund\b/.test(c) ? [] : (partOf(c) ?? []))))]
  return seen.length >= count ? { names: seen.slice(0, count), fit: seen.length === count || (seen.length === count + 1 && seen.at(-1) === 'total' && withoutTotal) ? 'order' : null } : null
}
/** What the columns above a row of amounts hold. Null: the words do not say it. */
export const columnsAbove = (rows: Row[], index: number, count: number): Part[] | null => namesAbove(rows, index, { text: '', cells: [], amounts: Array(count).fill(0), dates: [], spoiled: false })?.names ?? null

export type Split = Partial<Record<Part, Cents>>
const isTotal = (amounts: Cents[]) => amounts.length > 2 && amounts.at(-1) === sum(amounts.slice(0, -1))
const usual = ['main', 'soli', 'church'] as const
function assign(names: readonly Part[], amounts: Cents[]): Split {
  const result: Split = {}
  names.forEach((name, n) => (result[name] = (result[name] ?? 0) + amounts[n]!))
  return result
}
/** The amounts of one row by tax. Two columns of church tax are added up. `below`: the row right under the names of the columns. */
export function split(rows: Row[], index: number, below = index): Split {
  const { amounts } = rows[index]!
  const summed = isTotal(amounts)
  const result = assign(namesAbove(rows, below, rows[index]!)?.names ?? usual.slice(0, summed ? amounts.length - 1 : amounts.length), amounts)
  if (summed && result.total === undefined) result.total = amounts.at(-1)
  return result
}

/** Whether the rest of a row may have slipped into the next one: that has amounts and no words or days of its own. */
export const slipped = (rows: Row[], index: number): boolean => Boolean(rows[index + 1]?.amounts.length) && !/\p{L}{2}|\d{1,2}\.\s?\d{1,2}\./u.test(rows[index + 1]!.text.replace(/EUR|Euro/g, ''))

/** The same where nobody looks at the paper any more: null unless the names stand above, or the amounts leave only the usual order. */
export function surely(rows: Row[], index: number, tax: NoticeTax | null, { below = index, known = 0 } = {}): Split | null {
  const row = rows[index]!
  if (row.spoiled || !row.amounts.length || slipped(rows, index)) return null
  const { amounts } = row
  const above = namesAbove(rows, below, row, known)
  if (above?.fit === 'exact') return assign(above.names, amounts)
  const own = isTotal(amounts) ? amounts.slice(0, -1) : amounts
  // A single amount below several taxes could be their sum.
  const alone = own.length === 1 && !above && !rows.slice(0, index).some((r) => /solidarit|kirchenst|zinsen/i.test(r.text))
  const expected = tax === 'est' ? 3 : tax === 'kst' ? 2 : 1
  if (!above?.fit && !alone && (own.length !== expected || (above && (own.length === 1 || above.names.length !== own.length || above.names.includes('total'))))) return null
  const result = above?.fit ? assign(above.names, amounts) : { ...assign(above?.names ?? usual.slice(0, own.length), own), ...(own !== amounts && { total: amounts.at(-1)! }) }
  // Without a name right above each column it has to fit as well: 5.5 % for the surcharge, at most 9 % for the church.
  const [main, soli, church] = usual.map((n) => Math.abs(result[n] ?? 0)) as [number, number, number]
  return result.main === undefined || soli > main * 0.055 + 100 || church > main * 0.09 + 100 ? null : result
}

const taxes: [NoticeTax, RegExp][] = [
  ['kapest', /Kapitalertrags?steuer|\bKapESt\b/i], ['ust', /Umsatzsteuer|\bUSt\b/i], ['lsta', /Lohnsteuer|\bLSt\b|\bLStA\b/i], ['gewst', /Gewerbesteuer|\bGewSt\b/i], ['kst', /Körperschafts?t?steuer|Körpersch\S*st|\bKSt\b/i],
  ['est', /Einkommens?t?steuer|Einkommenst\b|\bESt\b/i],
]
export const taxIn = (text: string): NoticeTax | null => taxes.find(([, r]) => r.test(text))?.[0] ?? null

const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4 }
const fullYear = (text: string) => (text.length === 2 ? `20${text}` : text)
/** The period a row names: "2027-01", "2027-Q1", "2027-S" or "2027". */
export function periodIn(text: string): string | null {
  const plain = text.replace(numberDay, ' ').replace(wordDay, ' ')
  const special = plain.match(/Sondervorauszahlung\D{0,20}(\d{4})/i)
  if (special) return `${special[1]}-S`
  const quarter = plain.match(/(?:(\d)\.?|\b(I{1,3}|IV)\.?|Q\s?(\d))\s?\/?\s?(?:Kalendervierteljahr|Vierteljahr|Vj\.?|Quartal|Qu?\.?)?\s?\/?\s?(\d{4})(?!\d)/i)
  const n = quarter && (Number(quarter[1] ?? quarter[3]) || roman[quarter[2] ?? ''])
  if (quarter && n && n <= 4 && /V|Q|\bI/i.test(quarter[0])) return `${quarter[4]}-Q${n}`
  const named = plain.match(new RegExp(`(?<![\\p{L}])(${monthPattern})\\s?\\/?\\s?(\\d{4}|\\d{2})(?!\\d)`, 'iu'))
  if (named) return `${fullYear(named[2]!)}-${String(monthOf(named[1]!)).padStart(2, '0')}`
  const numbered = plain.match(/(?<![\d.,/])(0?[1-9]|1[0-2])\s?[./]\s?(20\d\d)(?![\d,])/)
  if (numbered) return `${numbered[2]}-${numbered[1]!.padStart(2, '0')}`
  return plain.match(/(?<![\d.,/])(20\d\d)(?![\d.,/])/)?.[1] ?? null
}
/** Rows whose day says something else than when the paper was written. */
const otherDay = /fällig|\bbis\b|\bzum\b|\bzahl|vorauszahl|änder|abrechnung|\bstand\b|nach dem|geb(?:oren|\.|urt)|eingang|antrag|einspruch|zeitraum|prüfung|widerruf|\bab\b/i
/** The day the paper was written: beside the word, in the head of the letter, or in its title. Not the day of the notice it changes, nor that of the settlement. Null: ask. */
export function dayOf(rows: Row[]): IsoDate | null {
  const titles = rows.slice(0, 40).filter((r) => r.text.length < 120)
  const notice = titles.some((r) => /bescheid/i.test(r.text)) && !titles.some((r) => /kontoauszug|kontoabfrage|steuerkonto|abfragedatum|mahnung/i.test(r.text))
  // "Stand" in a notice is the day up to which payments were looked at.
  const label = notice ? /(?:^|\s)Datum:?(?:\s*\d|$)/i : /(?:^|\s)(?:Abfragedatum|Datum|Stand(?: vom)?):?(?:\s*\d|$)/i
  for (const [i, row] of rows.slice(0, 40).entries()) {
    const at = row.text.search(label)
    if (at < 0 || /abrechnung|nach dem/i.test(row.text)) continue
    const beside = datesIn(row.text.slice(at))[0] ?? row.dates[0]
    const near = beside ?? rows.slice(i + 1, i + 3).find((r) => r.dates.length && !otherDay.test(r.text))?.dates[0]
    if (near) return near
  }
  const free = (r: Row) => r.dates.length === 1 && !r.amounts.length && r.text.length < 120 && !otherDay.test(r.text)
  const top = rows.slice(0, 8).find(free)
  if (top) return top.dates[0]!
  const title = rows.find((r) => /bescheid.*\bvom \d/i.test(r.text) && r.dates.length && !/änder|einspruch|gegen|abrechnung/i.test(r.text))
  return title?.dates.at(-1) ?? (notice ? null : (rows.slice(8, 25).find(free)?.dates[0] ?? null))
}
