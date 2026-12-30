import { isDate, type IsoDate } from '../../dates.ts'
import { inner } from './markup.ts'
import { decodeHtml } from './upload.ts'

export interface LetterNotice {
  /** File name at the ministry: stays the same when the letter gets a new edition. */
  name: string
  date: IsoDate
  title: string
  /** The letter as PDF, or its page when there is no file. */
  url: string
}
export const bmfList = 'https://www.bundesfinanzministerium.de/Web/DE/Service/Publikationen/BMF_Schreiben/bmf_schreiben.html'

/** The newest letters from the first page of the ministry's own list. */
export function readBmfList(html: string): LetterNotice[] {
  const plain = (text: string) => decodeHtml(text.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
  return html.split(/<li\s+class="bmf-list-entry"/).slice(1).flatMap((entry): LetterNotice[] => {
    const heading = inner(entry, 'h3')
    const [page, title] = [/<a\s+href="([^"]+)"/.exec(heading)?.[1], inner(heading, 'a')]
    const date = /<time\s+datetime="(\d{4}-\d\d-\d\d)/.exec(entry)?.[1] ?? ''
    const file = [...entry.matchAll(/href="([^"]+)"/g)].find((m) => m[1]!.includes('.pdf'))?.[1]
    if (!page || !title || !isDate(date) || !URL.canParse(decodeHtml(file ?? page), bmfList)) return []
    const url = new URL(decodeHtml(file ?? page), 'https://www.bundesfinanzministerium.de/')
    if (url.host !== 'www.bundesfinanzministerium.de' || !url.pathname.includes('/BMF_Schreiben/')) return []
    return [{ name: url.pathname.split('/').at(-1)!.replace(/\.\w+$/, ''), date, title: plain(title), url: url.href }]
  })
}
