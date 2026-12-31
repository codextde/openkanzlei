import { z } from 'zod'
import { articlePrice, type PriceSource } from '../../../core/einvoice/sales.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { getPartner } from './docs.ts'

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
/** Cents per hour, net or gross like every price of the settings. */
const price = z.number().min(0).max(1e9)

export const zProject = z.object({
  name: z.string().trim().min(1, 'Der Name fehlt').max(120), partnerId: zId, rate: price.nullable().default(null), billable: z.boolean().default(true), budgetMinutes: z.number().int().positive().max(1e8).nullable().default(null),
  budget: zCents.positive().nullable().default(null), costCenter: text(36), note: text(2000), closed: z.boolean().default(false),
})
export const zRate = z.object({ workerId: zId.nullable(), articleId: zId.nullable(), price })
export const zWorker = z.object({ name: z.string().trim().min(1, 'Der Name fehlt').max(120), rate: price.nullable().default(null), employeeId: zId.nullable().default(null), active: z.boolean().default(true) })
export const zTime = z.object({
  date: zDate, projectId: zId, workerId: zId, articleId: zId.nullable().default(null), minutes: z.number().int().min(1, 'Die Dauer fehlt').max(1440, 'Ein Tag hat 24 Stunden'), text: text(500), billable: z.boolean().optional(),
})
export const zExpense = z.object({
  date: zDate, projectId: zId, workerId: zId.nullable().default(null), text: z.string().trim().min(1, 'Bitte angeben, wofür').max(300), amount: zCents.positive('Der Betrag fehlt'), vatRate: z.number().min(0).max(30).default(19),
  billable: z.boolean().default(true), documentId: zId.nullable().default(null),
})

export interface ProjectRow {
  id: number
  clientId: number
  name: string
  partnerId: number
  rate: number | null
  billable: number
  budgetMinutes: number | null
  /** Cents, in the price basis of the settings. */
  budget: number | null
  costCenter: string | null
  note: string | null
  closed: number
  /** Fixed price in the same basis; null when the work is billed by the hour. */
  price: number | null
  priceRate: number | null
  orderId: number | null
}
export interface TimeRow {
  id: number
  projectId: number
  workerId: number
  date: string
  minutes: number
  articleId: number | null
  text: string | null
  billable: number
  /** Cents per hour as of the day of entry; null when none was known. */
  rate: number | null
  docId: number | null
}
export interface ExpenseRow {
  id: number
  projectId: number
  workerId: number | null
  date: string
  text: string
  amount: number
  vatRate: number
  billable: number
  documentId: number | null
  docId: number | null
}
export interface WorkerRow {
  id: number
  name: string
  employeeId: number | null
  rate: number | null
  active: number
}

export function getProject(db: Db, clientId: number, id: number): ProjectRow {
  const row = db.one<ProjectRow>('SELECT * FROM salesProjects WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Projekt gibt es nicht.', 'projectId')
  return row
}
function openProject(db: Db, clientId: number, id: number): ProjectRow {
  const row = getProject(db, clientId, id)
  if (row.closed) throw new AppError(`Das Projekt „${row.name}“ ist abgeschlossen.`, 'projectId')
  return row
}
function mustWorker(db: Db, clientId: number, id: number): void {
  if (!db.value('SELECT id FROM salesWorkers WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diese Person gibt es nicht.', 'workerId')
}
function mustActivity(db: Db, clientId: number, id: number): void {
  if (!db.value("SELECT id FROM articles WHERE id = ? AND clientId = ? AND kind = 'service'", [id, clientId])) throw new AppError('Diese Leistung gibt es nicht.', 'articleId')
}
function mustBeOpen(db: Db, row: { docId: number | null }): void {
  if (!row.docId) return
  const number = db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [row.docId])
  throw new AppError(number ? `Das steht schon auf der Rechnung ${number}. Ändern geht erst nach dem Storno.` : 'Das steht schon auf einem Rechnungsentwurf. Bitte zuerst den Entwurf löschen.')
}

/** The closest rate: for this project by person and activity, by person, by activity, in general; then the person, then the price of the activity. */
export function rateFor(db: Db, project: ProjectRow, workerId: number, articleId: number | null): number | null {
  const own = db.value<number>(
    'SELECT price FROM salesRates WHERE projectId = ? AND (workerId IS NULL OR workerId = ?) AND (articleId IS NULL OR articleId = ?) ORDER BY workerId IS NULL, articleId IS NULL LIMIT 1', [project.id, workerId, articleId])
  const general = own ?? project.rate ?? db.value<number>('SELECT rate FROM salesWorkers WHERE id = ?', [workerId])
  if (general !== null || !articleId) return general
  const article: PriceSource = { price: db.value<number>('SELECT price FROM articles WHERE id = ?', [articleId])!, prices: db.all('SELECT priceListId, minQuantity, price FROM articlePrices WHERE articleId = ?', [articleId]) }
  const list = db.one<{ id: number; discountPercent: number }>('SELECT l.id, l.discountPercent FROM salesCustomers c JOIN priceLists l ON l.id = c.priceListId WHERE c.partnerId = ?', [project.partnerId])
  return articlePrice(article, list, 1) || null
}

/** Gives open times without a rate the one there is by now; those of one project all anew. */
export function priceOpenTimes(db: Db, clientId: number, anew?: number): void {
  for (const t of db.all<TimeRow>('SELECT * FROM salesTimes WHERE clientId = ? AND docId IS NULL AND (rate IS NULL OR projectId = ?)', [clientId, anew ?? null])) {
    const rate = rateFor(db, getProject(db, clientId, t.projectId), t.workerId, t.articleId)
    if (rate !== t.rate) db.run('UPDATE salesTimes SET rate = ? WHERE id = ?', [rate, t.id])
  }
}

export function saveProject(db: Db, client: Client, input: z.infer<typeof zProject>, rates: z.infer<typeof zRate>[] | undefined, options: { id?: number; reprice?: boolean; includeOpen?: boolean }): number {
  getPartner(db, client.id, input.partnerId)
  let { id } = options
  const old = id ? getProject(db, client.id, id) : null
  if (old && old.partnerId !== input.partnerId && db.value('SELECT id FROM salesTimes WHERE projectId = $id AND docId IS NOT NULL UNION SELECT id FROM salesExpenses WHERE projectId = $id AND docId IS NOT NULL LIMIT 1', { id: old.id })) throw new AppError('Für dieses Projekt gibt es schon eine Rechnung. Der Kunde lässt sich nicht mehr wechseln.', 'partnerId')
  if (old && old.partnerId !== input.partnerId && db.value("SELECT id FROM salesDocs WHERE id = ? AND status <> 'cancelled'", [old.orderId])) throw new AppError('Für dieses Projekt gibt es schon einen Auftrag. Der Kunde lässt sich nicht mehr wechseln.', 'partnerId')
  if (id) db.update('salesProjects', id, input)
  else id = db.insert('salesProjects', { ...input, clientId: client.id, createdAt: new Date().toISOString() })
  if (rates) {
    db.run('DELETE FROM salesRates WHERE projectId = ?', [id])
    const seen = new Set<string>()
    for (const r of rates) {
      if (!r.workerId && !r.articleId) throw new AppError('Ein besonderer Satz braucht eine Person oder eine Leistung.', 'rates')
      if (r.workerId) mustWorker(db, client.id, r.workerId)
      if (r.articleId) mustActivity(db, client.id, r.articleId)
      const key = `${r.workerId} ${r.articleId}`
      if (seen.has(key)) throw new AppError('Für dieselbe Person und Leistung stehen zwei Sätze da.', 'rates')
      seen.add(key)
      db.insert('salesRates', { ...r, projectId: id, clientId: client.id })
    }
  }
  priceOpenTimes(db, client.id, options.reprice ? id : undefined)
  if (options.includeOpen) db.run('UPDATE salesTimes SET billable = 0 WHERE projectId = ? AND docId IS NULL', [id])
  return id
}

export function removeProject(db: Db, clientId: number, id: number): void {
  const { orderId } = getProject(db, clientId, id)
  if (db.value("SELECT id FROM salesDocs WHERE orderId = ? AND kind IN ('advance','invoice','final') LIMIT 1", [orderId])) throw new AppError('Zu diesem Projekt gibt es schon Rechnungen. Sie können es abschließen.')
  if (db.value('SELECT id FROM salesTimes WHERE projectId = $id UNION SELECT id FROM salesExpenses WHERE projectId = $id LIMIT 1', { id })) throw new AppError('Auf diesem Projekt sind schon Zeiten oder Auslagen. Sie können es abschließen.')
  db.remove('salesProjects', id)
}

/** Value of minutes at an hourly rate, in cents. */
const worth = 'ROUND(t.minutes * COALESCE(t.rate, 0) / 60.0)'

export interface ProjectView extends Omit<ProjectRow, 'clientId'> {
  customer: string
  minutes: number
  /** Everything that is or can be billed: times, expenses and the fixed price. */
  value: number
  /** All times and expenses at their rates, billed or not: what the work would cost by the hour. */
  effort: number
  openMinutes: number
  billed: number
  rates: { workerId: number | null; articleId: number | null; price: number }[]
}
export function projects(db: Db, clientId: number): ProjectView[] {
  const rates = Map.groupBy(db.all<ProjectView['rates'][number] & { projectId: number }>('SELECT projectId, workerId, articleId, price FROM salesRates WHERE clientId = ? ORDER BY id', [clientId]), (r) => r.projectId)
  return db.all<Omit<ProjectView, 'rates'>>(
    `SELECT p.id, p.name, p.partnerId, p.rate, p.billable, p.budgetMinutes, p.budget, p.costCenter, p.note, p.closed, p.price, p.priceRate, p.orderId, k.name AS customer, COALESCE(t.effort, 0) + COALESCE(e.effort, 0) AS effort, COALESCE(t.minutes, 0) AS minutes, COALESCE(t.openMinutes, 0) AS openMinutes,
       COALESCE(t.value, 0) + COALESCE(e.value, 0) AS value, COALESCE(t.billed, 0) + COALESCE(e.billed, 0) AS billed
     FROM salesProjects p JOIN partners k ON k.id = p.partnerId
     LEFT JOIN (SELECT t.projectId, SUM(t.minutes) AS minutes, SUM(CASE WHEN t.billable AND t.docId IS NULL THEN t.minutes ELSE 0 END) AS openMinutes, SUM(t.billable * ${worth}) AS value, SUM(${worth}) AS effort, SUM(CASE WHEN t.docId IS NULL THEN 0 ELSE ${worth} END) AS billed
       FROM salesTimes t WHERE t.clientId = $c GROUP BY t.projectId) t ON t.projectId = p.id
     LEFT JOIN (SELECT projectId, SUM(billable * amount) AS value, SUM(amount) AS effort, SUM(CASE WHEN docId IS NULL THEN 0 ELSE amount END) AS billed FROM salesExpenses WHERE clientId = $c GROUP BY projectId) e ON e.projectId = p.id
     WHERE p.clientId = $c ORDER BY p.closed, p.name COLLATE NOCASE`, { c: clientId },
  ).map((p) => ({ ...p, rates: (rates.get(p.id) ?? []).map(({ projectId: _, ...r }) => r) }))
}

export const workers = (db: Db, clientId: number): WorkerRow[] => db.all('SELECT id, name, employeeId, rate, active FROM salesWorkers WHERE clientId = ? ORDER BY active DESC, name COLLATE NOCASE', [clientId])

export function saveWorker(db: Db, clientId: number, input: z.infer<typeof zWorker>, id?: number): number {
  if (id) mustWorker(db, clientId, id)
  if (input.employeeId) {
    if (!db.value('SELECT id FROM employees WHERE id = ? AND clientId = ?', [input.employeeId, clientId])) throw new AppError('Diesen Mitarbeiter gibt es nicht.', 'employeeId')
    if (db.value('SELECT id FROM salesWorkers WHERE employeeId = ? AND id IS NOT ?', [input.employeeId, id ?? null])) throw new AppError('Dieser Mitarbeiter ist schon eingetragen.', 'employeeId')
  }
  if (!id) return db.insert('salesWorkers', { ...input, clientId })
  db.update('salesWorkers', id, input)
  priceOpenTimes(db, clientId)
  return id
}

export interface TimeView extends TimeRow {
  project: string
  customer: string
  worker: string
  activity: string | null
  value: number
  /** Number of the invoice, null on a draft. */
  invoice: string | null
}
export function workTimes(db: Db, clientId: number, o: { from: string; to: string; projectId?: number; workerId?: number }): TimeView[] {
  return db.all(
    `SELECT t.id, t.projectId, t.workerId, t.date, t.minutes, t.articleId, t.text, t.billable, t.rate, t.docId, p.name AS project, k.name AS customer, w.name AS worker, a.name AS activity, t.billable * ${worth} AS value, d.number AS invoice
     FROM salesTimes t JOIN salesProjects p ON p.id = t.projectId JOIN partners k ON k.id = p.partnerId JOIN salesWorkers w ON w.id = t.workerId LEFT JOIN articles a ON a.id = t.articleId LEFT JOIN salesDocs d ON d.id = t.docId
     WHERE t.clientId = $c AND t.date BETWEEN $from AND $to AND ($p IS NULL OR t.projectId = $p) AND ($w IS NULL OR t.workerId = $w) ORDER BY t.date DESC, t.id DESC`, { c: clientId, from: o.from, to: o.to, p: o.projectId ?? null, w: o.workerId ?? null })
}

export function getTime(db: Db, clientId: number, id: number): TimeRow {
  const row = db.one<TimeRow>('SELECT * FROM salesTimes WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
  return row
}
export function saveTime(db: Db, clientId: number, input: z.infer<typeof zTime>, userId: number, id?: number): number {
  const old = id ? getTime(db, clientId, id) : null
  if (old) mustBeOpen(db, old)
  const project = old?.projectId === input.projectId ? getProject(db, clientId, input.projectId) : openProject(db, clientId, input.projectId)
  mustWorker(db, clientId, input.workerId)
  if (input.articleId) mustActivity(db, clientId, input.articleId)
  const same = old?.projectId === input.projectId && old.workerId === input.workerId && old.articleId === input.articleId
  const row = { ...input, billable: input.billable ?? Boolean(old ? old.billable : project.billable), rate: same ? old.rate : rateFor(db, project, input.workerId, input.articleId) }
  if (!id) return db.insert('salesTimes', { ...row, clientId, createdAt: new Date().toISOString(), createdBy: userId })
  db.update('salesTimes', id, row)
  return id
}
export function removeTime(db: Db, clientId: number, id: number): void {
  mustBeOpen(db, getTime(db, clientId, id))
  db.remove('salesTimes', id)
}

export interface Timer {
  clientId: number
  projectId: number
  workerId: number
  articleId: number | null
  text: string | null
  startedAt: string
}
export const timerOf = (db: Db, userId: number, clientId: number) =>
  db.one<Timer & { project: string; worker: string; activity: string | null }>(
    'SELECT t.*, p.name AS project, w.name AS worker, a.name AS activity FROM salesTimers t JOIN salesProjects p ON p.id = t.projectId JOIN salesWorkers w ON w.id = t.workerId LEFT JOIN articles a ON a.id = t.articleId WHERE t.userId = ? AND t.clientId = ?', [userId, clientId])

/** Ends what the person has running, also at another client, and writes the time. Under a minute nothing is kept. */
export function stopTimer(db: Db, userId: number, discard = false): number | null {
  const timer = db.one<Timer>('SELECT * FROM salesTimers WHERE userId = ?', [userId])
  if (!timer) return null
  db.run('DELETE FROM salesTimers WHERE userId = ?', [userId])
  const minutes = Math.min(1440, Math.round((Date.now() - Date.parse(timer.startedAt)) / 60_000))
  if (discard || minutes < 1) return null
  const { projectId, workerId, articleId } = timer
  return saveTime(db, timer.clientId, { projectId, workerId, articleId, text: timer.text, minutes, date: new Date(timer.startedAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }) }, userId)
}
export function startTimer(db: Db, clientId: number, input: Pick<Timer, 'projectId' | 'workerId' | 'articleId' | 'text'>, userId: number): number | null {
  openProject(db, clientId, input.projectId)
  mustWorker(db, clientId, input.workerId)
  if (input.articleId) mustActivity(db, clientId, input.articleId)
  const saved = stopTimer(db, userId)
  db.insert('salesTimers', { ...input, clientId, userId, startedAt: new Date().toISOString() })
  return saved
}

export interface ExpenseView extends ExpenseRow {
  project: string
  customer: string
  worker: string | null
  invoice: string | null
}
export function projectExpenses(db: Db, clientId: number, o: { from: string; to: string; projectId?: number }): ExpenseView[] {
  return db.all(
    `SELECT e.id, e.projectId, e.workerId, e.date, e.text, e.amount, e.vatRate, e.billable, e.documentId, e.docId, p.name AS project, k.name AS customer, w.name AS worker, d.number AS invoice
     FROM salesExpenses e JOIN salesProjects p ON p.id = e.projectId JOIN partners k ON k.id = p.partnerId LEFT JOIN salesWorkers w ON w.id = e.workerId LEFT JOIN salesDocs d ON d.id = e.docId
     WHERE e.clientId = $c AND e.date BETWEEN $from AND $to AND ($p IS NULL OR e.projectId = $p) ORDER BY e.date DESC, e.id DESC`, { c: clientId, from: o.from, to: o.to, p: o.projectId ?? null })
}
function getExpense(db: Db, clientId: number, id: number): ExpenseRow {
  const row = db.one<ExpenseRow>('SELECT * FROM salesExpenses WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Auslage gibt es nicht.', undefined, 404)
  return row
}
export function saveExpense(db: Db, clientId: number, input: z.infer<typeof zExpense>, userId: number, id?: number): number {
  const old = id ? getExpense(db, clientId, id) : null
  if (old) mustBeOpen(db, old)
  if (old?.projectId === input.projectId) getProject(db, clientId, input.projectId)
  else openProject(db, clientId, input.projectId)
  if (input.workerId) mustWorker(db, clientId, input.workerId)
  if (input.documentId && !db.value('SELECT id FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [input.documentId, clientId])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
  if (!id) return db.insert('salesExpenses', { ...input, clientId, createdAt: new Date().toISOString(), createdBy: userId })
  db.update('salesExpenses', id, input)
  return id
}
export function removeExpense(db: Db, clientId: number, id: number): void {
  mustBeOpen(db, getExpense(db, clientId, id))
  db.remove('salesExpenses', id)
}
