import { formatDate } from '../dates.ts'
import { el, escapeXml, type XmlNode } from '../xml.ts'

export type Cell = string | number | null | undefined
export interface Column<R> {
  name: string
  /** What the auditor reads next to the column. */
  about?: string
  /** money: cents, written with two decimals. */
  type: 'text' | 'number' | 'decimal' | 'money' | 'date'
  max?: number
  /** Decimals of a decimal column. */
  digits?: number
  map?: Record<string, string>
  /** Table this column points to. */
  refers?: string
  /** Written when there is no value, instead of nothing. */
  blank?: string
  value: (row: R) => Cell
}
export interface Table<R = any> {
  file: string
  name: string
  about: string
  /** The first columns are the primary key. */
  keys: number
  columns: Column<R>[]
  rows: R[]
}
export interface Supplier {
  name: string
  location: string
  comment: string
}

const clean = (text: string) => text.replace(/[\r\n\t\u0000-\u001f]+/g, ' ').replaceAll('"', '""')
const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')
function write(value: Cell, c: Column<never>): string {
  if (value === null || value === undefined || value === '') return c.blank ?? (c.type === 'text' ? '""' : '')
  switch (c.type) {
    case 'money': return decimal(Number(value) / 100, 2)
    case 'number': return String(value)
    case 'decimal': return decimal(Number(value), c.digits ?? 2)
    case 'date': return formatDate(String(value).slice(0, 10))
    default: return `"${clean(String(value).slice(0, c.max ?? 255))}"`
  }
}

/** Comma, semicolon, CRLF, a heading line, as described in index.xml. */
export function tableCsv(t: Table): Uint8Array {
  const lines = [t.columns.map((c) => c.name).join(';')]
  for (const row of t.rows) lines.push(t.columns.map((c) => write(c.value(row), c as Column<never>)).join(';'))
  return new TextEncoder().encode(`${lines.join('\r\n')}\r\n`)
}

function column(c: Column<never>, key: boolean): XmlNode {
  const type = c.type === 'text' ? [el('AlphaNumeric')] : c.type === 'date' ? [el('Date', null, el('Format', null, 'DD.MM.YYYY'))] : [el('Numeric', null, c.type === 'number' ? null : el('Accuracy', null, c.type === 'money' ? 2 : (c.digits ?? 2)))]
  return el(key ? 'VariablePrimaryKey' : 'VariableColumn', null, el('Name', null, c.name), c.about && el('Description', null, c.about), ...type, c.type === 'text' && el('MaxLength', null, c.max ?? 255),
    ...Object.entries(c.map ?? {}).map(([from, to]) => el('Map', null, el('From', null, from), el('To', null, to))))
}

const print = (node: XmlNode, indent = ''): string => {
  const children = node.children.flat().filter((c) => c !== null && c !== undefined && c !== false && c !== '')
  if (!children.length) return `${indent}<${node.tag}/>\n`
  if (children.every((c) => typeof c !== 'object')) return `${indent}<${node.tag}>${children.map((c) => escapeXml(String(c))).join('').replaceAll('\r', '&#13;').replaceAll('\n', '&#10;')}</${node.tag}>\n`
  return `${indent}<${node.tag}>\n${children.map((c) => print(c as XmlNode, `${indent}  `)).join('')}${indent}</${node.tag}>\n`
}

/** Description of the data after the Beschreibungsstandard für die Datenträgerüberlassung (DTD of 1 September 2004). */
export function indexXml(supplier: Supplier, media: string, period: { from: string; to: string }, tables: Table[], version = '1.0'): string {
  const names = new Set(tables.map((t) => t.name))
  const doc = el('DataSet', null,
    el('Version', null, version),
    el('DataSupplier', null, el('Name', null, supplier.name), el('Location', null, supplier.location), el('Comment', null, supplier.comment)),
    el('Media', null, el('Name', null, media), ...tables.map((t) =>
      el('Table', null,
        el('URL', null, t.file), el('Name', null, t.name), el('Description', null, t.about),
        el('Validity', null, el('Range', null, el('From', null, formatDate(period.from)), el('To', null, formatDate(period.to))), el('Format', null, 'DD.MM.YYYY')),
        el('UTF8'), el('DecimalSymbol', null, ','), el('DigitGroupingSymbol', null, '.'), el('Range', null, el('From', null, 2)),
        el('VariableLength', null,
          el('ColumnDelimiter', null, ';'), el('RecordDelimiter', null, '\r\n'), el('TextEncapsulator', null, '"'),
          ...t.columns.map((c, i) => column(c as Column<never>, i < t.keys)),
          ...t.columns.filter((c) => c.refers && names.has(c.refers)).map((c) => foreign(c as Column<never>, tables.find((x) => x.name === c.refers)!)))))),
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">\n${print(doc)}`
}
function foreign(c: Column<never>, target: Table): XmlNode {
  const key = target.columns[0]!.name
  return el('ForeignKey', null, el('Name', null, c.name), el('References', null, target.name), key !== c.name && el('Alias', null, el('From', null, c.name), el('To', null, key)))
}
