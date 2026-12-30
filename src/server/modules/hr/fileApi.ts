import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { employmentKinds } from '../../../core/payroll/record.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, client, zDate, zId } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { requireOpen } from '../files/service.ts'
import { addEmployeeDocument, employee, employeeDocuments, employees } from '../payroll/service.ts'
import { mailAccess, mailBase } from '../system/invites.ts'
import { zOrigin } from '../system/people.ts'
import { getSetting } from '../system/settings.ts'
import { accessOf, closeAccess, openAccess } from './access.ts'
import { hireApplicant } from './applicants.ts'
import { decideChange } from './changes.ts'
import { accessLog, changeFile, fileFolders, fileOf, logAccess } from './files.ts'
import { acceptJoiner, inviteJoiner, jobKinds, joinerForm, joinerGaps, joinerLink, listJoiners, renewJoiner, revokeJoiner, zOffer } from './joiners.ts'
import { fullName, person, profileOf, saveProfile } from './people.ts'
import { finishReminder, reminders } from './reminders.ts'
import { hrSettings, zHrSettings } from './settings.ts'
import { dismissalWarnings, templatePdf, templates } from './templates.ts'
import { standings } from './trainings.ts'

const zValues = z.record(z.string().max(30), z.union([z.string().max(4000), z.number(), z.boolean(), z.null()]))

export const fileApi = {
  hrSettings: client('lohn:read', {}, (c) => hrSettings(c.client)),
  saveHrSettings: client('lohn:write', { settings: zHrSettings }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'hr', i.settings)
    c.audit('setting', 'client', c.clientId, { hr: i.settings })
    return true
  }),

  staff: client('lohn:read', { former: z.boolean().default(false) }, (c, i) =>
    employees(c.db, c.clientId, { who: 'staff' })
      .filter((e) => i.former || !e.end || e.end >= today())
      .map((e) => ({ id: e.id, number: e.number, name: fullName(e), jobTitle: e.jobTitle, department: e.department, kind: employmentKinds[e.kind], start: e.start, end: e.end, email: e.email, access: accessOf(c.db, e), files: employeeDocuments(c.db, c.clientId, e.id, c.user.id).length, hourly: e.payKind === 'hourly', week: e.week })),
  ),
  personnelFile: client('lohn:read', { employeeId: zId }, (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const profile = profileOf(c.db, p.e.id)
    return {
      id: p.e.id, name: p.name, number: p.e.number, jobTitle: p.e.jobTitle, department: p.e.department, kind: employmentKinds[p.e.kind], birthDate: p.e.birthDate, start: p.e.start, end: p.e.end, limitedUntil: p.e.limitedUntil, probationUntil: p.e.probationUntil, email: p.e.email, phone: p.e.phone,
      disability: p.e.disability, profile, position: profile.positionId && c.db.value<string>('SELECT title FROM hrPositions WHERE id = ?', [profile.positionId]), manager: profile.managerId && fullName(employee(c.db, c.clientId, profile.managerId)), trainings: standings(c.db, c.clientId).filter((t) => t.employeeId === p.e.id), access: accessOf(c.db, p.e), folders: [...fileFolders],
      files: employeeDocuments(c.db, c.clientId, p.e.id, c.user.id).map((d) => ({ id: d.id, title: d.title ?? d.name, name: d.name, mime: d.mime, size: d.size, folder: (fileFolders as readonly string[]).includes(d.folder) ? d.folder : 'Sonstiges', visible: Boolean(d.visible), expires: d.expires, date: d.date, createdAt: d.createdAt })),
    }
  }),
  accessLog: client('lohn:read', { employeeId: zId }, (c, i) => accessLog(c.db, c.clientId, i.employeeId, c.user.id)),
  savePermit: client('lohn:write', { employeeId: zId, permit: z.string().trim().max(80).nullable(), permitUntil: zDate.nullable(), disabledFrom: zDate.nullable(), expecting: zDate.nullable() }, (c, { employeeId, ...i }) => {
    saveProfile(c.db, c.clientId, employeeId, i)
    c.audit('update', 'personnelFile', employeeId, i)
    return true
  }),
  changeFile: client('lohn:write', { employeeId: zId, id: zId, folder: z.enum(fileFolders), title: z.string().trim().min(1).max(120), visible: z.boolean(), expires: zDate.nullable() }, (c, { employeeId, id, ...i }) => {
    requireOpen(c, { id })
    changeFile(c.db, c.clientId, employeeId, id, i)
    logAccess(c.db, c.clientId, employeeId, c.user, 'Geändert', fileOf(c.db, c.clientId, employeeId, id))
    return true
  }),
  removeFile: client('lohn:write', { employeeId: zId, id: zId }, (c, i) => {
    const doc = fileOf(c.db, c.clientId, i.employeeId, i.id)
    requireOpen(c, doc)
    c.db.update('documents', i.id, { deletedAt: new Date().toISOString() })
    logAccess(c.db, c.clientId, i.employeeId, c.user, 'Gelöscht', doc)
    return true
  }),

  templates: client('lohn:read', { employeeId: zId }, (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    return Object.entries(templates).map(([key, t]) => ({ key, title: t.title, hint: t.hint, paper: t.paper, fields: t.fields, values: t.preset(p), warnings: key === 'termination' ? dismissalWarnings(c.db, p) : [] }))
  }),
  /** The finished PDF, to look at or to put into the file. */
  makeTemplate: client('lohn:write', { employeeId: zId, key: z.string().max(20), values: zValues, checked: z.boolean().default(false), file: z.boolean().default(false) }, async (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const pdf = await templatePdf(p, i.key, i.values, i.checked)
    if (!i.file) return { pdf: Buffer.from(pdf).toString('base64'), id: null }
    const t = templates[i.key]!
    const id = c.db.tx(() => {
      const documentId = addEmployeeDocument(c.db, c.clientId, { employeeId: p.e.id, folder: t.folder, file: { name: `${t.title} ${p.name}.pdf`, title: `${t.title} ${formatDate(today())}`, mime: 'application/pdf', bytes: pdf, date: today(), source: 'hr', userId: c.user.id } })
      logAccess(c.db, c.clientId, p.e.id, c.user, 'Abgelegt', fileOf(c.db, c.clientId, p.e.id, documentId))
      return documentId
    })
    return { pdf: null, id }
  }),

  reminders: client('lohn:read', {}, (c) => reminders(c.db, c.client, c.user.id)),
  addReminder: client('lohn:write', { employeeId: zId.nullable(), title: z.string().trim().min(3).max(120), due: zDate }, (c, i) => {
    if (i.employeeId) employee(c.db, c.clientId, i.employeeId)
    return { id: c.db.insert('hrReminders', { ...i, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id }) }
  }),
  finishReminder: client('lohn:write', { ref: z.string().min(3).max(80) }, (c, i) => {
    finishReminder(c.db, c.clientId, i.ref, c.user.id)
    return true
  }),

  openAccess: client('lohn:write', { employeeId: zId, email: z.email(), origin: zOrigin, mail: z.boolean().default(false) }, async (c, i) => {
    const base = i.mail ? mailBase(c.db) : null
    const { userId, token, open, send } = openAccess(c.db, c.client, i.employeeId, i.email, c.user.id, base !== null)
    await send()
    if (base && token) await mailAccess(c.db, userId, base, token, 'invite')
    return { invite: base ? null : token, mailed: base !== null && token !== null, waiting: !open }
  }),
  closeAccess: client('lohn:write', { employeeId: zId }, (c, i) => {
    closeAccess(c.db, c.client, i.employeeId, c.user.id)
    return true
  }),
  decideChange: client('lohn:write', { id: zId, accept: z.boolean(), reason: z.string().trim().max(300).nullable().default(null) }, (c, i) => {
    decideChange(c.db, c.client, i.id, i.accept, i.reason, c.user.id)
    return true
  }),

  joiners: client('lohn:read', {}, (c) => ({ list: listJoiners(c.db, c.clientId), mail: mailReady(c.db) })),
  inviteJoiner: client('lohn:write', { name: z.string().trim().min(2).max(120), email: z.email().nullable(), offer: zOffer, applicantId: zId.nullable().default(null) }, (c, { applicantId, ...i }) => {
    if (i.offer.start < '2020-01-01') throw new AppError('Bitte den Beginn prüfen.', 'start')
    const link = inviteJoiner(c.db, c.client, i, c.user.id)
    if (applicantId) hireApplicant(c.db, c.clientId, applicantId, link.id, c.user)
    return link
  }),
  renewJoiner: client('lohn:write', { id: zId }, (c, i) => {
    c.audit('renew', 'joiner', i.id)
    return renewJoiner(c.db, c.clientId, i.id)
  }),
  revokeJoiner: client('lohn:write', { id: zId }, (c, i) => {
    revokeJoiner(c.db, c.clientId, i.id)
    c.audit('revoke', 'joiner', i.id)
    return true
  }),
  mailJoiner: client('lohn:write', { id: zId, token: z.string().max(100), origin: zOrigin }, async (c, i) => {
    const link = joinerLink(c.db, c.clientId, i.id, getSetting<string>(c.db, 'url', i.origin), i.token)
    const row = listJoiners(c.db, c.clientId).find((j) => j.id === i.id)
    if (!row?.email) throw new AppError('Für diese Einladung ist keine E-Mail hinterlegt.')
    await sendMail(c.db, { to: row.email, fromName: c.client.name, replyTo: c.client.email ?? undefined, subject: `Willkommen bei ${c.client.name}: Ihre Angaben`, text: `Guten Tag ${row.name},\n\nbitte füllen Sie vor Ihrem ersten Arbeitstag den Personalfragebogen aus. Das geht am Handy und dauert etwa zehn Minuten. Der Link gilt bis ${formatDate(row.expiresAt.slice(0, 10))} und nur einmal:\n\n${link}\n\nBereit legen: Steuer-ID, Rentenversicherungsnummer, Name der Krankenkasse, IBAN.\n\nMit freundlichen Grüßen\n${c.client.name}` })
    return { to: row.email }
  }),
  joiner: client('lohn:read', { id: zId }, (c, i) => {
    const j = joinerForm(c.db, c.clientId, i.id)
    return { ...j, uploads: j.uploads.map((u) => u.name), gaps: joinerGaps(j.form, j.offer), kind: employmentKinds[j.offer.kind], jobs: jobKinds }
  }),
  acceptJoiner: client('lohn:write', { id: zId }, async (c, i) => ({ employeeId: await acceptJoiner(c.db, c.client, i.id, c.user.id) })),
}
