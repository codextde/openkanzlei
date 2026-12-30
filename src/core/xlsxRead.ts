import { FormatError } from './exchange/text.ts'
import { decodeText } from './legal/library/markup.ts'
import { isZip, openZip, zipBudget } from './zip.ts'

/** More than any list people keep, and far less than a small file can be made to unpack to. Excel itself ends at 16,384 columns and 32,767 characters in a cell. */
const most = { sheets: 50, columns: 16_384, rows: 1_048_576, cells: 5_000_000, letters: 100_000_000, cell: 32_767 }

/** Attributes and content of every element of this name, in one pass from the front to the end. */
function* tags(xml: string, name: string): Generator<[attributes: string, inside: string]> {
  const [start, end] = [`<${name}`, `</${name}>`]
  for (let at = xml.indexOf(start); at >= 0; at = xml.indexOf(start, at)) {
    at += start.length
    // <c is the beginning of <col too.
    if (!/[\s/>]/.test(xml[at] ?? '')) continue
    const close = xml.indexOf('>', at)
    if (close < 0) return
    const empty = xml[close - 1] === '/'
    const to = empty ? close : xml.indexOf(end, close)
    if (to < 0) return
    yield [xml.slice(at, Math.min(empty ? close - 1 : close, at + 1000)), empty ? '' : xml.slice(close + 1, to)]
    at = to + 1
  }
}
/** All text runs of a cell, without the phonetic hints Excel may add. */
function texts(xml: string): string {
  let runs = ''
  let at = 0
  for (let hint = xml.indexOf('<rPh'); hint >= 0; hint = xml.indexOf('<rPh', at)) {
    runs += xml.slice(at, hint)
    at = xml.indexOf('</rPh>', hint)
    if (at < 0) break
  }
  if (at >= 0) runs += xml.slice(at)
  return [...tags(runs, 't')].map(([, text]) => decodeText(text)).join('').slice(0, most.cell)
}
const column = (ref: string) => [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

/** The cells of the sheets as text, for lists people keep in Excel; `wanted` when only the first ones matter. Null when the file is no workbook. */
export function readWorkbook(bytes: Uint8Array, wanted = Number.POSITIVE_INFINITY): { name: string; rows: string[][] }[] | null {
  if (!isZip(bytes)) return null
  const files = new Map(openZip(bytes, { budget: zipBudget(200), perFile: 60 * 1024 * 1024, accept: (name) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name) }).map((f) => [f.name, f]))
  const read = (name: string) => { const file = files.get(name); return file ? new TextDecoder().decode(file.bytes()) : '' }
  const targets = new Map([...tags(read('xl/_rels/workbook.xml.rels'), 'Relationship')].map(([a]) => [/\sId="([^"]+)"/.exec(a)?.[1], /\sTarget="([^"]+)"/.exec(a)?.[1]?.replace(/^\/?(xl\/)?/, 'xl/')]))
  const names = new Map<string, string>()
  for (const [i, [a]] of [...tags(read('xl/workbook.xml'), 'sheet')].entries()) {
    const target = targets.get(/r:id="([^"]+)"/.exec(a)?.[1]) ?? `xl/worksheets/sheet${i + 1}.xml`
    if (files.has(target) && !names.has(target)) names.set(target, decodeText(/\sname="([^"]*)"/.exec(a)?.[1] ?? ''))
  }
  if (!names.size && files.has('xl/worksheets/sheet1.xml')) names.set('xl/worksheets/sheet1.xml', '')
  if (!names.size) return null
  const sheets = [...names].slice(0, wanted)
  if (sheets.length > most.sheets) throw new FormatError(`Die Datei hat mehr als ${most.sheets} Tabellenblätter. Bitte nur die Blätter speichern, die gebraucht werden.`)
  const shared = [...tags(read('xl/sharedStrings.xml'), 'si')].map(([, inside]) => texts(inside))
  const left = { ...most }
  const take = (what: 'rows' | 'cells' | 'letters', n: number) => {
    if ((left[what] -= n) < 0) throw new FormatError('Die Datei ist zu groß für eine Liste: Bitte leere Zeilen und Spalten löschen oder die Datei teilen.')
  }
  return sheets.map(([target, name]) => ({
    name,
    rows: [...tags(read(target), 'row')].map(([, row]) => {
      take('rows', 1)
      const cells: string[] = []
      let next = 0
      for (const [a, inside] of tags(row, 'c')) {
        const ref = /\sr="([A-Z]{1,3})\d+"/.exec(a)?.[1]
        const at = ref ? column(ref) : next
        if (at >= most.columns) throw new FormatError('Die Datei hat mehr Spalten, als Excel kennt. Bitte in Excel öffnen und neu speichern.')
        next = at + 1
        const type = /\st="(\w+)"/.exec(a)?.[1]
        const from = inside.indexOf('<v>')
        const value = from < 0 ? '' : inside.slice(from + 3, inside.indexOf('</v>', from) >>> 0)
        const text = type === 's' ? (shared[value ? Number(value) : -1] ?? '') : type === 'inlineStr' ? texts(inside) : type === 'b' ? (value === '1' ? 'ja' : 'nein') : decodeText(value.slice(0, most.cell))
        if (!text) continue
        take('letters', text.length)
        if (at >= cells.length) take('cells', at + 1 - cells.length)
        while (cells.length < at) cells.push('')
        cells[at] = text
      }
      return cells
    }),
  }))
}
