import { createHash } from 'node:crypto'
import { z } from 'zod'
import { formatDate, today, year } from '../../../core/dates.ts'
import { isChief, loadUser, makeCtx, visibleClients, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type Ctx, fileResponse, type RouteCtx, self, zId } from '../../module.ts'
import { jsonAt } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { type DocumentKind, documentKinds, eraseDocument, forgetBytes } from '../files/service.ts'
import { notify } from '../portal/service.ts'
import { type Cell, csv } from '../system/csv.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { readDoc, requireStaff, sightAllSql } from './access.ts'
import { barred, deletable, doubts, due, links, type Paper, papers, proofs } from './retention.ts'
import { short } from './shapes.ts'
import type { Doc } from './store.ts'
import { retentionFor } from './types.ts'

/** Yearly deletion after § 147 AO: one person makes the list, another releases it, a proof without names stays. */
export interface Run {
  id: number
  year: number
  status: 'draft' | 'waiting' | 'released' | 'done' | 'cancelled'
  note: string | null
  skipped: string
  createdAt: string
  createdBy: number | null
  submittedAt: string | null
  submittedBy: number | null
  releasedAt: string | null
  releasedBy: number | null
  alone: number
  doneAt: string | null
  deleted: number | null
  bytes: number | null
  hash: string | null
}
interface Item {
  documentId: number
  clientId: number
  name: string
  kind: DocumentKind
  date: string | null
  keepUntil: string
  size: number
  sha: string
  state: 'listed' | 'kept' | 'deleted'
  reason: string | null
}
const href = (id: number) => `/dokumente?bereich=aufbewahrung&lauf=${id}`
const names = `(SELECT name FROM users WHERE id = r.createdBy) AS creator, (SELECT name FROM users WHERE id = r.submittedBy) AS submitter, (SELECT name FROM users WHERE id = r.releasedBy) AS releaser`

/** Rows of a run this person may see: their clients, and no document that is hidden from them. */
const visible = (c: Ctx) => `i.clientId IN (${deletable(c) ?? 'NULL'}) AND (d.id IS NULL OR ${sightAllSql(c) ?? '0'})`
const from = 'documentDisposalItems i LEFT JOIN documents d ON d.id = i.documentId'
const hiddenIn = (c: Ctx, id: number, state = "'listed','kept','deleted'") => c.db.value<number>(`SELECT COUNT(*) FROM ${from} WHERE i.disposalId = ? AND i.state IN (${state}) AND NOT (${visible(c)})`, [id]) ?? 0

function runOf(c: Ctx, id: number): Run {
  const run = c.db.one<Run>('SELECT * FROM documentDisposals WHERE id = ?', [id])
  if (!run || c.user.kind !== 'staff' || !(run.createdBy === c.user.id || c.db.value(`SELECT 1 FROM ${from} WHERE i.disposalId = ? AND ${visible(c)} LIMIT 1`, [id]))) throw new AppError('Diesen Löschlauf gibt es nicht.', undefined, 404)
  return run
}
/** Everybody else who may release this run. */
function others(db: Db, run: Run): { id: number; name: string }[] {
  const clients = db.all<{ clientId: number }>("SELECT DISTINCT clientId FROM documentDisposalItems WHERE disposalId = ? AND state = 'listed'", [run.id]).map((r) => r.clientId)
  return db.all<{ id: number; name: string }>("SELECT id, name FROM users WHERE active = 1 AND kind = 'staff' ORDER BY name").filter(({ id }) => {
    if (id === run.createdBy || id === run.submittedBy) return false
    const user = loadUser(db, id)!
    const mine = new Set(visibleClients(db, user, 'belege:commit'))
    return clients.every((x) => mine.has(x)) && hiddenIn(makeCtx(db, user), run.id, "'listed'") === 0
  })
}

const zIds = z.array(zId).min(1).max(5000)
export const disposalApi = {
  disposals: self({}, (c) => {
    const clients = deletable(c)
    if (!clients) return { rows: [], due: { count: 0, bytes: 0 }, can: false, longVouchers: [] }
    return {
      can: true, due: due(c),
      rows: c.db.all<Omit<Run, 'skipped'> & { creator: string | null; submitter: string | null; releaser: string | null; listed: number; size: number }>(
        `SELECT r.id, r.year, r.status, r.note, r.createdAt, r.createdBy, r.submittedAt, r.submittedBy, r.releasedAt, r.releasedBy, r.alone, r.doneAt, r.deleted, r.bytes, r.hash, ${names},
           (SELECT COUNT(*) FROM documentDisposalItems i WHERE i.disposalId = r.id AND i.state <> 'kept') AS listed, (SELECT COALESCE(SUM(i.size), 0) FROM documentDisposalItems i WHERE i.disposalId = r.id AND i.state <> 'kept') AS size
         FROM documentDisposals r WHERE r.createdBy = $me OR EXISTS (SELECT 1 FROM documentDisposalItems i WHERE i.disposalId = r.id AND i.clientId IN (${clients})) ORDER BY r.id DESC LIMIT 200`,
        { me: c.user.id },
      ),
      longVouchers: c.db.all<{ id: number; name: string }>(`SELECT id, name FROM clients WHERE id IN (${clients}) AND ${jsonAt('settings', '$.retention.longVouchers')} ORDER BY name`),
    }
  }),
  disposal: self({ id: zId, clientId: zId.optional(), state: z.enum(['listed', 'kept', 'deleted']).optional(), limit: z.number().int().min(1).max(1000).default(200), offset: z.number().int().min(0).default(0) }, (c, i) => {
    const run = runOf(c, i.id)
    const { skipped, ...rest } = run
    const where = `i.disposalId = $id AND ${visible(c)}`
    const at = { id: i.id, clientId: i.clientId ?? null, state: i.state ?? null }
    return {
      ...rest, ...c.db.one<{ creator: string | null; submitter: string | null; releaser: string | null }>(`SELECT ${names} FROM documentDisposals r WHERE r.id = ?`, [i.id])!,
      skipped: json<{ reason: string; count: number }[]>(skipped, []), mine: run.createdBy === c.user.id, second: run.createdBy !== c.user.id && run.submittedBy !== c.user.id, hidden: hiddenIn(c, i.id), others: ['draft', 'waiting'].includes(run.status) ? others(c.db, run) : [],
      groups: c.db.all<{ clientId: number; clientName: string; state: Item['state']; count: number; size: number }>(`SELECT i.clientId, m.name AS clientName, i.state, COUNT(*) AS count, SUM(i.size) AS size FROM ${from} JOIN clients m ON m.id = i.clientId WHERE ${where} GROUP BY i.clientId, i.state ORDER BY m.name, i.state`, { id: i.id }),
      items: c.db.all<Item & { clientName: string; bin: number }>(
        `SELECT i.documentId, i.clientId, m.name AS clientName, i.name, i.kind, i.date, i.keepUntil, i.size, i.sha, i.state, i.reason, d.deletedAt IS NOT NULL AS bin FROM ${from} JOIN clients m ON m.id = i.clientId WHERE ${where} AND ($clientId IS NULL OR i.clientId = $clientId) AND ($state IS NULL OR i.state = $state) ORDER BY i.state = 'kept' DESC, m.name, i.date, i.documentId LIMIT $limit OFFSET $offset`,
        { ...at, limit: i.limit, offset: i.offset },
      ),
      count: c.db.value<number>(`SELECT COUNT(*) FROM ${from} WHERE ${where} AND ($clientId IS NULL OR i.clientId = $clientId) AND ($state IS NULL OR i.state = $state)`, at) ?? 0,
    }
  }),

  /** Lists everything whose period is over, or only the chosen papers. */
  startDisposal: self({ ids: zIds.optional(), clientId: zId.optional(), note: short(200).default('') }, (c, i) => {
    const [clients, sight] = [deletable(c), sightAllSql(c)]
    if (!clients || !sight) throw new AppError('Dafür fehlt Ihnen das Recht, Belege festzuschreiben.', undefined, 403)
    const chosen = `d.clientId IN (${clients})${i.clientId ? ` AND d.clientId = ${i.clientId}` : ''}${i.ids ? ` AND d.id IN (${i.ids.join(',')})` : ''}`
    if (i.ids) requireOver(c, i.ids, `${chosen} AND ${sight}`)
    const seen = new Set(c.db.all<{ id: number }>(`SELECT d.id FROM documents d WHERE ${chosen} AND d.keepUntil < ? AND ${sight}`, [today()]).map((r) => r.id))
    const taken = new Set(c.db.all<{ id: number }>("SELECT i.documentId AS id FROM documentDisposalItems i JOIN documentDisposals r ON r.id = i.disposalId WHERE r.status IN ('draft','waiting','released')").map((r) => r.id))
    const proof = proofs(c.db)
    const doubt = doubts(c.db)
    const skipped = new Map<string, number>()
    const rows: { paper: Paper; doubt: string | null }[] = []
    for (const p of papers(c.db, chosen)) {
      const reason = barred(p, proof) ?? (seen.has(p.id) ? null : 'beschränkt, für Sie nicht sichtbar') ?? (taken.has(p.id) ? 'steht schon in einem offenen Löschlauf' : null)
      if (reason) skipped.set(reason, (skipped.get(reason) ?? 0) + 1)
      // Whoever picks a paper by hand has looked at it.
      else rows.push({ paper: p, doubt: i.ids ? null : doubt(p) })
    }
    if (rows.length === 0) throw new AppError(skipped.size > 0 ? `Nichts lässt sich löschen: ${[...skipped.keys()].join(', ')}.` : 'Bei keinem Dokument ist die Aufbewahrungsfrist vorbei.')
    const id = c.db.insert('documentDisposals', { year: year(today()), note: i.note || null, skipped: JSON.stringify([...skipped].map(([reason, count]) => ({ reason, count }))), createdAt: new Date().toISOString(), createdBy: c.user.id })
    for (const { paper: p, doubt: reason } of rows) c.db.insert('documentDisposalItems', { disposalId: id, documentId: p.id, clientId: p.clientId, name: p.name, kind: p.kind, date: p.date, keepUntil: p.keepUntil, size: p.size, sha: p.sha, state: reason ? 'kept' : 'listed', reason })
    c.audit('start', 'disposal', id, { count: rows.length })
    return id
  }),
  /** Takes papers off the list, with the reason, or puts them back while the list is being made. */
  keepInDisposal: self({ id: zId, ids: zIds, reason: short(200).nullable() }, (c, i) => {
    const run = runOf(c, i.id)
    if (!['draft', 'waiting'].includes(run.status)) throw new AppError('Dieser Löschlauf ist abgeschlossen.')
    if (i.reason === null && run.status === 'waiting') throw new AppError('Die Liste ist schon geprüft. Zum Ergänzen bitte zuerst zurückgeben.')
    if (i.reason === '') throw new AppError('Bitte den Grund nennen.', 'reason')
    const { changes } = c.db.run(`UPDATE documentDisposalItems SET state = $state, reason = $reason WHERE disposalId = $id AND state <> 'deleted' AND documentId IN (SELECT i.documentId FROM ${from} WHERE i.disposalId = $id AND i.documentId IN (${i.ids.join(',')}) AND ${visible(c)})`, { id: i.id, state: i.reason === null ? 'listed' : 'kept', reason: i.reason })
    c.audit(i.reason === null ? 'list' : 'keep', 'disposal', i.id, { ids: i.ids, reason: i.reason })
    return changes
  }),
  submitDisposal: self({ id: zId, checked: z.boolean() }, (c, i) => {
    const run = runOf(c, i.id)
    if (run.status !== 'draft') throw new AppError('Diese Liste wartet nicht auf die Prüfung.')
    if (!i.checked) throw new AppError('Bitte bestätigen, dass Sie die Liste geprüft haben.', 'checked')
    if (hiddenIn(c, i.id, "'listed'") > 0) throw new AppError('Einen Teil der Liste dürfen Sie nicht sehen. Prüfen kann, wer alles sieht.', undefined, 403)
    if (!c.db.value("SELECT 1 FROM documentDisposalItems WHERE disposalId = ? AND state = 'listed' LIMIT 1", [i.id])) throw new AppError('Auf der Liste steht nichts mehr zum Löschen.')
    c.db.update('documentDisposals', i.id, { status: 'waiting', submittedAt: new Date().toISOString(), submittedBy: c.user.id })
    c.audit('submit', 'disposal', i.id)
    for (const { id: userId } of others(c.db, { ...run, submittedBy: c.user.id })) notify(c.db, { userId, title: `${c.user.name} bittet um Freigabe eines Löschlaufs`, text: 'Die Aufbewahrungsfristen sind vorbei. Erst nach Ihrer Freigabe wird gelöscht.', href: href(i.id) })
    return true
  }),
  /** Back to the person who made the list. */
  returnDisposal: self({ id: zId, reason: short(300).min(3, 'Bitte den Grund nennen') }, (c, i) => {
    const run = runOf(c, i.id)
    if (run.status !== 'waiting') throw new AppError('Dieser Löschlauf wartet nicht auf eine Freigabe.')
    c.db.update('documentDisposals', i.id, { status: 'draft', submittedAt: null, submittedBy: null })
    c.audit('return', 'disposal', i.id, { reason: i.reason })
    for (const userId of new Set([run.createdBy, run.submittedBy])) if (userId) notify(c.db, { userId, title: `${c.user.name} hat einen Löschlauf zurückgegeben`, text: i.reason, href: href(i.id), except: c.user.id })
    return true
  }),
  cancelDisposal: self({ id: zId }, (c, i) => {
    const run = runOf(c, i.id)
    if (!['draft', 'waiting'].includes(run.status)) throw new AppError('Dieser Löschlauf lässt sich nicht mehr abbrechen.')
    c.db.update('documentDisposals', i.id, { status: 'cancelled' })
    c.audit('cancel', 'disposal', i.id)
    return true
  }),
  /** The second pair of eyes. Deleting starts at once and cannot be undone. */
  releaseDisposal: self({ id: zId }, (c, i) => {
    const run = runOf(c, i.id)
    if (run.status !== 'waiting') throw new AppError(run.status === 'draft' ? 'Die Liste ist noch nicht fertig geprüft.' : 'Dieser Löschlauf wartet nicht auf eine Freigabe.')
    if (hiddenIn(c, i.id, "'listed'") > 0) throw new AppError('Einen Teil der Liste dürfen Sie nicht sehen. Freigeben kann, wer alles sieht.', undefined, 403)
    const own = run.createdBy === c.user.id || run.submittedBy === c.user.id
    if (own && others(c.db, run).length > 0) throw new AppError('Freigeben muss eine zweite Person.')
    c.db.update('documentDisposals', i.id, { status: 'released', releasedAt: new Date().toISOString(), releasedBy: c.user.id, alone: own })
    c.audit('release', 'disposal', i.id, { alone: own })
    setTimeout(() => void runDisposals(c.db).catch((error) => console.error('documents.disposal', error)), 0)
    return true
  }),

  /** Whatever the period says: this paper stays until the hold is lifted, also in the bin. */
  setHold: client('belege:write', { ids: z.array(zId).min(1).max(500), reason: short(300).nullable() }, (c, i) => {
    requireStaff(c)
    if (i.reason !== null && i.reason.length < 3) throw new AppError('Bitte den Grund nennen, zum Beispiel „Rechtsstreit“.', 'reason')
    if (i.reason === null && !c.can('belege:commit')) throw new AppError('Eine Löschsperre aufheben darf nur, wer das Recht zum Festschreiben hat.', undefined, 403)
    for (const id of i.ids) {
      const doc = readDoc(c, id, true)
      c.db.update('documents', id, i.reason === null ? { hold: null, holdBy: null, holdAt: null } : { hold: i.reason, holdBy: c.user.id, holdAt: new Date().toISOString() })
      c.audit(i.reason === null ? 'unhold' : 'hold', 'document', id, { reason: i.reason ?? doc.hold })
    }
    return i.ids.length
  }),
  saveLongVouchers: client('belege:commit', { on: z.boolean() }, (c, i) => {
    requireStaff(c)
    saveClientSetting(c.db, c.clientId, 'retention', { longVouchers: i.on })
    for (const doc of c.db.all<Doc>("SELECT id, clientId, kind, typeId, date, createdAt FROM documents WHERE clientId = ? AND kind IN ('invoice_in','invoice_out','receipt','cash','bank','payroll')", [c.clientId])) c.db.update('documents', doc.id, { keepUntil: retentionFor(c.db, doc) })
    c.audit('retention', 'client', c.clientId, i)
    return true
  }),
}

function requireOver(c: Ctx, ids: number[], sight: string): void {
  const rows = c.db.all<{ name: string; keepUntil: string | null }>(`SELECT COALESCE(d.title, d.name) AS name, d.keepUntil FROM documents d WHERE ${sight}`)
  if (rows.length < new Set(ids).size) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
  const early = rows.find((r) => !r.keepUntil || r.keepUntil >= today())
  if (early) throw new AppError(`„${early.name}“: Die Aufbewahrungsfrist läuft bis ${early.keepUntil ? formatDate(early.keepUntil) : 'auf Weiteres'}. Vorher lässt sich nichts endgültig löschen (§ 147 AO).`)
}

const working = new WeakMap<Db, Promise<void>>()
/** Carries out what is released, in small steps so that everybody else can go on working. Goes on after a restart. */
export function runDisposals(db: Db): Promise<void> {
  const busy = working.get(db)
  if (busy) return busy
  const work = (async () => {
    for (const run of db.all<Run>("SELECT * FROM documentDisposals WHERE status = 'released' ORDER BY id")) await carryOut(db, run)
  })().finally(() => working.delete(db))
  working.set(db, work)
  return work
}
async function carryOut(db: Db, run: Run): Promise<void> {
  for (;;) {
    const items = db.all<Item>("SELECT * FROM documentDisposalItems WHERE disposalId = ? AND state = 'listed' LIMIT 100", [run.id])
    if (items.length === 0) break
    const gone = db.tx(() => {
      const now = new Map(papers(db, `d.id IN (${items.map((i) => i.documentId).join(',')})`).map((p) => [p.id, p]))
      const proof = proofs(db)
      return items.flatMap((item) => {
        const paper = now.get(item.documentId)
        const against = !paper ? 'gibt es nicht mehr oder ist wieder aufzubewahren' : paper.sha !== item.sha ? 'seit der Prüfung geändert' : barred(paper, proof)
        const files = against ? null : erase(db, item, run)
        db.run('UPDATE documentDisposalItems SET state = $state, reason = $reason, name = $name WHERE disposalId = $id AND documentId = $documentId', files ? { id: run.id, documentId: item.documentId, state: 'deleted', reason: null, name: '' } : { id: run.id, documentId: item.documentId, state: 'kept', reason: against ?? 'hängt noch an einem anderen Vorgang', name: item.name })
        return files ?? []
      })
    })
    forgetBytes(db, gone)
    await Bun.sleep(0)
  }
  finish(db, run)
}
/** Null: something else still needs the document. */
function erase(db: Db, item: Item, run: Run): string[] | null {
  try {
    return db.tx(() => {
      for (const table of links) db.run(`DELETE FROM ${table} WHERE documentId = ?`, [item.documentId])
      const files = eraseDocument(db, item.documentId)
      writeAudit(db, run.releasedBy, item.clientId, 'dispose', 'document', item.documentId, { run: run.id, kind: item.kind, keepUntil: item.keepUntil, sha: item.sha })
      return files
    })
  } catch (error) {
    console.error('documents.disposal', item.documentId, error)
    return null
  }
}
/** Closes the proof: what is gone, and a checksum over everything in it. */
export function seal(db: Db, run: Run, doneAt = new Date().toISOString()): { deleted: number; kept: number } {
  const items = db.all<Item>('SELECT documentId, clientId, kind, date, keepUntil, size, sha, state, reason FROM documentDisposalItems WHERE disposalId = ? ORDER BY documentId', [run.id])
  const gone = items.filter((i) => i.state === 'deleted')
  const head = [run.id, run.year, run.createdAt, run.createdBy, run.submittedAt, run.submittedBy, run.releasedAt, run.releasedBy, run.alone, doneAt]
  db.update('documentDisposals', run.id, { status: 'done', doneAt, deleted: gone.length, bytes: gone.reduce((n, i) => n + i.size, 0), hash: createHash('sha256').update(JSON.stringify([head, items.map((i) => Object.values(i))])).digest('hex') })
  return { deleted: gone.length, kept: items.length - gone.length }
}
function finish(db: Db, run: Run): void {
  db.tx(() => {
    const result = seal(db, run)
    writeAudit(db, run.releasedBy, null, 'done', 'disposal', run.id, result)
    for (const userId of new Set([run.createdBy, run.releasedBy])) if (userId) notify(db, { userId, title: `Löschlauf ${run.year} fertig: ${result.deleted} ${result.deleted === 1 ? 'Dokument' : 'Dokumente'} gelöscht`, text: 'Das Löschprotokoll liegt bereit.', href: href(run.id) })
  })
}

/** Once a year, in the first days of January. */
export function remindDisposal(db: Db, day = today()): void {
  if (getSetting(db, 'documentDisposal', 0) >= year(day)) return
  setSetting(db, 'documentDisposal', year(day))
  for (const { id } of db.all<{ id: number }>("SELECT id FROM users WHERE active = 1 AND kind = 'staff'")) {
    const user = loadUser(db, id)!
    if (!isChief(user)) continue
    const count = db.value<number>('SELECT COUNT(*) FROM documents WHERE keepUntil < ? AND clientId IN (SELECT value FROM json_each(?))', [day, JSON.stringify(visibleClients(db, user, 'belege:read'))]) ?? 0
    if (count > 0) notify(db, { userId: id, title: `Bei ${count === 1 ? 'einem Dokument' : `${count} Dokumenten`} ist die Aufbewahrungsfrist vorbei`, text: 'Bitte die Löschliste prüfen.', href: '/dokumente?bereich=aufbewahrung' })
  }
}

const states = { listed: 'zum Löschen', kept: 'behalten', deleted: 'gelöscht' }
export const disposalRoutes = {
  /** The proof as a table: what was deleted, when, by whom, without names of files. */
  'GET /document-disposals/:id': (c: RouteCtx) => {
    const run = runOf(c, Number(c.params.id))
    const name = (id: number | null) => (id ? (c.db.value<string>('SELECT name FROM users WHERE id = ?', [id]) ?? String(id)) : '')
    const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) : '')
    const items = c.db.all<Item & { number: number; clientName: string }>(`SELECT i.*, m.number, m.name AS clientName FROM ${from} JOIN clients m ON m.id = i.clientId WHERE i.disposalId = ? AND ${visible(c)} ORDER BY m.number, i.date, i.documentId`, [run.id])
    const rows: Cell[][] = items.map((i) => [i.documentId, i.number, i.clientName, documentKinds[i.kind], formatDate(i.date), formatDate(i.keepUntil), i.size, i.sha, states[i.state], i.reason ?? ''])
    rows.push([], ['Löschlauf', `${run.year}, Nr. ${run.id}`], ['Liste erstellt', `${at(run.createdAt)}, ${name(run.createdBy)}`], ['Liste geprüft', run.submittedAt ? `${at(run.submittedAt)}, ${name(run.submittedBy)}` : ''], ['Freigegeben', run.releasedAt ? `${at(run.releasedAt)}, ${name(run.releasedBy)}${run.alone ? ' (allein, keine zweite Person mit dem Recht)' : ''}` : ''], ['Gelöscht', run.doneAt ? `${at(run.doneAt)}, ${run.deleted} Dokumente` : ''], ['Grundlage', '§ 147 Abs. 3 und 4 AO, § 257 HGB'], ['Prüfsumme', run.hash ?? ''])
    return fileResponse(new TextEncoder().encode(csv(['Dokument', 'Mandant Nr.', 'Mandant', 'Art', 'Datum', 'Aufbewahrt bis', 'Bytes', 'SHA-256', 'Ergebnis', 'Grund'], rows)), `Löschprotokoll ${run.year}-${run.id}.csv`, 'text/csv')
  },
}
