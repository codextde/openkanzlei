import { z } from 'zod'
import { addDays, today } from '../../../core/dates.ts'
import { isChief, madeHere, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { AppError, client, type Ctx, firm, self, type User, zId } from '../../module.ts'
import { berlinDay, readRow, readRows } from '../../rows.ts'
import { type DocumentKind, documentKinds } from '../files/service.ts'
import { notify, tell } from '../portal/service.ts'
import { mayRead, readDoc, requireStaff, sightAllSql } from './access.ts'
import { mineOf, type StepView } from './approvals.ts'
import { zKind } from './shapes.ts'
import { membersOf } from './sharing.ts'
import type { Doc } from './store.ts'
import { type Seat, seatOf } from './substitutes.ts'

/** A round trip for papers that are not invoices: contracts, payslips, letters. Several stages, one after the other. */
export interface Stage {
  name: string
  /** work: do something and pass it on. sign: say yes with one's name to exactly this file. */
  mode: 'work' | 'sign'
  people: number[]
  groups: number[]
  /** 0: everybody. */
  needed: number
  /** Days from the opening of the stage. */
  days: number | null
}
interface FlowRow {
  id: number
  name: string
  clientId: number | null
  kinds: string
  typeIds: string
  auto: number
  stages: string
  archived: number
}
export interface Flow extends Omit<FlowRow, 'kinds' | 'typeIds' | 'stages' | 'auto' | 'archived'> {
  kinds: DocumentKind[]
  typeIds: number[]
  auto: boolean
  stages: Stage[]
}
const flowOf = ({ archived: _, ...r }: FlowRow): Flow => ({ ...r, kinds: json(r.kinds, []), typeIds: json(r.typeIds, []), stages: json(r.stages, []), auto: Boolean(r.auto) })
/** A flow somebody made at one site is for the clients of that site. */
export const flowsFor = (db: Db, doc: Pick<Doc, 'clientId' | 'kind' | 'typeId'>): Flow[] =>
  readRows('Freigabeweg', db.all<FlowRow>(`SELECT f.* FROM documentFlows f LEFT JOIN users u ON u.id = f.createdBy WHERE f.archived = 0 AND (f.clientId = $clientId OR (f.clientId IS NULL AND (u.siteId IS NULL OR u.siteId = (SELECT siteId FROM clients WHERE id = $clientId))))
    ORDER BY f.clientId IS NULL, f.name`, { clientId: doc.clientId }), flowOf)
    .filter((f) => (f.kinds.length === 0 && f.typeIds.length === 0) || f.kinds.includes(doc.kind) || (doc.typeId !== null && f.typeIds.includes(doc.typeId)))

interface StepRow {
  id: number
  runId: number
  position: number
  name: string
  mode: Stage['mode']
  needed: number
  people: string
  groups: string
  days: number | null
  status: 'waiting' | 'open' | 'done' | 'rejected' | 'cancelled'
  openedAt: string | null
  due: string | null
  finishedAt: string | null
}
const label = (doc: Pick<Doc, 'title' | 'partnerName' | 'name'>) => doc.title ?? doc.partnerName ?? doc.name
const page = (doc: Pick<Doc, 'clientId' | 'id'>) => `/m/${doc.clientId}/dokumente?dokument=${doc.id}`

export function startRun(db: Db, doc: Doc, flow: Flow, userId: number | null, note: string | null = null): number {
  if (doc.kind === 'invoice_in') throw new AppError('Für Eingangsrechnungen gibt es die Rechnungsfreigabe.')
  if (doc.deletedAt) throw new AppError('Dieses Dokument liegt im Papierkorb.')
  if (db.value("SELECT 1 FROM documentRuns WHERE documentId = ? AND status = 'open'", [doc.id])) throw new AppError(`„${label(doc)}“ ist schon in einem Umlauf.`)
  const runId = db.insert('documentRuns', { clientId: doc.clientId, documentId: doc.id, flowId: flow.id, name: flow.name, note, startedAt: new Date().toISOString(), startedBy: userId })
  flow.stages.forEach((s, position) => void db.insert('documentRunSteps', { runId, position, name: s.name, mode: s.mode, needed: s.needed, people: JSON.stringify(s.people), groups: JSON.stringify(s.groups), days: s.days }))
  writeAudit(db, userId, doc.clientId, 'runStart', 'document', doc.id, { step: flow.name, reason: note })
  openNext(db, doc, runId)
  return runId
}

/** Groups are looked up when the stage opens, so that whoever joined meanwhile is asked too. */
function openNext(db: Db, doc: Doc, runId: number): boolean {
  const next = db.one<StepRow>("SELECT * FROM documentRunSteps WHERE runId = ? AND status = 'waiting' ORDER BY position LIMIT 1", [runId])
  if (!next) return false
  const people = [...new Set([...json<number[]>(next.people, []), ...json<number[]>(next.groups, []).flatMap((g) => membersOf(db, g))])].filter((id) => mayRead(db, id, doc))
  if (people.length === 0 || people.length < next.needed) throw new AppError(`Für „${next.name}“ sind zu wenige Personen da, die dieses Dokument sehen dürfen.`)
  const due = next.days === null ? null : addDays(today(), next.days)
  db.update('documentRunSteps', next.id, { status: 'open', openedAt: new Date().toISOString(), due, people: JSON.stringify(people) })
  tell(db, people, { clientId: doc.clientId!, title: `${next.name}: ${label(doc)}`, href: page(doc) }, (id) => mayRead(db, id, doc))
  return true
}

const votesOf = (db: Db, stepId: number) => db.all<Seat>('SELECT userId, forUserId FROM documentRunVotes WHERE stepId = ?', [stepId])
/** When everybody who was asked has left, the head of the firm keeps things moving. */
function seatIn(db: Db, step: StepRow, user: User): Seat | null {
  const people = json<number[]>(step.people, [])
  const votes = votesOf(db, step.id)
  const alone = !people.some((id) => db.value('SELECT 1 FROM users WHERE id = ? AND active = 1', [id]))
  return seatOf(db, people, votes, user.id) ?? (alone && isChief(user) && !votes.some((v) => v.userId === user.id) ? { userId: user.id, forUserId: null } : null)
}

export function decide(db: Db, doc: Doc, stepId: number, user: User, yes: boolean, comment: string | null): void {
  const step = db.one<StepRow>("SELECT s.* FROM documentRunSteps s JOIN documentRuns r ON r.id = s.runId WHERE s.id = ? AND r.documentId = ? AND s.status = 'open'", [stepId, doc.id])
  if (!step) throw new AppError('Diese Stufe wartet auf niemanden mehr.')
  const seat = seatIn(db, step, user)
  if (!seat) throw new AppError(votesOf(db, step.id).some((v) => v.userId === user.id) ? 'Sie haben schon entschieden. Hier braucht es noch eine andere Person.' : 'Für diese Stufe sind andere Personen zuständig.', undefined, 403)
  if (!yes && !comment?.trim()) throw new AppError('Bitte kurz sagen, warum.', 'comment')
  const now = new Date().toISOString()
  db.insert('documentRunVotes', { stepId, ...seat, vote: yes ? 'yes' : 'no', comment: comment?.trim() || null, sha: doc.sha, at: now })
  writeAudit(db, user.id, doc.clientId, yes ? (step.mode === 'sign' ? 'runSign' : 'runWork') : 'runReject', 'document', doc.id, { step: step.name, comment, sha: doc.sha, for: seat.forUserId })
  const run = db.one<{ startedBy: number | null }>('SELECT startedBy FROM documentRuns WHERE id = ?', [step.runId])!
  const tellStarter = (title: string, text?: string) => run.startedBy && notify(db, { userId: run.startedBy, clientId: doc.clientId, title, text, href: page(doc), except: user.id })
  if (!yes) {
    db.update('documentRunSteps', stepId, { status: 'rejected', finishedAt: now })
    db.run("UPDATE documentRunSteps SET status = 'cancelled' WHERE runId = ? AND status = 'waiting'", [step.runId])
    db.update('documentRuns', step.runId, { status: 'rejected', finishedAt: now })
    tellStarter(`Zurückgegeben: ${label(doc)}`, comment ?? undefined)
    return
  }
  const done = db.value<number>("SELECT COUNT(*) FROM documentRunVotes WHERE stepId = ? AND vote = 'yes'", [stepId]) ?? 0
  if (done < (step.needed || json<number[]>(step.people, []).length)) return
  db.update('documentRunSteps', stepId, { status: 'done', finishedAt: now })
  if (openNext(db, doc, step.runId)) return
  db.update('documentRuns', step.runId, { status: 'done', finishedAt: now })
  writeAudit(db, user.id, doc.clientId, 'runDone', 'document', doc.id)
  tellStarter(`Umlauf fertig: ${label(doc)}`)
}

export function cancelRuns(db: Db, doc: Pick<Doc, 'id' | 'clientId'>, userId: number | null): number {
  const runs = db.all<{ id: number }>("SELECT id FROM documentRuns WHERE documentId = ? AND status = 'open'", [doc.id])
  for (const { id } of runs) {
    db.run("UPDATE documentRunSteps SET status = 'cancelled' WHERE runId = ? AND status IN ('waiting','open')", [id])
    db.update('documentRuns', id, { status: 'cancelled', finishedAt: new Date().toISOString() })
    writeAudit(db, userId, doc.clientId, 'runCancel', 'document', doc.id)
  }
  return runs.length
}

/** Starts the flow that belongs to this kind of paper by itself, once per document. */
export function autoRun(db: Db, documentId: number): void {
  const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ? AND deletedAt IS NULL', [documentId])
  if (!doc || doc.clientId === null || doc.kind === 'invoice_in' || doc.readState === 'waiting') return
  const flow = flowsFor(db, doc).find((f) => f.auto)
  if (!flow || db.value('SELECT 1 FROM documentRuns WHERE documentId = ? LIMIT 1', [doc.id])) return
  try {
    db.tx(() => startRun(db, doc, flow, null))
  } catch (error) {
    // Without people nothing starts; the document stays in the archive and can be sent round by hand.
    if (!(error instanceof AppError)) throw error
  }
}

/** Once a day: whatever is due or waits longer than three days. */
export function remindRuns(db: Db): void {
  const limit = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const failed = new Failures('Erinnerung an offene Umläufe')
  for (const s of db.all<StepRow & { documentId: number }>(`SELECT s.*, r.documentId FROM documentRunSteps s JOIN documentRuns r ON r.id = s.runId JOIN documents d ON d.id = r.documentId WHERE s.status = 'open' AND d.deletedAt IS NULL AND (COALESCE(s.remindedAt, s.openedAt) < ? OR (s.due <= ? AND ${berlinDay('COALESCE(s.remindedAt, s.openedAt)')} < s.due))`, [limit, today()])) {
    const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ?', [s.documentId])!
    try {
      const people = readRow('Stufe eines Umlaufs', s, (r) => JSON.parse(r.people) as number[])
      const taken = new Set(votesOf(db, s.id).map((v) => v.forUserId ?? v.userId))
      tell(db, people.filter((id) => !taken.has(id)), { clientId: doc.clientId!, title: `Erinnerung, ${s.name}: ${label(doc)}`, text: s.due && s.due < today() ? 'Die Frist ist schon vorbei.' : undefined, href: page(doc) }, (id) => mayRead(db, id, doc))
      db.update('documentRunSteps', s.id, { remindedAt: new Date().toISOString() })
    } catch (error) {
      failed.add(doc.clientId!, error)
    }
  }
  failed.report(db)
}

export interface RunView {
  id: number
  name: string
  status: 'open' | 'done' | 'rejected' | 'cancelled'
  note: string | null
  startedAt: string
  by: string | null
  finishedAt: string | null
  steps: (Omit<StepRow, 'people' | 'groups' | 'runId' | 'days'> & { people: { id: number; name: string }[]; mine: StepView['mine']; votes: { userId: number; name: string; forName: string | null; vote: 'yes' | 'no'; comment: string | null; at: string; /** The file was replaced after this. */ outdated: boolean }[] })[]
}
export function runsOf(db: Db, doc: Pick<Doc, 'id' | 'sha'>, user: User): RunView[] {
  const names = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]))
  return db.all<Omit<RunView, 'steps' | 'by'> & { startedBy: number | null }>('SELECT * FROM documentRuns WHERE documentId = ? ORDER BY id DESC', [doc.id]).map((r) => ({
    id: r.id, name: r.name, status: r.status, note: r.note, startedAt: r.startedAt, by: r.startedBy ? (names.get(r.startedBy) ?? null) : null, finishedAt: r.finishedAt,
    steps: db.all<StepRow>('SELECT * FROM documentRunSteps WHERE runId = ? ORDER BY position', [r.id]).map((s) => {
      const { people, groups, runId: _, days: __, ...rest } = s
      const waiting = s.status === 'waiting' ? [...json<number[]>(people, []), ...json<number[]>(groups, []).flatMap((g) => membersOf(db, g))] : json<number[]>(people, [])
      return {
        ...rest, people: [...new Set(waiting)].map((id) => ({ id, name: names.get(id) ?? 'Unbekannt' })), mine: s.status === 'open' ? mineOf(seatIn(db, s, user), names) : null,
        votes: db.all<{ userId: number; forUserId: number | null; vote: 'yes' | 'no'; comment: string | null; at: string; sha: string }>('SELECT * FROM documentRunVotes WHERE stepId = ? ORDER BY id', [s.id]).map(({ sha, forUserId, ...v }) => ({ ...v, name: names.get(v.userId) ?? 'Unbekannt', forName: forUserId ? (names.get(forUserId) ?? null) : null, outdated: s.mode === 'sign' && sha !== doc.sha })),
      }
    }),
  }))
}

const zStage = z.object({ name: z.string().trim().min(2, 'Name der Stufe fehlt').max(60), mode: z.enum(['work', 'sign']), people: z.array(zId).max(50), groups: z.array(zId).max(20), needed: z.number().int().min(0).max(5), days: z.number().int().min(0).max(365).nullable() })

function openRuns(c: Ctx, state: 'open' | 'finished') {
  const sight = sightAllSql(c)
  if (!sight) return []
  return c.db
    .all<{ id: number; stepId: number | null; name: string; status: RunView['status']; stepName: string | null; mode: Stage['mode'] | null; due: string | null; startedAt: string; finishedAt: string | null; documentId: number; title: string | null; fileName: string; partnerName: string | null; kind: DocumentKind; clientId: number; clientName: string }>(
      `SELECT r.id, s.id AS stepId, r.name, r.status, s.name AS stepName, s.mode, s.due, r.startedAt, r.finishedAt, d.id AS documentId, d.title, d.name AS fileName, d.partnerName, d.kind, m.id AS clientId, m.name AS clientName FROM documentRuns r
       JOIN documents d ON d.id = r.documentId JOIN clients m ON m.id = d.clientId LEFT JOIN documentRunSteps s ON s.runId = r.id AND s.status = 'open'
       WHERE ${sight} AND d.deletedAt IS NULL AND ${state === 'open' ? "r.status = 'open'" : "r.status <> 'open'"} ORDER BY ${state === 'open' ? "COALESCE(s.due, '9999'), r.id" : 'r.finishedAt DESC'} LIMIT 300`,
    )
    .map((r) => {
      const step = r.stepId === null ? null : c.db.one<StepRow>('SELECT * FROM documentRunSteps WHERE id = ?', [r.stepId])
      const taken = step ? new Set(votesOf(c.db, step.id).map((v) => v.forUserId ?? v.userId)) : null
      const people = step ? json<number[]>(step.people, []).filter((id) => !taken!.has(id)).map((id) => c.db.value<string>('SELECT name FROM users WHERE id = ?', [id]) ?? '') : []
      return { ...r, title: r.title ?? r.partnerName ?? r.fileName, people, mine: step !== null && seatIn(c.db, step, c.user) !== null }
    })
}

/** One made for a client is only for people who may read the documents of this client. */
const mayUse = (c: Ctx, flow: { clientId: number | null } | null): boolean => flow !== null && (flow.clientId === null || c.can('belege:read', flow.clientId))
const flowHere = (c: Ctx, id: number): boolean => mayUse(c, c.db.one<{ clientId: number | null }>(`SELECT clientId FROM documentFlows WHERE id = ? AND archived = 0 AND ${madeHere(c.user, 'createdBy')}`, [id]))

export const flowApi = {
  documentFlows: self({}, (c) => {
    if (c.user.kind !== 'staff') return []
    const names = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM clients').map((m) => [m.id, m.name]))
    return readRows('Freigabeweg', c.db.all<FlowRow>(`SELECT * FROM documentFlows WHERE archived = 0 AND ${madeHere(c.user, 'createdBy')} ORDER BY name`), flowOf).filter((f) => mayUse(c, f)).map((f) => ({ ...f, stages: f.stages.map((s) => ({ ...s, who: [...s.groups.map((id) => c.db.value<string>('SELECT name FROM documentGroups WHERE id = ?', [id])), ...s.people.map((id) => c.db.value<string>('SELECT name FROM users WHERE id = ?', [id]))].filter((n) => n !== null) })), clientName: f.clientId ? (names.get(f.clientId) ?? null) : null }))
  }),
  saveDocumentFlow: firm('kanzlei:write', { id: zId.nullable().default(null), name: z.string().trim().min(2, 'Name fehlt').max(80), clientId: zId.nullable(), kinds: z.array(zKind).max(20), typeIds: z.array(zId).max(50), auto: z.boolean(), stages: z.array(zStage).min(1, 'Bitte mindestens eine Stufe anlegen').max(8) }, (c, { id, ...i }) => {
    if (i.kinds.includes('invoice_in')) throw new AppError('Für Eingangsrechnungen gibt es die Rechnungsfreigabe.', 'kinds')
    if (i.auto && i.kinds.length + i.typeIds.length === 0) throw new AppError('Von selbst starten kann ein Umlauf nur für bestimmte Arten von Dokumenten.', 'kinds')
    if (i.clientId && !c.can('belege:read', i.clientId)) throw new AppError('Diesen Mandanten gibt es nicht.', 'clientId', 404)
    for (const s of i.stages) {
      const people = new Set([...s.people, ...s.groups.flatMap((g) => membersOf(c.db, g))])
      if (people.size === 0) throw new AppError(`Bei „${s.name}“ fehlt eine Person oder Gruppe.`, 'stages')
      if (people.size < s.needed) throw new AppError(`„${s.name}“ braucht mindestens ${s.needed} Personen.`, 'stages')
    }
    const row = { name: i.name, clientId: i.clientId, kinds: JSON.stringify(i.kinds), typeIds: JSON.stringify(i.typeIds), auto: i.auto, stages: JSON.stringify(i.stages) }
    if (id && !flowHere(c, id)) throw new AppError('Diesen Umlauf gibt es nicht mehr.')
    const saved = id ? (c.db.update('documentFlows', id, row), id) : c.db.insert('documentFlows', { ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('save', 'documentFlow', saved, i)
    return saved
  }),
  /** Runs that were started go on; new ones do not start. */
  removeDocumentFlow: firm('kanzlei:write', { id: zId }, (c, i) => {
    if (!flowHere(c, i.id)) throw new AppError('Diesen Umlauf gibt es nicht mehr.', undefined, 404)
    c.audit('delete', 'documentFlow', i.id)
    return c.db.update('documentFlows', i.id, { archived: 1 }) > 0
  }),
  documentRuns: self({ state: z.enum(['open', 'finished']).default('open') }, (c, i) => (c.user.kind === 'staff' ? openRuns(c, i.state) : [])),

  flowsFor: client('belege:read', { id: zId }, (c, i) => {
    requireStaff(c)
    return flowsFor(c.db, readDoc(c, i.id)).map(({ id, name, stages }) => ({ id, name, stages: stages.map((s) => s.name) }))
  }),
  startRun: client('belege:write', { ids: z.array(zId).min(1).max(100), flowId: zId, note: z.string().trim().max(500).nullable().default(null) }, (c, i) => {
    requireStaff(c)
    for (const id of i.ids) {
      const doc = readDoc(c, id)
      const flow = flowsFor(c.db, doc).find((f) => f.id === i.flowId)
      if (!flow) throw new AppError(`Dieser Umlauf ist nicht für ${documentKinds[doc.kind]} gedacht.`)
      startRun(c.db, doc, flow, c.user.id, i.note)
    }
    return i.ids.length
  }),
  decideRun: client('belege:read', { id: zId, stepId: zId, yes: z.boolean(), comment: z.string().trim().max(1000).nullable().default(null) }, (c, i) => {
    decide(c.db, readDoc(c, i.id), i.stepId, c.user, i.yes, i.comment)
    return true
  }),
  cancelRun: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    if (cancelRuns(c.db, readDoc(c, i.id), c.user.id) === 0) throw new AppError('Dieses Dokument ist in keinem Umlauf.')
    return true
  }),
}
