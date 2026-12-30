import { XMLParser } from 'fast-xml-parser'
import { isDate, makeDate } from '../dates.ts'
import type { CsvSheet } from './csvTable.ts'
import { FormatError, fromBytes, maxCells, readCsv, tooMany } from './text.ts'

/** Reads any data set after the Beschreibungsstandard für die Datenträgerüberlassung: index.xml and the tables it describes. */

export interface GdpduColumn {
  name: string
  about: string
  type: 'text' | 'number' | 'date'
  key: boolean
  /** Digits that belong behind a comma nobody wrote. */
  implied: number
  format: string
  map: Map<string, string> | null
  /** Fixed length: first and last character, counted from 0; the last one does not belong to it. */
  range: [number, number] | null
}
export interface GdpduTable {
  url: string
  name: string
  about: string
  charset: string
  decimal: string
  grouping: string
  skip: number
  /** Rows with data, counted from 1. */
  firstRow: number
  lastRow: number | null
  epoch: number
  delimiter: string
  recordEnd: string
  quote: string
  /** Fixed length without line ends. */
  recordLength: number | null
  columns: GdpduColumn[]
  /** Period the table is said to cover. */
  from: string | null
  to: string | null
}
export interface GdpduSet {
  version: string
  supplier: { name: string; location: string; comment: string }
  tables: GdpduTable[]
}

type Node = Record<string, any>
const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, name) => (name ? named[name.toLowerCase()]! : String.fromCodePoint(Math.min(0x10ffff, hex ? Number.parseInt(hex, 16) : Number(dec))))) : '')
const word = (v: unknown) => decode(v).trim()

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: false, processEntities: false, isArray: (name) => ['Table', 'Media', 'Map', 'VariableColumn', 'VariablePrimaryKey', 'FixedColumn', 'FixedPrimaryKey'].includes(name) })

export const isIndex = (name: string): boolean => /(^|\/)index\.xml$/i.test(name)

export function readIndex(bytes: Uint8Array): GdpduSet {
  let root: Node | undefined
  try {
    root = (parser.parse(fromBytes(bytes)) as Node).DataSet
  } catch {
    throw new FormatError('Die index.xml ist kein lesbares XML.')
  }
  if (!root || typeof root !== 'object') throw new FormatError('Die index.xml beschreibt keine Daten nach dem Beschreibungsstandard der Finanzverwaltung.')
  const tables = list<Node>(root.Media).flatMap((m) => list<Node>(m.Table)).map(readTableHead)
  if (tables.length === 0) throw new FormatError('In der index.xml ist keine Tabelle beschrieben.')
  const s = (root.DataSupplier ?? {}) as Node
  return { version: word(root.Version), supplier: { name: word(s.Name), location: word(s.Location), comment: word(s.Comment) }, tables }
}

function readTableHead(t: Node): GdpduTable {
  const fixed = t.FixedLength as Node | undefined
  const body = (fixed ?? t.VariableLength ?? {}) as Node
  const range = (t.Range ?? {}) as Node
  const firstRow = Math.max(1, Number(word(range.From)) || 1)
  const length = Number(word(range.Length)) || null
  const validity = (t.Validity ?? {}) as Node
  const dayFormat = word(validity.Format) || 'DD.MM.YYYY'
  const url = word(t.URL)
  const columns = [...(fixed ? ['FixedPrimaryKey', 'FixedColumn'] : ['VariablePrimaryKey', 'VariableColumn'])].flatMap((tag) => list<Node>(body[tag]).map((c) => readColumn(c, tag.endsWith('PrimaryKey'))))
  if (!url || columns.length === 0) throw new FormatError(`Die Tabelle „${word(t.Name) || url || 'ohne Namen'}“ ist in der index.xml nicht vollständig beschrieben.`)
  const epoch = Number(word(t.Epoch))
  return {
    url, name: word(t.Name) || url, about: word(t.Description), columns, charset: ['UTF8', 'UTF16', 'UTF7', 'OEM', 'Macintosh'].find((c) => t[c] !== undefined) ?? 'ANSI',
    decimal: decode(t.DecimalSymbol) || ',', grouping: t.DigitGroupingSymbol === undefined ? '.' : decode(t.DigitGroupingSymbol), skip: Number(word(t.SkipNumBytes)) || 0,
    firstRow, lastRow: length ? firstRow + length - 1 : Number(word(range.To)) || null, epoch: word(t.Epoch) && Number.isFinite(epoch) ? epoch : 30,
    delimiter: decode(body.ColumnDelimiter) || ';', recordEnd: decode(body.RecordDelimiter) || (fixed && body.Length ? '' : '\r\n'), quote: body.TextEncapsulator === undefined ? '"' : decode(body.TextEncapsulator), recordLength: fixed ? Math.trunc(Number(word(body.Length))) || null : null,
    from: readDay(word(validity.Range?.From), dayFormat, 30) || null, to: readDay(word(validity.Range?.To), dayFormat, 30) || null,
  }
}
function readColumn(c: Node, key: boolean): GdpduColumn {
  const at = c.FixedRange as Node | undefined
  const from = Number(word(at?.From)) - 1
  const map = list<Node>(c.Map)
  return {
    name: word(c.Name), about: word(c.Description), key, type: c.Date !== undefined ? 'date' : c.Numeric !== undefined ? 'number' : 'text', implied: Number(word((c.Numeric as Node | undefined)?.ImpliedAccuracy)) || 0,
    format: word((c.Date as Node | undefined)?.Format) || 'DD.MM.YYYY', map: map.length ? new Map(map.map((m) => [word(m.From), word(m.To)])) : null, range: at ? [from, at.To === undefined ? from + Number(word(at.Length)) : Number(word(at.To))] : null,
  }
}

/** "31.12.26" after a pattern of DD, MM, YY and YYYY; the German TT and JJJJ are understood too. */
export function readDay(text: string, format: string, epoch: number): string {
  const pattern = format.toUpperCase().replaceAll('T', 'D').replaceAll('J', 'Y')
  const value = text.trim()
  if (!value || /^[0.\-/ ]+$/.test(value)) return ''
  const part = (letters: string) => {
    const at = pattern.indexOf(letters)
    return at < 0 ? '' : value.slice(at, at + letters.length)
  }
  const long = part('YYYY')
  const short = long ? '' : part('YY')
  const year = long ? Number(long) : Number(short) + (Number(short) < epoch ? 2000 : 1900)
  const iso = makeDate(year, Number(part('MM')), Number(part('DD')))
  if (/^\d+$/.test(long || short) && isDate(iso)) return iso
  // Programs that write D.M.YYYY although the index says otherwise.
  const loose = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/)
  const other = loose ? makeDate(Number(loose[3]), Number(loose[2]), Number(loose[1])) : value.slice(0, 10)
  return isDate(other) ? other : value
}

const oem = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0'
function textOf(t: GdpduTable, bytes: Uint8Array): string {
  const data = t.skip ? bytes.subarray(t.skip) : bytes
  const text = t.charset === 'OEM' ? Array.from(data, (b) => (b < 128 ? String.fromCharCode(b) : oem[b - 128]!)).join('')
    : t.charset === 'UTF16' ? new TextDecoder(data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-16le').decode(data)
    : t.charset === 'Macintosh' ? new TextDecoder('macintosh').decode(data)
    // Many programs write UTF-8 and leave the default ANSI in the index: the bytes decide.
    : fromBytes(data)
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** The rows of a table with dates as 2026-12-31 and numbers as 1234,56, whatever the file writes. */
export function readTable(t: GdpduTable, bytes: Uint8Array): CsvSheet {
  const text = textOf(t, bytes)
  const all: { cells: string[]; line: number }[] = []
  if (t.columns[0]!.range) {
    const records = t.recordLength && !t.recordEnd ? Array.from({ length: Math.ceil(text.length / t.recordLength) }, (_, i) => text.slice(i * t.recordLength!, (i + 1) * t.recordLength!)) : text.split(t.recordEnd === '\r\n' ? /\r?\n/ : t.recordEnd)
    records.forEach((r, i) => r.trim() && all.push({ line: i + 1, cells: t.columns.map((c) => r.slice(...c.range!)) }))
  } else {
    const lines: number[] = []
    const rows = separated(t, text, lines)
    rows.forEach((cells, i) => all.push({ cells, line: lines[i]! }))
  }
  const used = all.filter(({ line }) => line >= t.firstRow && (t.lastRow === null || line <= t.lastRow))
  if (used.length * t.columns.length > maxCells) throw tooMany()
  return { header: t.columns.map((c) => c.name), rows: used.map(({ cells }) => t.columns.map((c, i) => valueOf(t, c, cells[i] ?? ''))), lines: used.map((r) => r.line) }
}

/** Brings unusual separators to the usual ones, so that one reader does for all. */
function separated(t: GdpduTable, raw: string, lines: number[]): string[][] {
  const hidden = '\u0002'
  let text = raw
  const swapped = t.quote !== '"'
  if (swapped) {
    text = text.replaceAll('"', hidden)
    if (t.quote) text = text.replaceAll(t.quote, '"')
  }
  if (!['\r\n', '\n', '\r'].includes(t.recordEnd)) text = text.replace(/\r?\n/g, ' ').replaceAll(t.recordEnd, '\n')
  let separator = t.delimiter
  if (separator.length > 1) (text = text.replaceAll(separator, '\u001f')), (separator = '\u001f')
  const rows = readCsv(text, separator, lines)
  return swapped ? rows.map((r) => r.map((c) => c.replaceAll(hidden, '"'))) : rows
}

function valueOf(t: GdpduTable, c: GdpduColumn, raw: string): string {
  const text = raw.trim()
  if (c.map?.has(text)) return c.map.get(text)!
  if (c.type === 'text' || !text) return text
  if (c.type === 'date') return readDay(text, c.format, t.epoch)
  let number = (t.grouping ? text.replaceAll(t.grouping, '') : text).replace(t.decimal, ',').replace(/^(.*)-$/, '-$1')
  if (c.implied && /^[+-]?\d+$/.test(number)) {
    const digits = number.replace(/^[+-]/, '').padStart(c.implied + 1, '0')
    number = `${number.startsWith('-') ? '-' : ''}${digits.slice(0, -c.implied).replace(/^0+(?=\d)/, '')},${digits.slice(-c.implied)}`
  }
  return number
}

/** The file a URL of the index means, among the names of the archive. */
export function findFile(names: string[], index: string, url: string): string | null {
  const parts = index.split('/').slice(0, -1)
  for (const step of url.replaceAll('\\', '/').split('/')) {
    if (step === '..') parts.pop()
    else if (step && step !== '.') parts.push(step)
  }
  const wanted = parts.join('/').toLowerCase()
  return names.find((n) => n.toLowerCase() === wanted) ?? null
}
