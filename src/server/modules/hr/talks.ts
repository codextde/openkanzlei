import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addMonths, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { bonusOf, reached } from '../../../core/hr/goals.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { addEmployeeDocument, addMovement, employees, isLocked, removeMovement } from '../payroll/service.ts'
import { tellEmployee } from './absences.ts'
import { fileOf, logAccess } from './files.ts'
import { fullName, person, type Person } from './people.ts'

export const talkKinds = { year: 'Jahresgespräch', probation: 'Probezeitgespräch', other: 'Gespräch' } as const
export interface Talk {
  id: number
  employeeId: number
  kind: keyof typeof talkKinds
  day: string
  status: 'planned' | 'done'
  review: string | null
  wishes: string | null
  agreed: string | null
  documentId: number | null
}
export interface Goal {
  id: number
  title: string
  measure: string | null
  due: string | null
  weight: number
  achieved: number | null
}
interface Bonus {
  amount: number
  agreedAt: string | null
  paid: number | null
  paidMonth: string | null
}
const talkColumns = 'id, employeeId, kind, day, status, review, wishes, agreed, documentId'
export const listTalks = (db: Db, clientId: number, employeeId: number | null = null): Talk[] => db.all<Talk>(`SELECT ${talkColumns} FROM hrTalks WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) ORDER BY day DESC, id DESC`, { clientId, employeeId })
function getTalk(db: Db, clientId: number, id: number): Talk {
  const t = db.one<Talk>(`SELECT ${talkColumns} FROM hrTalks WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!t) throw new AppError('Dieses Gespräch gibt es nicht.', undefined, 404)
  return t
}
const goalsOf = (db: Db, clientId: number, employeeId: number, year: number): Goal[] => db.all<Goal>('SELECT id, title, measure, due, weight, achieved FROM hrGoals WHERE clientId = ? AND employeeId = ? AND year = ? ORDER BY position, id', [clientId, employeeId, year])
const bonusRow = (db: Db, clientId: number, employeeId: number, year: number): Bonus => db.one<Bonus>('SELECT amount, agreedAt, paid, paidMonth FROM hrBonuses WHERE clientId = ? AND employeeId = ? AND year = ?', [clientId, employeeId, year]) ?? { amount: 0, agreedAt: null, paid: null, paidMonth: null }

/** Day of the next yearly talk: a year after the last one, or after the start. */
export function nextTalk(talks: Talk[], start: string): { due: string; planned: string | null } {
  const last = talks.find((t) => t.kind === 'year' && t.status === 'done')?.day ?? start
  return { due: addMonths(last, 12), planned: talks.filter((t) => t.status === 'planned').at(-1)?.day ?? null }
}

/** Minutes of a talk, or the target agreement of a year; both signed on paper. */
function talkPdf(p: Person, heading: string, day: string, parts: [string, Content][], signed: boolean): Promise<Uint8Array> {
  const line = (label: string) => ({ stack: [{ canvas: [{ type: 'line' as const, x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.6, lineColor: ink.muted }] }, { text: label, style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] as [number, number, number, number] }] })
  return renderPdf({
    info: { title: `${heading} ${p.name}` },
    content: [
      { text: p.client.name, bold: true, fontSize: 11, color: ink.accent, margin: [0, 0, 0, 24] }, { text: heading, style: 'title', margin: [0, 0, 0, 4] },
      { text: [p.name, p.e.jobTitle, formatDate(day)].filter(Boolean).join(', '), style: 'muted', margin: [0, 0, 0, 14] },
      ...parts.flatMap(([title, content]): Content[] => [{ text: title, style: 'h2' }, content]),
      ...(signed ? [{ columns: [line(`Datum, ${p.client.name}`), line(`Datum, ${p.name}`)], margin: [0, 48, 0, 0], unbreakable: true } as Content] : []),
    ],
  })
}
const goalTable = (goals: Goal[]): Content => {
  const judged = goals.some((g) => g.achieved !== null)
  const th = (text: string, right = false) => ({ text, style: 'th', alignment: right ? ('right' as const) : ('left' as const) })
  const percent = (n: number | null) => ({ text: n === null ? '' : `${n.toLocaleString('de-DE')} %`, alignment: 'right' as const })
  return { layout: plainTable, table: { headerRows: 1, widths: ['*', '*', 52, 48, ...(judged ? [48] : [])], body: [[th('Ziel'), th('Woran wir es messen'), th('Bis'), th('Gewicht', true), ...(judged ? [th('Erreicht', true)] : [])], ...goals.map((g) => [g.title, g.measure ?? '', formatDate(g.due), percent(g.weight), ...(judged ? [percent(g.achieved)] : [])])] } }
}

const zText = z.string().trim().max(4000).nullable().default(null)
const zYear = z.number().int().min(2000).max(2100)
export const talkApi = {
  /** Everybody with the last and the next talk, and the state of the targets. */
  talks: client('lohn:read', { year: zYear }, (c, i) => {
    const talks = Map.groupBy(listTalks(c.db, c.clientId), (t) => t.employeeId)
    return employees(c.db, c.clientId, { who: 'staff' }).filter((e) => e.kind !== 'owner' && (!e.end || e.end >= today()) && e.start.slice(0, 4) <= String(i.year)).map((e) => {
      const own = talks.get(e.id) ?? []
      const goals = goalsOf(c.db, c.clientId, e.id, i.year)
      const bonus = bonusRow(c.db, c.clientId, e.id, i.year)
      return { id: e.id, name: fullName(e), jobTitle: e.jobTitle, department: e.department, last: own.find((t) => t.status === 'done')?.day ?? null, ...nextTalk(own, e.start), goals: goals.length, reached: reached(goals), bonus: bonus.amount, paid: bonus.paid, agreedAt: bonus.agreedAt }
    })
  }),
  talkFile: client('lohn:read', { employeeId: zId, year: zYear }, (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const goals = goalsOf(c.db, c.clientId, p.e.id, i.year)
    const bonus = bonusRow(c.db, c.clientId, p.e.id, i.year)
    return { id: p.e.id, name: p.name, jobTitle: p.e.jobTitle, talks: listTalks(c.db, c.clientId, p.e.id), goals, bonus, reached: reached(goals), payable: bonusOf(bonus.amount, goals), hasAccess: p.e.userId !== null }
  }),
  saveTalk: client('lohn:write', { id: zId.nullable(), employeeId: zId, kind: z.enum(Object.keys(talkKinds) as [keyof typeof talkKinds]), day: zDate, review: zText, wishes: zText, agreed: zText, done: z.boolean() }, (c, { id, employeeId, done, ...i }) => {
    person(c.db, c.client, employeeId)
    if (done && i.day > today()) throw new AppError('Das Gespräch liegt in der Zukunft.', 'day')
    if (done && !i.review && !i.agreed) throw new AppError('Bitte festhalten, was besprochen oder vereinbart wurde.', 'review')
    const row = { ...i, status: done ? 'done' : 'planned' }
    if (!id) return { id: c.db.insert('hrTalks', { ...row, clientId: c.clientId, employeeId, createdAt: new Date().toISOString(), createdBy: c.user.id }) }
    const t = getTalk(c.db, c.clientId, id)
    if (t.employeeId !== employeeId) throw new AppError('Dieses Gespräch gehört zu einer anderen Person.')
    if (t.documentId) throw new AppError('Das Protokoll liegt schon in der Personalakte. Bitte ein neues Gespräch anlegen.')
    c.db.update('hrTalks', id, row)
    return { id }
  }),
  removeTalk: client('lohn:write', { id: zId }, (c, i) => {
    if (getTalk(c.db, c.clientId, i.id).documentId) throw new AppError('Das Protokoll liegt schon in der Personalakte.')
    c.db.remove('hrTalks', i.id)
    return true
  }),
  /** The minutes as PDF: to look at, or into the personnel file, on request open to the employee. */
  talkPdf: client('lohn:write', { id: zId, file: z.boolean(), visible: z.boolean().default(false) }, async (c, i) => {
    const t = getTalk(c.db, c.clientId, i.id)
    if (t.status !== 'done') throw new AppError('Ein Protokoll gibt es erst nach dem Gespräch.')
    const p = person(c.db, c.client, t.employeeId)
    const parts = ([['Rückblick', t.review], ['Wünsche und Entwicklung', t.wishes], ['Vereinbart', t.agreed]] as const).filter(([, v]) => v).map(([k, v]): [string, Content] => [k, { text: v! }])
    const pdf = await talkPdf(p, talkKinds[t.kind], t.day, parts, true)
    if (!i.file) return { pdf: Buffer.from(pdf).toString('base64') }
    c.db.tx(() => {
      if (getTalk(c.db, c.clientId, t.id).documentId) throw new AppError('Das Protokoll liegt schon in der Personalakte.')
      const documentId = store(c, p, `${talkKinds[t.kind]} ${formatDate(t.day)}`, t.day, pdf, i.visible)
      c.db.update('hrTalks', t.id, { documentId })
    })
    return { pdf: null }
  }),

  saveGoals: client('lohn:write', { employeeId: zId, year: zYear, bonus: zCents.nonnegative(), goals: z.array(z.object({ title: z.string().trim().min(3).max(200), measure: z.string().trim().max(300).nullable(), due: zDate.nullable(), weight: z.number().min(1).max(100), achieved: z.number().min(0).max(200).nullable() })).max(12) }, (c, i) => {
    person(c.db, c.client, i.employeeId)
    const before = bonusRow(c.db, c.clientId, i.employeeId, i.year)
    if (before.paid !== null) throw new AppError('Der Bonus ist schon beim Lohn. Bitte erst zurückholen.')
    const sum = i.goals.reduce((n, g) => n + g.weight, 0)
    if (i.goals.length && sum !== 100) throw new AppError(`Die Gewichte ergeben zusammen ${sum.toLocaleString('de-DE')} statt 100 %.`, 'goals')
    if (i.bonus && !i.goals.length) throw new AppError('Ein Bonus braucht mindestens ein Ziel.', 'goals')
    // Results leave the agreement as it was signed; everything else needs a new one.
    const terms = (goals: Omit<Goal, 'id'>[], amount: number) => JSON.stringify([amount, goals.map((g) => [g.title, g.measure, g.due, g.weight])])
    const same = terms(goalsOf(c.db, c.clientId, i.employeeId, i.year), before.amount) === terms(i.goals, i.bonus)
    c.db.run('DELETE FROM hrGoals WHERE clientId = ? AND employeeId = ? AND year = ?', [c.clientId, i.employeeId, i.year])
    i.goals.forEach((g, position) => c.db.insert('hrGoals', { ...g, clientId: c.clientId, employeeId: i.employeeId, year: i.year, position }))
    c.db.run('INSERT INTO hrBonuses (employeeId, clientId, year, amount, agreedAt) VALUES (?, ?, ?, ?, ?) ON CONFLICT (employeeId, year) DO UPDATE SET amount = excluded.amount, agreedAt = excluded.agreedAt', [i.employeeId, c.clientId, i.year, i.bonus, same ? before.agreedAt : null])
    return true
  }),
  goalsPdf: client('lohn:write', { employeeId: zId, year: zYear, file: z.boolean(), visible: z.boolean().default(false) }, async (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const goals = goalsOf(c.db, c.clientId, p.e.id, i.year)
    if (!goals.length) throw new AppError('Für dieses Jahr gibt es noch keine Ziele.')
    const { amount, agreedAt } = bonusRow(c.db, c.clientId, p.e.id, i.year)
    const due = bonusOf(amount, goals)
    const text = amount ? `Werden alle Ziele zu 100 % erreicht, beträgt der Bonus ${formatEuro(amount)} brutto. Er wird nach dem Gewicht und dem Ergebnis jedes Ziels berechnet und nach dem Ende des Jahres mit dem Lohn gezahlt.${due === null ? '' : ` Ergebnis: ${reached(goals)!.toLocaleString('de-DE')} %, das sind ${formatEuro(due)}.`}` : 'Mit diesen Zielen ist kein Bonus verbunden.'
    const pdf = await talkPdf(p, `Zielvereinbarung ${i.year}`, agreedAt ?? today(), [['Ziele', goalTable(goals)], ['Bonus', { text }]], true)
    if (!i.file) return { pdf: Buffer.from(pdf).toString('base64') }
    c.db.tx(() => {
      store(c, p, `Zielvereinbarung ${i.year}`, today(), pdf, i.visible)
      c.db.run('UPDATE hrBonuses SET agreedAt = COALESCE(agreedAt, ?) WHERE employeeId = ? AND year = ?', [today(), p.e.id, i.year])
    })
    return { pdf: null }
  }),
  /** Hands the bonus to payroll as wage type 2030, or takes it back while the month is open. */
  payGoals: client('lohn:write', { employeeId: zId, year: zYear, month: z.string().regex(/^\d{4}-\d\d$/).nullable() }, (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const bonus = bonusRow(c.db, c.clientId, p.e.id, i.year)
    const ref = `goal:${p.e.id}:${i.year}`
    if (bonus.paidMonth && isLocked(c.db, c.clientId, bonus.paidMonth)) throw new AppError(`Der Bonus ist mit ${formatMonth(bonus.paidMonth)} schon abgerechnet.`)
    if (!i.month) {
      removeMovement(c.db, c.clientId, { ref })
      c.db.run('UPDATE hrBonuses SET paid = NULL, paidMonth = NULL WHERE employeeId = ? AND year = ?', [p.e.id, i.year])
      return { amount: 0 }
    }
    const amount = bonusOf(bonus.amount, goalsOf(c.db, c.clientId, p.e.id, i.year))
    if (amount === null) throw new AppError('Erst alle Ziele bewerten, dann steht der Bonus fest.')
    if (!amount) throw new AppError('Es ist kein Bonus zu zahlen.')
    if (isLocked(c.db, c.clientId, i.month)) throw new AppError('Dieser Monat ist schon abgerechnet. Bitte einen späteren wählen.', 'month')
    addMovement(c.db, c.clientId, { employeeId: p.e.id, month: i.month, nr: '2030', amount, text: `Zielbonus ${i.year}`, source: 'hr', ref, userId: c.user.id })
    c.db.run('UPDATE hrBonuses SET paid = ?, paidMonth = ? WHERE employeeId = ? AND year = ?', [amount, i.month, p.e.id, i.year])
    c.audit('pay', 'personnelFile', p.e.id, { goals: i.year, amount, month: i.month })
    return { amount }
  }),
}

function store(c: { db: Db; clientId: number; user: { id: number; name: string } }, p: Person, title: string, date: string, bytes: Uint8Array, visible: boolean): number {
  const documentId = addEmployeeDocument(c.db, c.clientId, { employeeId: p.e.id, folder: 'Gespräche und Ziele', visible, file: { name: `${title} ${p.name}.pdf`, title, mime: 'application/pdf', bytes, date, source: 'hr', userId: c.user.id } })
  logAccess(c.db, c.clientId, p.e.id, c.user, 'Abgelegt', fileOf(c.db, c.clientId, p.e.id, documentId))
  if (visible) tellEmployee(c.db, p, `${title} liegt für Sie bereit`, '/lohn')
  return documentId
}
