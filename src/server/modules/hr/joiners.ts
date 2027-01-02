import { z } from 'zod'
import type { Content, TableCell } from 'pdfmake/interfaces'
import { isIban } from '../../../core/checks.ts'
import { addDays, addMonths, formatDate, isDate, localDay, today } from '../../../core/dates.ts'
import { endOfDay } from '../../../core/practice/ics.ts'
import { cleanName, sniff } from '../../../core/fileKind.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import { isSvNumber, isTaxId, svBirthday } from '../../../core/hr/numbers.ts'
import { formatEuro } from '../../../core/money.ts'
import { insurerList, insurerName, payrollYears, yearParams } from '../../../core/payroll/params.ts'
import { type EmploymentKind, employmentKinds, kindKeys, type RecordInput, sexes } from '../../../core/payroll/record.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { seal, unseal } from '../../secrets.ts'
import { planInstant } from '../payroll/notices.ts'
import { addEmployeeDocument, createEmployee, employee } from '../payroll/service.ts'
import { hashToken, newToken } from '../system/auth.ts'
import { giveBack, takeTry } from '../system/limits.ts'
import { tellEmployer } from './absences.ts'
import { takeOverApplicant } from './applicants.ts'
import { saveProfile } from './people.ts'

const date = z.string().refine(isDate, 'Datum prüfen')
const text = (max = 120) => z.string().trim().max(max).nullable().default(null)

/** What the employer already knows when the link goes out. */
export const zOffer = z.object({
  kind: z.enum(Object.keys(employmentKinds) as [EmploymentKind]).default('employee'),
  start: date,
  limitedUntil: date.nullable().default(null),
  jobTitle: text(),
  payKind: z.enum(['salary', 'hourly']).default('salary'),
  salary: z.number().int().nonnegative().default(0),
  week: z.array(z.number().min(0).max(24)).length(7).default([8, 8, 8, 8, 8, 0, 0]),
  vacationDays: z.number().min(0).max(60).default(30),
})
export type Offer = z.output<typeof zOffer>

export const statuses = { none: 'Nichts davon', student: 'Studium', pupil: 'Schule', unemployed: 'Arbeitslos gemeldet', pension: 'Altersrente', reducedPension: 'Erwerbsminderungsrente', selfEmployed: 'Selbstständig', housewife: 'Hausfrau oder Hausmann', parental: 'Elternzeit', official: 'Beamtin oder Beamter' } as const
export const schools = { none: 'Ohne Abschluss', haupt: 'Haupt- oder Volksschule', middle: 'Mittlere Reife', abitur: 'Abitur, Fachabitur' } as const
export const trainings = { none: 'Ohne Berufsausbildung', job: 'Anerkannte Berufsausbildung', master: 'Meister, Techniker', bachelor: 'Bachelor', diploma: 'Diplom, Magister, Master, Staatsexamen', doctor: 'Promotion' } as const

/** Personalfragebogen, as the new employee sends it. */
export const zJoinerForm = z.object({
  firstName: z.string().trim().min(1, 'fehlt').max(60),
  lastName: z.string().trim().min(1, 'fehlt').max(60),
  birthName: text(60),
  birthDate: date,
  birthPlace: text(60),
  nationality: z.string().length(2).default('DE'),
  sex: z.enum(Object.keys(sexes) as [keyof typeof sexes]).default('x'),
  street: z.string().trim().min(3, 'fehlt').max(120),
  zip: z.string().trim().min(4, 'fehlt').max(12),
  city: z.string().trim().min(2, 'fehlt').max(80),
  email: text(),
  phone: text(40),
  permit: text(80),
  permitUntil: date.nullable().default(null),
  disability: z.number().int().min(20).max(100).nullable().default(null),
  school: z.enum(Object.keys(schools) as [keyof typeof schools]).default('none'),
  training: z.enum(Object.keys(trainings) as [keyof typeof trainings]).default('none'),
  status: z.enum(Object.keys(statuses) as [keyof typeof statuses]).default('none'),
  taxId: text(20),
  mainJob: z.boolean().default(true),
  svNumber: text(20),
  /** Betriebsnummer of the health insurer; private: name in insurerOther. */
  insurer: text(8),
  insurance: z.enum(['public', 'private', 'family']).default('public'),
  children: z.array(z.object({ name: z.string().trim().max(60), birthDate: date })).max(12).default([]),
  otherJobs: z.array(z.object({ employer: z.string().trim().min(1).max(80), kind: z.enum(['main', 'minijob', 'shortterm']), since: date.nullable().default(null), until: date.nullable().default(null), pay: z.number().int().nonnegative().default(0) })).max(10).default([]),
  /** Minijob: exemption from the pension insurance (§ 6 Abs. 1b SGB VI). */
  pensionOptOut: z.boolean().default(false),
  iban: z.string().trim().max(40).default(''),
  accountHolder: text(),
  truth: z.literal(true, 'Bitte bestätigen'),
})
export type JoinerForm = z.output<typeof zJoinerForm>

interface JoinerRow {
  id: number
  clientId: number
  tokenHash: string
  name: string
  email: string | null
  offer: string
  status: 'open' | 'submitted' | 'accepted' | 'revoked'
  expiresAt: string
  openedAt: string | null
  submittedAt: string | null
  data: string | null
  signature: string | null
  uploads: string
  employeeId: number | null
  createdAt: string
}
interface Upload {
  name: string
  mime: string
  /** Sealed bytes. */
  body: string
}

export const listJoiners = (db: Db, clientId: number) =>
  db.all<JoinerRow>('SELECT * FROM hrJoiners WHERE clientId = ? ORDER BY id DESC', [clientId]).map((r) => ({
    id: r.id, name: r.name, email: r.email, offer: zOffer.parse(json(r.offer, {})), status: r.status, expired: r.status === 'open' && r.expiresAt < new Date().toISOString(), expiresAt: r.expiresAt, openedAt: r.openedAt, submittedAt: r.submittedAt, employeeId: r.employeeId, createdAt: r.createdAt,
  }))
function getJoiner(db: Db, clientId: number, id: number): JoinerRow {
  const row = db.one<JoinerRow>('SELECT * FROM hrJoiners WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Einladung gibt es nicht.', undefined, 404)
  return row
}

const validDays = 14
const minijobLimit = (day: string): number => yearParams(Math.min(Number(day.slice(0, 4)), Math.max(...payrollYears))).minijob.grenzeMonat
/** Makes a link that works once. Only its hash is stored. */
export function inviteJoiner(db: Db, client: Client, i: { name: string; email: string | null; offer: Offer }, userId: number | null): { id: number; token: string } {
  const token = newToken()
  const id = db.insert('hrJoiners', { clientId: client.id, tokenHash: hashToken(token), name: i.name, email: i.email, offer: JSON.stringify(i.offer), expiresAt: endOfDay(addDays(today(), validDays)), createdAt: new Date().toISOString(), createdBy: userId })
  writeAudit(db, userId, client.id, 'invite', 'joiner', id, { name: i.name })
  return { id, token }
}
/** A new link for the same form; the old one ends. */
export function renewJoiner(db: Db, clientId: number, id: number): { token: string } {
  const row = getJoiner(db, clientId, id)
  if (row.status !== 'open' && row.status !== 'revoked') throw new AppError('Der Fragebogen ist schon da.')
  const token = newToken()
  db.update('hrJoiners', id, { tokenHash: hashToken(token), status: 'open', openedAt: null, expiresAt: endOfDay(addDays(today(), validDays)) })
  return { token }
}
export function revokeJoiner(db: Db, clientId: number, id: number): void {
  const row = getJoiner(db, clientId, id)
  if (row.status === 'accepted') throw new AppError('Dieser Mitarbeiter ist schon übernommen.')
  // Personal data nobody needs any more goes away with it.
  db.update('hrJoiners', id, { status: 'revoked', data: null, signature: null, uploads: '[]', tokenHash: hashToken(newToken()) })
  db.run("UPDATE hrApplicants SET stage = 'offer', decided = NULL, joinerId = NULL WHERE joinerId = ? AND clientId = ?", [id, clientId])
  if (row.employeeId) db.run("DELETE FROM employees WHERE id = ? AND clientId = ? AND state = 'draft'", [row.employeeId, clientId])
}

/** Finds an open link. Wrong ones are counted, so that nobody can guess. */
function byToken(db: Db, token: string, ip: string): JoinerRow {
  takeTry(db, { [`joiner:${ip}`]: 20 })
  const row = db.one<JoinerRow>("SELECT * FROM hrJoiners WHERE tokenHash = ? AND status = 'open' AND expiresAt > ?", [hashToken(token), new Date().toISOString()])
  if (!row) throw new AppError('Dieser Link gilt nicht mehr. Bitte lassen Sie sich von Ihrem Arbeitgeber einen neuen schicken.', undefined, 404)
  giveBack(db, [`joiner:${ip}`])
  return row
}
export function openJoiner(db: Db, token: string, ip: string) {
  const row = byToken(db, token, ip)
  if (!row.openedAt) db.update('hrJoiners', row.id, { openedAt: new Date().toISOString() })
  const client = getClient(db, row.clientId)
  const offer = zOffer.parse(json(row.offer, {}))
  return { employer: client.name, city: client.city, name: row.name, email: row.email, offer: { ...offer, kindLabel: employmentKinds[offer.kind] }, expiresAt: row.expiresAt, uploads: json<Upload[]>(row.uploads, []).map((u) => u.name), insurers: insurerList, minijobLimit: minijobLimit(offer.start) }
}

export const maxUpload = 10 * 1024 * 1024
/** Adds a paper to the open form; `body` is base64. */
export function uploadToJoiner(db: Db, token: string, ip: string, file: { name: string; body: string }): string[] {
  const row = byToken(db, token, ip)
  const bytes = Buffer.from(file.body, 'base64')
  if (bytes.length > maxUpload) throw new AppError('Die Datei ist zu groß (höchstens 10 MB).')
  const mime = sniff(bytes)
  if (!mime) throw new AppError('Bitte ein Foto (JPG, PNG) oder ein PDF schicken.')
  const uploads = json<Upload[]>(row.uploads, [])
  if (uploads.length >= 6) throw new AppError('Mehr als sechs Dateien gehen nicht.')
  uploads.push({ name: cleanName(file.name), mime, body: seal(db, bytes.toString('base64')) })
  db.update('hrJoiners', row.id, { uploads: JSON.stringify(uploads) })
  return uploads.map((u) => u.name)
}
export function removeUpload(db: Db, token: string, ip: string, index: number): string[] {
  const row = byToken(db, token, ip)
  const uploads = json<Upload[]>(row.uploads, []).filter((_, n) => n !== index)
  db.update('hrJoiners', row.id, { uploads: JSON.stringify(uploads) })
  return uploads.map((u) => u.name)
}
/** Address of the form; the secret stands behind the #, so it never reaches a log. */
export function joinerLink(db: Db, clientId: number, id: number, base: string, token: string): string {
  if (getJoiner(db, clientId, id).tokenHash !== hashToken(token)) throw new AppError('Dieser Link gilt nicht mehr. Bitte einen neuen erzeugen.')
  return `${base.replace(/\/$/, '')}/eintritt#${token}`
}

function check(f: JoinerForm, offer: Offer): void {
  if (f.taxId && !isTaxId(f.taxId)) throw new AppError('Die Steuer-ID stimmt nicht. Sie hat elf Ziffern und steht auf dem Steuerbescheid.', 'taxId')
  if (f.svNumber) {
    if (!isSvNumber(f.svNumber)) throw new AppError('Die Rentenversicherungsnummer stimmt nicht. Sie steht auf dem Versicherungsnummernachweis, zum Beispiel 15 070649 C 103.', 'svNumber')
    const b = svBirthday(f.svNumber)
    if (b.month !== Number(f.birthDate.slice(5, 7)) || b.year !== Number(f.birthDate.slice(2, 4))) throw new AppError('Die Rentenversicherungsnummer passt nicht zum Geburtsdatum.', 'svNumber')
  }
  if (f.iban && !isIban(f.iban)) throw new AppError('Die IBAN stimmt nicht. Bitte vergleichen Sie die Ziffern.', 'iban')
  if (f.birthDate >= today() || ageOn(f.birthDate, offer.start) < 13) throw new AppError('Bitte das Geburtsdatum prüfen.', 'birthDate')
  if (f.insurance === 'public' && !f.insurer) throw new AppError('Bitte Ihre Krankenkasse wählen.', 'insurer')
}

/** The record payroll starts from; the firm completes the rest. */
export function toRecord(f: JoinerForm, offer: Offer): RecordInput {
  const keys = kindKeys[offer.kind]
  const minijob = offer.kind === 'minijob'
  return {
    firstName: f.firstName, lastName: f.lastName, birthName: f.birthName, birthDate: f.birthDate, birthPlace: f.birthPlace, sex: f.sex, nationality: f.nationality, street: f.street, zip: f.zip, city: f.city, email: f.email, phone: f.phone,
    kind: offer.kind, start: offer.start, limitedUntil: offer.limitedUntil, jobTitle: offer.jobTitle, payKind: offer.payKind, salary: offer.salary, week: offer.week, vacationDays: offer.vacationDays, probationUntil: addDays(addMonths(offer.start, 6), -1),
    taxMode: minijob ? 'flat2' : 'elstam', taxIdNumber: f.taxId?.replace(/\s/g, '') ?? null, mainJob: f.mainJob, svNumber: f.svNumber?.replace(/\s/g, '').toUpperCase() ?? null, insurer: f.insurer,
    // Pension key 5: exempt minijob, only the employer's flat contribution is paid.
    personGroup: keys.personGroup, contributionGroup: minijob && f.pensionOptOut ? '6500' : keys.contributionGroup, parent: f.children.length > 0, children: f.children, otherJobs: f.otherJobs.length > 0,
    jobs: f.otherJobs.map((j) => ({ employer: j.employer, pay: j.pay, start: j.since ?? offer.start, end: j.until, contributionGroup: { main: f.insurance === 'private' ? '0110' : '1111', minijob: '6100', shortterm: '0000' }[j.kind] })),
    disability: f.disability ? { degree: f.disability } : null, iban: f.iban ? f.iban.replace(/\s/g, '').toUpperCase() : null, accountHolder: f.accountHolder,
    notes: f.otherJobs.length ? `Weitere Beschäftigungen laut Fragebogen: ${f.otherJobs.map((j) => `${j.employer} (${jobKinds[j.kind]}, ${formatEuro(j.pay)})`).join('; ')}` : null,
  }
}
export const jobKinds = { main: 'Hauptbeschäftigung', minijob: 'Minijob', shortterm: 'Kurzfristig' } as const

/** Takes the form once: it becomes a draft in payroll, the link stops working. */
export function submitJoiner(db: Db, token: string, ip: string, form: JoinerForm, signature: string): void {
  const row = byToken(db, token, ip)
  const offer = zOffer.parse(json(row.offer, {}))
  check(form, offer)
  const image = Buffer.from(signature.split(',')[1] ?? '', 'base64')
  if (!signature.startsWith('data:image/png;base64,') || sniff(image) !== 'image/png' || image.length < 400) throw new AppError('Bitte unterschreiben.', 'signature')
  const employeeId = createEmployee(db, row.clientId, toRecord(form, offer), { state: 'draft' })
  db.update('hrJoiners', row.id, { status: 'submitted', submittedAt: new Date().toISOString(), data: seal(db, JSON.stringify(form)), signature: seal(db, signature), employeeId })
  writeAudit(db, null, row.clientId, 'submit', 'joiner', row.id)
  tellEmployer(db, row.clientId, `Personalfragebogen von ${form.firstName} ${form.lastName} ist da`, '/eintritte?tab=eintritte', null)
}

export function joinerForm(db: Db, clientId: number, id: number) {
  const row = getJoiner(db, clientId, id)
  if (!row.data) throw new AppError('Der Fragebogen ist noch nicht ausgefüllt.')
  return { form: json<JoinerForm>(unseal(db, row.data), {} as JoinerForm), offer: zOffer.parse(json(row.offer, {})), signature: unseal(db, row.signature!), submittedAt: row.submittedAt!, status: row.status, employeeId: row.employeeId, uploads: json<Upload[]>(row.uploads, []) }
}
export function joinerUpload(db: Db, clientId: number, id: number, index: number): { name: string; mime: string; bytes: Uint8Array } {
  const u = joinerForm(db, clientId, id).uploads[index]
  if (!u) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
  return { name: u.name, mime: u.mime, bytes: new Uint8Array(Buffer.from(unseal(db, u.body), 'base64')) }
}

/** What is still missing before the first pay run. */
export function joinerGaps(f: JoinerForm, offer: Offer): string[] {
  const limit = minijobLimit(offer.start)
  const other = f.otherJobs.filter((j) => j.kind === 'minijob').reduce((n, j) => n + j.pay, 0)
  return [
    !f.taxId ? (offer.kind === 'minijob' ? 'Steuer-ID fehlt: sie gehört in die Meldung an die Minijob-Zentrale.' : 'Steuer-ID fehlt: ohne sie gilt Steuerklasse 6.') : '',
    !f.svNumber ? 'Rentenversicherungsnummer fehlt: sie wird mit der Anmeldung abgefragt.' : '',
    !f.iban ? 'Bankverbindung fehlt.' : '',
    f.nationality !== 'DE' && !f.permit ? 'Staatsangehörigkeit nicht deutsch: Arbeitserlaubnis prüfen.' : '',
    offer.kind === 'minijob' && offer.payKind === 'salary' && other + offer.salary > limit ? `Mehrere Minijobs: zusammen ${formatEuro(other + offer.salary)}, erlaubt sind ${formatEuro(limit)} im Monat.` : '',
    offer.kind === 'shortterm' && f.otherJobs.some((j) => j.kind === 'shortterm') ? 'Kurzfristige Beschäftigungen zusammenrechnen: höchstens 3 Monate oder 70 Arbeitstage im Jahr.' : '',
    ageOn(f.birthDate, offer.start) < 18 ? 'Unter 18: Jugendarbeitsschutzgesetz beachten, ärztliche Bescheinigung über die Erstuntersuchung anfordern (§ 32 JArbSchG).' : '',
  ].filter(Boolean)
}

/** The employee is taken over: papers go into the personnel file, the sealed copy is deleted. */
export async function acceptJoiner(db: Db, client: Client, id: number, userId: number): Promise<number> {
  const j = joinerForm(db, client.id, id)
  if (j.status !== 'submitted' || !j.employeeId) throw new AppError('Dieser Fragebogen ist schon übernommen.')
  const employeeId = j.employeeId
  const pdf = await joinerPdf(client, id, db)
  db.tx(() => {
    const e = employee(db, client.id, employeeId)
    if (joinerForm(db, client.id, id).status !== 'submitted') throw new AppError('Dieser Fragebogen ist schon übernommen.')
    db.update('employees', employeeId, { state: 'active' })
    planInstant(db, client)
    if (j.form.permit || j.form.permitUntil) saveProfile(db, client.id, employeeId, { permit: j.form.permit, permitUntil: j.form.permitUntil })
    const base = { source: 'hr', userId, date: localDay(j.submittedAt) }
    addEmployeeDocument(db, client.id, { employeeId, folder: 'Vertrag', visible: true, file: { ...base, name: `Personalfragebogen ${e.lastName}.pdf`, title: 'Personalfragebogen', mime: 'application/pdf', bytes: pdf } })
    j.uploads.forEach((u, n) => addEmployeeDocument(db, client.id, { employeeId, folder: 'Bescheinigungen', file: { ...base, name: u.name, title: u.name.replace(/\.\w+$/, ''), mime: u.mime, bytes: joinerUpload(db, client.id, id, n).bytes } }))
    takeOverApplicant(db, client.id, id, employeeId, { id: userId, name: db.value<string>('SELECT name FROM users WHERE id = ?', [userId]) ?? '' })
    db.update('hrJoiners', id, { status: 'accepted', data: null, signature: null, uploads: '[]', decidedAt: new Date().toISOString(), decidedBy: userId })
    writeAudit(db, userId, client.id, 'accept', 'joiner', id, { employeeId })
  })
  return employeeId
}

export function joinerPdf(client: Client, id: number, db: Db): Promise<Uint8Array> {
  const { form: f, offer, signature, submittedAt } = joinerForm(db, client.id, id)
  const facts = (title: string, rows: [string, string | null | undefined][]): Content[] => {
    const filled = rows.filter(([, v]) => v)
    return filled.length ? [{ text: title, style: 'h2' }, { table: { widths: [170, '*'], body: filled.map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v!]) }, layout: plainTable }] : []
  }
  const signed = (label: string): Content => ({ stack: [{ image: signature, fit: [180, 60] }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.6, lineColor: ink.muted }] }, { text: `${formatDate(submittedAt)}, ${f.firstName} ${f.lastName}. ${label}`, style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] }], margin: [0, 16, 0, 0], unbreakable: true })
  const day = (d: string | null) => (d ? formatDate(d) : null)
  return renderPdf({
    info: { title: `Personalfragebogen ${f.lastName}` },
    content: [
      { text: 'Personalfragebogen', style: 'title' }, { text: `${client.name}, Mandant ${client.number}`, style: 'muted' },
      ...facts('Person', [['Name', `${f.firstName} ${f.lastName}`], ['Geburtsname', f.birthName], ['Geboren', [day(f.birthDate), f.birthPlace].filter(Boolean).join(' in ')], ['Geschlecht', sexes[f.sex]], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(f.nationality)], ['Arbeitserlaubnis', [f.permit, f.permitUntil && `bis ${day(f.permitUntil)}`].filter(Boolean).join(' ')], ['Anschrift', `${f.street}, ${f.zip} ${f.city}`], ['E-Mail', f.email], ['Telefon', f.phone], ['Grad der Behinderung', f.disability ? String(f.disability) : null]]),
      ...facts('Beschäftigung', [['Art', employmentKinds[offer.kind]], ['Beginn', day(offer.start)], ['Befristet bis', day(offer.limitedUntil)], ['Tätigkeit', offer.jobTitle], ['Vergütung', offer.salary ? `${formatEuro(offer.salary)} je ${offer.payKind === 'hourly' ? 'Stunde' : 'Monat'}` : null], ['Stunden je Woche', String(offer.week.reduce((n, h) => n + h, 0)).replace('.', ',')]]),
      ...facts('Ausbildung und Status', [['Schulabschluss', schools[f.school]], ['Berufsausbildung', trainings[f.training]], ['Zurzeit', f.status === 'none' ? null : statuses[f.status]]]),
      ...facts('Steuer und Sozialversicherung', [['Steuer-ID', f.taxId], ['Hauptarbeitgeber', offer.kind === 'minijob' ? null : f.mainJob ? 'Ja' : 'Nein, Steuerklasse 6'], ['Rentenversicherungsnummer', f.svNumber], ['Krankenversicherung', f.insurance === 'private' ? 'Privat' : `${insurerName(f.insurer)}${f.insurance === 'family' ? ' (familienversichert)' : ''}`], ['Kinder', f.children.map((c) => `${c.name || 'Kind'}, ${day(c.birthDate)}`).join('; ')]]),
      ...facts('Weitere Beschäftigungen', f.otherJobs.map((j) => [j.employer, `${jobKinds[j.kind]}, ${[j.since && `seit ${day(j.since)}`, j.until && `bis ${day(j.until)}`, j.pay && `${formatEuro(j.pay)} im Monat`].filter(Boolean).join(', ')}`])),
      ...facts('Bankverbindung', [['IBAN', f.iban], ['Kontoinhaber', f.accountHolder ?? `${f.firstName} ${f.lastName}`]]),
      { text: 'Ich versichere, dass die Angaben vollständig und richtig sind. Änderungen, vor allem weitere Beschäftigungen, teile ich meinem Arbeitgeber sofort mit.', margin: [0, 14, 0, 0] },
      signed('Elektronisch auf dem Bildschirm unterschrieben.'),
      ...(offer.kind === 'minijob'
        ? [
            { text: 'Rentenversicherung im Minijob', style: 'title', pageBreak: 'before' } as Content, { text: `${client.name}, Mandant ${client.number}`, style: 'muted', margin: [0, 0, 0, 12] } as Content,
            ...(f.pensionOptOut
              ? [
                  { text: `Antrag auf Befreiung von der Versicherungspflicht in der Rentenversicherung (§ 6 Abs. 1b SGB VI)`, bold: true, margin: [0, 0, 0, 8] } as Content,
                  { text: `${f.firstName} ${f.lastName}, Rentenversicherungsnummer ${f.svNumber ?? 'noch nicht bekannt'}`, margin: [0, 0, 0, 8] } as Content,
                  { text: 'Ich beantrage die Befreiung von der Versicherungspflicht in der Rentenversicherung für meine geringfügig entlohnte Beschäftigung und verzichte damit auf den Erwerb von Pflichtbeitragszeiten. Die Hinweise zu den Folgen der Befreiung habe ich gelesen. Mir ist bekannt, dass der Antrag für alle Minijobs gilt, die ich gleichzeitig ausübe, und dass ich weitere Arbeitgeber darüber informieren muss.' } as Content,
                  signed('Antrag auf Befreiung.'),
                  { text: 'Vom Arbeitgeber auszufüllen', style: 'h2', margin: [0, 24, 0, 4] } as Content,
                  { text: `Eingang des Antrags am ${formatDate(submittedAt)}. Die Befreiung wirkt ab dem 1. dieses Monats, frühestens ab Beginn der Beschäftigung, wenn sie der Minijob-Zentrale mit der nächsten Abrechnung, spätestens sechs Wochen nach Eingang, gemeldet wird (§ 6 Abs. 4 SGB VI).` } as Content,
                ]
              : [{ text: 'Es wurde keine Befreiung beantragt. Die Beschäftigung ist rentenversicherungspflichtig, der Arbeitnehmer trägt seinen Eigenanteil.' } as Content]),
          ]
        : []),
    ],
  })
}
