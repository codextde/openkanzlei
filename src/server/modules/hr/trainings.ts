import { z } from 'zod'
import { addDays, addMonths, formatDate, today } from '../../../core/dates.ts'
import personal from '../../../data/personal.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { employee, employeeDocument, employees } from '../payroll/service.ts'
import { fullName } from './people.ts'

export interface Course {
  id: number
  name: string
  /** Months until it has to be repeated; null: once is enough. */
  months: number | null
  /** Everybody needs it. */
  everyone: boolean
  basis: string | null
}
export const courses = (db: Db, clientId: number): Course[] => db.all<Omit<Course, 'everyone'> & { everyone: number }>('SELECT id, name, months, everyone, basis FROM hrCourses WHERE clientId = ? ORDER BY name', [clientId]).map((c) => ({ ...c, everyone: Boolean(c.everyone) }))
/** Courses the law asks for, offered until the client has them. */
const presets = personal.schulungen.kurse

export interface Training {
  id: number
  employeeId: number
  courseId: number
  course: string
  day: string
  status: 'planned' | 'done'
  provider: string | null
  cost: number
  validUntil: string | null
  note: string | null
  documentId: number | null
}
export const listTrainings = (db: Db, clientId: number, employeeId: number | null = null): Training[] =>
  db.all<Training>(
    `SELECT t.id, t.employeeId, t.courseId, c.name AS course, t.day, t.status, t.provider, t.cost, t.validUntil, t.note, t.documentId FROM hrTrainings t JOIN hrCourses c ON c.id = t.courseId
     WHERE t.clientId = $clientId AND ($employeeId IS NULL OR t.employeeId = $employeeId) ORDER BY t.day DESC, t.id DESC`,
    { clientId, employeeId },
  )

export type TrainingState = 'missing' | 'expired' | 'soon' | 'valid' | 'planned'
export interface Standing {
  employeeId: number
  name: string
  courseId: number
  course: string
  state: TrainingState
  last: string | null
  validUntil: string | null
  planned: string | null
}
/** Where everybody stands: the latest record of each course, and what somebody still needs. */
export function standings(db: Db, clientId: number, day = today()): Standing[] {
  const all = Map.groupBy(listTrainings(db, clientId), (t) => `${t.employeeId}:${t.courseId}`)
  return employees(db, clientId).flatMap((e) =>
    courses(db, clientId).flatMap((c): Standing[] => {
      const list = all.get(`${e.id}:${c.id}`) ?? []
      const last = list.find((t) => t.status === 'done')
      const planned = list.filter((t) => t.status === 'planned' && t.day >= day).at(-1)?.day ?? null
      if (!last && !planned && (!c.everyone || e.kind === 'owner')) return []
      const until = last?.validUntil ?? null
      const state = !last ? (planned ? 'planned' : 'missing') : until && until < day ? 'expired' : until && until <= addDays(day, 60) ? 'soon' : 'valid'
      return [{ employeeId: e.id, name: fullName(e), courseId: c.id, course: c.name, state, last: last?.day ?? null, validUntil: until, planned }]
    }),
  )
}

/** Proof with a line for every signature (§ 4 Abs. 1 DGUV Vorschrift 1 asks for a record). */
export function trainingPdf(db: Db, c: Client, courseId: number, day: string): Promise<Uint8Array> {
  const course = courses(db, c.id).find((x) => x.id === courseId)
  const list = listTrainings(db, c.id).filter((t) => t.courseId === courseId && t.day === day)
  if (!course || !list.length) throw new AppError('Diese Schulung gibt es nicht.', undefined, 404)
  const people = new Map(employees(db, c.id, { who: 'all' }).map((e) => [e.id, e]))
  const th = (text: string) => ({ text, style: 'th' })
  const first = list[0]!
  return reportPdf(db, c, {
    title: 'Teilnahmeliste', subtitle: `${course.name}, ${formatDate(day)}`,
    content: [
      ...[['Durchgeführt von', first.provider], ['Inhalt', first.note], ['Grundlage', course.basis], ['Gültig bis', first.validUntil && formatDate(first.validUntil)]].filter(([, v]) => v).map(([k, v]) => ({ columns: [{ text: k!, width: 100, style: 'muted' }, { text: v! }], margin: [0, 0, 0, 3] as [number, number, number, number] })),
      { layout: plainTable, margin: [0, 14, 0, 0], table: { headerRows: 1, widths: [40, 150, 110, '*'], heights: (row: number) => (row ? 30 : 12), body: [[th('Pers.-Nr.'), th('Name'), th('Abteilung'), th('Unterschrift')], ...list.map((t) => people.get(t.employeeId)!).sort((a, b) => a.lastName.localeCompare(b.lastName, 'de')).map((e) => [String(e.number), fullName(e), e.department ?? '', ''])] } },
      { text: 'Mit der Unterschrift bestätige ich, dass ich teilgenommen und den Inhalt verstanden habe.', margin: [0, 14, 0, 40] },
      { columns: [{ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.6 }] }, { text: 'Datum, Unterschrift der Leitung', style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] }] }] },
    ],
  })
}

const zMonths = z.number().int().min(1).max(120).nullable()
export const trainingApi = {
  trainings: client('lohn:read', {}, (c) => {
    const names = new Map(employees(c.db, c.clientId, { who: 'all' }).map((e) => [e.id, fullName(e)]))
    const own = courses(c.db, c.clientId)
    return { standings: standings(c.db, c.clientId), list: listTrainings(c.db, c.clientId).map((t) => ({ ...t, name: names.get(t.employeeId) ?? '' })), courses: own, presets: presets.filter((p) => !own.some((o) => o.name === p.name)) }
  }),
  /** The same training for one or many; the course is made when it is new. */
  addTraining: client('lohn:write', { course: z.string().trim().min(3).max(120), months: zMonths.default(null), employeeIds: z.array(zId).min(1, 'Bitte mindestens eine Person wählen').max(500), day: zDate, provider: z.string().trim().max(120).nullable().default(null), cost: zCents.nonnegative().default(0), validUntil: zDate.nullable().default(null), note: z.string().trim().max(500).nullable().default(null), documentId: zId.nullable().default(null) }, (c, { course, months, employeeIds, ...i }) => {
    const known = courses(c.db, c.clientId).find((x) => x.name.toLowerCase() === course.toLowerCase())
    const preset = presets.find((p) => p.name === course)
    const courseId = known?.id ?? c.db.insert('hrCourses', { clientId: c.clientId, name: course, months: preset?.months ?? months, everyone: preset?.everyone ?? false, basis: preset?.basis })
    const status = i.day > today() ? 'planned' : 'done'
    const repeat = known ? known.months : (preset?.months ?? months)
    const validUntil = i.validUntil ?? (repeat ? addDays(addMonths(i.day, repeat), -1) : null)
    if (validUntil && validUntil < i.day) throw new AppError('„Gültig bis“ liegt vor dem Tag der Schulung.', 'validUntil')
    for (const employeeId of new Set(employeeIds)) {
      employee(c.db, c.clientId, employeeId)
      if (i.documentId) employeeDocument(c.db, c.clientId, employeeId, i.documentId)
      if (c.db.value('SELECT 1 FROM hrTrainings WHERE employeeId = ? AND courseId = ? AND day = ?', [employeeId, courseId, i.day])) throw new AppError(`${fullName(employee(c.db, c.clientId, employeeId))} ist an diesem Tag schon eingetragen.`)
      c.db.insert('hrTrainings', { ...i, validUntil, status, clientId: c.clientId, employeeId, courseId, createdAt: new Date().toISOString(), createdBy: c.user.id })
    }
    return { courseId, day: i.day }
  }),
  /** Planned ones that have taken place; the validity counts from the day. */
  finishTraining: client('lohn:write', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    for (const id of i.ids) {
      const t = listTrainings(c.db, c.clientId).find((x) => x.id === id)
      if (!t) throw new AppError('Diese Schulung gibt es nicht.', undefined, 404)
      if (t.day > today()) throw new AppError(`${t.course} ist erst am ${formatDate(t.day)}.`)
      c.db.update('hrTrainings', id, { status: 'done' })
    }
    return i.ids.length
  }),
  removeTraining: client('lohn:write', { id: zId }, (c, i) => {
    c.db.run('DELETE FROM hrTrainings WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    return true
  }),
  saveCourse: client('lohn:write', { id: zId.nullable(), name: z.string().trim().min(3).max(120), months: zMonths, everyone: z.boolean(), basis: z.string().trim().max(300).nullable().default(null) }, (c, { id, ...i }) => {
    const twin = c.db.value<number>('SELECT id FROM hrCourses WHERE clientId = ? AND name = ? AND id IS NOT ?', [c.clientId, i.name, id])
    if (twin) throw new AppError('Diesen Kurs gibt es schon.', 'name')
    if (!id) return { id: c.db.insert('hrCourses', { ...i, clientId: c.clientId }) }
    if (!c.db.value('SELECT 1 FROM hrCourses WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diesen Kurs gibt es nicht.', undefined, 404)
    c.db.update('hrCourses', id, i)
    return { id }
  }),
  removeCourse: client('lohn:write', { id: zId }, (c, i) => {
    if (c.db.value('SELECT 1 FROM hrTrainings WHERE courseId = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Zu diesem Kurs gibt es Teilnahmen. Er bleibt als Nachweis.')
    c.db.run('DELETE FROM hrCourses WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    return true
  }),
}
