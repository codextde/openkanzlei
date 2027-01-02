import { addDays, formatDate, localDay } from '../../../core/dates.ts'
import { certificateDue } from '../../../core/hr/sick.ts'
import { MINIJOB_CENTER, receivingOffice } from '../../../core/payroll/params.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { askAgainFrom, interimMarks, isKept, sickNoteRecord, type SickNoteSource, sickNoteWithdrawal } from '../../../core/payroll/sickNote.ts'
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

interface Note {
  /** The person has said to be ill (§ 5 Abs. 1 EFZG); without that nobody may ask. */
  reported: boolean
  received: boolean
  /** Day after the end of the note that is there, while the person stays ill. */
  next: string | null
}
/** What the staff department knows about each illness. */
const notes = (db: Db, clientId: number): Map<string, Note> =>
  new Map(db.all<{ ref: string; certificate: string; end: string; until: string | null; reported: number | null }>("SELECT 'leave:' || id AS ref, certificate, \"end\", json_extract(data, '$.certifiedUntil') AS until, json_extract(data, '$.reported') AS reported FROM hrAbsences WHERE clientId = ? AND kind = 'sick'", [clientId])
    .map((r): [string, Note] => [r.ref, { reported: r.reported !== 0, received: r.certificate === 'received', next: r.certificate === 'received' && r.until && r.until < r.end ? addDays(r.until, 1) : null }]))

/** When a request that went out may be repeated; the user does that, never the program by itself. */
export function repeatFrom(db: Db, clientId: number, record: string, sentAt: string): string | null {
  return askAgainFrom(localDay(sentAt), lastMarks(db, clientId).get(record))
}

/** Requests about illnesses that are gone or began on another day, as long as the last word is not spoken (3.1.3). */
function withdrawals(db: Db, client: Client, x: SvFrame, sent: SentRecord[], marks: ReturnType<typeof lastMarks>, id: (...parts: string[]) => string): SvItem[] {
  const since = addDays(x.created.slice(0, 10), -OPEN_DAYS)
  const done = new Set(sent.flatMap((r) => r.about?.of ?? []))
  const open = sent.filter((r) => r.sentAt >= since && r.about && !r.about.of && !done.has(r.id) && (!marks.get(r.id)?.mark || interimMarks.includes(marks.get(r.id)!.mark!)))
  if (!open.length) return []
  const noted = notes(db, client.id)
  const sick = new Set(db.all<{ number: number; start: string; end: string; ref: string | null }>("SELECT e.number, a.start, a.\"end\", a.ref FROM payAbsences a JOIN employees e ON e.id = a.employeeId WHERE a.clientId = ? AND a.kind = 'sick'", [client.id]).flatMap((a) => [a.start, noted.get(a.ref ?? '')?.next ?? a.start].map((start) => `${a.number}:${start}`)))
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
  const noted = notes(db, client.id)
  const here = absences(db, client.id, { from: addDays(`${month}-01`, -PAID_DAYS), to: today }).filter((a) => a.kind === 'sick').map((a) => ({ ...a, note: noted.get(a.ref ?? '') }))
  const open = here.filter((a) => a.note?.reported !== false && (!a.note?.received || a.note.next)).map((a) => ({ ...a, from: a.note?.next ?? a.start })).filter((a) => a.from.startsWith(month) && isKept(a.from, today))
  if (!open.length) return back
  const { certificateDays } = hrSettings(client)
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const withdrawn = new Set(sent.flatMap((r) => r.about?.of ?? []))
  // Without the number only after the pension insurance has found nobody, or several (§ 109 SGB IV, DSVV).
  const unnumbered = new Set(db.all<{ employeeId: number }>("SELECT employeeId FROM payAnswers WHERE clientId = ? AND kind = 'number' AND json_extract(data, '$.result') IN ('none', 'several') AND employeeId IS NOT NULL", [client.id]).map((r) => r.employeeId))
  return [...back, ...open.flatMap((a): SvItem[] => {
    const now = people.get(a.employeeId)!
    const e = recordAt(changes(db, a.employeeId), a.from)
    // Who is insured privately brings the note on paper.
    if (!e.personGroup || e.privateHealth) return []
    let first = a.start
    for (let before = here.find((b) => b.employeeId === a.employeeId && b.end === addDays(first, -1)); before; before = here.find((b) => b.employeeId === a.employeeId && b.end === addDays(first, -1))) first = before.start
    // The insurer has a note a day after the doctor, also one that goes on.
    const due = first < a.from ? a.from : certificateDue(a.start, a.end, (d) => isWorkday(d, placeOf(client, e.workState)), certificateDays)
    if (!due || today <= due || a.from >= addDays(first, PAID_DAYS)) return []
    const before = sent.filter((r) => r.about?.number === now.number && r.about.start === a.from && !r.about.of)
    if (before.some((r) => !withdrawn.has(r.id))) return []
    // Withdrawn after an interim answer: the insurer is still looking (3.1.3).
    if (before.some((r) => marks.get(r.id)?.mark && (repeatFrom(db, client.id, r.id, r.sentAt) ?? '') > today)) return []
    const id = o.id(now.number, 'sickNote', a.from, ...(before.length ? [before.length] : []))
    // Minijobs pay to the Minijob-Zentrale, but the note lies with the insurer of the person.
    const receiver = e.insurer && e.insurer !== MINIJOB_CENTER ? e.insurer : ''
    return [{
      id, about: { what: 'sickNote', number: now.number, start: a.from }, procedure: 'sickNote', receiver: receivingOffice(receiver), who: fullName(e), title: `Krank ab ${formatDate(a.from)}`,
      gaps: [!receiver && 'Krankenkasse', !e.birthDate && 'Geburtsdatum', !e.svNumber && !unnumbered.has(a.employeeId) && 'Versicherungsnummer, sie wird vorher bei der Rentenversicherung abgefragt', !e.svNumber && !e.birthPlace && 'Geburtsort'].filter((g) => typeof g === 'string'),
      record: sickNoteRecord(x, { id, record: e, number: now.number, from: a.from, receiver, firm: o.firm, contact: o.contact }),
    }]
  })]
}
