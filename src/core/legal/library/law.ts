import { isDate } from '../../dates.ts'
import { elements, inner, linesOf, plain } from './markup.ts'

export interface LawNorm {
  /** "§ 17", "Art 3", "Anlage 1" */
  key: string
  title: string
  /** Headings above it, from the outside in. */
  section: string
  text: string
}
export interface Law {
  abbr: string
  title: string
  /** Day the law was signed. */
  issued: string
  /** Last change that is in the text, and changes that are not: as the ministry writes them. */
  state: string
  pending: string[]
  norms: LawNorm[]
}

/** More than any law or decree has. A file made for it would fill the memory. */
export const mostText = { letters: 12_000_000, places: 10_000 }
export const tooLong = 'Der Text ist länger, als ein Gesetz oder ein Erlass sein kann.'

/** Reads a law in the format gii-norm.dtd of gesetze-im-internet.de. */
export function readLaw(xml: string): Law {
  const parts = xml.split(/<norm(?=[\s>])/).slice(1)
  const head = parts[0]
  if (!head || !/<jurabk>/.test(head)) throw new RangeError('Die Datei enthält kein Gesetz im Format von gesetze-im-internet.de.')
  const field = (name: string, from = head, most = 1000) => plain(inner(from, name)).slice(0, most)
  const states = [...elements(head, 'standangabe')].map((s) => ({ kind: field('standtyp', s), text: field('standkommentar', s).replace(/;$/, '') }))
  let letters = 0
  const above: { level: number; name: string }[] = []
  const norms = parts.flatMap((part): LawNorm[] => {
    const group = inner(part, 'gliederungseinheit')
    if (group) {
      const level = inner(group, 'gliederungskennzahl').length
      while (above.length && above.at(-1)!.level >= level) above.pop()
      above.push({ level, name: [field('gliederungsbez', group), field('gliederungstitel', group)].filter(Boolean).join(': ') })
    }
    const key = plain(inner(part, 'enbez')).replace(/^\(X+\)\s*/, '').slice(0, 200)
    if (!key || /^Inhalts(übersicht|verzeichnis)$/.test(key)) return []
    const norm = { key, title: field('titel', part), section: above.slice(-10).map((a) => a.name).join(' › '), text: linesOf(inner(inner(part, 'text'), 'Content')).join('\n') }
    letters += norm.title.length + norm.section.length + norm.text.length
    if (letters > mostText.letters) throw new RangeError(tooLong)
    return [norm]
  })
  if (!norms.length) throw new RangeError('In dieser Datei steht kein Gesetzestext.')
  const issued = field('ausfertigung-datum')
  return {
    abbr: field('amtabk', head, 100) || field('jurabk', head, 100).replace(/ \d{4}$/, ''), title: field('kurzue') || field('langue'), issued: isDate(issued) ? issued : '',
    state: (states.find((s) => s.kind === 'Stand') ?? states.find((s) => s.kind === 'Neuf'))?.text ?? '', pending: states.filter((s) => s.kind === 'Hinweis').map((s) => s.text), norms,
  }
}

/** All laws of the table of contents gii-toc.xml: folder and title. */
export const readContents = (xml: string): { slug: string; title: string }[] =>
  [...elements(xml, 'item')].flatMap((item) => {
    const slug = /^https?:\/\/www\.gesetze-im-internet\.de\/([\w.-]+)\/xml\.zip$/.exec(plain(inner(item, 'link')))?.[1]
    return slug ? [{ slug, title: plain(inner(item, 'title')) }] : []
  })

/** Part of our own address: "§ 15a" is 15a, "Art 3" art-3. */
export const normPath = (key: string): string => key.toLowerCase().replace(/^§§?\s*/, '').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
/** The same paragraph at the ministry; the whole law for anything else. */
export function officialUrl(slug: string, key?: string): string {
  const [, sign, no] = /^(§|Art\.?|Artikel)\s*(\d+[a-z]*)$/.exec(key ?? '') ?? []
  return `https://www.gesetze-im-internet.de/${slug}/${no ? (sign === '§' ? `__${no}.html` : `art_${no}.html`) : ''}`
}
