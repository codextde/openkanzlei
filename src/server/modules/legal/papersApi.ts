import { z } from 'zod'
import { localDay } from '../../../core/dates.ts'
import { quoteOf } from '../../../core/legal/library/place.ts'
import { changesBetween, compareText } from '../../../core/legal/library/versions.ts'
import { AppError, type Ctx, firm, type RouteCtx, zDate, zId } from '../../module.ts'
import { TooSoon } from '../system/outside.ts'
import { setSetting } from '../system/settings.ts'
import { staff } from './base.ts'
import { anchorComments } from './comments.ts'
import { lawOf, zSlug } from './libraryApi.ts'
import { changedVersions, type LawRow, moveVersion, type NormRow, normsOf, spanOf, type VersionRow, versionsOf } from './libraryVersions.ts'
import { addPaperFile, addPaperLink, addVersionFile, letterFeed, loadLetters, loadPaper, longest, mustBeFree } from './papers.ts'
import { clientsWithRuling, quotingClients } from './quoting.ts'
import { rulingOf } from './rulingLinks.ts'
import { tellReplaced, type WatchRow } from './watches.ts'

const text = (most: number) => z.string().trim().max(most).default('')
const facts = { abbr: text(longest.abbr), title: text(longest.title), issuer: text(longest.issuer), fileNumber: text(longest.fileNumber), issued: zDate.nullable().default(null) }
const zPaper = z.object({ kind: z.enum(['state', 'decree', 'letter']), ...facts })
const span = { validFrom: zDate.nullable().default(null), validTo: zDate.nullable().default(null) }
const rowOf = (c: Ctx, id: number): LawRow => {
  const row = c.db.one<LawRow>('SELECT * FROM laws WHERE id = ?', [id])
  if (!row) throw new AppError('Diesen Text gibt es nicht.', undefined, 404)
  return row
}
/** Two versions of a work, the newer one by its id and the one before it unless another was chosen. */
function pairOf(c: Ctx, law: LawRow, i: { version: number; against?: number }): [before: VersionRow, after: VersionRow] {
  const all = versionsOf(c.db, law.id)
  const at = all.findIndex((v) => v.id === i.version)
  const before = i.against ? all.find((v) => v.id === i.against) : all[at - 1]
  if (at < 0 || !before) throw new AppError('Zu dieser Fassung gibt es keine frühere, mit der sie sich vergleichen lässt.', undefined, 404)
  return [before, all[at]!]
}
const named = (v: VersionRow) => ({ id: v.id, span: spanOf(v), state: v.state })
const pair = { version: zId, against: zId.optional() }

export const papersApi = {
  lawChanges: staff({ slug: zSlug, ...pair }, (c, i) => {
    const [before, after] = pairOf(c, lawOf(c, i.slug), i)
    return { before: named(before), after: named(after), changes: changesBetween(normsOf(c.db, before.id), normsOf(c.db, after.id)) }
  }),
  normChange: staff({ slug: zSlug, path: z.string().max(200), ...pair }, (c, i) => {
    const [before, after] = pairOf(c, lawOf(c, i.slug), i)
    const [a, b] = [before, after].map((v) => normsOf(c.db, v.id).find((n) => n.path === i.path) ?? null)
    if (!a && !b) throw new AppError('Diese Stelle gibt es in keiner der beiden Fassungen.', undefined, 404)
    return { before: named(before), after: named(after), key: (b ?? a)!.key, title: (b ?? a)!.title, oldTitle: a && b && a.title !== b.title ? a.title : null, lines: compareText(a?.text ?? '', b?.text ?? '') }
  }),
  saveLawVersion: firm('kanzlei:write', { id: zId, ...span, state: text(200) }, (c, { id, ...i }) => {
    c.db.tx(() => moveVersion(c.db, id, i))
    c.audit('update', 'lawVersion', id, i)
    return true
  }),
  removeLawVersion: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = c.db.one<VersionRow>('SELECT * FROM lawVersions WHERE id = ?', [i.id])
    if (!row) return true
    if (versionsOf(c.db, row.lawId).length === 1) throw new AppError('Das ist die einzige Fassung. Entfernen Sie stattdessen den ganzen Text.')
    c.db.remove('lawVersions', i.id)
    c.audit('remove', 'lawVersion', i.id, { lawId: row.lawId, validFrom: row.validFrom, validTo: row.validTo })
    return true
  }),

  addPaperLink: firm('kanzlei:write', { ...zPaper.shape, url: z.string().trim().max(1000) }, (c, i) => {
    const made = addPaperLink(c.db, i, c.user.id)
    c.audit('add', 'law', made.id, { url: i.url, kind: i.kind })
    return made
  }),
  /** Fetches the text of a link or of a notice. "later": the website asks for a pause, and the server comes back by itself. */
  loadPaper: firm('kanzlei:write', { id: zId }, async (c, i): Promise<{ result: 'new' | 'same' | 'later'; text: string }> => {
    rowOf(c, i.id)
    c.audit('fetch', 'law', i.id)
    try {
      return { result: await loadPaper(c.db, i.id), text: '' }
    } catch (cause) {
      if (cause instanceof TooSoon) return { result: 'later', text: `${cause.message} Der Server holt den Text dann von selbst.` }
      throw cause
    }
  }),
  savePaper: firm('kanzlei:write', { id: zId, ...facts, replacedById: zId.nullable().default(null) }, (c, { id, ...i }) => {
    const row = rowOf(c, id)
    if (row.kind === 'federal') throw new AppError('Die Angaben zu Bundesgesetzen kommen vom Ministerium.')
    if (!i.abbr) throw new AppError('Bitte einen Kurznamen eintragen.', 'abbr')
    if (i.replacedById === id) throw new AppError('Ein Text kann sich nicht selbst ersetzen.', 'replacedById')
    mustBeFree(c.db, i.abbr, row.kind, id)
    const by = i.replacedById ? rowOf(c, i.replacedById) : null
    c.db.tx(() => {
      c.db.update('laws', id, i)
      if (by && by.id !== row.replacedById) tellReplaced(c.db, { ...row, ...i }, by)
    })
    c.audit('update', 'law', id, i)
    return true
  }),
  saveLetterFeed: firm('kanzlei:write', { bmf: z.boolean() }, (c, i) => {
    setSetting(c.db, 'legal.letters', { ...letterFeed(c.db), bmf: i.bmf, error: null })
    c.audit('update', 'letterFeed', null, i)
    return true
  }),
  loadLetterFeed: firm('kanzlei:write', {}, async (c) => {
    if (!letterFeed(c.db).bmf) throw new AppError('Bitte zuerst die Liste des Ministeriums einschalten.')
    c.audit('fetch', 'letterFeed', null)
    return { added: await loadLetters(c.db) }
  }),

  lawWatches: staff({}, (c) =>
    c.db.all<WatchRow & Pick<LawRow, 'slug' | 'abbr' | 'kind' | 'title'>>('SELECT w.*, l.slug, l.abbr, l.kind, l.title FROM lawWatches w JOIN laws l ON l.id = w.lawId WHERE w.userId = ? ORDER BY l.abbr COLLATE NOCASE, w.id', [c.user.id]).map(({ userId: _, ...w }) => {
      const norm = w.path ? c.db.one<Pick<NormRow, 'key' | 'title'>>('SELECT key, title FROM lawNorms WHERE lawId = ? AND path = ? ORDER BY versionId DESC', [w.lawId, w.path]) : null
      const change = changedVersions(c.db, w.lawId, w.path).findLast((v) => v.loadedAt > w.createdAt)
      return { ...w, label: quoteOf(w, norm?.key ?? null), title: norm?.title || w.title, change: change ? { version: change.id, seen: localDay(change.loadedAt) } : null }
    })),
  watchLaw: staff({ slug: zSlug, path: z.string().max(200).default(''), on: z.boolean() }, (c, i) => {
    const law = lawOf(c, i.slug)
    if (i.path && !c.db.value('SELECT 1 FROM lawNorms WHERE lawId = ? AND path = ?', [law.id, i.path])) throw new AppError('Diese Stelle gibt es nicht.', undefined, 404)
    if (i.on) c.db.run('INSERT OR IGNORE INTO lawWatches (userId, lawId, path, createdAt) VALUES (?, ?, ?, ?)', [c.user.id, law.id, i.path, new Date().toISOString()])
    else c.db.run('DELETE FROM lawWatches WHERE userId = ? AND lawId = ? AND path = ?', [c.user.id, law.id, i.path])
    return true
  }),
  /** Whose notes, letters, objections and opinions quote this place or this decision. */
  quotingClients: staff({ slug: zSlug.optional(), path: z.string().max(200).default(''), ruling: zId.optional() }, (c, i) => {
    if (i.ruling) return clientsWithRuling(c, rulingOf(c, i.ruling))
    const law = lawOf(c, i.slug ?? '')
    const key = i.path ? c.db.value<string>('SELECT key FROM lawNorms WHERE lawId = ? AND path = ? ORDER BY versionId DESC', [law.id, i.path]) : null
    if (i.path && !key) throw new AppError('Diese Stelle gibt es nicht.', undefined, 404)
    return quotingClients(c, law, key)
  }),
}

/** The file of a form and its other fields, for somebody who may change the library. */
async function formOf(c: RouteCtx): Promise<{ file: { name: string; bytes: Uint8Array }; fields: Record<string, string | null> }> {
  if (c.user.kind !== 'staff' || !c.can('kanzlei:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei wählen.', 'file')
  const fields = Object.fromEntries([...form].flatMap(([k, v]) => (typeof v === 'string' ? [[k, /^(issued|valid)/.test(k) && !v ? null : v]] : [])))
  return { file: { name: file.name.slice(0, 200), bytes: new Uint8Array(await file.arrayBuffer()) }, fields }
}
function parsed<S extends z.ZodType>(schema: S, fields: unknown): z.output<S> {
  const read = schema.safeParse(fields)
  if (!read.success) throw new AppError(read.error.issues[0]!.message, String(read.error.issues[0]!.path[0] ?? ''))
  return read.data
}
export const papersRoutes = {
  /** State law, a decree or a letter from a file: PDF, Word, HTML, text. */
  'POST /legal/papers': async (c: RouteCtx) => {
    const { file, fields } = await formOf(c)
    const made = await addPaperFile(c.db, parsed(zPaper.extend(span), fields), file, c.user.id)
    anchorComments(c.db)
    c.audit('add', 'law', made.id, { file: file.name })
    return Response.json(made)
  },
  /** Another version of a text that is here already. */
  'POST /legal/laws/:id/version': async (c: RouteCtx) => {
    const { file, fields } = await formOf(c)
    const law = rowOf(c, Number(c.params.id))
    const id = await addVersionFile(c.db, law, parsed(z.object({ ...span, state: text(200) }), fields), file, c.user.id)
    c.audit('add', 'lawVersion', id, { law: law.abbr, file: file.name })
    return Response.json({ id })
  },
}
