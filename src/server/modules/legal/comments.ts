import { z } from 'zod'
import { mostComment } from '../../../core/legal/library/comments.ts'
import { known as knownPerson } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, type RouteCtx, type User, zId } from '../../module.ts'
import { readComments } from '../documents/read/extract.ts'
import { staff } from './base.ts'
import { known, lawsOf } from './library.ts'
import { jumpTo, score, snippetOf } from './librarySearch.ts'
import { readable } from './papers.ts'

/** SQL condition: what is for the whole firm, and for people of a site also what is for theirs alone. */
export const seenAt = (user: User, column: string): string => (user.siteId === null ? '1' : `(${column} IS NULL OR ${column} = ${Number(user.siteId)})`)
/** People of a site keep the library of their site, everybody else that of the firm. */
export function siteFor(c: Ctx, wanted: number | null): number | null {
  if (c.user.siteId !== null) return c.user.siteId
  if (wanted !== null && c.db.value('SELECT 1 FROM sites WHERE id = ?', [wanted]) === null) throw new AppError('Diesen Standort gibt es nicht.', 'siteId')
  return wanted
}
export const mayKeep = (c: Ctx, siteId: number | null): boolean => c.can('kanzlei:write') && (c.user.siteId === null || c.user.siteId === siteId)

interface CommentRow {
  id: number
  place: string
  lawId: number | null
  path: string
  rulingId: number | null
  siteId: number | null
  version: number
  title: string
  text: string
  at: string
  author: string | null
  versions: number
  site: string | null
  slug: string | null
}
export interface CommentView extends Omit<CommentRow, 'lawId'> {
  mayChange: boolean
}
const listSql = (user: User) => `SELECT n.id, n.place, n.lawId, n.path, n.rulingId, n.siteId, v.id AS version, v.title, v.text, v.at, (SELECT u.name FROM users u WHERE u.id = v.userId AND ${knownPerson(user, 'u')}) AS author,
  (SELECT COUNT(*) FROM lawCommentVersions x WHERE x.commentId = n.id) AS versions, s.name AS site, l.slug
  FROM lawComments n JOIN lawCommentVersions v ON v.id = (SELECT MAX(id) FROM lawCommentVersions x WHERE x.commentId = n.id) LEFT JOIN sites s ON s.id = n.siteId LEFT JOIN laws l ON l.id = n.lawId WHERE ${seenAt(user, 'n.siteId')}`
const viewOf = (c: Ctx, { lawId: _, ...row }: CommentRow): CommentView => ({ ...row, mayChange: mayKeep(c, row.siteId) })

/** What the firm says about a place; without a path about the whole work. */
export const commentsAt = (c: Ctx, at: { lawId: number; path?: string } | { rulingId: number }): CommentView[] =>
  ('rulingId' in at ? c.db.all<CommentRow>(`${listSql(c.user)} AND n.rulingId = ? ORDER BY n.id`, [at.rulingId]) : at.path === undefined ? c.db.all<CommentRow>(`${listSql(c.user)} AND n.lawId = ? ORDER BY n.id`, [at.lawId]) : c.db.all<CommentRow>(`${listSql(c.user)} AND n.lawId = ? AND n.path = ? ORDER BY n.id`, [at.lawId, at.path])).map((r) => viewOf(c, r))
export function commentById(c: Ctx, id: number): CommentView {
  const row = c.db.one<CommentRow>(`${listSql(c.user)} AND n.id = ?`, [id])
  if (!row) throw new AppError('Diese Anmerkung gibt es nicht.', undefined, 404)
  return viewOf(c, row)
}
/** Hits for all words, and everything on the place the search leads to. */
export function searchComments(c: Ctx, words: string[], place: { slug: string; path: string | null } | null, most = 30): (CommentView & { snippet: string })[] {
  return c.db.all<CommentRow>(`${listSql(c.user)} ORDER BY n.id DESC LIMIT 20000`).map((r) => ({ r, n: words.length ? score(words, `${r.place} ${r.title}`, r.text) : 0, here: place !== null && r.slug === place.slug && (place.path === null || r.path === place.path) }))
    .filter((x) => x.n > 0 || (x.here && !words.length)).sort((a, b) => b.n - a.n).slice(0, most).map(({ r }) => ({ ...viewOf(c, r), snippet: snippetOf(words, r.text) }))
}

/** The place as somebody wrote it, found among what the firm has loaded. */
function anchorOf(db: Db, place: string): { lawId: number | null; path: string; rulingId: number | null } {
  const jump = jumpTo(db, place)
  if (jump?.type === 'ruling') return { lawId: null, path: '', rulingId: jump.id }
  if (jump?.type !== 'law') return { lawId: null, path: '', rulingId: null }
  return { lawId: db.value<number>('SELECT id FROM laws WHERE slug = ?', [jump.slug]), path: jump.path ?? '', rulingId: null }
}
/** Notes on a law that was not there, or was loaded again, find their place. */
export function anchorComments(db: Db): void {
  for (const r of db.all<{ id: number; place: string }>('SELECT id, place FROM lawComments WHERE lawId IS NULL AND rulingId IS NULL')) {
    const at = anchorOf(db, r.place)
    if (at.lawId || at.rulingId) db.update('lawComments', r.id, at)
  }
}
export function addComment(db: Db, i: { place: string; title: string; text: string; siteId: number | null }, userId: number | null, at = new Date().toISOString()): number {
  const id = db.insert('lawComments', { place: i.place, siteId: i.siteId, ...anchorOf(db, i.place), createdAt: at, createdBy: userId })
  db.insert('lawCommentVersions', { commentId: id, title: i.title, text: i.text, at, userId })
  return id
}

const zComment = { place: z.string().trim().min(2, 'Bitte die Stelle nennen, zum Beispiel § 15 Abs. 1 UStG').max(mostComment.place), title: z.string().trim().max(mostComment.title).default(''), text: z.string().trim().min(3, 'Text fehlt').max(mostComment.text) }
const zSite = z.number().int().positive().nullable().default(null)

export const commentApi = {
  comments: staff({}, (c) => c.db.all<CommentRow>(`${listSql(c.user)} ORDER BY v.at DESC, n.id DESC LIMIT 3000`).map((r) => ({ ...viewOf(c, r), text: r.text.length > 200 ? `${r.text.slice(0, 200).replace(/\s+\S*$/, '')} …` : r.text }))),
  comment: staff({ id: zId }, (c, i) => ({
    ...commentById(c, i.id),
    history: c.db.all<{ id: number; title: string; text: string; at: string; author: string | null }>(`SELECT v.id, v.title, v.text, v.at, (SELECT u.name FROM users u WHERE u.id = v.userId AND ${knownPerson(c.user, 'u')}) AS author FROM lawCommentVersions v WHERE v.commentId = ? ORDER BY v.id DESC`, [i.id]),
  })),
  /** A changed text becomes a version of its own; `version` is the one somebody started from. */
  saveComment: firm('kanzlei:write', { id: zId.optional(), version: zId.optional(), ...zComment, siteId: zSite }, (c, { id, version, ...i }) => {
    const siteId = siteFor(c, i.siteId)
    if (!id) {
      const made = c.db.tx(() => addComment(c.db, { ...i, siteId }, c.user.id))
      c.audit('create', 'lawComment', made, { place: i.place })
      return { id: made }
    }
    const old = commentById(c, id)
    if (!old.mayChange) throw new AppError('Diese Anmerkung gilt für die ganze Kanzlei. Ändern kann sie, wer für alle Standorte arbeitet.', undefined, 403)
    if (version && version !== old.version) throw new AppError(`${old.author ?? 'Jemand anderes'} hat die Anmerkung inzwischen geändert. Bitte neu öffnen und die Änderung übertragen.`, 'text', 409)
    c.db.tx(() => {
      c.db.update('lawComments', id, { place: i.place, siteId, ...anchorOf(c.db, i.place) })
      if (i.title !== old.title || i.text !== old.text) c.db.insert('lawCommentVersions', { commentId: id, title: i.title, text: i.text, at: new Date().toISOString(), userId: c.user.id })
    })
    c.audit('update', 'lawComment', id, { place: i.place })
    return { id }
  }),
  removeComment: firm('kanzlei:write', { id: zId }, (c, i) => {
    const old = commentById(c, i.id)
    if (!old.mayChange) throw new AppError('Diese Anmerkung gilt für die ganze Kanzlei. Löschen kann sie, wer für alle Standorte arbeitet.', undefined, 403)
    c.db.remove('lawComments', i.id)
    c.audit('remove', 'lawComment', i.id, { place: old.place, title: old.title })
    return true
  }),
  /** What somebody kept of a file. */
  addComments: firm('kanzlei:write', { entries: z.array(z.object({ ...zComment, text: z.string().trim().max(mostComment.text) })).min(1, 'Bitte mindestens eine Anmerkung wählen').max(mostComment.entries), siteId: zSite }, (c, i) => {
    const siteId = siteFor(c, i.siteId)
    const ids = c.db.tx(() => i.entries.map((e) => addComment(c.db, { ...e, text: e.text || e.title, siteId }, c.user.id)))
    c.audit('import', 'lawComment', null, { count: ids.length })
    return { ids }
  }),
}

export const commentRoutes = {
  /** Reads a file of notes and says what it found; `addComments` keeps it. */
  'POST /legal/comments/read': async (c: RouteCtx) => {
    if (c.user.kind !== 'staff' || !c.can('kanzlei:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei wählen.', 'file')
    const { entries, before } = await readable(file.name.slice(0, 200), readComments(new Uint8Array(await file.arrayBuffer()), { works: lawsOf(c.db), laws: [...known.values()].map((k) => k.abbr) }))
    if (!entries.length) throw new AppError('Darin steht keine Zeile, die eine Stelle nennt. Schreiben Sie über jede Anmerkung ihre Stelle, zum Beispiel „§ 15 Abs. 1 UStG: Vorsteuer aus Gemeinschaftspraxen“.', 'file')
    return Response.json({ before, entries: entries.map((e) => ({ ...e, known: Object.values(anchorOf(c.db, e.place)).some(Boolean) })) })
  },
}
