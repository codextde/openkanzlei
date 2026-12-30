import { z } from 'zod'
import { type BookPart, bookPlace, type BookUnit } from '../../../core/legal/library/book.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, type RouteCtx, type User, zId } from '../../module.ts'
import { readBook } from '../documents/read/extract.ts'
import type { Book } from '../documents/read/book.ts'
import { staff } from './base.ts'
import { mayKeep, seenAt, siteFor } from './comments.ts'
import { score, snippetOf } from './librarySearch.ts'
import { readable } from './papers.ts'

/** A work the firm has a licence for: a handbook, a commentary, a magazine. It never leaves the firm, and a model reads single pieces only when the firm allows it for this work. */
export interface BookRow {
  id: number
  title: string
  /** As people quote it: "Muster, UStG" */
  short: string
  authors: string
  publisher: string
  edition: string
  unit: BookUnit
  mayAsk: number
  /** What the licence says, in the firm's own words. */
  note: string
  siteId: number | null
  fileName: string
  loadedAt: string
}
type PartRow = BookPart & { id: number; bookId: number; position: number }
const columns = 'b.id, b.title, b.short, b.authors, b.publisher, b.edition, b.unit, b.mayAsk, b.note, b.siteId, b.fileName, b.loadedAt'
const visible = (user: User) => `b.ready = 1 AND ${seenAt(user, 'b.siteId')}`

export const quoteBook = (b: Pick<BookRow, 'short' | 'edition'>, p?: Pick<BookPart, 'page' | 'margin' | 'heading'>): string => [b.short, b.edition, p && bookPlace(p)].filter(Boolean).join(', ')
export function bookOf(c: Ctx, id: number): BookRow {
  const row = c.db.one<BookRow>(`SELECT ${columns} FROM books b WHERE b.id = ? AND ${visible(c.user)}`, [id])
  if (!row) throw new AppError('Dieses Werk gibt es nicht.', undefined, 404)
  return row
}
const mine = (c: Ctx, id: number) => {
  const row = bookOf(c, id)
  if (!mayKeep(c, row.siteId)) throw new AppError('Dieses Werk gilt für die ganze Kanzlei. Ändern kann es, wer für alle Standorte arbeitet.', undefined, 403)
  return row
}
/** The piece with its work. With `ask` only when the firm lets the assistant read this work. */
export function partOfBook(c: Ctx, id: number, ask = false): { book: BookRow; part: PartRow } | null {
  const part = c.db.one<PartRow>('SELECT * FROM bookParts WHERE id = ?', [id])
  const book = part && c.db.one<BookRow>(`SELECT ${columns} FROM books b WHERE b.id = ? AND ${visible(c.user)}${ask ? ' AND b.mayAsk = 1' : ''}`, [part.bookId])
  return book ? { book, part: part! } : null
}
export const askedBooks = (c: Ctx): BookRow[] => c.db.all<BookRow>(`SELECT ${columns} FROM books b WHERE b.mayAsk = 1 AND ${visible(c.user)} ORDER BY b.short`)

export interface BookHit {
  id: number
  bookId: number
  label: string
  heading: string
  snippet: string
}
export function searchBooks(c: Ctx, words: string[], o: { ask?: boolean; bookId?: number; most?: number } = {}): BookHit[] {
  const long = words.filter((w) => w.length > 2)
  if (!long.length) return []
  const rows = c.db.all<PartRow & Pick<BookRow, 'short' | 'edition'>>(
    `SELECT p.*, b.short, b.edition FROM bookText t JOIN bookParts p ON p.id = t.rowid JOIN books b ON b.id = p.bookId WHERE bookText MATCH $match AND ${visible(c.user)}${o.ask ? ' AND b.mayAsk = 1' : ''} AND ($bookId IS NULL OR b.id = $bookId) ORDER BY rank LIMIT 200`,
    { match: long.map((w) => `"${w.replace(/"/g, '""')}"`).join(' AND '), bookId: o.bookId ?? null })
  return rows.map((r) => ({ r, n: score(long, r.heading, r.text) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, o.most ?? 30).map(({ r }) => ({ id: r.id, bookId: r.bookId, label: quoteBook(r, r), heading: r.heading, snippet: snippetOf(long, r.text) }))
}

const step = 400
const breath = () => Bun.sleep(1)
/** In small steps, so that the server answers others meanwhile. Until the last one the work is not there for anybody. */
export async function addBook(db: Db, i: Omit<BookRow, 'id' | 'unit' | 'loadedAt'>, book: Pick<Book, 'by' | 'parts'>, userId: number | null): Promise<number> {
  const id = db.insert('books', { ...i, unit: book.by, loadedAt: new Date().toISOString(), loadedBy: userId })
  for (let at = 0; at < book.parts.length; at += step) {
    db.tx(() => book.parts.slice(at, at + step).forEach((p, n) => db.insert('bookParts', { bookId: id, position: at + n, ...p })))
    await breath()
  }
  db.update('books', id, { ready: 1 })
  return id
}
async function dropBook(db: Db, id: number): Promise<void> {
  db.update('books', id, { ready: 0 })
  while (db.run('DELETE FROM bookParts WHERE id IN (SELECT id FROM bookParts WHERE bookId = ? LIMIT ?)', [id, step]).changes) await breath()
  db.remove('books', id)
}
/** What a stop of the server left half done. */
export async function tidyBooks(db: Db): Promise<void> {
  for (const { id } of db.all<{ id: number }>('SELECT id FROM books WHERE ready = 0 AND loadedAt < ?', [new Date(Date.now() - 3_600_000).toISOString()])) await dropBook(db, id)
}

/** Pieces on one page of the reader. */
const window = 10
const line = (most: number) => z.string().trim().max(most)
const zBook = z.object({ title: line(300).min(2, 'Titel fehlt'), short: line(80).min(2, 'Bitte einen Kurznamen eintragen, mit dem man zitiert'), authors: line(300).default(''), publisher: line(160).min(2, 'Verlag fehlt'), edition: line(80).min(1, 'Auflage oder Stand fehlt'), note: line(1000).default(''), siteId: z.number().int().positive().nullable().default(null) })

export const bookApi = {
  books: staff({}, (c) => c.db.all<BookRow & { parts: number; site: string | null }>(`SELECT ${columns}, (SELECT COUNT(*) FROM bookParts p WHERE p.bookId = b.id) AS parts, s.name AS site FROM books b LEFT JOIN sites s ON s.id = b.siteId WHERE ${visible(c.user)} ORDER BY b.short COLLATE NOCASE`).map((b) => ({ ...b, mayAsk: b.mayAsk === 1, mayChange: mayKeep(c, b.siteId) }))),
  /** The pieces from a position on, or around one of them. */
  book: staff({ id: zId.optional(), part: zId.optional(), from: z.number().int().min(0).optional(), search: line(200).default('') }, (c, i) => {
    const at = i.part ? c.db.one<{ bookId: number; position: number }>('SELECT bookId, position FROM bookParts WHERE id = ?', [i.part]) : null
    const book = bookOf(c, at?.bookId ?? i.id ?? 0)
    const from = i.from ?? Math.max(0, (at?.position ?? 0) - 2)
    return {
      ...book, mayAsk: book.mayAsk === 1, mayChange: mayKeep(c, book.siteId), from, shown: window,
      total: c.db.value<number>('SELECT COUNT(*) FROM bookParts WHERE bookId = ?', [book.id])!,
      parts: c.db.all<PartRow>('SELECT * FROM bookParts WHERE bookId = ? AND position >= ? AND position < ? ORDER BY position', [book.id, from, from + window]).map((p) => ({ id: p.id, place: bookPlace(p), heading: p.heading, text: p.text })),
      hits: searchBooks(c, i.search.toLowerCase().split(/\s+/), { bookId: book.id }),
      headings: c.db.all<{ id: number; heading: string }>("SELECT MIN(id) AS id, heading FROM bookParts WHERE bookId = ? AND heading <> '' GROUP BY heading ORDER BY MIN(position) LIMIT 1500", [book.id]),
    }
  }),
  saveBook: firm('kanzlei:write', { id: zId, ...zBook.shape, mayAsk: z.boolean() }, (c, { id, ...i }) => {
    const old = mine(c, id)
    c.db.update('books', id, { ...i, siteId: siteFor(c, i.siteId), mayAsk: i.mayAsk ? 1 : 0 })
    c.audit('update', 'book', id, { ...i, mayAskBefore: old.mayAsk === 1 })
    return true
  }),
  removeBook: firm('kanzlei:write', { id: zId }, async (c, i) => {
    const old = mine(c, i.id)
    c.audit('remove', 'book', i.id, { title: old.title, edition: old.edition })
    await dropBook(c.db, i.id)
    return true
  }),
}

export const bookRoutes = {
  /** A licensed work from a file: PDF, EPUB, Word, HTML or text. */
  'POST /legal/books': async (c: RouteCtx) => {
    if (c.user.kind !== 'staff' || !c.can('kanzlei:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const form = await c.req.formData()
    const file = form.get('file')
    if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei wählen.', 'file')
    const fields = Object.fromEntries([...form].filter((e): e is [string, string] => typeof e[1] === 'string'))
    const unit = z.enum(['page', 'margin', 'section']).optional().catch(undefined).parse(fields.unit || undefined)
    const name = file.name.slice(0, 200)
    const book = await readable(name, readBook(new Uint8Array(await file.arrayBuffer()), unit))
    // What the file knows about itself fills the gaps.
    const facts = zBook.safeParse({ ...fields, title: fields.title || book.title, short: fields.short || (fields.title || book.title).slice(0, 80), authors: fields.authors || book.authors, publisher: fields.publisher || book.publisher, siteId: Number(fields.siteId) || null })
    if (!facts.success) throw new AppError(facts.error.issues[0]!.message, String(facts.error.issues[0]!.path[0] ?? ''))
    const id = await addBook(c.db, { ...facts.data, siteId: siteFor(c, facts.data.siteId), mayAsk: 0, fileName: name }, book, c.user.id)
    c.audit('add', 'book', id, { title: facts.data.title, edition: facts.data.edition, file: name })
    return Response.json({ id, parts: book.parts.length, unit: book.by })
  },
}
