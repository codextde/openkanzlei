const names: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export const decodeText = (text: string): string =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return names[code] ?? whole
    const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ''
  })
/** What stands in the elements of this name, one after the other, with its markup. Only ever goes forward: a file full of tags that nobody closes costs one look. */
export function* elements(xml: string, name: string): Generator<string> {
  const open = new RegExp(`<${name}(?=[\\s>])`, 'g')
  while (open.test(xml)) {
    const from = xml.indexOf('>', open.lastIndex) + 1
    const to = from && xml.indexOf(`</${name}>`, from)
    if (to < 1) return
    yield xml.slice(from, to)
    open.lastIndex = to
  }
}
export const inner = (xml: string, name: string): string => elements(xml, name).next().value ?? ''
export const plain = (xml: string): string => decodeText(xml.replace(/<[^<>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

const raised: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }
const breaks = new Set(['p', 'br', 'pre', 'title', 'subtitle', 'div', 'table'])
const skipped = new Set(['footnotes', 'footnote'])
/** Deeper lists look the same: a tab for every level of a file made for it fills the memory. */
export const deepest = 12

/** Paragraphs, lists and tables of the ministry's XML as lines; a tab for each level of a list, " | " between the cells of a table. */
export function linesOf(xml: string): string[] {
  const lines: string[] = []
  let depth = 0
  let line = ''
  /** Only the number of a list item stands there so far. */
  let label = false
  let cells: string[] | null = null
  let cell = false
  let skip = 0
  let sup = false
  const tabs = () => '\t'.repeat(Math.min(Math.max(0, depth), deepest))
  const flush = () => {
    const text = line.replace(/\s+/g, ' ').trim()
    if (text) lines.push(tabs() + text)
    line = ''
    label = false
  }
  for (const m of xml.replace(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)/g, '').matchAll(/<(\/?)([\w-]+)(?![\w-])[^<>]*?(\/?)>|[^<]+/g)) {
    const name = m[2]?.toLowerCase()
    if (!name) {
      if (skip) continue
      const text = decodeText(m[0]).replace(/\s+/g, ' ')
      line += sup ? text.replace(/\d/g, (d) => raised[d]!) : text
      if (text.trim()) label = false
      continue
    }
    const [ends, alone] = [m[1] === '/', m[3] === '/']
    if (skipped.has(name)) skip += alone ? 0 : ends ? -1 : 1
    else if (name === 'sup') sup = !ends && !alone
    else if (name === 'row') {
      if (!ends) (flush(), (cells = []))
      else if (cells) {
        if (cells.some(Boolean)) lines.push(tabs() + cells.join(' | '))
        cells = null
      }
    } else if ((name === 'entry' || name === 'td' || name === 'th') && cells) {
      cell = !ends && !alone
      if (!cell) cells.push(line.replace(/\s+/g, ' ').trim())
      line = ''
    } else if (name === 'tr') {
      if (!ends) (flush(), (cells = []))
      else if (cells) (cells.some(Boolean) && lines.push(tabs() + cells.join(' | ')), (cells = null))
    } else if (cell) line += ' '
    else if (name === 'dl') (flush(), (depth += ends ? -1 : 1))
    else if (name === 'dt') {
      if (!ends) flush()
      else if (line.trim()) ((line = `${line.trim()} `), (label = true))
    } else if ((breaks.has(name) || name === 'la' || name === 'dd') && !(label && !ends)) flush()
  }
  flush()
  return lines
}
