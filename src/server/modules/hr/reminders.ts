import { addDays, addMonths, formatDate, makeDate, today, year, type IsoDate } from '../../../core/dates.ts'
import { certificateDue } from '../../../core/hr/sick.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { openTo } from '../files/service.ts'
import { employees } from '../payroll/service.ts'
import { listAbsences } from './absences.ts'
import { fullName, profileOf } from './people.ts'
import { hrSettings, placeOf } from './settings.ts'
import { listTalks, nextTalk } from './talks.ts'
import { standings } from './trainings.ts'

export interface Reminder {
  /** Same key again after it is done: gone. */
  ref: string
  employeeId: number | null
  name: string | null
  kind: 'probation' | 'contract' | 'permit' | 'document' | 'birthday' | 'jubilee' | 'certificate' | 'training' | 'talk' | 'own'
  title: string
  due: IsoDate
  /** Days before the due day the reminder shows up. */
  lead: number
}
/** What the employer should think of, worked out from the data; done ones are left out. */
export function reminders(db: Db, client: Client, userId: number, day: IsoDate = today()): Reminder[] {
  const out: Reminder[] = []
  const place = placeOf(client)
  const files = Map.groupBy(db.all<{ employeeId: number; documentId: number; title: string; expires: string }>(`SELECT e.employeeId, e.documentId, COALESCE(d.title, d.name) AS title, e.expires FROM employeeDocuments e JOIN documents d ON d.id = e.documentId WHERE e.clientId = ? AND e.expires IS NOT NULL AND d.deletedAt IS NULL AND ${openTo(userId)}`, [client.id]), (f) => f.employeeId)
  const sick = Map.groupBy(listAbsences(db, client.id, { from: addDays(day, -30), to: day, status: ['approved'] }).filter((a) => a.kind === 'sick' && a.certificate === 'none'), (a) => a.employeeId)
  const training = Map.groupBy(standings(db, client.id, day), (s) => s.employeeId)
  const talks = Map.groupBy(listTalks(db, client.id), (t) => t.employeeId)
  for (const e of employees(db, client.id)) {
    const name = fullName(e)
    const add = (kind: Reminder['kind'], title: string, due: IsoDate, lead: number, key: string = due) => out.push({ ref: `${kind}:${e.id}:${key}`, employeeId: e.id, name, kind, title, due, lead })
    if (e.probationUntil) add('probation', 'Probezeit endet', e.probationUntil, 42)
    if (e.limitedUntil) add('contract', 'Befristung endet', e.limitedUntil, 90)
    const { permitUntil, permit } = profileOf(db, e.id)
    if (permitUntil) add('permit', `${permit || 'Arbeitserlaubnis'} läuft ab`, permitUntil, 90)
    for (const f of files.get(e.id) ?? []) add('document', `${f.title} läuft ab`, f.expires, 60, `${f.documentId}:${f.expires}`)
    if (e.birthDate) {
      const thisYear = makeDate(year(day), 1, 1).slice(0, 5) + e.birthDate.slice(5).replace('02-29', '02-28')
      const next = thisYear < day ? addMonths(thisYear, 12) : thisYear
      const age = year(next) - year(e.birthDate)
      add('birthday', age % 10 === 0 || age === 65 ? `${age}. Geburtstag` : 'Geburtstag', next, 7)
    }
    for (const n of [10, 20, 25, 30, 40]) if (year(e.start) + n === year(day) || year(e.start) + n === year(day) + 1) add('jubilee', `${n} Jahre im Betrieb`, addMonths(e.start, n * 12), 30)
    for (const t of training.get(e.id) ?? []) if (t.validUntil && !t.planned) add('training', `${t.course} ${t.validUntil < day ? 'ist abgelaufen' : 'läuft ab'}`, t.validUntil, 60, `${t.courseId}:${t.validUntil}`)
    // Only where yearly talks are held at all.
    const talk = nextTalk(talks.get(e.id) ?? [], e.start)
    if (talks.size && e.kind !== 'owner' && !talk.planned) add('talk', 'Jahresgespräch führen', talk.due, 30)
    for (const a of sick.get(e.id) ?? []) {
      const due = certificateDue(a.start, a.end, (d) => isWorkday(d, place), hrSettings(client).certificateDays)
      if (due) add('certificate', `Krankschreibung ab ${formatDate(a.start)} fehlt`, due, 0, String(a.id))
    }
  }
  for (const r of db.all<{ id: number; employeeId: number | null; title: string; due: string }>('SELECT id, employeeId, title, due FROM hrReminders WHERE clientId = ? AND ref IS NULL AND doneAt IS NULL', [client.id])) {
    const e = r.employeeId ? db.one<{ firstName: string; lastName: string }>('SELECT firstName, lastName FROM employees WHERE id = ?', [r.employeeId]) : null
    out.push({ ref: `own:${r.id}`, employeeId: r.employeeId, name: e && fullName(e), kind: 'own', title: r.title, due: r.due, lead: 14 })
  }
  const done = new Set(db.all<{ ref: string }>('SELECT ref FROM hrReminders WHERE clientId = ? AND ref IS NOT NULL', [client.id]).map((r) => r.ref))
  return out.filter((r) => !done.has(r.ref) && (r.due >= addDays(day, -60) || r.kind === 'own')).sort((a, b) => a.due.localeCompare(b.due))
}
export const dueReminders = (list: Reminder[], day: IsoDate = today()): Reminder[] => list.filter((r) => addDays(r.due, -r.lead) <= day)

export function finishReminder(db: Db, clientId: number, key: string, userId: number): void {
  const now = new Date().toISOString()
  const own = key.match(/^own:(\d+)$/)?.[1]
  if (own) db.run('UPDATE hrReminders SET doneAt = ?, doneBy = ? WHERE id = ? AND clientId = ?', [now, userId, Number(own), clientId])
  else db.run('INSERT INTO hrReminders (clientId, title, due, ref, doneAt, doneBy, createdAt, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [clientId, 'erledigt', today(), key, now, userId, now, userId])
}
