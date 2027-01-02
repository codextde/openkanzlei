import { localDay } from '../../dates.ts'
import { elements, inner, linesOf, plain } from './markup.ts'

export interface Ruling {
  /** Number of the document in the federal database, e.g. KORE304052024. */
  docNo: string
  court: string
  panel: string
  /** Day of the decision; null when only the notice of its publication is known. */
  date: string | null
  fileNumber: string
  kind: string
  ecli: string
  norms: string
  title: string
  headnote: string
  text: string
  url: string
}
const parts = [['tenor', 'Tenor'], ['tatbestand', 'Tatbestand'], ['entscheidungsgruende', 'Entscheidungsgründe'], ['gruende', 'Gründe'], ['abwmeinung', 'Abweichende Meinung'], ['sonstlt', 'Sonstiges']] as const
/** Numbers in the margin stand in brackets in front; lists of the layout are no lists. */
const body = (xml: string) => linesOf(xml.replace(/<a\s([^<>]*)>\s*(\d+)\s*<\/a>/g, (whole, about: string, no: string) => (about.includes('name="rd_') ? `[${no}]` : whole))).map((l) => l.replace(/^\t/, '')).join('\n')
const day = (text: string) => (/^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : null)

/** Reads a decision in the format rii-dok.dtd of rechtsprechung-im-internet.de. */
export function readRuling(xml: string): Ruling {
  const field = (name: string) => plain(inner(xml, name))
  const docNo = field('doknr')
  const fileNumber = field('aktenzeichen')
  if (!/<dokument[\s>]/.test(xml) || !/^[A-Z]{4}\d{6,12}$/.test(docNo) || !fileNumber) throw new RangeError('Die Datei ist keine Entscheidung im XML-Format von rechtsprechung-im-internet.de.')
  return {
    docNo, fileNumber, court: [field('gertyp'), field('gerort')].filter(Boolean).join(' '), panel: field('spruchkoerper'), date: day(field('entsch-datum')), kind: field('doktyp'), ecli: field('ecli'), norms: field('norm'), title: field('titelzeile'),
    headnote: body(inner(xml, 'leitsatz')) || body(inner(xml, 'sonstosatz')),
    text: parts.flatMap(([name, label]) => {
      const text = body(inner(xml, name))
      return text ? [`# ${label}\n${text}`] : []
    }).join('\n'),
    url: `https://www.rechtsprechung-im-internet.de/jportal/?quelle=jlink&docid=${docNo}&psml=bsjrsprod.psml&max=true`,
  }
}

/** New decisions of the Bundesfinanzhof from its own RSS feed: file number, subject and address, not the text. */
export function readBfhFeed(xml: string): (Ruling & { published: string })[] {
  return [...elements(xml, 'item')].flatMap((item) => {
    const field = (name: string) => plain(inner(item, name))
    const [docNo, fileNumber, url] = [field('guid'), field('title'), field('link')]
    const published = new Date(field('pubDate'))
    if (!/^[A-Z]{4}\d{6,12}$/.test(docNo) || !fileNumber || !url.startsWith('https://www.bundesfinanzhof.de/')) return []
    return [{ docNo, fileNumber: fileNumber.slice(0, 60), court: 'BFH', panel: '', date: null, kind: '', ecli: '', norms: '', title: field('description').slice(0, 1000), headnote: '', text: '', url, published: Number.isNaN(published.getTime()) ? '' : localDay(published.toISOString()) }]
  })
}
