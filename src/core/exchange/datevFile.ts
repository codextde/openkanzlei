import spec from '../../data/formats/datev.json' with { type: 'json' }
import { isDate, makeDate } from '../dates.ts'
import { FormatError, fromBytes, readRecord, toWindows1252 } from './text.ts'

/** Reading and writing files in the DATEV format (header version 700). DATEV is a trademark of DATEV eG; OpenKanzlei has no connection with it. */

export type Category = 16 | 20 | 21 | 46 | 65
export const categoryNames: Record<Category, string> = { 16: 'Debitoren/Kreditoren', 20: 'Kontenbeschriftungen', 21: 'Buchungsstapel', 46: 'Zahlungsbedingungen', 65: 'Wiederkehrende Buchungen' }

interface FieldSpec {
  i: number
  name: string
  type: 'text' | 'amount' | 'number' | 'account' | 'date' | 'datetime' | 'empty'
  maxLen: number
  decimals?: number
  impliedDecimals?: boolean
}
interface CategorySpec {
  name: string
  currentVersion: number
  versions: { version: number; columns: number }[]
  fields: FieldSpec[]
}
const categories = spec.categories as unknown as Record<string, CategorySpec>
const specOf = (category: Category) => categories[String(category)]!

export interface Header {
  category: number
  name: string
  version: number
  columns: number
  createdAt: string
  consultant: number
  client: number
  yearStart: string
  accountLength: number
  from: string | null
  to: string | null
  title: string
  /** 1 bookkeeping, 2 year-end. */
  kind: number
  /** 0 all, 30 tax, 40 imputed, 50 commercial, 64 IFRS. */
  purpose: number
  /** Empty counts as locked. */
  locked: boolean
  currency: string
  chart: string
  /** EXTF: another program. DTVF: DATEV. */
  sign: string
  exportedBy: string
}

const compact = (iso: string) => iso.replaceAll('-', '')
/** "20260131" */
const headerDate = (text: string): string | null => {
  const iso = /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : ''
  return isDate(iso) ? iso : null
}
/** "31012026" -> ISO; null when empty or wrong. */
export const readDate = (text: string): string | null => {
  if (!text || /^0+$/.test(text)) return null
  const digits = text.padStart(8, '0')
  const iso = /^\d{8}$/.test(digits) ? `${digits.slice(4)}-${digits.slice(2, 4)}-${digits.slice(0, 2)}` : ''
  return isDate(iso) ? iso : null
}
export const writeDate = (iso: string): string => `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`

/** Day and month without a year: the date that lies inside the period. */
export function readShortDate(text: string, from: string, to: string): string | null {
  const digits = text.padStart(4, '0')
  if (!/^\d{4}$/.test(digits)) return null
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const iso = makeDate(y, Number(digits.slice(2)), Number(digits.slice(0, 2)))
    if (isDate(iso) && iso >= from && iso <= to) return iso
  }
  return null
}

/** "1234,56", "1234" or "1234.56" -> cents; null when empty or not an amount. */
export function readAmount(text: string): number | null {
  const match = text.match(/^([+-]?)(\d*)(?:[,.](\d{1,2})0*)?$/)
  if (!match || (!match[2] && !match[3])) return null
  const cents = Number(match[2] || 0) * 100 + Number((match[3] ?? '').padEnd(2, '0'))
  return match[1] === '-' ? -cents : cents
}
export const writeAmount = (cents: number): string => {
  const abs = Math.abs(cents)
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`
}
export const readDecimal = (text: string): number | null => (/^-?\d+([,.]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : null)

export const isDatev = (bytes: Uint8Array): boolean => /^\uFEFF?"?(EXTF|DTVF)"?;/.test(fromBytes(bytes.slice(0, 64)))

export interface DatevFile {
  header: Header
  /** Column names of the second line. */
  names: string[]
  /** Calls `each` for every data row with its line number; the array is reused, copy what must stay. */
  rows(each: (cells: string[], line: number) => void): void
}

export function readDatev(bytes: Uint8Array): DatevFile {
  const text = fromBytes(bytes)
  const cells: string[] = []
  let at = readRecord(text, text.charCodeAt(0) === 0xfeff ? 1 : 0, ';', cells)
  const h = (i: number) => (cells[i - 1] ?? '').trim()
  if (h(1) !== 'EXTF' && h(1) !== 'DTVF') throw new FormatError('Das ist keine Datei im DATEV-Format: Die erste Zeile beginnt nicht mit EXTF oder DTVF.')
  const headerVersion = Number(h(2))
  if (headerVersion < 300 || headerVersion > 799) throw new FormatError(`Die Datei hat die Kopfversion ${h(2)}. Gelesen werden 300 bis 700.`)
  const category = Number(h(3))
  const version = Number(h(5))
  const known = categories[String(category)]
  const yearStart = headerDate(h(13))
  if (known && category !== 46 && !yearStart) throw new FormatError('Im Kopf der Datei fehlt der Beginn des Wirtschaftsjahres (Feld 13).')
  const header: Header = {
    category, name: h(4) || known?.name || `Kategorie ${category}`, version, columns: known?.versions.find((v) => v.version === version)?.columns ?? known?.fields.length ?? 0,
    createdAt: h(6), consultant: Number(h(11)) || 0, client: Number(h(12)) || 0, yearStart: yearStart ?? '', accountLength: Number(h(14)) || 4,
    from: headerDate(h(15)), to: headerDate(h(16)), title: h(17), kind: Number(h(19)) || 1, purpose: Number(h(20)) || 0, locked: h(21) !== '0', currency: h(22) || 'EUR', chart: h(27) ? h(27).padStart(2, '0').slice(0, 2) : '', sign: h(1), exportedBy: h(9),
  }
  at = readRecord(text, at, ';', cells)
  const start = at
  return {
    header, names: [...cells],
    rows(each) {
      let line = 2
      for (let position = start; position < text.length; ) {
        position = readRecord(text, position, ';', cells)
        line++
        if (cells.length > 1 || cells[0]!.trim() !== '') each(cells, line)
      }
    },
  }
}

export interface HeaderInput {
  category: Category
  consultant: number
  client: number
  yearStart: string
  accountLength: number
  /** Null for a chart of the firm, which has no number. */
  chart: 'skr03' | 'skr04' | null
  createdAt: string
  user: string
  from?: string
  to?: string
  title?: string
  kind?: 1 | 2
  purpose?: 0 | 30 | 40 | 50
  locked?: boolean
}
export type Cell = string | number | null | undefined

const quote = (text: string) => `"${text.replaceAll('"', '""')}"`
const clean = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
const asciiTitle = (text: string) => text.replace(/[^\w.\-/ ]/g, ' ').replace(/ +/g, ' ').trim()

export function writeHeader(h: HeaderInput): string {
  const batch = h.category === 21
  const stamp = h.createdAt.replace(/\D/g, '').slice(0, 17).padEnd(17, '0')
  return [
    '"EXTF"', 700, h.category, quote(categoryNames[h.category]), specOf(h.category).currentVersion, stamp, '', '"OK"', quote(clean(h.user).slice(0, 25)), '""',
    h.consultant, h.client, compact(h.yearStart), h.accountLength, batch ? compact(h.from!) : '', batch ? compact(h.to!) : '', quote(asciiTitle(h.title ?? '').slice(0, 30)), '""',
    batch ? (h.kind ?? 1) : '', batch ? (h.purpose ?? 0) : '', batch ? Number(h.locked ?? false) : '', batch ? '"EUR"' : '""', '', '""', '', '', `"${h.chart?.slice(3) ?? ''}"`, '', '', '""', '""',
  ].join(';')
}

/** Makes a writer for one category: values by column number, everything else empty the way the format wants it. */
export function rowWriter(category: Category): (values: Record<number, Cell>) => string {
  const { fields } = specOf(category)
  const empty: string[] = fields.map((f) => (f.type === 'text' ? '""' : ''))
  return (values) => {
    const cells = empty.slice()
    for (const key in values) {
      const value = values[key]
      if (value === null || value === undefined || value === '') continue
      const field = fields[Number(key) - 1]!
      if (field.type === 'text') cells[field.i - 1] = quote(clean(String(value)).slice(0, field.maxLen))
      else {
        const text = field.type === 'amount' && !field.impliedDecimals && typeof value === 'number' ? writeAmount(value) : typeof value === 'number' ? (field.decimals === 2 ? value.toFixed(2) : String(value)).replace('.', ',') : value
        const whole = text.replace(/^-/, '').split(',')[0]!
        if (!/^-?\d+(,\d+)?$/.test(text) || whole.length > field.maxLen) throw new FormatError(`${categoryNames[category]}: „${text}“ passt nicht in das Feld „${field.name}“ (höchstens ${field.maxLen} Stellen).`)
        cells[field.i - 1] = text
      }
    }
    return cells.join(';')
  }
}

export const columnNames = (category: Category): string => specOf(category).fields.map((f) => f.name).join(';')

export const datevBytes = (header: HeaderInput, lines: string[]): Uint8Array => toWindows1252([writeHeader(header), columnNames(header.category), ...lines, ''].join('\r\n'))
