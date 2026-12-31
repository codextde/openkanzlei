import { isDate, makeDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'

/** A piece of text on a page, in points from the top left corner. `sure` is 1 for text of a PDF. */
export interface Piece {
  text: string
  x: number
  y: number
  w: number
  h: number
  sure: number
}
export interface PaperRow {
  page: number
  y: number
  h: number
  text: string
  cells: { items: Piece[] }[]
}
/** A word with its place in the row. */
export interface Token {
  text: string
  x: number
  right: number
  /** The cell it stands in; a cell of its own is a column of the table. */
  cell: number
  sure: number
}
/** A day as printed, often without its year. */
export interface Day {
  y: number | null
  m: number
  d: number
  x: number
  /** Position of its last token. */
  at: number
  sure: number
  /** It fills its cell. */
  alone: boolean
}
export interface Amount {
  cents: Cents
  /** 0 when nothing is printed. */
  sign: -1 | 0 | 1
  x: number
  /** Right edge of the figures: what stands in one column ends at one place. */
  right: number
  from: number
  to: number
  sure: number
  currency: string | null
  /** The sign is an S or H: on such a paper every amount has one. */
  letter: boolean
  /** Figures stand before it that may belong to it. */
  cut: boolean
}

const names = ['jan', 'feb', 'm(?:ä|ae|a)r', 'apr', 'ma[iy]', 'jun', 'jul', 'aug', 'sep', 'o[kc]t', 'nov', 'de[zc]']
const wordy = new RegExp(`\\d{1,2}\\.?\\s?(?:${names.join('|')})[a-zä]*\\.?(?:\\s?\\d{4}|\\s?\\d{2}(?!\\S))?|\\S+`, 'gi')

/** The words of a row from left to right. The place of a word inside a longer piece is worked out from its letters. */
export function tokensOf(row: PaperRow): Token[] {
  return row.cells.flatMap((cell, n) => {
    let text = ''
    const at: { x: number; right: number; sure: number }[] = []
    let end = Number.NEGATIVE_INFINITY
    for (const item of cell.items) {
      if (text && item.x - end > 0.12 * item.h) {
        text += ' '
        at.push({ x: end, right: item.x, sure: 1 })
      }
      const wide = item.w / item.text.length
      for (let i = 0; i < item.text.length; i++) at.push({ x: item.x + i * wide, right: item.x + (i + 1) * wide, sure: item.sure })
      text += item.text
      end = item.x + item.w
    }
    const words = [...text.matchAll(wordy)].flatMap((m): Token[] => {
      const token = (part: string, from: number): Token => ({ text: part, x: at[from]!.x, right: at[from + part.length - 1]!.right, cell: n, sure: Math.min(...at.slice(from, from + part.length).map((a) => a.sure)) })
      // "02.01./03.01." is two days.
      const two = /^(\d{1,2}\.\d{1,2}\.(?:\d{4}|\d\d)?)[/|]+(\d{1,2}\.\d{1,2}\.(?:\d{4}|\d\d)?)$/.exec(m[0])
      return two ? [token(two[1]!, m.index), token(two[2]!, m.index + m[0].length - two[2]!.length)] : [token(m[0], m.index)]
    })
    return words
  })
}

const real = (y: number | null, m: number, d: number) => isDate(makeDate(y ?? 2024, m, d))
const full = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text))

export function dayIn(raw: string): Pick<Day, 'y' | 'm' | 'd'> | null {
  const text = raw.replace(/^\(|[,;:)]+$/g, '')
  const numbers = /^(\d{1,2})\.(\d{1,2})\.?(\d{4}|\d\d)?$/.exec(text) ?? /^(\d\d)\/(\d\d)\/(\d{4}|\d\d)$/.exec(text) ?? /^(\d\d)-(\d\d)-(\d{4})$/.exec(text)
  if (numbers) {
    const [, d, m, y] = numbers
    // "12.50" is an amount in English, "02.01" a day.
    if (!y && !/^\d{1,2}\.\d{1,2}\.$|^\d\d\.\d\d$/.test(text)) return null
    const day = { y: y ? full(y) : null, m: Number(m), d: Number(d) }
    return real(day.y, day.m, day.d) ? day : null
  }
  const iso = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(text)
  if (iso) return real(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) } : null
  const spelled = /^(\d{1,2})\.?\s?([a-zä]{3,9})\.?\s?(\d{4}|\d\d)?$/i.exec(text)
  const month = spelled ? names.findIndex((n) => new RegExp(`^${n}`, 'i').test(spelled[2]!)) + 1 : 0
  return spelled && month && real(null, month, Number(spelled[1])) ? { y: spelled[3] ? full(spelled[3]) : null, m: month, d: Number(spelled[1]) } : null
}

export const daysOf = (tokens: Token[]): Day[] =>
  tokens.flatMap((t, at) => {
    const day = dayIn(t.text)
    return day ? [{ ...day, x: t.x, at, sure: t.sure, alone: tokens.every((o, i) => i === at || o.cell !== t.cell || dayIn(o.text) !== null) }] : []
  })

const figures = { ',': String.raw`(\d{1,3}(?:[.'’]\d{3})+|\d+),(\d{2})`, '.': String.raw`(\d{1,3}(?:[,'’]\d{3})+|\d+)\.(\d{2})` }
export type Decimal = keyof typeof figures
const around = (inner: string) => new RegExp(String.raw`^([+\-−–])?(?:€|EUR)?([+\-−–])?${inner}(?:€|EUR)?([+\-−–SHsh])?(?:EUR|€)?$`)
const patterns = { ',': around(figures[',']), '.': around(figures['.']) }
/** Dots and commas are the first thing a scan gets wrong. */
const scanned = around(String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+)[.,](\d{2})`)
const signs: Record<string, -1 | 1> = { '-': -1, '−': -1, '–': -1, s: -1, soll: -1, '+': 1, h: 1, haben: 1 }
const signOf = (text: string | undefined): -1 | 0 | 1 => signs[(text ?? '').toLowerCase()] ?? 0
const codes = new Set(Intl.supportedValuesOf('currency'))
/** The currency a word names. */
export const currencyOf = (word: string | undefined): string | null => (word === undefined ? null : /^(€|euro)$/i.test(word) ? 'EUR' : /^US-?Dollar$/i.test(word) ? 'USD' : codes.has(word) ? word : null)
/** Thousands before a blank, in a scan also before a dot that got one. */
const thousands = /^([+\-−–])?(\d{1,3})[.,'’]?$/

/** How the paper writes amounts: whichever way is used more. What can be a day such as 02.01 does not count. */
export function decimalOf(rows: PaperRow[]): Decimal {
  const count = (d: Decimal) => rows.reduce((n, r) => n + [...r.text.matchAll(new RegExp(String.raw`(?<![\d.,])${figures[d]}(?![\d.,])`, 'g'))].filter((m) => !dayIn(m[0])).length, 0)
  return count('.') > 2 * count(',') ? '.' : ','
}

export function amountsOf(tokens: Token[], decimal: Decimal): Amount[] {
  return tokens.flatMap((t, i): Amount[] => {
    const found = patterns[decimal].exec(t.text) ?? (t.sure < 1 && !dayIn(t.text) ? scanned.exec(t.text) : null)
    if (!found) return []
    const [whole, before, inner, last, cents, behind] = found
    const wide = (t.right - t.x) / whole.length
    const tail = whole.length - whole.lastIndexOf(cents!) - 2
    let sign = signOf(before) || signOf(inner) || signOf(behind)
    let letter = /^[sh]$/i.test(behind ?? '')
    let [from, to] = [i, i]
    let euros = last!.replace(/\D/g, '')
    let sure = t.sure
    let cut = /^0\d/.test(euros)
    // "1 190,00" is one number: the blank between thousands is as wide as a figure at most.
    for (let group = whole.startsWith(last!) && /^\d{3}(\D|$)/.test(last!); group; ) {
      const o = tokens[from - 1]
      const front = thousands.exec(o?.text ?? '')
      const gap = o ? (tokens[from]!.x - o.right) / wide : Number.POSITIVE_INFINITY
      if (!o || !front || gap > 1.3) {
        cut ||= front !== null && o?.cell === t.cell
        break
      }
      euros = front[2]! + euros
      sign ||= signOf(front[1])
      sure = Math.min(sure, o.sure)
      cut = /^0\d/.test(euros)
      from--
      group = !front[1] && front[2]!.length === 3
    }
    if (euros.length > 15) return []
    let currency = /€|EUR/.test(whole) ? 'EUR' : null
    const near = (o: Token | undefined, gap: number) => o !== undefined && gap < 40
    const next = () => (near(tokens[to + 1], (tokens[to + 1]?.x ?? 0) - tokens[to]!.right) ? tokens[to + 1]!.text : undefined)
    if (/^(%|Prozent)/i.test(next() ?? '')) return []
    const code = currencyOf(next())
    if (code) (currency = code), to++
    // The letters may have a column of their own, a little apart.
    const apart = to + 2 === tokens.length && /^[SH]$/.test(tokens[to + 1]!.text) && tokens[to + 1]!.x - tokens[to]!.right < 120 ? tokens[to + 1]!.text : undefined
    const mark = signOf(next() ?? apart) || (t.sure < 1 && /^[5$§]$/.test(next() ?? '') ? -1 : 0)
    if (mark) (letter ||= !/^[+\-−–]$/.test(next() ?? '')), (sign ||= mark), to++
    if (!currency && currencyOf(next()) === 'EUR') (currency = 'EUR'), to++
    const previous = () => (near(tokens[from - 1], tokens[from]!.x - (tokens[from - 1]?.right ?? 0)) ? tokens[from - 1]!.text : undefined)
    const ahead = currencyOf(previous())
    if (ahead) (currency ??= ahead), from--
    if (/^[+\-−–]$/.test(previous() ?? '')) (sign ||= signOf(previous())), from--
    return [{ cents: Number(euros) * 100 + Number(cents), sign, x: tokens[from]!.x, right: t.right - tail * wide, from, to, sure, currency, letter, cut }]
  })
}
