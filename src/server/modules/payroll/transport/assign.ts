import type { AnswerFile, SvAnswer } from '../../../../core/payroll/svAnswers.ts'
import { writeAudit } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { employerNumbers, reportNumbers } from '../reportNumbers.ts'
import { auditFiles } from '../svSent.ts'
import { fileProcedures } from '../svFiles.ts'
import { reopenRecords } from './records.ts'
import { type Owner, releaseOf } from './setup.ts'

/** Whom an answer belongs to. */
export interface Sending {
  id: number
  clientId: number
  procedure: string
  name: string
  state: 'sending' | 'accepted' | 'refused'
  trackingId: string | null
}
const columns = 's.id, s.clientId, f.procedure, s.name, s.state, s.trackingId FROM svSendings s JOIN payFiles f ON f.id = s.fileId WHERE f.sender = $sender'
const kinds: Record<string, { mark: string; title: string }> = { ...fileProcedures, ...auditFiles }
/** Of the procedure in the first record of a file; null for one an import has brought and nobody knows. */
export const markOf = (procedure: string): string | null => (Object.hasOwn(kinds, procedure) ? kinds[procedure]!.mark : null)
export const titleOf = (procedure: string): string => (Object.hasOwn(kinds, procedure) ? kinds[procedure]!.title : 'Datei')

/** Our sending by the number the server gave it. */
export const sendingBy = (db: Db, sender: string, trackingId: string): Sending | null =>
  trackingId ? db.one<Sending>(`SELECT ${columns} AND s.trackingId = $trackingId ORDER BY s.state = 'refused', s.id DESC`, { sender, trackingId }) : null
/** Our sending by what stands in the file: procedure, receiver and number. Null when several fit. */
export function sendingOf(db: Db, sender: string, o: { mark: string | null; receiver: string; number: number | null; clientId?: number }): Sending | null {
  const list = o.number === null ? [] : db.all<Sending>(`SELECT ${columns} AND s.test = 0 AND s.state <> 'refused' AND f.receiver = $receiver AND f.number = $number AND ($clientId IS NULL OR s.clientId = $clientId)`, { sender, receiver: o.receiver, number: o.number, clientId: o.clientId ?? null })
  const fitting = o.mark === null ? list : list.filter((s) => markOf(s.procedure) === o.mark)
  return fitting.length === 1 ? fitting[0]! : null
}

/** An answer about a whole file of ours: refused as it stands, or a word on a file for the audit. */
export const aboutFile = (db: Db, file: AnswerFile, a: SvAnswer, trackingId: string, clientId?: number): Sending | null => {
  if (a.data.kind !== 'audit' && !(a.data.kind === 'error' && !a.reference)) return null
  const mark = a.data.kind === 'audit' ? auditFiles[a.data.books ? 'auditBooks' : 'auditWages'].mark : a.mark
  return sendingBy(db, file.receiver, trackingId) ?? sendingOf(db, file.receiver, { mark, receiver: file.sender, number: a.data.file, ...(clientId === undefined ? {} : { clientId }) })
}

const only = <T>(list: T[]): T | null => (list.length === 1 ? list[0]! : null)
/** The client an answer is for: by our own record, by the sending it belongs to, and by a company number an administrator has released for just one. Null: nobody can say. */
export function clientOfAnswer(db: Db, owner: Owner, file: AnswerFile, trackingId: string): (a: SvAnswer) => number | null {
  const released = db.all<Client>('SELECT * FROM clients').filter((c) => releaseOf(db, c)?.sender === owner.number).map((c) => ({ id: c.id, numbers: employerNumbers(c), accounts: reportNumbers(c).account }))
  const ids = (sql: string, values: string[]) => db.all<{ clientId: number }>(`SELECT DISTINCT clientId FROM ${sql}`, values).map((r) => r.clientId)
  return (a) => {
    if (a.reference) {
      const by = only(ids('payFiles WHERE sender = ? AND instr(content, ?) > 0', [owner.number, `"id":${JSON.stringify(a.reference)}`]))
      if (by) return by
    }
    // The insurer takes an answer back: it names only that one.
    if (a.data.kind === 'sickNote' && a.data.of) return only(ids("payAnswers WHERE key = ? OR key LIKE ? || '#%'", [`sickNote:${a.data.of}`, `sickNote:${a.data.of}`]))
    const sent = aboutFile(db, file, a, trackingId) ?? sendingBy(db, owner.number, trackingId)
    if (sent) return sent.clientId
    return a.company ? (only(released.filter((c) => ((a.data.kind === 'fund' ? c.accounts : c.numbers).includes(a.company!))))?.id ?? null) : null
  }
}

/** The file came back as a whole: nothing of it was handed in, and it may go out again. */
export function refuseSending(db: Db, s: Sending, o: { text: string; trackingId?: string; userId: number }): boolean {
  if (s.state === 'refused') return false
  if (s.state === 'accepted') reopenRecords(db, s.clientId, s.id, s.trackingId)
  const trackingId = o.trackingId ?? s.trackingId
  db.update('svSendings', s.id, { state: 'refused', trackingId, text: o.text })
  writeAudit(db, o.userId, s.clientId, 'refused', 'svSending', s.id, { trackingId, text: o.text })
  return true
}
