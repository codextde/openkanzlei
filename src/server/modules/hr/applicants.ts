import { z } from 'zod'
import { applicantUntil } from '../../../core/hr/applicants.ts'
import { addDays, addMonths, formatDate, today } from '../../../core/dates.ts'
import personal from '../../../data/personal.json' with { type: 'json' }
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, client, type User, zDate, zId } from '../../module.ts'
import { letterPdf } from '../../pdf.ts'
import { seal, unseal } from '../../secrets.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { addEmployeeDocument } from '../payroll/service.ts'
import { clientHold, logDeletion } from './retention.ts'

export const stages = { new: 'Eingegangen', review: 'In Prüfung', interview: 'Gespräch', offer: 'Angebot', hired: 'Eingestellt', rejected: 'Abgesagt', withdrawn: 'Zurückgezogen' } as const
export type Stage = keyof typeof stages
const decidedStages: Stage[] = ['hired', 'rejected', 'withdrawn']
const stageKeys = Object.keys(stages) as [Stage]

interface Row {
  id: number
  clientId: number
  positionId: number | null
  job: string
  name: string
  email: string | null
  phone: string | null
  street: string | null
  zip: string | null
  city: string | null
  source: string | null
  received: string
  stage: Stage
  decided: string | null
  consentUntil: string | null
  joinerId: number | null
  createdAt: string
}
const columns = 'id, clientId, positionId, job, name, email, phone, street, zip, city, source, received, stage, decided, consentUntil, joinerId, createdAt'
/** Months the data stay after the decision. */
export const keepMonths = (c: Client): number => clientSetting<{ months: number }>(c, 'hrApplicants', { months: personal.bewerbung.monate }).months
const goneOn = (row: Pick<Row, 'decided' | 'consentUntil'>, months: number) => (row.decided ? applicantUntil(row.decided, months, row.consentUntil) : null)

export const listApplicants = (db: Db, c: Client) => {
  const months = keepMonths(c)
  const files = new Map(db.all<{ applicantId: number; n: number }>('SELECT applicantId, COUNT(*) AS n FROM hrApplicantFiles WHERE clientId = ? GROUP BY applicantId', [c.id]).map((r) => [r.applicantId, r.n]))
  return db.all<Row>(`SELECT ${columns} FROM hrApplicants WHERE clientId = ? ORDER BY received DESC, id DESC`, [c.id]).map(({ clientId: _, ...r }) => ({ ...r, until: goneOn(r, months), files: files.get(r.id) ?? 0 }))
}
export function getApplicant(db: Db, clientId: number, id: number): Row {
  const row = db.one<Row>(`SELECT ${columns} FROM hrApplicants WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diese Bewerbung gibt es nicht.', undefined, 404)
  return row
}
export const event = (db: Db, row: Pick<Row, 'id' | 'clientId'>, kind: 'note' | 'stage' | 'letter', text: string, user: { id: number | null; name: string }) =>
  db.insert('hrApplicantEvents', { clientId: row.clientId, applicantId: row.id, kind, text, at: new Date().toISOString(), userId: user.id, userName: user.name })

/** A decision starts the clock for the deletion; back in the process stops it. */
export function moveApplicant(db: Db, clientId: number, id: number, stage: Stage, user: Pick<User, 'id' | 'name'>, day = today()): void {
  const row = getApplicant(db, clientId, id)
  if (row.stage === stage) return
  db.update('hrApplicants', id, { stage, decided: decidedStages.includes(stage) ? (row.decided ?? day) : null })
  event(db, row, 'stage', stages[stage], user)
}

export const maxFile = 10 * 1024 * 1024
export function addApplicantFile(db: Db, clientId: number, id: number, file: { name: string; mime: string; bytes: Uint8Array }): number {
  getApplicant(db, clientId, id)
  if (file.bytes.byteLength > maxFile) throw new AppError('Die Datei ist zu groß (höchstens 10 MB).')
  return db.insert('hrApplicantFiles', { clientId, applicantId: id, name: file.name, mime: file.mime, size: file.bytes.byteLength, body: seal(db, Buffer.from(file.bytes).toString('base64')), at: new Date().toISOString() })
}
export function applicantFiles(db: Db, clientId: number, id: number): { id: number; name: string; mime: string; bytes: Uint8Array }[] {
  return db.all<{ id: number; name: string; mime: string; body: string }>('SELECT id, name, mime, body FROM hrApplicantFiles WHERE applicantId = ? AND clientId = ? ORDER BY id', [id, clientId]).map(({ body, ...f }) => ({ ...f, bytes: new Uint8Array(Buffer.from(unseal(db, body), 'base64')) }))
}

/** Everything about the person goes; the proof names neither person nor job. */
export function eraseApplicant(db: Db, clientId: number, id: number, by: { id: number; name: string } | null, basis: string): void {
  const row = getApplicant(db, clientId, id)
  const files = db.value<number>('SELECT COUNT(*) FROM hrApplicantFiles WHERE applicantId = ?', [id]) ?? 0
  db.tx(() => {
    db.remove('hrApplicants', id)
    logDeletion(db, { clientId, kind: 'applicant', folder: 'Bewerbung', date: row.received, until: row.decided ? goneOn(row, keepMonths(getClient(db, clientId))) : null, basis, files, approvedBy: by?.id ?? null, approvedName: by?.name ?? 'automatisch' })
  })
}
/** The form for new employees is on its way; the applicant is done. */
export function hireApplicant(db: Db, clientId: number, id: number, joinerId: number, user: Pick<User, 'id' | 'name'>): void {
  moveApplicant(db, clientId, id, 'hired', user)
  db.update('hrApplicants', id, { joinerId })
}
/** The person has started: the papers move into the personnel file, the application goes. */
export function takeOverApplicant(db: Db, clientId: number, joinerId: number, employeeId: number, user: { id: number; name: string }): void {
  const row = db.one<{ id: number; received: string }>('SELECT id, received FROM hrApplicants WHERE joinerId = ? AND clientId = ?', [joinerId, clientId])
  if (!row) return
  for (const f of applicantFiles(db, clientId, row.id)) addEmployeeDocument(db, clientId, { employeeId, folder: 'Bewerbung', file: { name: f.name, title: f.name.replace(/\.\w+$/, ''), mime: f.mime, bytes: f.bytes, date: row.received, source: 'hr', userId: user.id } })
  if (!clientHold(getClient(db, clientId))) eraseApplicant(db, clientId, row.id, user, 'Eingestellt, Unterlagen liegen in der Personalakte')
}
/** Daily job: the period after the decision is over. */
export function eraseOldApplicants(db: Db, day = today()): number {
  let count = 0
  const failed = new Failures('Löschen alter Bewerbungen')
  for (const { clientId } of db.all<{ clientId: number }>('SELECT DISTINCT clientId FROM hrApplicants WHERE decided IS NOT NULL')) {
    try {
      const c = getClient(db, clientId)
      if (clientHold(c)) continue
      for (const a of listApplicants(db, c)) {
        if (!a.until || a.until >= day) continue
        eraseApplicant(db, clientId, a.id, null, 'Frist nach der Entscheidung abgelaufen (§ 15 Abs. 4 AGG, § 61b ArbGG)')
        count++
      }
    } catch (error) {
      failed.add(clientId, error)
    }
  }
  failed.report(db)
  return count
}

export const letters = { received: 'Eingangsbestätigung', rejection: 'Absage', afterInterview: 'Absage nach dem Gespräch', pool: 'Absage mit Bitte, die Unterlagen zu behalten' } as const
type Letter = keyof typeof letters
/** Own wording. A refusal gives no reason: any reason can be read as a hint in the sense of § 22 AGG. */
export function letterText(c: Client, a: Pick<Row, 'name' | 'job' | 'received'>, kind: Letter): { subject: string; text: string } {
  const gone = formatDate(addMonths(today(), keepMonths(c)))
  const thanks = `vielen Dank für Ihre Bewerbung als ${a.job} und die Zeit, die Sie sich dafür genommen haben.`
  const no = 'Wir können Ihnen die Stelle leider nicht anbieten.'
  const bye = 'Für Ihren weiteren Weg wünschen wir Ihnen alles Gute.'
  const body: Record<Letter, string[]> = {
    received: [`vielen Dank für Ihre Bewerbung als ${a.job}. Sie ist am ${formatDate(a.received)} bei uns eingegangen.`, `Wir prüfen Ihre Unterlagen und melden uns bis zum ${formatDate(addDays(today(), 21))} bei Ihnen.`, `Ihre Daten verwenden wir nur für dieses Verfahren. Wenn wir nicht zusammenkommen, löschen wir sie ${keepMonths(c)} Monate nach der Entscheidung.`],
    rejection: [thanks, no, `Ihre Unterlagen löschen wir bis zum ${gone}.`, bye],
    afterInterview: [`vielen Dank für Ihre Bewerbung als ${a.job} und das Gespräch mit uns.`, no, `Ihre Unterlagen löschen wir bis zum ${gone}.`, bye],
    pool: [thanks, no, `Gern würden wir Ihre Unterlagen für spätere Stellen aufheben, längstens bis zum ${formatDate(addMonths(today(), 12))}. Das geht nur, wenn Sie einverstanden sind. Eine kurze Antwort genügt, und Sie können Ihr Einverständnis jederzeit zurücknehmen.`, `Ohne Ihre Antwort löschen wir alles bis zum ${gone}.`, bye],
  }
  return { subject: `Ihre Bewerbung als ${a.job}`, text: [`Guten Tag ${a.name},`, ...body[kind], `Mit freundlichen Grüßen\n${c.name}`].join('\n\n') }
}

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
const zApplicant = { positionId: zId.nullable().default(null), job: z.string().trim().min(2).max(120), name: z.string().trim().min(2).max(120), email: z.email().nullable().default(null), phone: text(40), street: text(120), zip: text(12), city: text(80), source: text(80), received: zDate }
const zLetter = z.enum(Object.keys(letters) as [Letter])
const zText = { subject: z.string().trim().min(3).max(150), text: z.string().trim().min(20).max(6000) }
const requirePosition = (db: Db, clientId: number, id: number | null) => {
  if (id && !db.value('SELECT 1 FROM hrPositions WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diese Stelle gibt es nicht.', 'positionId', 404)
}
export const applicantApi = {
  applicants: client('lohn:read', {}, (c) => ({ list: listApplicants(c.db, c.client), months: keepMonths(c.client), hold: clientHold(c.client), mail: mailReady(c.db), positions: c.db.all<{ id: number; title: string }>('SELECT id, title FROM hrPositions WHERE clientId = ? ORDER BY title', [c.clientId]) })),
  applicant: client('lohn:read', { id: zId }, (c, i) => {
    const { clientId: _, ...a } = getApplicant(c.db, c.clientId, i.id)
    return {
      ...a, until: goneOn(a, keepMonths(c.client)), letters: (Object.keys(letters) as Letter[]).map((kind) => ({ kind, title: letters[kind], ...letterText(c.client, a, kind) })),
      events: c.db.all<{ id: number; kind: 'note' | 'stage' | 'letter'; text: string; at: string; userName: string }>('SELECT id, kind, text, at, userName FROM hrApplicantEvents WHERE applicantId = ? ORDER BY id DESC', [a.id]),
      files: c.db.all<{ id: number; name: string; size: number }>('SELECT id, name, size FROM hrApplicantFiles WHERE applicantId = ? ORDER BY id', [a.id]),
    }
  }),
  saveApplicant: client('lohn:write', { id: zId.nullable().default(null), ...zApplicant }, (c, { id, ...i }) => {
    requirePosition(c.db, c.clientId, i.positionId)
    if (id) {
      getApplicant(c.db, c.clientId, id)
      c.db.update('hrApplicants', id, i)
      return { id }
    }
    const created = c.db.insert('hrApplicants', { ...i, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
    event(c.db, { id: created, clientId: c.clientId }, 'stage', stages.new, c.user)
    return { id: created }
  }),
  moveApplicant: client('lohn:write', { id: zId, stage: z.enum(stageKeys) }, (c, i) => {
    if (i.stage === 'hired') throw new AppError('Eingestellt wird über „Einstellen“. Dann geht der Personalfragebogen heraus.')
    if (getApplicant(c.db, c.clientId, i.id).stage === 'hired') throw new AppError('Diese Person ist schon eingestellt.')
    moveApplicant(c.db, c.clientId, i.id, i.stage, c.user)
    return true
  }),
  noteApplicant: client('lohn:write', { id: zId, text: z.string().trim().min(2).max(2000) }, (c, i) => ({ id: event(c.db, getApplicant(c.db, c.clientId, i.id), 'note', i.text, c.user) })),
  removeApplicantNote: client('lohn:write', { id: zId, noteId: zId }, (c, i) => {
    c.db.run("DELETE FROM hrApplicantEvents WHERE id = ? AND applicantId = ? AND clientId = ? AND kind = 'note'", [i.noteId, i.id, c.clientId])
    return true
  }),
  removeApplicantFile: client('lohn:write', { id: zId, fileId: zId }, (c, i) => {
    c.db.run('DELETE FROM hrApplicantFiles WHERE id = ? AND applicantId = ? AND clientId = ?', [i.fileId, i.id, c.clientId])
    return true
  }),
  /** Consent to keep the papers for later openings (Art. 6 Abs. 1 a DSGVO); null when it is taken back. */
  consentApplicant: client('lohn:write', { id: zId, until: zDate.nullable() }, (c, i) => {
    const row = getApplicant(c.db, c.clientId, i.id)
    if (i.until && (i.until <= today() || i.until > addMonths(today(), 24))) throw new AppError('Bitte einen Tag in den nächsten zwei Jahren wählen.', 'until')
    c.db.update('hrApplicants', i.id, { consentUntil: i.until })
    event(c.db, row, 'note', i.until ? `Einverstanden, dass wir die Unterlagen bis ${formatDate(i.until)} behalten` : 'Einverständnis zurückgenommen', c.user)
    return true
  }),
  applicantLetterPdf: client('lohn:read', { id: zId, ...zText }, async (c, i) => {
    const a = getApplicant(c.db, c.clientId, i.id)
    const pdf = await letterPdf(c.db, { from: c.client, to: a, subject: i.subject, content: i.text.split(/\n{2,}/).map((t) => ({ text: t, margin: [0, 0, 0, 9] })) })
    return { pdf: Buffer.from(pdf).toString('base64') }
  }),
  /** Sent by mail, or noted because it goes out on paper. A refusal ends the process. */
  sendApplicantLetter: client('lohn:write', { id: zId, kind: zLetter, mail: z.boolean(), ...zText }, async (c, i) => {
    const a = getApplicant(c.db, c.clientId, i.id)
    if (a.stage === 'hired') throw new AppError('Diese Person ist schon eingestellt.')
    if (i.mail) {
      if (!a.email) throw new AppError('Es ist keine E-Mail-Adresse hinterlegt.')
      await sendMail(c.db, { to: a.email, fromName: c.client.name, replyTo: c.client.email ?? undefined, subject: i.subject, text: i.text })
    }
    c.db.tx(() => {
      event(c.db, a, 'letter', `${letters[i.kind]}${i.mail ? ` an ${a.email}` : ' per Post oder von Hand'}\n\n${i.text}`, c.user)
      if (i.kind !== 'received') {
        moveApplicant(c.db, c.clientId, a.id, 'rejected', c.user)
        // The two months of § 15 Abs. 4 AGG begin when the refusal arrives, not with the decision.
        c.db.update('hrApplicants', a.id, { decided: today() })
      }
      else if (a.stage === 'new') moveApplicant(c.db, c.clientId, a.id, 'review', c.user)
    })
    return { mailed: i.mail }
  }),
  eraseApplicant: client('lohn:write', { id: zId }, (c, i) => {
    const hold = clientHold(c.client)
    if (hold) throw new AppError(`Für diesen Mandanten gilt eine Löschsperre: ${hold}`)
    eraseApplicant(c.db, c.clientId, i.id, c.user, 'Von Hand gelöscht')
    return true
  }),
  saveApplicantSettings: client('lohn:write', { months: z.number().int().max(24) }, (c, i) => {
    if (i.months < personal.bewerbung.mindestens) throw new AppError('Mindestens fünf Monate: zwei für die Forderung (§ 15 Abs. 4 AGG) und drei für die Klage (§ 61b ArbGG).', 'months')
    saveClientSetting(c.db, c.clientId, 'hrApplicants', i)
    writeAudit(c.db, c.user.id, c.clientId, 'setting', 'client', c.clientId, { hrApplicants: i })
    return true
  }),
}
