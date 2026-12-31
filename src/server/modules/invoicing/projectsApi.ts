import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { writeAudit } from '../../access.ts'
import { AppError, client, type Ctx, fileResponse, type RouteCtx, self, zDate, zId } from '../../module.ts'
import { requireLink } from '../documents/access.ts'
import { readSoon } from '../documents/reader.ts'
import { takeIn } from '../documents/store.ts'
import { own, requireEmployed } from '../hr/people.ts'
import { employees } from '../payroll/service.ts'
import { billProjects, unbilled } from './projectBill.ts'
import { billFinal, billInstalment, dueInstalments, planOf, planOrders, reachMilestone, savePlan, withPlans, zPlan } from './projectPlan.ts'
import {
  getTime, projectExpenses, projects, removeExpense, removeProject, removeTime, saveExpense, saveProject, saveTime, saveWorker, startTimer, stopTimer, timerOf, workers, type WorkerRow, workTimes, zExpense, zProject, zRate, zTime, zWorker,
} from './projects.ts'
import { projectSheet } from './timeSheet.ts'

const span = { from: zDate, to: zDate }
const zTimer = zTime.pick({ projectId: true, workerId: true, articleId: true, text: true })
/** The job, when a person has more than one. */
const job = { job: zId.optional() }

/** An employee who is on the list of people of the projects; others have nothing to enter. */
function me(c: Ctx, id?: number) {
  const p = own(c, id)
  const worker = c.db.one<Pick<WorkerRow, 'id'>>('SELECT id FROM salesWorkers WHERE employeeId = ? AND clientId = ? AND active = 1', [p.e.id, p.client.id])
  return worker && { clientId: p.client.id, workerId: worker.id, p }
}
function meWriting(c: Ctx, id?: number) {
  const m = me(c, id)
  if (!m) throw new AppError('Für Sie werden keine Projektzeiten erfasst.', undefined, 403)
  requireEmployed(m.p)
  return m
}

export const projectsApi = {
  projects: client('auftrag:read', {}, (c) => withPlans(c.db, c.clientId, projects(c.db, c.clientId))),
  saveProject: client('auftrag:write', {
    id: zId.optional(), project: zProject, rates: z.array(zRate).max(200).optional(), /** New rates for what is not billed yet. */ reprice: z.boolean().default(false),
    /** Fixed price with its instalments; null: billed by the hour. */ plan: zPlan.nullable().optional(), /** Open times are part of the fixed price. */ includeOpen: z.boolean().default(false),
  }, (c, i) => {
    const id = saveProject(c.db, c.client, i.project, i.rates, i)
    if (i.plan !== undefined) savePlan(c.db, c.client, id, i.plan)
    c.audit(i.id ? 'update' : 'create', 'salesProject', id, { ...i.project, rates: i.rates, plan: i.plan })
    return { id }
  }),
  projectPlan: client('auftrag:read', { id: zId }, (c, i) => planOf(c.db, c.client, i.id)),
  planOrders: client('auftrag:read', { partnerId: zId }, (c, i) => planOrders(c.db, c.client, i.partnerId)),
  dueInstalments: client('auftrag:read', { until: zDate }, (c, i) => dueInstalments(c.db, c.clientId, i.until)),
  reachMilestone: client('auftrag:write', { id: zId, date: zDate.nullable() }, (c, i) => {
    reachMilestone(c.db, c.clientId, i.id, i.date)
    c.audit('milestone', 'salesInstalment', i.id, { date: i.date })
    return true
  }),
  billInstalment: client('auftrag:write', { id: zId }, async (c, i) => {
    const id = await billInstalment(c.db, c.client, i.id, c.user.id)
    c.audit('create', 'salesDoc', id, { instalmentId: i.id })
    return { id }
  }),
  billFinal: client('auftrag:write', { projectId: zId }, async (c, i) => {
    const id = await billFinal(c.db, c.client, i.projectId, c.user.id)
    c.audit('create', 'salesDoc', id, { projectId: i.projectId })
    return { id }
  }),
  removeProject: client('auftrag:write', { id: zId }, (c, i) => {
    removeProject(c.db, c.clientId, i.id)
    c.audit('delete', 'salesProject', i.id)
    return true
  }),
  workers: client('auftrag:read', {}, (c) => workers(c.db, c.clientId)),
  /** Employees who could enter their own times. */
  workerCandidates: client('lohn:read', {}, (c) => employees(c.db, c.clientId).filter((e) => !e.end || e.end >= today()).map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}` }))),
  saveWorker: client('auftrag:write', { id: zId.optional(), ...zWorker.shape }, (c, { id, ...i }) => {
    if (i.employeeId && c.db.value('SELECT employeeId FROM salesWorkers WHERE id = ?', [id ?? 0]) !== i.employeeId && !c.can('lohn:read', c.clientId)) throw new AppError('Mitarbeiter verknüpfen darf nur, wer die Personaldaten sehen darf.', 'employeeId')
    const saved = saveWorker(c.db, c.clientId, i, id)
    c.audit(id ? 'update' : 'create', 'salesWorker', saved, i)
    return { id: saved }
  }),

  workTimes: client('auftrag:read', { ...span, projectId: zId.optional() }, (c, i) => workTimes(c.db, c.clientId, i)),
  saveWorkTime: client('auftrag:write', { id: zId.optional(), ...zTime.shape }, (c, { id, ...i }) => {
    const saved = saveTime(c.db, c.clientId, i, c.user.id, id)
    if (id) c.audit('update', 'salesTime', id, i)
    const { billable, rate } = getTime(c.db, c.clientId, saved)
    return { id: saved, unpriced: Boolean(billable) && rate === null }
  }),
  removeWorkTime: client('auftrag:write', { id: zId }, (c, i) => {
    removeTime(c.db, c.clientId, i.id)
    c.audit('delete', 'salesTime', i.id)
    return true
  }),
  workTimer: client('auftrag:read', {}, (c) => timerOf(c.db, c.user.id, c.clientId)),
  startWorkTimer: client('auftrag:write', zTimer.shape, (c, i) => ({ saved: startTimer(c.db, c.clientId, i, c.user.id) })),
  stopWorkTimer: client('auftrag:write', { discard: z.boolean().default(false) }, (c, i) => ({ id: stopTimer(c.db, c.user.id, i.discard) })),

  projectExpenses: client('auftrag:read', { ...span, projectId: zId.optional() }, (c, i) => projectExpenses(c.db, c.clientId, i)),
  saveProjectExpense: client('auftrag:write', { id: zId.optional(), ...zExpense.shape }, (c, { id, ...i }) => {
    requireLink(c, c.clientId, i.documentId, id ? c.db.value<number>('SELECT documentId FROM salesExpenses WHERE id = ? AND clientId = ?', [id, c.clientId]) : null)
    const saved = saveExpense(c.db, c.clientId, i, c.user.id, id)
    c.audit(id ? 'update' : 'create', 'salesExpense', saved, i)
    return { id: saved }
  }),
  removeProjectExpense: client('auftrag:write', { id: zId }, (c, i) => {
    removeExpense(c.db, c.clientId, i.id)
    c.audit('delete', 'salesExpense', i.id)
    return true
  }),

  unbilled: client('auftrag:read', { until: zDate }, (c, i) => unbilled(c.db, c.clientId, i.until)),
  billProjects: client('auftrag:write', { projectIds: z.array(zId).min(1).max(50), until: zDate, date: zDate.optional(), group: z.enum(['activity', 'worker', 'single']).default('activity'), timeSheet: z.boolean().default(false) }, (c, i) => {
    const ids = billProjects(c.db, c.client, { ...i, date: i.date ?? today() }, c.user.id)
    for (const id of ids) c.audit('create', 'salesDoc', id, { projectIds: i.projectIds, until: i.until })
    return { ids }
  }),

  /** Own project times; null when the employer keeps none for this person. No rates, no times of others. */
  myProjects: self({ ...job, ...span }, (c, i) => {
    const m = me(c, i.job)
    if (!m) return null
    return {
      projects: c.db.all<{ id: number; name: string; customer: string }>('SELECT p.id, p.name, k.name AS customer FROM salesProjects p JOIN partners k ON k.id = p.partnerId WHERE p.clientId = ? AND p.closed = 0 ORDER BY p.name COLLATE NOCASE', [m.clientId]),
      activities: c.db.all<{ id: number; name: string }>("SELECT id, name FROM articles WHERE clientId = ? AND kind = 'service' AND unit = 'HUR' AND active = 1 ORDER BY number", [m.clientId]),
      times: workTimes(c.db, m.clientId, { ...i, workerId: m.workerId }).map(({ rate: _, value: __, invoice: ___, docId, ...t }) => ({ ...t, billed: docId !== null })),
    }
  }),
  mySaveProjectTime: self({ ...job, id: zId.optional(), ...zTime.pick({ date: true, projectId: true, articleId: true, minutes: true, text: true }).shape }, (c, { job: j, id, ...i }) => {
    const m = meWriting(c, j)
    if (id && getTime(c.db, m.clientId, id).workerId !== m.workerId) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
    const saved = saveTime(c.db, m.clientId, { ...i, workerId: m.workerId }, c.user.id, id)
    if (id) writeAudit(c.db, c.user.id, m.clientId, 'update', 'salesTime', id, i)
    return { id: saved }
  }),
  myRemoveProjectTime: self({ ...job, id: zId }, (c, i) => {
    const m = meWriting(c, i.job)
    if (getTime(c.db, m.clientId, i.id).workerId !== m.workerId) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
    removeTime(c.db, m.clientId, i.id)
    writeAudit(c.db, c.user.id, m.clientId, 'delete', 'salesTime', i.id)
    return true
  }),
}

const receiptTypes: Record<string, (b: Uint8Array) => boolean> = {
  'application/pdf': (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46, 'image/png': (b) => b[0] === 0x89 && b[1] === 0x50, 'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
}
export const projectRoutes = {
  /** Hours of a project for the customer to sign, before anything is billed. */
  'GET /invoicing/:clientId/sheet/:projectId': async (c: RouteCtx) => {
    const owner = c.requireClient(Number(c.params.clientId), 'auftrag:read')
    const [from, to] = ['from', 'to'].map((key) => zDate.safeParse(c.url.searchParams.get(key)).data)
    return fileResponse(await projectSheet(c.db, owner, Number(c.params.projectId), { from: from ?? '2000-01-01', to: to ?? today() }), 'Stundennachweis.pdf', 'application/pdf', true)
  },
  /** The receipt of an expense goes to the inbox like every other one: it still has to be booked. */
  'POST /invoicing/:clientId/receipt': async (c: RouteCtx) => {
    const owner = c.requireClient(Number(c.params.clientId), 'auftrag:write')
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File)) throw new AppError('Die Datei fehlt.')
    if (file.size > 20_000_000) throw new AppError('Der Beleg ist zu groß (höchstens 20 MB).')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mime = Object.keys(receiptTypes).find((type) => receiptTypes[type]!(bytes))
    if (!mime) throw new AppError('Der Beleg muss ein PDF, PNG oder JPG sein.')
    const [taken] = c.db.tx(() => takeIn(c.db, owner.id, { name: file.name, bytes, source: 'upload', target: 'inbox', kind: 'receipt', userId: c.user.id }))
    readSoon(c.db)
    return Response.json({ id: taken!.id })
  },
}
