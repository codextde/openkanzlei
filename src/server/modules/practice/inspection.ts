import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addDays, addMonths, formatDate, today } from '../../../core/dates.ts'
import { checksFor, drawSample, standardChapters } from '../../../core/practice/quality.ts'
import { isChief, leads } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Ctx, fileResponse, firm, type RouteCtx, zDate, zId } from '../../module.ts'
import { plainTable } from '../../pdf.ts'
import { type EngagementKind, findingLevels } from './kinds.ts'
import { qualitySettings } from './manual.ts'
import { firmPaper } from './pdf.ts'
import { inOffice, mustBeStaff, mustLeadFirm } from './rights.ts'
import { finishDeadline, setDeadline } from './service.ts'
import { addTask } from './tasks.ts'

export const inspectionSchema = `
  CREATE TABLE qmInspections (
    id INTEGER PRIMARY KEY, year INTEGER NOT NULL, audit INTEGER NOT NULL DEFAULT 0, inspectorId INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), orders TEXT NOT NULL DEFAULT '[]',
    summary TEXT NOT NULL DEFAULT '', violations TEXT NOT NULL DEFAULT '', consequences TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL, createdBy INTEGER, finishedAt TEXT, finishedBy INTEGER);
  CREATE TABLE qmChecks (id INTEGER PRIMARY KEY, inspectionId INTEGER NOT NULL REFERENCES qmInspections(id) ON DELETE CASCADE, position INTEGER NOT NULL, chapter TEXT NOT NULL, title TEXT NOT NULL, sample INTEGER NOT NULL DEFAULT 0, result TEXT CHECK (result IN ('ok','finding','na')), note TEXT NOT NULL DEFAULT '');
  CREATE TABLE qmFindings (
    id INTEGER PRIMARY KEY, inspectionId INTEGER NOT NULL REFERENCES qmInspections(id) ON DELETE CASCADE, checkId INTEGER REFERENCES qmChecks(id) ON DELETE CASCADE, level TEXT NOT NULL CHECK (level IN ('hint','flaw','severe')), title TEXT NOT NULL, cause TEXT NOT NULL DEFAULT '', measure TEXT NOT NULL,
    taskId INTEGER REFERENCES firmTasks(id) ON DELETE SET NULL, effective INTEGER, effectNote TEXT, effectAt TEXT, effectBy INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TRIGGER qmChecksNoChange BEFORE UPDATE ON qmChecks WHEN (SELECT status FROM qmInspections WHERE id = OLD.inspectionId) = 'done' BEGIN SELECT RAISE(ABORT, 'Diese Nachschau ist abgeschlossen.'); END;
  CREATE TRIGGER qmInspectionsNoChange BEFORE UPDATE OF summary, violations, consequences, orders, inspectorId, year ON qmInspections WHEN OLD.status = 'done' BEGIN SELECT RAISE(ABORT, 'Diese Nachschau ist abgeschlossen.'); END;
  CREATE TRIGGER qmInspectionsNoDelete BEFORE DELETE ON qmInspections WHEN OLD.status = 'done' BEGIN SELECT RAISE(ABORT, 'Eine abgeschlossene Nachschau bleibt erhalten.'); END;`

export interface InspectionRow {
  id: number
  year: number
  /** With the part on statutory audits. */
  audit: number
  inspectorId: number
  status: 'open' | 'done'
  /** Ids of the orders looked at. */
  orders: string
  summary: string
  /** § 55b Abs. 3 Satz 3 Nr. 3, 4 WPO. */
  violations: string
  consequences: string
  createdAt: string
  createdBy: number | null
  finishedAt: string | null
  finishedBy: number | null
}
export interface CheckRow {
  id: number
  inspectionId: number
  position: number
  chapter: string
  title: string
  sample: number
  result: 'ok' | 'finding' | 'na' | null
  note: string
}
interface FindingRow {
  id: number
  inspectionId: number
  checkId: number | null
  level: keyof typeof findingLevels
  title: string
  cause: string
  measure: string
  taskId: number | null
  effective: number | null
  effectNote: string | null
  effectAt: string | null
}
export type FindingView = FindingRow & { due: string | null; taskStatus: string | null; userName: string | null; userId: number | null }

const load = (db: Db, id: number): InspectionRow => {
  const row = db.one<InspectionRow>('SELECT * FROM qmInspections WHERE id = ?', [id])
  if (!row) throw new AppError('Diese Nachschau gibt es nicht.', undefined, 404)
  return row
}
/** The management and who carries it out. */
const mustInspect = (c: Ctx, row: InspectionRow) => {
  if (!leads(c.db, c.user, row.inspectorId) && row.inspectorId !== c.user.id) throw new AppError('Das darf nur die Leitung und wer die Nachschau durchführt.', undefined, 403)
}
const open = (c: Ctx, id: number): InspectionRow => {
  const row = load(c.db, id)
  mustInspect(c, row)
  if (row.status === 'done') throw new AppError('Diese Nachschau ist abgeschlossen.')
  return row
}
interface Order {
  id: number
  title: string
  clientName: string
  kind: EngagementKind
  userId: number | null
  userName: string | null
}
const orderSql = 'SELECT e.id, e.title, c.name AS clientName, e.kind, e.userId, u.name AS userName FROM engagements e JOIN clients c ON c.id = e.clientId LEFT JOIN users u ON u.id = e.userId'
const ordersOf = (db: Db, row: Pick<InspectionRow, 'orders'>) => db.all<Order>(`${orderSql} WHERE e.id IN (SELECT value FROM json_each(?)) ORDER BY c.number`, [row.orders])
/** Finished in the last two years, at the site of the inspector, who had no part in it. */
const drawable = (db: Db, inspectorId: number, now: string) =>
  db.all<Order>(`${orderSql} WHERE e.status = 'done' AND e.year >= $year AND e.userId IS NOT $inspector AND EXISTS (SELECT 1 FROM users x WHERE x.id = $inspector AND (x.siteId IS NULL OR x.siteId = c.siteId)) AND NOT EXISTS (SELECT 1 FROM workTimes WHERE engagementId = e.id AND userId = $inspector) ORDER BY e.id`, { year: Number(now.slice(0, 4)) - 2, inspector: inspectorId })
const findingSql = 'SELECT f.*, t.due, t.status AS taskStatus, t.userId, u.name AS userName FROM qmFindings f LEFT JOIN firmTasks t ON t.id = f.taskId LEFT JOIN users u ON u.id = t.userId'
const measureTask = (c: Ctx, f: { title: string; measure: string }, i: { due: string; userId: number | null }) => addTask(c.db, { clientId: null, title: `Nachschau: ${f.title}`, text: f.measure, due: i.due, userId: i.userId, link: '/aufgaben?ansicht=nachschau', createdBy: c.user.id })

export function addInspection(db: Db, i: { year: number; audit: boolean; inspectorId: number; size: number; by: number | null }, now = today()): number {
  const orders = drawSample(drawable(db, i.inspectorId, now), i.size).map((o) => o.id)
  const id = db.insert('qmInspections', { year: i.year, audit: i.audit, inspectorId: i.inspectorId, orders: JSON.stringify(orders), createdAt: new Date().toISOString(), createdBy: i.by })
  checksFor(i.audit).forEach((k, position) => db.insert('qmChecks', { inspectionId: id, position, chapter: k.chapter, title: k.title, sample: k.sample ?? false }))
  return id
}
/** The next one is due a year later (§ 55b Abs. 3 Satz 1 WPO; the same rhythm for the rest of the firm). */
export function closeInspection(db: Db, row: InspectionRow, userId: number, now = today()): void {
  db.update('qmInspections', row.id, { status: 'done', finishedAt: new Date().toISOString(), finishedBy: userId })
  for (const old of db.all<{ id: number }>('SELECT id FROM qmInspections WHERE id <> ?', [row.id])) finishDeadline(db, `quality:inspection:${old.id}`, userId)
  setDeadline(db, { clientId: null, kind: 'other', title: `Nachschau ${row.year + 1}`, due: addMonths(now, 12), ref: `quality:inspection:${row.id}`, userId: row.createdBy })
}

export const inspectionApi = {
  inspections: firm('kanzlei:read', {}, (c) => ({
    settings: qualitySettings(c.db),
    rows: c.db.all<InspectionRow & { inspector: string; findings: number; answered: number; checks: number }>(
      `SELECT i.*, u.name AS inspector, (SELECT COUNT(*) FROM qmFindings WHERE inspectionId = i.id) AS findings, (SELECT COUNT(*) FROM qmChecks WHERE inspectionId = i.id AND result IS NOT NULL) AS answered, (SELECT COUNT(*) FROM qmChecks WHERE inspectionId = i.id) AS checks
       FROM qmInspections i JOIN users u ON u.id = i.inspectorId ORDER BY i.id DESC`).map(({ summary: _, violations: _v, consequences: _c, orders: _o, ...r }) => ({ ...r, mine: r.inspectorId === c.user.id || leads(c.db, c.user, r.inspectorId) })).filter((r) => r.mine || c.user.siteId === null),
    /** Measures that are not settled: all for the management, the own ones for everybody else. */
    measures: c.db.all<FindingView & { year: number }>(`${findingSql.replace('SELECT f.*', 'SELECT f.*, i.year').replace('FROM qmFindings f', 'FROM qmFindings f JOIN qmInspections i ON i.id = f.inspectionId')} WHERE f.effective IS NOT 1 ORDER BY t.due`).filter((f) => f.userId === c.user.id || (f.userId === null ? c.user.siteId === null && isChief(c.user) : leads(c.db, c.user, f.userId))),
  })),
  inspection: firm('kanzlei:read', { id: zId }, (c, i) => {
    const row = load(c.db, i.id)
    mustInspect(c, row)
    const titles = new Map([...standardChapters.map((s) => [s.key, s.title] as const), ...c.db.all<{ key: string; title: string }>("SELECT key, title FROM qmChapters WHERE status = 'approved'").map((r) => [r.key, r.title] as const)])
    return {
      ...row, inspector: c.db.value<string>('SELECT name FROM users WHERE id = ?', [row.inspectorId])!, orders: ordersOf(c.db, row),
      checks: c.db.all<CheckRow>('SELECT * FROM qmChecks WHERE inspectionId = ? ORDER BY position', [i.id]).map((k) => ({ ...k, chapterTitle: titles.get(k.chapter) ?? k.chapter })),
      findings: c.db.all<FindingView>(`${findingSql} WHERE f.inspectionId = ? ORDER BY f.id`, [i.id]),
    }
  }),
  startInspection: firm('kanzlei:write', { year: z.number().int().min(2000).max(2100), audit: z.boolean(), inspectorId: zId, size: z.number().int().min(1).max(50) }, (c, i) => {
    mustLeadFirm(c)
    mustBeStaff(c, i.inspectorId)
    if (c.db.value("SELECT id FROM qmInspections WHERE status = 'open'")) throw new AppError('Eine Nachschau läuft schon. Bitte erst abschließen.')
    const id = addInspection(c.db, { ...i, by: c.user.id })
    c.audit('start', 'qmInspection', id, i)
    return { id, orders: json<number[]>(load(c.db, id).orders, []).length }
  }),
  /** Another draw, e.g. because the inspector knows the order after all. */
  redrawSample: firm('kanzlei:write', { id: zId, size: z.number().int().min(1).max(50) }, (c, i) => {
    const row = open(c, i.id)
    const orders = drawSample(drawable(c.db, row.inspectorId, today()), i.size).map((o) => o.id)
    c.db.update('qmInspections', i.id, { orders: JSON.stringify(orders) })
    c.audit('redraw', 'qmInspection', i.id, { orders })
    return { orders: orders.length }
  }),
  saveCheck: firm('kanzlei:read', { id: zId, result: z.enum(['ok', 'finding', 'na']).nullable(), note: z.string().trim().max(4000) }, (c, i) => {
    const check = c.db.one<CheckRow>('SELECT * FROM qmChecks WHERE id = ?', [i.id])
    if (!check) throw new AppError('Diesen Prüfpunkt gibt es nicht.', undefined, 404)
    open(c, check.inspectionId)
    if (i.result !== 'finding' && c.db.value('SELECT id FROM qmFindings WHERE checkId = ?', [i.id])) throw new AppError('Dazu gibt es schon eine Feststellung. Bitte zuerst diese löschen.')
    c.db.update('qmChecks', i.id, { result: i.result, note: i.note })
    return true
  }),
  saveFinding: firm('kanzlei:read', { id: zId.optional(), inspectionId: zId, checkId: zId.nullable(), level: z.enum(Object.keys(findingLevels) as [keyof typeof findingLevels]), title: z.string().trim().min(5, 'Was wurde festgestellt?').max(300), cause: z.string().trim().max(2000), measure: z.string().trim().min(5, 'Welche Maßnahme behebt es?').max(2000), due: zDate, userId: zId.nullable() }, (c, { id, due, userId, ...i }) => {
    open(c, i.inspectionId)
    mustBeStaff(c, userId)
    if (due < today()) throw new AppError('Der Termin liegt in der Vergangenheit.', 'due')
    if (i.checkId && c.db.value<number>('SELECT inspectionId FROM qmChecks WHERE id = ?', [i.checkId]) !== i.inspectionId) throw new AppError('Dieser Prüfpunkt gehört zu einer anderen Nachschau.')
    const now = new Date().toISOString()
    if (id) {
      const row = c.db.one<FindingRow>('SELECT * FROM qmFindings WHERE id = ? AND inspectionId = ?', [id, i.inspectionId])
      if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
      c.db.update('qmFindings', id, i)
      if (row.taskId) c.db.update('firmTasks', row.taskId, { title: `Nachschau: ${i.title}`, text: i.measure, due, userId })
      else c.db.update('qmFindings', id, { taskId: measureTask(c, i, { due, userId }) })
    } else id = c.db.insert('qmFindings', { ...i, taskId: measureTask(c, i, { due, userId }), createdAt: now, createdBy: c.user.id })
    if (i.checkId) c.db.update('qmChecks', i.checkId, { result: 'finding' })
    c.audit('save', 'qmFinding', id!, { level: i.level })
    return { id: id! }
  }),
  removeFinding: firm('kanzlei:read', { id: zId }, (c, i) => {
    const row = c.db.one<FindingRow>('SELECT * FROM qmFindings WHERE id = ?', [i.id])
    if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
    open(c, row.inspectionId)
    c.audit('delete', 'qmFinding', i.id, row)
    if (row.taskId) c.db.remove('firmTasks', row.taskId)
    if (row.checkId) c.db.update('qmChecks', row.checkId, { result: null })
    return c.db.remove('qmFindings', i.id) > 0
  }),
  /** After the measure is done: did it work? If not, a new task follows. */
  judgeFinding: firm('kanzlei:write', { id: zId, effective: z.boolean(), note: z.string().trim().min(5, 'Woran sehen Sie das?').max(2000), measure: z.string().trim().max(2000).optional(), due: zDate.optional(), userId: zId.nullable().optional() }, (c, i) => {
    mustLeadFirm(c)
    const row = c.db.one<FindingView>(`${findingSql} WHERE f.id = ?`, [i.id])
    if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
    if (row.taskStatus && row.taskStatus !== 'done') throw new AppError('Die Maßnahme ist noch nicht erledigt.')
    const judged = { effective: i.effective, effectNote: i.note, effectAt: today(), effectBy: c.user.id }
    if (i.effective) c.db.update('qmFindings', i.id, judged)
    else {
      if (!i.measure || i.measure.length < 5) throw new AppError('Was tun Sie stattdessen?', 'measure')
      mustBeStaff(c, i.userId)
      const due = i.due ?? addDays(today(), 30)
      c.db.update('qmFindings', i.id, { ...judged, measure: `${row.measure}\n${formatDate(today())}: ${i.measure}`, taskId: measureTask(c, { title: row.title, measure: i.measure }, { due, userId: i.userId ?? row.userId }) })
    }
    c.audit('judge', 'qmFinding', i.id, { effective: i.effective })
    return true
  }),
  saveInspection: firm('kanzlei:read', { id: zId, summary: z.string().trim().max(8000), violations: z.string().trim().max(8000), consequences: z.string().trim().max(8000), finish: z.boolean() }, (c, { id, finish, ...i }) => {
    const row = open(c, id)
    c.db.update('qmInspections', id, i)
    if (!finish) return true
    const left = c.db.value<number>('SELECT COUNT(*) FROM qmChecks WHERE inspectionId = ? AND result IS NULL', [id]) ?? 0
    if (left) throw new AppError(left === 1 ? 'Ein Prüfpunkt ist noch offen.' : `${left} Prüfpunkte sind noch offen.`)
    const bare = c.db.value<string>("SELECT title FROM qmChecks WHERE inspectionId = ? AND result = 'finding' AND id NOT IN (SELECT checkId FROM qmFindings WHERE checkId IS NOT NULL)", [id])
    if (bare) throw new AppError(`Hier fehlen Feststellung und Maßnahme: ${bare}`)
    if (i.summary.length < 20) throw new AppError('Bitte das Ergebnis in ein paar Sätzen festhalten.', 'summary')
    if (row.audit && !i.violations) throw new AppError('Der Bericht muss Verstöße gegen Berufspflichten nennen, oder dass es keine gab (§ 55b Abs. 3 WPO).', 'violations')
    closeInspection(c.db, row, c.user.id)
    c.audit('finish', 'qmInspection', id)
    return true
  }),
  removeInspection: firm('kanzlei:write', { id: zId }, (c, i) => {
    mustLeadFirm(c)
    if (load(c.db, i.id).status === 'done') throw new AppError('Eine abgeschlossene Nachschau bleibt erhalten.')
    for (const { taskId } of c.db.all<{ taskId: number | null }>('SELECT taskId FROM qmFindings WHERE inspectionId = ?', [i.id])) if (taskId) c.db.remove('firmTasks', taskId)
    c.audit('delete', 'qmInspection', i.id)
    return c.db.remove('qmInspections', i.id) > 0
  }),
}

async function reportPdf(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const row = load(c.db, Number(c.params.id))
  mustInspect(c, row)
  const name = (id: number | null) => (id ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [id]) : null) ?? ''
  const titles = new Map(standardChapters.map((s) => [s.key, s.title]))
  const checks = c.db.all<CheckRow>('SELECT * FROM qmChecks WHERE inspectionId = ? ORDER BY position', [row.id])
  const findings = c.db.all<FindingView>(`${findingSql} WHERE f.inspectionId = ? ORDER BY f.id`, [row.id])
  const orders = ordersOf(c.db, row)
  const head = (text: string): Content => ({ text, bold: true, fontSize: 11, margin: [0, 12, 0, 4], headlineLevel: 1 })
  const words = { ok: 'erfüllt', finding: 'Feststellung', na: 'entfällt' } as const
  const table = (titles_: string[], widths: (number | '*')[], rows: Content[][]): Content => ({ table: { headerRows: 1, widths, dontBreakRows: true, body: [titles_.map((text) => ({ text, style: 'th' })), ...rows] as never }, layout: plainTable })
  const pdf = await firmPaper(c.db, {
    title: `Bericht über die Nachschau ${row.year}`, subtitle: `${row.audit ? 'Kanzlei und Abschlussprüfungen (§ 55b Abs. 3 WPO)' : 'Kanzlei'}  ·  durchgeführt von ${name(row.inspectorId)}  ·  ${row.finishedAt ? `abgeschlossen am ${formatDate(row.finishedAt.slice(0, 10))}` : 'Entwurf'}`,
    content: [
      head('Ergebnis'), { text: row.summary || 'Noch nicht festgehalten.' },
      head('Feststellungen und Maßnahmen'),
      findings.length ? table(['Feststellung', 'Gewicht', 'Ursache', 'Maßnahme', 'Bis'], ['*', 55, '*', '*', 55], findings.map((f) => [f.title, findingLevels[f.level], f.cause, { stack: [f.measure, { text: [f.userName, f.effective === 1 ? `wirksam: ${f.effectNote}` : f.taskStatus === 'done' ? 'erledigt' : 'offen'].filter(Boolean).join(', '), style: 'muted', fontSize: 7.5 }] }, formatDate(f.due)])) : { text: 'Keine.' },
      ...(row.audit || row.violations ? [head('Verstöße gegen Berufspflichten'), { text: row.violations || 'Noch nicht festgehalten.' }, ...(row.consequences ? [head('Folgen und ergriffene Maßnahmen'), { text: row.consequences }] : [])] : []),
      head('Untersuchte Aufträge'), orders.length ? table(['Mandant', 'Auftrag', 'Zuständig'], ['*', '*', 110], orders.map((o) => [o.clientName, o.title, o.userName ?? ''])) : { text: 'Es wurden keine einzelnen Aufträge untersucht.' },
      head('Prüfpunkte'), table(['Bereich', 'Prüfpunkt', 'Ergebnis', 'Bemerkung'], [100, '*', 65, 120], checks.map((k) => [titles.get(k.chapter) ?? k.chapter, k.title, k.result ? words[k.result] : 'offen', k.note])),
    ],
  })
  return fileResponse(pdf, `Nachschau ${row.year}.pdf`, 'application/pdf', true)
}
export const inspectionRoutes = { 'GET /practice/inspections/:id': reportPdf }
