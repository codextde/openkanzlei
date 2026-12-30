import { TillError, Unsorted } from './export.ts'

/** How a file of an export is written, from its index.xml (GDPdU description standard, DTD of 1 September 2004). */
export interface Layout {
  /** Lower case, without folder. */
  file: string
  encoding: string
  separator: string
  columns: string[]
}
const entities: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const plain = (text: string) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (_, hex, dec, name) => (name ? (entities[name] ?? '') : String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(dec))))
const between = (xml: string, tag: string) => {
  const from = xml.indexOf(`<${tag}>`)
  const to = from < 0 ? -1 : xml.indexOf(`</${tag}>`, from)
  return to < 0 ? undefined : xml.slice(from + tag.length + 2, to)
}

/** Tables by the name the description gives them, for example "Bonkopf". */
export function readIndex(xml: string): Map<string, Layout> {
  return new Map(xml.split('</Table>').slice(0, -1).map((part) => part.slice(part.indexOf('<Table>'))).map((table) => {
    const head = table.split(/<(?:VariableLength|FixedLength)>/)[0]!
    return [plain(between(head, 'Name') ?? '').trim(), {
      file: plain(between(head, 'URL') ?? '').trim().split(/[\\/]/).at(-1)!.toLowerCase(), encoding: /<ANSI\s*\/>/.test(head) ? 'windows-1252' : /<UTF16\s*\/>/.test(head) ? 'utf-16le' : /<OEM\s*\/>/.test(head) ? 'ibm866' : 'utf-8',
      separator: plain(between(table, 'ColumnDelimiter') ?? ';'), columns: table.split(/<Variable(?:Column|PrimaryKey)>/).slice(1).map((column) => plain(between(column, 'Name') ?? '').trim().toUpperCase()),
    }]
  }))
}

const step = 1 << 20
/** Many exports without a description are written in the old Windows code page. */
function guess(bytes: Uint8Array): string {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, step), { stream: true })
    return 'utf-8'
  } catch {
    return 'windows-1252'
  }
}

/** One record by hand, for cells with quotes, separators or line breaks inside. null: the text ends before the record does. */
function careful(text: string, from: number, separator: string, last: boolean): { cells: string[]; next: number } | null {
  const cells: string[] = []
  let cell = ''
  let blank = true
  let quoted = false
  // Some tills forget to double the quotes inside a text.
  let sloppy = false
  const ends = (after: string | undefined) => after === undefined || after === separator || after === '\r' || after === '\n'
  for (let i = from; i < text.length; i++) {
    const char = text[i]!
    if (quoted) {
      const after = text[i + 1]
      if (char !== '"') cell += char
      else if (after === '"' && !(sloppy && ends(text[i + 2]))) (cell += '"', i++)
      else if (ends(after)) (quoted = false, (blank = !cell.trim()))
      else (cell += char, (sloppy ||= after !== '"'))
    } else if (char === '"' && blank) (quoted = true, (sloppy = false))
    else if (char === separator || char === '\n') {
      cells.push(cell.trim())
      cell = ''
      blank = true
      if (char === '\n') return { cells, next: i + 1 }
    } else {
      cell += char
      blank &&= !char.trim()
    }
  }
  return last ? { cells: [...cells, cell.trim()], next: text.length } : null
}
function split(line: string, separator: string): string[] | null {
  const cells = line.split(separator)
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!
    const quote = cell.indexOf('"')
    if (quote === -1) {
      if (cell && (cell.charCodeAt(0) <= 32 || cell.charCodeAt(cell.length - 1) <= 32)) cells[i] = cell.trim()
    } else if (quote === 0 && cell.length > 1 && cell.indexOf('"', 1) === cell.length - 1) cells[i] = cell.slice(1, -1).trim()
    else return null
  }
  return cells
}
function* records(bytes: Uint8Array, encoding: string, separator: string): Generator<string[]> {
  const decoder = new TextDecoder(encoding)
  let rest = ''
  for (let at = 0; at < bytes.length; at += step) {
    const last = at + step >= bytes.length
    const text = rest + decoder.decode(bytes.subarray(at, at + step), { stream: !last })
    let from = 0
    while (from < text.length) {
      const end = text.indexOf('\n', from)
      if (end === -1 && !last) break
      const stop = end === -1 ? text.length : end
      let cells = split(text.slice(from, text.charCodeAt(stop - 1) === 13 ? stop - 1 : stop), separator)
      let next = stop + 1
      if (!cells) {
        const record = careful(text, from, separator, last)
        if (!record) {
          if (text.length - from > step) throw new TillError('Eine Datei des Exports ist beschädigt: Ein Text endet nicht.')
          break
        }
        ;({ cells, next } = record)
      }
      from = next
      if (cells.length > 1 || cells[0]) yield cells
    }
    rest = text.slice(from)
  }
}

/** The wanted columns of a CSV file, row by row. Columns are found by name; a missing one reads as empty. */
export function* readTable(bytes: Uint8Array, layout: Layout | undefined, wanted: readonly string[]): Generator<string[]> {
  const rows = records(bytes, layout?.encoding === 'utf-8' || !layout ? guess(bytes) : layout.encoding, layout?.separator || ';')
  const first = rows.next().value as string[] | undefined
  if (!first) return
  const head = first.map((h) => h.replace(/^\ufeff/, '').toUpperCase())
  // Without a line of names the description has them.
  const named = head.includes('Z_NR')
  if (!named && !layout?.columns.length) throw new TillError('Eine Datei des Exports hat keine Spaltennamen.')
  const names = named ? head : layout!.columns
  const places = wanted.map((name) => names.indexOf(name))
  const pick = (cells: string[]) => places.map((place) => cells[place] ?? '')
  if (!named) yield pick(first)
  for (const cells of rows) yield pick(cells)
}

/** Far more than the busiest till writes: per closing receipts and lines, per table closings with their sums. */
const mostRows = 500_000
const tooMany = (): TillError => new TillError('Eine Datei des Exports hat zu viele Zeilen. Bitte den Export in kürzere Zeiträume teilen.')
/** Rows for a table that is held in memory. */
export function* limited(rows: Iterator<string[]>): Generator<string[]> {
  let count = 0
  for (let r = rows.next(); !r.done; r = rows.next()) {
    if (++count > mostRows) throw tooMany()
    yield r.value
  }
}

const sameClosing = (a: string[], b: string[]) => a[2] === b[2] && a[0] === b[0] && a[1] === b[1]
export const rowKey = (row: string[]): string => `${row[0]}\n${row[1]}\n${row[2]}`

/** Hands out the rows of a file closing by closing. As long as the file follows the order of the closings, only one closing is in memory. */
export class ByClosing {
  #next: string[] | undefined
  readonly #waiting = new Map<string, string[][]>()
  readonly #done = new Set<string>()
  constructor(readonly rows: Iterator<string[]>, readonly order: Map<string, number>, readonly hold: boolean) {
    this.#next = rows.next().value as string[] | undefined
  }
  #pull(): void {
    const first = this.#next!
    const key = rowKey(first)
    if (this.#done.has(key)) throw new Unsorted()
    const list = this.#waiting.get(key) ?? []
    let row: string[] | undefined = first
    while (row && sameClosing(row, first)) {
      if (list.push(row) > mostRows) throw tooMany()
      row = this.rows.next().value as string[] | undefined
    }
    this.#next = row
    if (this.order.has(key)) this.#waiting.set(key, list)
  }
  take(key: string): string[][] {
    const place = this.order.get(key)!
    while (this.#next && (this.hold || (this.order.get(rowKey(this.#next)) ?? -1) <= place)) this.#pull()
    const rows = this.#waiting.get(key) ?? []
    this.#waiting.delete(key)
    this.#done.add(key)
    return rows
  }
  /** Reads on to the end, so that rows of a closing that was already handed out do not go unnoticed. */
  finish(): void {
    while (this.#next) this.#pull()
  }
}
