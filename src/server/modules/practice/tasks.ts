import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type ProcedureStep, stepsFor } from '../../../core/practice/procedures.ts'
import { nextDue, nextPeriod, periodLabel, type Repeat } from '../../../core/practice/schedule.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, fileResponse, firm, type RouteCtx, zDate, zId } from '../../module.ts'
import { repeats, taskStates } from './kinds.ts'
import { firmReport } from './pdf.ts'
import { procedure } from './procedures.ts'
import { inOffice, inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'
import { standInNote, workOf } from './standIn.ts'

export interface TaskRow {
  id: number
  clientId: number | null
  engagementId: number | null
  title: string
  text: string | null
  status: keyof typeof taskStates
  important: number
  userId: number | null
  due: string | null
  link: string | null
  repeat: Repeat | null
  procedureKey: string | null
  procedureVersion: number | null
  period: string | null
  nextId: number | null
  ref: string | null
  createdAt: string
  createdBy: number | null
  doneAt: string | null
  doneBy: number | null
}
export interface StepRow {
  id: number
  taskId: number
  position: number
  title: string
  hint: string | null
  role: string | null
  link: string | null
  required: number
  state: 'done' | 'skipped' | null
  note: string | null
  doneAt: string | null
  doneBy: number | null
}

const load = (c: Ctx, id: number) => rowOf<TaskRow>(c, 'firmTasks', id, 'Diese Aufgabe')
export const logTask = (db: Db, taskId: number, userId: number | null, action: string, text: string | null = null) => void db.insert('taskLog', { taskId, at: new Date().toISOString(), userId, action, text })

export type NewTask = Partial<Pick<TaskRow, 'clientId' | 'engagementId' | 'text' | 'userId' | 'due' | 'link' | 'repeat' | 'procedureKey' | 'procedureVersion' | 'period' | 'ref' | 'important' | 'createdBy'>> & { title: string; steps?: ProcedureStep[] }
export function addTask(db: Db, { steps = [], ...task }: NewTask): number {
  const id = db.insert('firmTasks', { ...task, createdAt: new Date().toISOString() })
  steps.forEach((s, position) => db.insert('taskSteps', { taskId: id, position, title: s.title, hint: s.hint, role: s.role, link: s.link, required: s.required !== false }))
  logTask(db, id, task.createdBy ?? null, 'created')
  return id
}

export function startProcedure(db: Db, key: string, o: Pick<NewTask, 'clientId' | 'engagementId' | 'userId' | 'due' | 'period' | 'repeat' | 'createdBy'>): number {
  const p = procedure(db, key)
  if (p.archived) throw new AppError(`Der Ablauf ${p.name} ist stillgelegt.`)
  const legalForm = o.clientId ? getClient(db, o.clientId).legalForm : null
  return addTask(db, { ...o, title: `${p.name} ${periodLabel(o.period)}`.trim(), procedureKey: p.key, procedureVersion: p.version, steps: stepsFor(p, legalForm) })
}

/** Ticks a task off; a repeating one leaves its successor. */
function finish(c: Ctx, task: TaskRow): number | null {
  const open = c.db.all<{ title: string }>('SELECT title FROM taskSteps WHERE taskId = ? AND required = 1 AND state IS NULL ORDER BY position', [task.id])
  if (open.length) throw new AppError(open.length === 1 ? `Ein Schritt ist noch offen: ${open[0]!.title}` : `${open.length} Schritte sind noch offen, zuerst: ${open[0]!.title}`)
  c.db.update('firmTasks', task.id, { status: 'done', doneAt: new Date().toISOString(), doneBy: c.user.id })
  logTask(c.db, task.id, c.user.id, 'done', standInNote(c, task.userId))
  if (!task.repeat || task.nextId) return null
  const due = nextDue(task.due ?? today(), task.repeat)
  const period = task.period ? nextPeriod(task.period, task.repeat) : null
  // In January the work goes on for the order of the new year.
  const engagementId = (period && task.engagementId && c.db.value<number>('SELECT id FROM engagements WHERE renewedFrom = ? AND year = ?', [task.engagementId, Number(period.slice(0, 4))])) || task.engagementId
  const common = { clientId: task.clientId, engagementId, userId: task.userId, due, period, repeat: task.repeat, createdBy: c.user.id }
  const steps = c.db.all<StepRow>('SELECT * FROM taskSteps WHERE taskId = ? ORDER BY position', [task.id])
  const next = task.procedureKey
    ? startProcedure(c.db, task.procedureKey, common)
    : addTask(c.db, { ...common, title: task.title, text: task.text, link: task.link, important: task.important, steps: steps.map((s) => ({ title: s.title, hint: s.hint ?? undefined, role: s.role ?? undefined, link: s.link ?? undefined, required: Boolean(s.required) })) })
  c.db.update('firmTasks', task.id, { nextId: next })
  return next
}

const names = `c.name AS clientName, c.number AS clientNumber, u.name AS userName, u.initials AS initials,
  (SELECT COUNT(*) FROM taskSteps WHERE taskId = t.id) AS steps, (SELECT COUNT(*) FROM taskSteps WHERE taskId = t.id AND state IS NOT NULL) AS stepsDone, (SELECT COUNT(*) FROM taskLog WHERE taskId = t.id AND action = 'comment') AS comments`
export type TaskView = TaskRow & { clientName: string | null; clientNumber: number | null; userName: string | null; initials: string | null; steps: number; stepsDone: number; comments: number }

export const taskApi = {
  tasks: firm('kanzlei:read', { userId: zId.optional(), clientId: zId.optional(), engagementId: zId.optional(), state: z.enum(['active', 'done']).default('active'), search: z.string().trim().max(100).optional() }, (c, i) =>
    c.db.all<TaskView>(
      `SELECT t.*, ${names} FROM firmTasks t LEFT JOIN clients c ON c.id = t.clientId LEFT JOIN users u ON u.id = t.userId
       WHERE ${inSight('t.clientId', 't.userId, t.createdBy')} AND ($userId IS NULL OR t.userId IN (SELECT value FROM json_each($userId))) AND ($clientId IS NULL OR t.clientId = $clientId) AND ($engagementId IS NULL OR t.engagementId = $engagementId)
         AND (t.status = 'done') = ($state = 'done') AND ($search IS NULL OR t.title LIKE $search OR c.name LIKE $search OR t.text LIKE $search)
       ORDER BY CASE WHEN $state = 'done' THEN t.doneAt END DESC, t.due IS NULL, t.due, t.important DESC, t.id LIMIT $limit`,
      { seen: seen(c), userId: workOf(c, i.userId), clientId: i.clientId, engagementId: i.engagementId, state: i.state, search: i.search ? `%${i.search}%` : null, limit: i.state === 'done' ? 300 : 3000 },
    ),
  ),
  task: firm('kanzlei:read', { id: zId }, (c, i) => {
    rowOf(c, 'firmTasks', i.id, 'Diese Aufgabe', 'read')
    return {
      task: c.db.one<TaskView>(`SELECT t.*, ${names} FROM firmTasks t LEFT JOIN clients c ON c.id = t.clientId LEFT JOIN users u ON u.id = t.userId WHERE t.id = ?`, [i.id])!,
      steps: c.db.all<StepRow & { name: string | null }>('SELECT s.*, u.name FROM taskSteps s LEFT JOIN users u ON u.id = s.doneBy WHERE taskId = ? ORDER BY position', [i.id]),
      log: c.db.all<{ id: number; at: string; action: string; text: string | null; name: string | null }>('SELECT l.id, l.at, l.action, l.text, u.name FROM taskLog l LEFT JOIN users u ON u.id = l.userId WHERE taskId = ? ORDER BY l.id', [i.id]),
    }
  }),
  saveTask: firm(
    'kanzlei:write',
    {
      id: zId.optional(), title: z.string().trim().min(2, 'Bitte benennen').max(200), text: z.string().max(8000).nullable().optional(), clientId: zId.nullable(), engagementId: zId.nullable().optional(), userId: zId.nullable(), due: zDate.nullable(),
      important: z.boolean().default(false), link: z.string().max(200).regex(/^\//, 'Verweise beginnen mit /').nullable().optional(), repeat: z.enum(Object.keys(repeats) as [Repeat]).nullable().default(null), steps: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
    },
    (c, i) => {
      mustSee(c, i.clientId)
      mustBeStaff(c, i.userId)
      if (i.repeat && !i.due) throw new AppError('Eine wiederkehrende Aufgabe braucht einen Termin.', 'due')
      if (i.engagementId && c.db.value('SELECT clientId FROM engagements WHERE id = ?', [i.engagementId]) !== i.clientId) throw new AppError('Der Auftrag gehört zu einem anderen Mandanten.', 'engagementId')
      const row = { title: i.title, text: i.text, clientId: i.clientId, engagementId: i.engagementId, userId: i.userId, due: i.due, link: i.link, repeat: i.repeat }
      if (!i.id) return { id: addTask(c.db, { ...row, important: Number(i.important), createdBy: c.user.id, steps: i.steps?.map((title) => ({ title })) }) }
      const before = load(c, i.id)
      c.db.update('firmTasks', i.id, { ...row, important: i.important })
      if (before.userId !== i.userId) logTask(c.db, i.id, c.user.id, 'assigned', i.userId ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [i.userId]) : 'niemand')
      if (before.due !== i.due) logTask(c.db, i.id, c.user.id, 'due', formatDate(i.due) || 'ohne Termin')
      return { id: i.id }
    },
  ),
  moveTask: firm('kanzlei:write', { id: zId, status: z.enum(Object.keys(taskStates) as [keyof typeof taskStates]) }, (c, i) => {
    const task = load(c, i.id)
    if (task.status === i.status) return { nextId: null }
    if (i.status === 'done') return { nextId: finish(c, task) }
    c.db.run('UPDATE firmTasks SET status = ?, doneAt = NULL, doneBy = NULL WHERE id = ?', [i.status, i.id])
    logTask(c.db, i.id, c.user.id, task.status === 'done' ? 'reopened' : 'state', [taskStates[i.status], standInNote(c, task.userId)].filter(Boolean).join(', '))
    return { nextId: null }
  }),
  removeTask: firm('kanzlei:write', { id: zId }, (c, i) => {
    const task = load(c, i.id)
    if (task.procedureKey && c.db.value('SELECT id FROM taskSteps WHERE taskId = ? AND state IS NOT NULL LIMIT 1', [i.id])) throw new AppError('In diesem Ablauf sind schon Schritte abgezeichnet. Er bleibt als Nachweis erhalten.')
    c.audit('delete', 'task', i.id, task)
    return c.db.remove('firmTasks', i.id) > 0
  }),
  comment: firm('kanzlei:write', { id: zId, text: z.string().trim().min(1).max(4000) }, (c, i) => {
    load(c, i.id)
    logTask(c.db, i.id, c.user.id, 'comment', i.text)
    return true
  }),
  addStep: firm('kanzlei:write', { taskId: zId, title: z.string().trim().min(1).max(200) }, (c, i) => {
    load(c, i.taskId)
    return { id: c.db.insert('taskSteps', { taskId: i.taskId, title: i.title, position: (c.db.value<number>('SELECT MAX(position) FROM taskSteps WHERE taskId = ?', [i.taskId]) ?? -1) + 1 }) }
  }),
  setStep: firm('kanzlei:write', { id: zId, state: z.enum(['done', 'skipped']).nullable(), note: z.string().trim().max(500).nullable().optional() }, (c, i) => {
    const step = c.db.one<StepRow>('SELECT * FROM taskSteps WHERE id = ?', [i.id])
    if (!step) throw new AppError('Diesen Schritt gibt es nicht.', undefined, 404)
    const task = load(c, step.taskId)
    if (task.status === 'done') throw new AppError('Die Aufgabe ist erledigt. Bitte zuerst wieder öffnen.')
    if (i.state === 'skipped' && step.required && !i.note) throw new AppError('Warum entfällt dieser Schritt?', 'note')
    c.db.run('UPDATE taskSteps SET state = ?, note = ?, doneAt = ?, doneBy = ? WHERE id = ?', [i.state, i.note ?? (i.state ? step.note : null), i.state ? new Date().toISOString() : null, i.state ? c.user.id : null, i.id])
    if (i.state === null) logTask(c.db, task.id, c.user.id, 'stepReopened', step.title)
    if (i.state && task.status === 'open') c.db.update('firmTasks', task.id, { status: 'doing' })
    return true
  }),
  removeStep: firm('kanzlei:write', { id: zId }, (c, i) => {
    const step = c.db.one<StepRow>('SELECT * FROM taskSteps WHERE id = ?', [i.id])
    if (!step) return false
    const task = load(c, step.taskId)
    if (task.procedureKey) throw new AppError('Schritte aus dem Handbuch bleiben stehen. Sie können sie mit Grund auslassen.')
    return c.db.remove('taskSteps', i.id) > 0
  }),
  startProcedures: firm(
    'kanzlei:write',
    { key: z.string(), clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(2000), period: z.string().regex(/^\d{4}(-\d\d)?$/).nullable(), due: zDate.nullable(), userId: zId.nullable(), repeat: z.enum(Object.keys(repeats) as [Repeat]).nullable().default(null) },
    (c, i) => {
      mustBeStaff(c, i.userId)
      let skipped = 0
      const ids = i.clientIds.flatMap((clientId) => {
        mustSee(c, clientId)
        if (c.db.value('SELECT id FROM firmTasks WHERE clientId = ? AND procedureKey = ? AND period IS ?', [clientId, i.key, i.period])) return (skipped++, [])
        const engagementId = c.db.value<number>('SELECT id FROM engagements WHERE clientId = ? AND kind = ? AND year = ?', [clientId, procedure(c.db, i.key).area, Number((i.period ?? today()).slice(0, 4))])
        return [startProcedure(c.db, i.key, { clientId, engagementId, userId: i.userId, due: i.due, period: i.period, repeat: i.repeat, createdBy: c.user.id })]
      })
      return { created: ids.length, skipped, id: ids[0] ?? null }
    },
  ),
}

/** Who did what and when, for the quality file. */
async function proof(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const task = rowOf<TaskRow>(c, 'firmTasks', Number(c.params.id), 'Diese Aufgabe', 'read')
  const client = task.clientId ? c.db.one<{ name: string; number: number }>('SELECT name, number FROM clients WHERE id = ?', [task.clientId]) : null
  const steps = c.db.all<StepRow & { name: string | null }>('SELECT s.*, u.name FROM taskSteps s LEFT JOIN users u ON u.id = s.doneBy WHERE taskId = ? ORDER BY position', [task.id])
  const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : '')
  const pdf = await firmReport(c.db, {
    title: task.title, subtitle: [client && `${client.number} ${client.name}`, task.procedureKey && `Ablauf Version ${task.procedureVersion}`, task.doneAt && `erledigt ${at(task.doneAt)}`].filter(Boolean).join('  ·  '),
    head: ['Nr.', 'Schritt', 'Ergebnis', 'Wer', 'Wann'], widths: [22, '*', 70, 90, 80],
    rows: steps.map((s, n) => [String(n + 1), s.note ? { stack: [s.title, { text: s.note, style: 'muted', fontSize: 8 }] } : s.title, s.state === 'done' ? 'erledigt' : s.state === 'skipped' ? 'entfällt' : 'offen', s.name ?? '', at(s.doneAt)]),
  })
  return fileResponse(pdf, `Nachweis ${task.title}.pdf`, 'application/pdf', true)
}
export const taskRoutes = { 'GET /practice/tasks/:id/proof': proof }
