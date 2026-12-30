/** Text as bytes and back: Windows-1252 for files that German accounting programs read, UTF-8 where it is marked or valid. */

const cp1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const toByte = new Map([...cp1252].map((c, i) => [c.charCodeAt(0), 0x80 + i]))

/** Characters the code page does not know, written the way people would type them. */
const plain: Record<string, string> = { ẞ: 'SS', '\u2212': '-', '\u2010': '-', '\u2011': '-', '\u202f': ' ', '\u2009': ' ' }

export function toWindows1252(text: string): Uint8Array {
  const known = (code: number) => code < 0x80 || (code >= 0xa0 && code <= 0xff) || toByte.has(code)
  let input = text
  // eslint-disable-next-line no-control-regex
  if (/[^\u0000-\u007f\u00a0-\u00ff]/.test(text)) {
    input = [...text].map((c) => (known(c.codePointAt(0)!) ? c : (plain[c] ?? [...c.normalize('NFD').replace(/\p{M}/gu, '')].map((p) => (known(p.codePointAt(0)!) ? p : '?')).join('')))).join('')
  }
  const bytes = new Uint8Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    bytes[i] = code < 0x80 || code >= 0xa0 ? code : toByte.get(code)!
  }
  return bytes
}

/** UTF-8 or UTF-16 with their marks, UTF-8 when the whole file is valid, otherwise Windows-1252. */
export function fromBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' }
export const withoutUmlauts = (text: string): string => text.replace(/[äöüÄÖÜß]/g, (c) => letters[c]!).normalize('NFD').replace(/\p{M}/gu, '')

/** Splits one CSV record that starts at `from`; quoted cells may hold separators and line breaks. Fills `cells` and returns where the next record starts. */
export function readRecord(text: string, from: number, separator: string, cells: string[]): number {
  cells.length = 0
  let i = from
  const end = text.length
  const sep = separator.charCodeAt(0)
  for (;;) {
    if (text.charCodeAt(i) === 34) {
      let cell = ''
      let start = i + 1
      for (;;) {
        const quote = text.indexOf('"', start)
        if (quote < 0) {
          cell += text.slice(start)
          i = end
          break
        }
        cell += text.slice(start, quote)
        if (text.charCodeAt(quote + 1) !== 34) {
          i = quote + 1
          break
        }
        cell += '"'
        start = quote + 2
      }
      // Whatever stands between the closing quote and the separator belongs to the cell.
      const rest = i
      while (i < end && text.charCodeAt(i) !== sep && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) i++
      cells.push(i > rest ? cell + text.slice(rest, i) : cell)
    } else {
      const start = i
      while (i < end) {
        const c = text.charCodeAt(i)
        if (c === sep || c === 10 || c === 13) break
        i++
      }
      cells.push(text.slice(start, i))
    }
    if (i >= end) return end
    const c = text.charCodeAt(i)
    if (c === sep) {
      i++
      if (i >= end) return cells.push(''), end
      continue
    }
    if (c === 13 && text.charCodeAt(i + 1) === 10) return i + 2
    return i + 1
  }
}

/** A sentence for the person who sent the file. */
export class FormatError extends Error {}

/** More cells than this are no table a person exports; read into memory they would fill it. */
export const maxCells = 10_000_000

export const tooMany = () => new FormatError('Die Tabelle hat mehr als 10 Millionen Zellen. Bitte nach Jahren teilen oder leere Spalten weglassen.')

/** All records; empty lines are left out. `lines` receives the line of the file each record starts on. */
export function readCsv(text: string, separator: string, lines: number[] = []): string[][] {
  const rows: string[][] = []
  let line = 1
  let total = 0
  let end = text.indexOf('\n')
  for (let at = text.charCodeAt(0) === 0xfeff ? 1 : 0; at < text.length; ) {
    const cells: string[] = []
    const next = readRecord(text, at, separator, cells)
    if ((total += cells.length) > maxCells) throw tooMany()
    if (cells.length > 1 || cells[0]!.trim() !== '') (rows.push(cells), lines.push(line))
    for (; end >= 0 && end < next; end = text.indexOf('\n', end + 1)) line++
    at = next
  }
  return rows
}

/** The separator that splits the first lines most evenly. */
export function guessSeparator(text: string): string {
  const lines = text.slice(0, 20_000).split(/\r?\n/).filter((l) => l.trim()).slice(0, 12)
  const score = (s: string) => {
    const counts = lines.map((l) => l.replace(/"[^"]*"/g, '').split(s).length - 1)
    const most = Math.max(0, ...counts)
    return most === 0 ? 0 : most * counts.filter((c) => c === most).length
  }
  return [';', '\t', '|', ','].map((s) => [s, score(s)] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0]
}
