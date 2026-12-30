import { type BookPart, type BookUnit, bookTooLong, mostBook, splitBook } from '../../../../core/legal/library/book.ts'
import { elements, plain } from '../../../../core/legal/library/markup.ts'
import { textOfHtml } from '../../../../core/legal/library/upload.ts'
import { isZip, openZip, zipBudget, ZipError, type ZipFile } from '../../../../core/zip.ts'
import { layout } from './layout.ts'
import { openText } from './paper.ts'
import { pageMark, paragraphsOf } from './paragraphs.ts'
import { type Extract, type PageText, ReadError } from './types.ts'

export interface Book {
  title: string
  authors: string
  publisher: string
  by: BookUnit
  parts: BookPart[]
}
export type BookWish = BookUnit | undefined
type Pages = { page: string; text: string }[]

/** The number printed on a page counts, not its place in the file: whatever most pages agree on. */
function printed(pages: PageText[]): string[] {
  const offsets = new Map<number, number>()
  for (const [n, p] of pages.entries()) {
    const edge = p.items.filter((i) => /^\d{1,4}$/.test(i.text.trim()) && (i.y < p.height * 0.12 || i.y > p.height * 0.86))
    for (const offset of new Set(edge.map((i) => Number(i.text) - n))) offsets.set(offset, (offsets.get(offset) ?? 0) + 1)
  }
  const [offset, count] = [...offsets].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
  const sure = count > 2 && count > pages.length / 2
  return pages.map((_, n) => (sure && n + offset > 0 ? String(n + offset) : `Blatt ${n + 1}`))
}
/** Text with marks between its pages. */
const paged = (text: string, name: (mark: string) => string): Pages =>
  text.split(pageMark).flatMap((part, n) => {
    if (!n) return part.trim() ? [{ page: '', text: part }] : []
    const [mark = '', ...lines] = part.split('\n')
    return [{ page: name(mark.trim()), text: lines.join('\n') }]
  })

const base = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '')
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"'<>]{1,500})["']`).exec(tag)?.[1] ?? ''
/** Marks of the printed pages, as EPUB 3 and most older books write them. */
export const withPages = (html: string): string => html.replace(/<(?:span|div|a|hr)\s[^<>]*>/g, (tag) => {
  if (!tag.includes('pagebreak')) return tag
  const label = attribute(tag, 'title') || attribute(tag, 'aria-label') || attribute(tag, 'id').replace(/^\D+/, '')
  return label ? `<p>${pageMark}${label.replace(/[^\p{L}\d.-]/gu, '').slice(0, 12)}</p>${tag}` : tag
})
/** Books in the open format, without copy protection. */
function readEpub(files: ZipFile[]): Omit<Book, 'by' | 'parts'> & { pages: Pages } {
  const byName = new Map(files.map((f) => [f.name, f]))
  const text = (name: string) => {
    const file = byName.get(name) ?? byName.get(name.replace(/%([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))))
    return file ? new TextDecoder().decode(file.bytes()) : ''
  }
  const locks = [...text('META-INF/encryption.xml').slice(0, 500_000).matchAll(/EncryptionMethod\s[^<>]*Algorithm="([^"<>]*)"/g)].map((m) => m[1]!)
  // These two only scramble fonts.
  if (byName.has('META-INF/rights.xml') || locks.some((a) => !/idpf\.org\/2008\/embedding|adobe\.com\/pdf\/enc#RC/.test(a))) throw new ReadError('Das Buch ist kopiergeschützt (DRM). Bitte fragen Sie den Verlag nach einer Fassung ohne Kopierschutz.')
  const path = /full-path="([^"<>]{1,300})"/.exec(text('META-INF/container.xml'))?.[1] ?? ''
  const opf = text(path)
  if (!opf) throw new ReadError('Dem Buch fehlt sein Inhaltsverzeichnis. Die Datei ist beschädigt.')
  const items = new Map([...opf.matchAll(/<(?:opf:)?item\s[^<>]*>/g)].map(([tag]) => [attribute(tag, 'id'), attribute(tag, 'href')]))
  let left = mostBook.letters
  const chapters = [...opf.matchAll(/<(?:opf:)?itemref\s[^<>]*>/g)].slice(0, 5000).map(([tag]) => {
    const html = text(base(path) + (items.get(attribute(tag, 'idref')) ?? '').split('#')[0]!)
    if ((left -= html.length / 4) < 0) throw new ReadError(bookTooLong)
    return textOfHtml(withPages(html))
  })
  const field = (name: string) => [...elements(opf, `dc:${name}`)].slice(0, 4).map(plain).filter(Boolean).join(', ').slice(0, 200)
  // A page goes on in the next chapter.
  return { title: field('title'), authors: field('creator'), publisher: field('publisher'), pages: paged(chapters.join('\n'), (mark) => mark) }
}

/** A licensed work from PDF, EPUB, Word, HTML or text. */
export async function readBook(bytes: Uint8Array, wish: BookWish, readPdf: (bytes: Uint8Array) => Promise<Extract>): Promise<Book> {
  try {
    let [about, pages]: [Omit<Book, 'by' | 'parts'>, Pages] = [{ title: '', authors: '', publisher: '' }, []]
    if (Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) {
      const pdf = await readPdf(bytes)
      const names = pdf.labels?.some((l, n) => l !== String(n + 1)) ? pdf.labels : printed(pdf.pages)
      pages = paged(paragraphsOf(layout(pdf.pages), true), (mark) => names[Number(mark) - 1] ?? '')
    } else {
      const files = isZip(bytes) ? openZip(bytes, { budget: zipBudget(200, 20_000), perFile: 20 * 1024 * 1024 }) : []
      if (files.some((f) => f.name === 'META-INF/container.xml')) ({ pages, ...about } = readEpub(files))
      else pages = [{ page: '', text: (await openText(bytes, async () => '')).text ?? '' }]
    }
    if (pages.reduce((n, p) => n + p.text.length, 0) < 200) throw new ReadError('Darin steht kein lesbarer Text. Ein Scan braucht zuerst eine Texterkennung.')
    return { ...about, ...splitBook(pages, wish) }
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'PasswordException') throw new ReadError('Die PDF-Datei ist mit einem Kennwort geschützt. Bitte fragen Sie den Verlag nach einer Fassung ohne Schutz.')
    throw cause instanceof ZipError || cause instanceof RangeError ? new ReadError(cause.message) : cause
  }
}
