import { mostText, tooLong } from './law.ts'
import { decodeText, deepest } from './markup.ts'

const named: Record<string, string> = { nbsp: ' ', shy: '', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', sect: '§', euro: '€', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', sbquo: '‚', laquo: '«', raquo: '»', hellip: '…', middot: '·', bull: '•', times: '×', eacute: 'é', deg: '°', sup2: '²', sup3: '³', frac12: '½' }
export const decodeHtml = (text: string): string => decodeText(text.replace(/&([a-z]+\d*);/gi, (whole, key: string) => named[key] ?? whole)).replace(/\u00ad/g, '')
const breaks = new Set('p div section article main ul ol li dl dt dd h1 h2 h3 h4 h5 h6 table caption tr br hr blockquote pre figure figcaption address'.split(' '))
/** Menus and the like are no text. */
const left = new Set('script style noscript template svg nav header footer aside form button select iframe object'.split(' '))
const clean = (text: string) => text.replace(/[\u00ad\u200b]/g, '').replace(/[\s\u00a0]+/g, ' ').trim()

const raised = (n: string) => n.replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]!)

/** The reading text of a web page as `linesOf` writes a law: a line for each paragraph, a tab for each level of a list, "# " before headings, " | " between the cells of a table. */
export function textOfHtml(html: string): string {
  const main = /<main[\s>]/i.exec(html) ?? /<article[\s>]/i.exec(html) ?? /<body[\s>]/i.exec(html)
  const end = main && html.toLowerCase().lastIndexOf(`</${main[0].slice(1, -1).toLowerCase()}`)
  const body = main ? html.slice(main.index, end && end > main.index ? end : undefined) : html
  const lines: string[] = []
  let [line, cells]: [string, string[] | null] = ['', null]
  let skip: string | null = null
  let title = false
  /** Open lists with their last number. The handbooks count some of them through all levels: 1.2.3. */
  const lists: { n: number; style: 'none' | 'number' | 'letter' | 'levels' }[] = []
  /** Lists below the deepest level that counts. */
  let below = 0
  /** Lists around the last heading only arrange the page. */
  let base = 0
  let letters = 0
  const add = (text: string) => {
    if ((letters += text.length) > mostText.letters) throw new RangeError(tooLong)
    lines.push(text)
  }
  const flush = () => {
    const text = clean(line)
    if (/^([\d.]+\.|[a-z]\))$/.test(text) && lists.length) return
    if (text) add(title ? `# ${text}` : '\t'.repeat(Math.max(0, lists.length - base)) + text)
    line = ''
  }
  for (const m of body.matchAll(/<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][a-z0-9-]*)(?![a-z0-9-])(?:[^<>"']|"[^"<]*"|'[^'<]*')*>|[^<]+|</gi)) {
    const name = m[2]?.toLowerCase()
    if (skip) {
      if (m[1] && name === skip) skip = null
      continue
    }
    if (!name) {
      if (!m[0].startsWith('<!--')) line += decodeHtml(m[0])
      continue
    }
    const ends = m[1] === '/'
    // The official handbooks number paragraphs and sentences for screen readers.
    const [, what, no] = (!ends && name === 'span' && /aria-label="(Absatz|Satz) (\d+[a-z]*)"/.exec(m[0])) || []
    if (no) {
      line += what === 'Absatz' ? `(${no}) ` : raised(no)
      skip = name
    } else if (left.has(name)) {
      if (!ends && !m[0].endsWith('/>')) skip = name
    } else if (name === 'tr') {
      if (!ends) (flush(), (cells = []))
      else if (cells) {
        if (cells.some(Boolean)) add(cells.join(' | '))
        ;[cells, line] = [null, '']
      }
    } else if ((name === 'td' || name === 'th') && cells) {
      if (ends) cells.push(clean(line))
      line = ''
    } else if (cells) line += breaks.has(name) ? ' ' : ''
    else if (name === 'ul' || name === 'ol') {
      flush()
      if (ends) below ? below-- : lists.pop()
      else if (lists.length === deepest) below++
      else lists.push({ n: Number(/\sstart="?(\d{1,4})/i.exec(m[0])?.[1] ?? 1) - 1, style: name === 'ul' ? 'none' : /multilevel/.test(m[0]) ? 'levels' : /lower-alpha|\stype="?a/.test(m[0]) ? 'letter' : 'number' })
    } else if (breaks.has(name)) {
      flush()
      title = !ends && /^h\d$/.test(name)
      if (title) base = lists.length
      const list = lists.at(-1)
      // A heading in a list that is not counted through carries no number of its own.
      if (title && list?.style !== 'levels') line = ''
      if (name === 'li' && !ends && list) {
        list.n++
        line = list.style === 'none' ? '' : list.style === 'levels' ? `${lists.filter((l) => l.style === 'levels').map((l) => l.n).join('.')}. ` : list.style === 'letter' ? `${String.fromCharCode(96 + Math.min(list.n, 26))}) ` : `${list.n}. `
      }
    }
  }
  flush()
  return lines.join('\n')
}

/** Paragraphs of word/document.xml. */
export function textOfDocx(xml: string): string {
  const lines: string[] = []
  const rows: string[][] = []
  let line = ''
  for (const [, end, name, alone, text] of xml.matchAll(/<(\/?)w:(p|t|tab|br|tr|tc|noBreakHyphen)(?:\s[^<>]*)?(\/?)>([^<]*)/g)) {
    const row = rows.at(-1)
    if (name === 't') line += end ? '' : decodeText(text!)
    else if (name === 'tab' || name === 'br') line += ' '
    else if (name === 'noBreakHyphen') line += '-'
    else if (name === 'tr' && !end) rows.push([])
    else if (name === 'tr') {
      if (rows.pop()?.some(Boolean)) lines.push(row!.join(' | '))
    } else if (name === 'tc' && end) {
      row?.push(clean(line))
      line = ''
    } else if (name === 'p' && (end || alone)) {
      if (row) line += ' '
      else {
        if (clean(line)) lines.push(clean(line))
        line = ''
      }
    }
  }
  return lines.join('\n')
}
