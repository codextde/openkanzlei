import { isDate, type IsoDate, makeDate } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { type NoticeTax, type Row, slipped, type Split, surely } from './rows.ts'

/** One line of the tax account as a notice, a reminder or a statement names it. Null: the paper does not say it. */
export interface AccountLine {
  tax: NoticeTax
  kind: 'assessment' | 'interest' | 'fee'
  /** "2027-03", "2027-Q1", "2027-S" or "2027". */
  period: string
  due: IsoDate | null
  /** With surcharge and church tax. */
  amount: Cents | null
  soli?: Cents
  church?: Cents
  paid: Cents
  paidOn: IsoDate | null
  /** Trade tax: the town that wrote. */
  town?: string
}

const months: Record<'est' | 'kst' | 'gewst', number[]> = { est: [3, 6, 9, 12], kst: [3, 6, 9, 12], gewst: [2, 5, 8, 11] }
const yearIn = (text: string) => text.match(/(?<![\d.,])(20\d\d)(?![\d.,])/)?.[1]

/** The days in a row; "10.03., 10.06. und 10.09.2027" names the year once. */
function daysOf(row: Row, year: string | undefined): IsoDate[] {
  const found = [...row.text.matchAll(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})(?:\.\s?(\d{4}|\d{2}(?!\d))?)?(?![\d,])/g)]
  // "10. März 2027"
  if (!found.length) return row.dates
  const last = found.findLast((m) => m[3])?.[3] ?? year
  return found.flatMap((m) => {
    const y = m[3] ?? last
    const day = y ? makeDate(Number(y.length === 2 ? `20${y}` : y), Number(m[2]), Number(m[1])) : ''
    return isDate(day) ? [day] : []
  })
}
const before = /\b(bisher|alte)/i
const now = /\bneu/i
/** "before, now, change" stand in one row, or "now, before, change": the amount that holds now. Null: neither the words above nor the change say which it is. */
export function newest(rows: Row[], index: number): Cents | null {
  const { amounts } = rows[index]!
  const change = amounts.at(-1)!
  const pair = amounts.length > 2 && Math.abs(change) === Math.abs(amounts.at(-2)! - amounts.at(-3)!) ? amounts.slice(-3, -1) : amounts
  const [first, second] = pair as [Cents, Cents?]
  const above = rows.slice(Math.max(0, index - 12), index)
  // Names above the heading of the prepayments belong to another table.
  const names = above.slice(Math.max(0, above.findLastIndex((r) => /Vorauszahl/i.test(r.text) && !r.amounts.length))).filter((r) => !r.amounts.length)
  const head = names.findLast((r) => now.test(r.text) && before.test(r.text))?.text
  // One of the two is missing, or the change is and the amount could be any of the three.
  if (head && (second === undefined || (amounts.length === 2 && first !== second && names.some((r) => /unterschied|änderung|differenz|erhöhung|minderung/i.test(r.text))))) return null
  if (pair.length > 2) return pair.every((a) => a === first) ? first : null
  if (second === undefined || first === second) return first
  if (head) return head.search(before) < head.search(now) ? second : first
  return pair !== amounts && change < 0 ? Math.min(first, second) : null
}
export const quarterOf = (day: IsoDate): string => `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`

/** Rows inside the section that are no prepayments: totals, what they are worked out from, and what was fixed before. */
const beside = /^(?:zwischen|gesamt)?summe|^(?:ins)?gesamt|^jahres|messbetrag|hebesatz|^berechnung|^bisher|^zugang|^abgang|^änderung|%/i
const settled = /geleistet|bereits|abzüglich|angerechnet|anzurechnen|verrechnet|getilgt/i

/** The quarterly prepayments a notice fixes. `unclear`: rows with an amount nobody can place, by day, by column or by quarter. */
export function readPrepayments(rows: Row[], tax: 'est' | 'kst' | 'gewst'): { lines: AccountLine[]; unclear: string[] } {
  const lines = new Map<string, AccountLine>()
  const unclear = new Set<string>()
  /** False: another day than the 10th or 15th (or the working day after it) belongs to another claim, and a quarter has one amount. */
  const add = (due: IsoDate, { main = 0, soli, church }: Split): boolean => {
    const [month, day, key] = [Number(due.slice(5, 7)), Number(due.slice(8)), quarterOf(due)]
    const amount = main + (soli ?? 0) + (church ?? 0)
    if (!months[tax].includes(month) || day < 10 || day > 19) return false
    const known = lines.get(key)
    if (known) return known.amount === amount
    lines.set(key, { tax, kind: 'assessment', period: key, due, amount, ...(soli !== undefined && { soli }), ...(church !== undefined && { church }), paid: 0, paidOn: null })
    return true
  }
  const partsOf = (index: number): Split | null => {
    const { amounts, spoiled } = rows[index]!
    if (spoiled || slipped(rows, index)) return null
    if (tax === 'gewst') {
      const main = newest(rows, index)
      return main === null ? null : { main }
    }
    const read = amounts.length === 1 ? { main: amounts[0]! } : surely(rows, index, tax)
    if (!read || (read.total !== undefined && read.main !== undefined && read.total !== (read.main + (read.soli ?? 0) + (read.church ?? 0)))) return null
    return read.main === undefined ? null : read
  }
  /** One amount for each day; a last one may be their sum. */
  const each = (days: IsoDate[], { amounts, spoiled }: Row): boolean => {
    const own = amounts.length === days.length + 1 && amounts.at(-1) === sum(amounts.slice(0, -1)) ? amounts.slice(0, -1) : amounts
    return !spoiled && own.length === days.length && days.map((d, n) => add(d, { main: own[n]! })).every(Boolean)
  }
  let inside = false
  let year: string | undefined
  /** A row of days waiting for its row of amounts. */
  let waiting: { days: IsoDate[]; text: string } | null = null
  rows.forEach((row, i) => {
    const { text, amounts } = row
    const named = /Vorauszahl/i.test(text)
    if (named && !amounts.length) inside = true
    else if (/^(Rechtsbehelf|Abrechnung|Berechnung|Zinsabrechnung|Erläuterung|Veranlagung|Nachzahlung)/i.test(text)) inside = false
    if (!inside && !(named && row.dates.length)) return
    year = yearIn(text) ?? (named ? undefined : year)
    const days = daysOf(row, year)
    if (settled.test(text)) return
    if (!amounts.length) {
      // Whole euros and spoiled numbers are no amounts for sure, but somebody has to see them.
      const whole = /(?<![\d.,/])\d{1,3}(?:\.?\d{3})*\s?(?:€|EUR\b|Euro\b)/.test(text) || (/(?:^|\s)\d{1,2}\.\s?\d{1,2}\.\S*\s+(?:je(?:weils)?\s+)?\d{1,3}(?:\.?\d{3})*$/.test(text) && days.length > 0)
      if (row.spoiled || whole) unclear.add(text)
      waiting = days.length > 1 && !whole ? { days, text } : null
      return
    }
    const held = waiting
    waiting = null
    if (days.length === 1) {
      const parts = partsOf(i)
      if (!parts || !add(days[0]!, parts)) unclear.add(text)
    } else if (days.length) {
      const parts = /\bje(?:weils|der|de|dem|den)?\b|viertelj/i.test(text) ? partsOf(i) : null
      if (parts ? !days.map((d) => add(d, parts)).every(Boolean) : !each(days, row)) unclear.add(text)
    } else if (held) {
      if (!each(held.days, row)) unclear.add(text)
    } else if (!beside.test(text)) unclear.add(text)
  })
  return { lines: [...lines.values()].sort((a, b) => a.due!.localeCompare(b.due!)), unclear: [...unclear] }
}
