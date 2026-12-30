import { addDays, formatDate } from '../../../core/dates.ts'
import { certificateDue } from '../../../core/hr/sick.ts'
import { MINIJOB_CENTER, receivingOffice } from '../../../core/payroll/params.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { askAgainAfter, interimMarks, sickNoteRecord, type SickNoteSource, sickNoteWithdrawal } from '../../../core/payroll/sickNote.ts'
import type { SickNoteAnswer } from '../../../core/payroll/svAnswers.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import { textBelow } from '../../../core/payroll/xmlSchema.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { hrSettings, placeOf } from '../hr/settings.ts'
import { absences, changes, employees, recordAt } from './service.ts'
import { readStored, zAnswer } from './stored.ts'
import type { SvItem } from './svFiles.ts'
import { type SentRecord, sentElement, sentRecords } from './svSent.ts'

/** Six weeks: afterwards the insurer pays and tells the end itself (Verfahrensbeschreibung eAU 3.1). */
const PAID_DAYS = 42

/** Within this time the insurer has checked everything (Verfahrensbeschreibung eAU 3.2.1): after it a request is no longer open. */
const OPEN_DAYS = 28

/** What the insurers said last to each request. */
const lastMarks = (db: Db, clientId: number) => new Map(db.all<{ reference: string; data: string }>("SELECT reference, data FROM payAnswers WHERE clientId = ? AND kind = 'sickNote' AND reference IS NOT NULL ORDER BY id", [clientId]).flatMap((r): [string, Pick<SickNoteAnswer, 'mark' | 'created'>][] => { const d = readStored(zAnswer, r.data); return d?.kind === 'sickNote' ? [[r.reference, d]] : [] }))

/** Requests about illnesses that are gone or began on another day, as long as the last word is not spoken (3.1.3). */
function withdrawals(db: Db, client: Client, x: SvFrame, sent: SentRecord[], marks: ReturnType<typeof lastMarks>, id: (...parts: string[]) => string): SvItem[] {
  const since = addDays(x.created.slice(0, 10), -OPEN_DAYS)
  const done = new Set(sent.flatMap((r) => r.about?.of ?? []))
  const open = sent.filter((r) => r.sentAt >= since && r.about && !r.about.of && !done.has(r.id) && (!marks.get(r.id)?.mark || interimMarks.includes(marks.get(r.id)!.mark!)))
  if (!open.length) return []
  const sick = new Set(db.all<{ number: number; start: string }>("SELECT e.number, a.start FROM payAbsences a JOIN employees e ON e.id = a.employeeId WHERE a.clientId = ? AND a.kind = 'sick'", [client.id]).map((a) => `${a.number}:${a.start}`))
  return open.filter((r) => !sick.has(`${r.about!.number}:${r.about!.start}`)).flatMap((r): SvItem[] => {
    const element = sentElement(db, r, 'Anforderung_eAU_AG')
    const receiver = element && textBelow(element, 'Empfaengernummer')
    if (!element || !receiver) return []
    const own = id('x', r.id)
    return [{ id: own, procedure: 'sickNote', receiver: r.receiver, who: r.who, title: `Abruf zurückziehen, krank ab ${formatDate(r.about!.start!)}`, gaps: [], about: { ...r.about!, of: r.id }, record: sickNoteWithdrawal(x, { id: own, of: r.id, receiver, sent: element }) }]
  })
}

/** Sick notes nobody has yet, for illnesses that began in the month. Asking early brings no answer: the insurer has it a day after the doctor (3.1.1). */
export function sickNoteItems(db: Db, client: Client, month: string, x: SvFrame, o: Pick<SickNoteSource, 'firm' | 'contact'> & { id: (...parts: (string | number)[]) => string }): SvItem[] {
  const today = x.created.slice(0, 10)
  const sent = sentRecords(db, client.id, 'sickNote')
  const marks = lastMarks(db, client.id)
  const back = withdrawals(db, client, x, sent, marks, o.id)
  const here = absences(db, client.id, { from: addDays(`${month}-01`, -PAID_DAYS), to: today }).filter((a) => a.kind === 'sick')
  if (!here.some((a) => a.start.startsWith(month))) return back
  const known = new Set(db.all<{ ref: string }>("SELECT 'leave:' || id AS ref FROM hrAbsences WHERE clientId = ? AND certificate = 'received'", [client.id]).map((r) => r.ref))
  const { certificateDays } = hrSettings(client)
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const withdrawn = new Set(sent.flatMap((r) => r.about?.of ?? []))
  const again = (r: SentRecord) => {
    const last = marks.get(r.id)
    return last?.mark && askAgainAfter[last.mark] ? addDays(last.created, askAgainAfter[last.mark]!) : null
  }
  return [...back, ...here.filter((a) => a.start.startsWith(month) && !(a.ref && known.has(a.ref))).flatMap((a): SvItem[] => {
    const now = people.get(a.employeeId)!
    const e = recordAt(changes(db, a.employeeId), a.start)
    // Who is insured privately brings the note on paper.
    if (!e.personGroup || e.privateHealth) return []
    let first = a.start
    for (let before = here.find((b) => b.employeeId === a.employeeId && b.end === addDays(first, -1)); before; before = here.find((b) => b.employeeId === a.employeeId && b.end === addDays(first, -1))) first = before.start
    const due = first < a.start ? addDays(a.start, -1) : certificateDue(a.start, a.end, (d) => isWorkday(d, placeOf(client, e.workState)), certificateDays)
    if (!due || today <= due || a.start >= addDays(first, PAID_DAYS)) return []
    const before = sent.filter((r) => r.about?.number === now.number && r.about.start === a.start && !r.about.of)
    // Withdrawn after an interim answer: the insurer is still looking (3.1.3).
    if (before.some((r) => withdrawn.has(r.id) && (again(r) ?? '') > today)) return []
    const closed = before.filter((r) => withdrawn.has(r.id) || (again(r) ?? '9999') <= today).length
    const id = o.id(now.number, 'sickNote', a.start, ...(closed ? [closed] : []))
    // Minijobs pay to the Minijob-Zentrale, but the note lies with the insurer of the person.
    const receiver = e.insurer && e.insurer !== MINIJOB_CENTER ? e.insurer : ''
    return [{
      id, about: { what: 'sickNote', number: now.number, start: a.start }, procedure: 'sickNote', receiver: receivingOffice(receiver), who: fullName(e), title: `Krank ab ${formatDate(a.start)}`,
      gaps: [!receiver && 'Krankenkasse', !e.birthDate && 'Geburtsdatum', !e.svNumber && !e.birthPlace && 'Versicherungsnummer oder Geburtsort'].filter((g) => typeof g === 'string'),
      record: sickNoteRecord(x, { id, record: e, number: now.number, from: a.start, receiver, firm: o.firm, contact: o.contact }),
    }]
  })]
}
