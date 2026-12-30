import { z } from 'zod'
import { officialUrl } from '../../../core/legal/library/law.ts'
import list from '../../../data/recht/gesetze.json'
import { AppError, type Ctx, firm, type RouteCtx, zDate, zId } from '../../module.ts'
import { readRulings } from '../documents/read/extract.ts'
import type { Rulings } from '../documents/read/paper.ts'
import { staff } from './base.ts'
import { searchBooks } from './books.ts'
import { anchorComments, commentsAt, searchComments, seenAt } from './comments.ts'
import { addLaw, feedOf, known, lawContents, lawsOf, loadFeed, loadLaw, type RulingRow, saveRuling } from './library.ts'
import { searchLibrary } from './librarySearch.ts'
import { changedVersions, type LawRow, normAt, type NormRow, normsOf, pendingOf, versionsAt, versionsOf } from './libraryVersions.ts'
import { letterFeed, readable } from './papers.ts'
import { linksOf, rulingOf, rulingsOn } from './rulingLinks.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'

export const zSlug = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,79}$/i, 'Dieses Gesetz gibt es nicht.')
export const lawOf = (c: Ctx, name: string): LawRow => {
  const row = c.db.one<LawRow>('SELECT * FROM laws WHERE slug = ?', [name])
  if (!row) throw new AppError('Diesen Text hat Ihre Kanzlei nicht geladen.', undefined, 404)
  return row
}
const view = ({ pending: _, ...row }: LawRow) => row
/** Where the text can be read at its source. */
const sourceOf = (l: LawRow, key?: string) => (l.kind === 'federal' ? officialUrl(l.slug, key) : l.url)
const watched = (c: Ctx, lawId: number, path: string) => c.db.value('SELECT 1 FROM lawWatches WHERE userId = ? AND lawId = ? AND path = ?', [c.user.id, lawId, path]) !== null

export const libraryApi = {
  library: staff({}, (c) => {
    const all = lawsOf(c.db)
    const laws = all.filter((l) => l.kind === 'federal')
    const since = new Map(c.db.all<{ lawId: number; day: string | null; versions: number }>('SELECT lawId, MIN(validFrom) AS day, COUNT(*) AS versions FROM lawVersions GROUP BY lawId').map((v) => [v.lawId, v]))
    const withVersions = (l: LawRow) => ({ ...view(l), url: sourceOf(l), since: since.get(l.id)?.day ?? null, versions: since.get(l.id)?.versions ?? 0 })
    const mine = new Set(laws.map((l) => l.slug))
    return {
      laws: laws.map((l) => ({ ...withVersions(l), pending: pendingOf(l) })), papers: all.filter((l) => l.kind !== 'federal').map((l) => ({ ...withVersions(l), replacedBy: all.find((o) => o.id === l.replacedById)?.abbr ?? null })).sort((a, b) => ((a.issued ?? '') < (b.issued ?? '') ? 1 : -1)),
      feed: feedOf(c.db), letters: letterFeed(c.db), state: getSetting<FirmProfile>(c.db, 'firm', { name: '' }).state ?? null, mayChange: c.can('kanzlei:write'),
      groups: list.groups.map((g) => ({ name: g.name, laws: g.laws.map(([s, abbr, title]) => ({ slug: s!, abbr: abbr!, title: title!, chosen: mine.has(s!) })) })), suggested: list.suggested, suggestedLegal: list.suggestedLegal,
      rulings: c.db.value<number>('SELECT COUNT(*) FROM rulings')!, comments: c.db.value<number>(`SELECT COUNT(*) FROM lawComments n WHERE ${seenAt(c.user, 'n.siteId')}`)!, books: c.db.value<number>(`SELECT COUNT(*) FROM books b WHERE b.ready = 1 AND ${seenAt(c.user, 'b.siteId')}`)!, watches: c.db.value<number>('SELECT COUNT(*) FROM lawWatches WHERE userId = ?', [c.user.id])!,
    }
  }),
  librarySearch: staff({ text: z.string().trim().max(200), law: zSlug.optional(), only: z.enum(['laws', 'papers', 'rulings']).optional(), day: zDate.nullable().optional() }, (c, i) => {
    const { words, ...found } = searchLibrary(c.db, i.text, i)
    return { ...found, comments: searchComments(c, words, found.jump?.type === 'law' ? found.jump : null), books: searchBooks(c, words) }
  }),
  /** One work as it read on a day: contents, and for a letter the whole text. */
  law: staff({ slug: zSlug, day: zDate.optional() }, (c, i) => {
    const row = lawOf(c, i.slug)
    const at = versionsAt(c.db, i.day).get(row.id) ?? null
    const norms = at ? normsOf(c.db, at.version.id) : []
    const other = (sql: string, id: number | null) => c.db.all<Pick<LawRow, 'slug' | 'abbr' | 'title'>>(`SELECT slug, abbr, title FROM laws WHERE ${sql} = ?`, [id])
    return {
      ...view(row), pending: pendingOf(row), url: sourceOf(row), version: at && { ...at.version, sure: at.sure }, versions: versionsOf(c.db, row.id).toReversed(), watched: watched(c, row.id, ''), mayChange: c.can('kanzlei:write'),
      replacedBy: other('id', row.replacedById)[0] ?? null, replaces: other('replacedById', row.id),
      comments: commentsAt(c, { lawId: row.id, path: row.kind === 'letter' ? undefined : '' }),
      norms: norms.map(({ key, path, title, section, text }) => ({ key, path, title, section, text: row.kind === 'letter' ? text : '' })),
    }
  }),
  norm: staff({ slug: zSlug, path: z.string().max(200), day: zDate.optional() }, (c, i) => {
    const row = lawOf(c, i.slug)
    const norm = normAt(c.db, i.slug, i.path, i.day)
    if (!norm) throw new AppError('Diese Stelle gibt es in der Fassung nicht.', undefined, 404)
    const at = (position: number) => c.db.one<Pick<NormRow, 'key' | 'path'>>('SELECT key, path FROM lawNorms WHERE versionId = ? AND position = ?', [norm.versionId, position])
    return { ...norm, before: at(norm.position - 1), next: at(norm.position + 1), url: sourceOf(row, norm.key), watched: watched(c, row.id, i.path), changed: changedVersions(c.db, row.id, i.path).map((v) => v.id), comments: commentsAt(c, { lawId: row.id, path: i.path }), rulings: rulingsOn(c.db, row, norm.key) }
  }),
  /** Laws beyond our own list, by title, from the ministry's table of contents. */
  lawContents: firm('kanzlei:write', { text: z.string().trim().min(3, 'Bitte mindestens drei Buchstaben').max(80) }, async (c, i) => {
    const words = i.text.toLowerCase().split(/\s+/)
    const found = (await lawContents(undefined, () => c.audit('fetch', 'lawContents', null))).filter((l) => words.every((w) => l.title.toLowerCase().includes(w)))
    return { laws: found.sort((a, b) => a.title.length - b.title.length).slice(0, 40), more: found.length > 40 }
  }),
  addLaws: firm('kanzlei:write', { laws: z.array(z.object({ slug: zSlug, title: z.string().trim().max(300).default('') })).min(1, 'Bitte ein Gesetz wählen').max(60) }, (c, i) => {
    const ids = i.laws.map((l) => addLaw(c.db, l.slug, known.get(l.slug)?.title ?? (l.title || l.slug), c.user.id))
    c.audit('add', 'law', null, { laws: i.laws.map((l) => l.slug) })
    return { ids }
  }),
  /** One law, straight from gesetze-im-internet.de; the page calls it for one after the other. */
  loadLaw: firm('kanzlei:write', { id: zId }, async (c, i) => {
    const result = await loadLaw(c.db, i.id)
    anchorComments(c.db)
    return { result }
  }),
  removeLaw: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = c.db.one<LawRow>('SELECT * FROM laws WHERE id = ?', [i.id])
    c.db.remove('laws', i.id)
    c.audit('remove', 'law', i.id, row && { abbr: row.abbr, title: row.title })
    return true
  }),

  rulings: staff({ court: z.string().max(40).optional() }, (c, i) => c.db.all<Omit<RulingRow, 'text' | 'headnote'> & { full: number }>("SELECT id, docNo, court, panel, date, published, fileNumber, kind, ecli, norms, title, url, loadedAt, text <> '' AS full FROM rulings WHERE $court IS NULL OR court = $court ORDER BY COALESCE(date, published) DESC, id DESC LIMIT 500", { court: i.court ?? null })),
  ruling: staff({ id: zId }, (c, i) => {
    const row = rulingOf(c, i.id)
    return { ...row, ...linksOf(c.db, row), comments: commentsAt(c, { rulingId: row.id }) }
  }),
  removeRuling: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.db.remove('rulings', i.id)
    c.audit('remove', 'ruling', i.id)
    return true
  }),
  saveRulingFeed: firm('kanzlei:write', { bfh: z.boolean() }, (c, i) => {
    setSetting(c.db, 'legal.rulings', { ...feedOf(c.db), bfh: i.bfh, error: null })
    c.audit('update', 'rulingFeed', null, i)
    return true
  }),
  loadRulingFeed: firm('kanzlei:write', {}, async (c) => {
    const { bfh, checkedAt } = feedOf(c.db)
    if (!bfh) throw new AppError('Bitte zuerst die Liste des Bundesfinanzhofs einschalten.')
    // Crawl-Delay in the robots.txt of the court.
    if (checkedAt && Date.now() - Date.parse(checkedAt) < 60_000) throw new AppError('Eben erst nachgesehen. Das Gericht bittet um eine Minute Abstand.')
    return { added: await loadFeed(c.db) }
  }),
}

export const libraryRoutes = {
  /** Decisions as a person saved them from rechtsprechung-im-internet.de: XML files or the ZIP around them. */
  'POST /legal/rulings': async (c: RouteCtx) => {
    if (c.user.kind !== 'staff' || !c.can('kanzlei:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const files = (await c.req.formData()).getAll('file').filter((f): f is File => f instanceof File)
    if (!files.length) throw new AppError('Bitte eine Datei wählen.')
    const found: Rulings[] = []
    for (const f of files) found.push(await readable(f.name.slice(0, 200), readRulings(new Uint8Array(await f.arrayBuffer()), f.name)))
    const saved = c.db.tx(() => found.flatMap((f) => f.rulings).map((r) => saveRuling(c.db, r, c.user.id)))
    if (!saved.length) throw new AppError('In diesen Dateien steht keine Entscheidung im XML-Format von rechtsprechung-im-internet.de.')
    anchorComments(c.db)
    c.audit('load', 'ruling', null, { ids: saved.map((s) => s.id) })
    return Response.json({ ids: [...new Set(saved.map((s) => s.id))], known: saved.filter((s) => s.known).length, failed: found.flatMap((f) => f.failed) })
  },
}
