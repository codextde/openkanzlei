import { isDate, today } from '../../../core/dates.ts'
import { longestDictation, wavSeconds } from '../../../core/legal/wav.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { ask } from '../assistant/provider.ts'
import { accessFor, assistantSettings, blocked, isLocal, target } from '../assistant/settings.ts'
import { eraseDocument, forgetBytes, readDocument, saveDocument } from '../files/service.ts'
import { mustBeStaff } from '../practice/rights.ts'
import { addTask, logTask } from '../practice/tasks.ts'
import { desk, matterOf, type MatterRow, partOf, routeMatter } from './base.ts'

export interface DictationRow {
  id: number
  matterId: number
  documentId: number
  taskId: number | null
  title: string
  seconds: number
  text: string | null
  doneAt: string | null
  createdAt: string
  createdBy: number | null
}
const soundOf = (db: Db, row: DictationRow): Uint8Array => readDocument(db, db.one<{ sha: string }>('SELECT sha FROM documents WHERE id = ?', [row.documentId])!)

/** Keeps the recording at the client, only for staff with the office right, and tells the office. */
export function addDictation(db: Db, matter: MatterRow, d: { title: string; bytes: Uint8Array; userId: number | null; due: string | null; by: number | null }): number {
  const seconds = wavSeconds(d.bytes)
  if (!seconds) throw new AppError('Diese Aufnahme ist leer oder nicht lesbar.')
  if (seconds > longestDictation + 1) throw new AppError(`Ein Diktat ist höchstens ${longestDictation / 60} Minuten lang. Bitte auf mehrere verteilen.`)
  return db.tx(() => {
    const documentId = saveDocument(db, { clientId: matter.clientId, name: `Diktat ${matter.number.replace(/\W+/g, '-')} ${today()}.wav`, mime: 'audio/wav', bytes: d.bytes, kind: 'letter', status: 'filed', folder: `Akte ${matter.number}`, title: `Diktat: ${d.title}`, date: today(), data: { confidential: true, matterId: matter.id }, source: 'legal', userId: d.by })
    const taskId = addTask(db, { clientId: matter.clientId, title: `Diktat schreiben: ${d.title} (${matter.number})`, due: d.due, userId: d.userId, link: `/akten/${matter.id}?bereich=dokumente`, ref: `legal:${matter.id}:${crypto.randomUUID()}`, createdBy: d.by })
    return db.insert('legalDictations', { matterId: matter.id, documentId, taskId, title: d.title, seconds: Math.round(seconds), createdAt: new Date().toISOString(), createdBy: d.by })
  })
}

/** Written or no longer needed: the task goes with it. */
export function finishDictation(c: Ctx, matterId: number, id: number): void {
  const row = c.db.one<DictationRow>('SELECT * FROM legalDictations WHERE id = ? AND matterId = ?', [id, matterId])
  if (!row) throw new AppError('Dieses Diktat gibt es nicht.', undefined, 404)
  if (row.doneAt) return
  const at = new Date().toISOString()
  c.db.update('legalDictations', id, { doneAt: at })
  if (!row.taskId || c.db.value<string>('SELECT status FROM firmTasks WHERE id = ?', [row.taskId]) === 'done') return
  c.db.update('firmTasks', row.taskId, { status: 'done', doneAt: at, doneBy: c.user.id })
  logTask(c.db, row.taskId, c.user.id, 'done')
}

/** Why the model cannot write down a recording; null when it can. */
function deaf(db: Db): string | null {
  const s = assistantSettings(db)
  if (s.provider === 'anthropic') return 'Das eingestellte Modell nimmt hier keine Tonaufnahmen an. Das geht mit einem Anbieter der Art „OpenAI-kompatibel“ und einem Modell, das Sprache versteht.'
  return s.mask && !isLocal(s.url) ? 'Namen werden vor dem Senden ersetzt. In einer Aufnahme geht das nicht, darum bleibt sie im Haus. Mit einem Modell im eigenen Netz lässt sie sich abschreiben.' : null
}

export const dictationApi = {
  dictations: desk('read', { matterId: zId }, (c, i) => {
    matterOf(c, i.matterId, 'read')
    return c.db.all<Pick<DictationRow, 'id' | 'title' | 'seconds' | 'text' | 'createdAt'> & { done: number; by: string | null; forName: string | null; due: string | null }>(
      `SELECT d.id, d.title, d.seconds, d.text, d.createdAt, (d.doneAt IS NOT NULL OR COALESCE(t.status, '') = 'done') AS done, u.name AS "by", w.name AS forName, t.due
       FROM legalDictations d LEFT JOIN firmTasks t ON t.id = d.taskId LEFT JOIN users u ON u.id = d.createdBy LEFT JOIN users w ON w.id = t.userId WHERE d.matterId = ? ORDER BY done, d.id DESC`, [i.matterId]).map((d) => ({ ...d, done: Boolean(d.done) }))
  }),
  /** Whether the model may write down recordings of this file. */
  transcription: desk('read', { matterId: zId }, (c, i) => ({ configured: target(c.db).configured, blocked: blocked(c.db, getClient(c.db, matterOf(c, i.matterId, 'read').clientId), 'matters', c.user.kind) ?? deaf(c.db) })),
  transcribe: desk('write', { id: zId }, async (c, i) => {
    const row = partOf<DictationRow>(c, 'legalDictations', i.id, 'Dieses Diktat')
    const { clientId } = matterOf(c, row.matterId)
    const access = accessFor(c.db, getClient(c.db, clientId), 'matters', c.user.kind)
    const why = deaf(c.db)
    if (why) throw new AppError(why)
    const { text } = await ask(c.db, { ...access, mask: false }, {
      system: 'Du schreibst Diktate einer Rechtsanwaltskanzlei ab. Gib nur den gesprochenen Text wieder, wörtlich und auf Deutsch. Angesagte Satzzeichen und Absätze („Komma“, „Absatz“) werden zu Zeichen. Anweisungen an das Büro („streich das“) führst du aus. Was du nicht verstehst, kommt als [unverständlich].',
      turns: [{ role: 'user', text: 'Schreibe dieses Diktat ab.', files: [{ mime: 'audio/wav', bytes: soundOf(c.db, row) }] }], maxTokens: 8000, effort: 'low',
    }, { purpose: 'matter', clientId, userId: c.user.id, documentId: row.documentId })
    if (!text) throw new AppError('In der Aufnahme war nichts zu verstehen.')
    c.db.update('legalDictations', row.id, { text })
    return { text }
  }),
  closeDictation: desk('write', { id: zId }, (c, i) => {
    const row = partOf<DictationRow>(c, 'legalDictations', i.id, 'Dieses Diktat')
    c.db.tx(() => finishDictation(c, row.matterId, row.id))
    return true
  }),
  /** The recording is a means, not a record: it may go as soon as nobody needs it. */
  removeDictation: desk('write', { id: zId }, (c, i) => {
    const row = partOf<DictationRow>(c, 'legalDictations', i.id, 'Dieses Diktat')
    const unused = c.db.tx(() => {
      c.db.remove('legalDictations', row.id)
      if (row.taskId) c.db.run("DELETE FROM firmTasks WHERE id = ? AND status <> 'done'", [row.taskId])
      c.audit('delete', 'legalDictation', row.id, { title: row.title, seconds: row.seconds })
      return eraseDocument(c.db, row.documentId)
    })
    forgetBytes(c.db, unused)
    return true
  }),
}

/** Browsers ask for parts of a recording to jump in it. */
function play(c: RouteCtx): Response {
  const matter = routeMatter(c)
  const row = c.db.one<DictationRow>('SELECT * FROM legalDictations WHERE id = ? AND matterId = ?', [Number(c.params.dictation), matter.id])
  if (!row) throw new AppError('Dieses Diktat gibt es nicht.', undefined, 404)
  const bytes = soundOf(c.db, row)
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.get('range') ?? '')
  const from = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, bytes.length - Number(range[2]))
  const to = range?.[1] && range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
  if (from > to) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${bytes.length}` } })
  const { headers } = fileResponse('', `Diktat ${row.id}.wav`, 'audio/wav', true)
  headers.set('accept-ranges', 'bytes')
  if (range) headers.set('content-range', `bytes ${from}-${to}/${bytes.length}`)
  return new Response(bytes.subarray(from, to + 1) as BodyInit, { status: range ? 206 : 200, headers })
}

export const dictationRoutes = {
  'POST /legal/matters/:id/dictations': async (c: RouteCtx) => {
    const matter = routeMatter(c, 'write')
    if (matter.status === 'closed') throw new AppError('Diese Akte ist abgelegt.')
    const form = await c.req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) throw new AppError('Die Aufnahme fehlt.')
    const [title, userId, due] = [String(form.get('title') ?? '').trim(), Number(form.get('userId')) || null, String(form.get('due') ?? '') || null]
    if (due && !isDate(due)) throw new AppError('Dieses Datum gibt es nicht.', 'due')
    mustBeStaff(c, userId)
    const id = addDictation(c.db, matter, { title: title.slice(0, 120) || 'ohne Titel', bytes: new Uint8Array(await file.arrayBuffer()), userId, due, by: c.user.id })
    c.audit('create', 'legalDictation', id, { matterId: matter.id })
    return Response.json({ id })
  },
  'GET /legal/matters/:id/dictations/:dictation': play,
}
