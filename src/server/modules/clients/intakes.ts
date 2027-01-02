import { z } from 'zod'
import { addDays, localDay, today } from '../../../core/dates.ts'
import { endOfDay } from '../../../core/practice/ics.ts'
import { cleanName, sniff } from '../../../core/fileKind.ts'
import { type Db, json } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, type Ctx, fileResponse, firm, open, type RouteCtx, zId } from '../../module.ts'
import { seal, unseal } from '../../secrets.ts'
import { saveDocument } from '../files/service.ts'
import { notify } from '../portal/service.ts'
import { addContact } from '../practice/service.ts'
import { hashToken, newToken } from '../system/auth.ts'
import { mailBase } from '../system/invites.ts'
import { giveBack, takeTry } from '../system/limits.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { type FileKind, fileKinds, type IntakeField, intakeFields, type IntakeForm, zIntake } from './intakeForm.ts'
import { formPdf, registrationPdf } from './intakePdf.ts'
import { cleanNumbers } from './setup.ts'

export const intakeSchema = `CREATE TABLE intakes (
     id INTEGER PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT, note TEXT, clientId INTEGER REFERENCES clients(id) ON DELETE CASCADE, siteId INTEGER REFERENCES sites(id),
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','done','revoked')), expiresAt TEXT NOT NULL, openedAt TEXT, submittedAt TEXT, data TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, decidedAt TEXT, decidedBy INTEGER);
   CREATE TABLE intakeFiles (id INTEGER PRIMARY KEY, intakeId INTEGER NOT NULL REFERENCES intakes(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, body TEXT NOT NULL);
   CREATE INDEX intakeFilesByIntake ON intakeFiles(intakeId);`

interface IntakeRow {
  id: number
  tokenHash: string
  name: string
  email: string | null
  note: string | null
  clientId: number | null
  siteId: number | null
  status: 'open' | 'submitted' | 'done' | 'revoked'
  expiresAt: string
  openedAt: string | null
  submittedAt: string | null
  data: string | null
  createdAt: string
  createdBy: number | null
}
interface FileRow {
  id: number
  kind: FileKind
  name: string
  mime: string
  size: number
}
const validDays = 30
const maxFile = 10 * 1024 * 1024
const until = () => endOfDay(addDays(today(), validDays))
const now = () => new Date().toISOString()

const filesOf = (db: Db, id: number) => db.all<FileRow>('SELECT id, kind, name, mime, size FROM intakeFiles WHERE intakeId = ? ORDER BY id', [id])
const formOf = (db: Db, row: IntakeRow): IntakeForm => {
  if (!row.data) throw new AppError('Zu diesem Bogen liegen keine Angaben mehr vor.')
  return zIntake.parse(json(unseal(db, row.data), {}))
}
const bytesOf = (db: Db, id: number) => new Uint8Array(Buffer.from(unseal(db, db.value<string>('SELECT body FROM intakeFiles WHERE id = ?', [id])!), 'base64'))
const wipe = (db: Db, id: number) => {
  db.update('intakes', id, { data: null })
  db.run('DELETE FROM intakeFiles WHERE intakeId = ?', [id])
}

/** Finds an open link. Tries are counted first, so that nobody can guess. */
function byToken(db: Db, token: string, ip: string): IntakeRow {
  const key = `intake:${ip}`
  takeTry(db, { [key]: 20 })
  const row = db.one<IntakeRow>("SELECT * FROM intakes WHERE tokenHash = ? AND status = 'open' AND expiresAt > ?", [hashToken(token), now()])
  if (!row) throw new AppError('Dieser Link gilt nicht mehr. Bitte lassen Sie sich von Ihrer Kanzlei einen neuen schicken.', undefined, 404)
  giveBack(db, [key])
  return row
}

/** For the firm: new clients are open to everybody who may create one, known ones only with the right for them. */
function load(c: Ctx, id: number): IntakeRow {
  const row = c.db.one<IntakeRow>('SELECT * FROM intakes WHERE id = ?', [id])
  if (!row || (row.clientId !== null ? !c.can('stammdaten:write', row.clientId) : c.user.siteId !== null && row.siteId !== c.user.siteId)) throw new AppError('Diesen Aufnahmebogen gibt es nicht.', undefined, 404)
  return row
}

const zToken = z.string().min(20).max(100)
const fields = Object.keys(intakeFields) as [IntakeField, ...IntakeField[]]

export const intakeApi = {
  intakes: firm('stammdaten:write', {}, (c) =>
    c.db
      .all<Omit<IntakeRow, 'data' | 'tokenHash'> & { clientName: string | null; by: string | null }>('SELECT i.id, i.name, i.email, i.clientId, i.siteId, i.status, i.expiresAt, i.openedAt, i.submittedAt, i.createdAt, k.name AS clientName, u.name AS "by" FROM intakes i LEFT JOIN clients k ON k.id = i.clientId LEFT JOIN users u ON u.id = i.createdBy ORDER BY i.status <> \'submitted\', i.status <> \'open\', i.id DESC LIMIT 300')
      .filter((r) => (r.clientId === null ? c.user.siteId === null || r.siteId === c.user.siteId : c.can('stammdaten:write', r.clientId)))
      .map((r) => ({ ...r, expired: r.status === 'open' && r.expiresAt < now() })),
  ),
  inviteIntake: firm('stammdaten:write', { name: z.string().trim().min(2, 'Wer soll ausfüllen?').max(120), email: z.email().nullable().default(null), note: z.string().trim().max(1000).nullable().default(null), clientId: zId.nullable().default(null) }, (c, i) => {
    if (i.clientId && !c.can('stammdaten:write', i.clientId)) throw new AppError('Für diesen Mandanten fehlt das Recht.', undefined, 403)
    const token = newToken()
    const id = c.db.insert('intakes', { ...i, siteId: c.user.siteId, tokenHash: hashToken(token), expiresAt: until(), createdAt: now(), createdBy: c.user.id })
    c.audit('invite', 'intake', id, { name: i.name, clientId: i.clientId })
    return { id, token, mail: mailReady(c.db) && mailBase(c.db) !== null && i.email !== null }
  }),
  /** A new link for the same form; the old one ends. */
  renewIntake: firm('stammdaten:write', { id: zId }, (c, i) => {
    const row = load(c, i.id)
    if (row.status !== 'open' && row.status !== 'revoked') throw new AppError('Der Aufnahmebogen ist schon da.')
    const token = newToken()
    c.db.update('intakes', i.id, { tokenHash: hashToken(token), status: 'open', openedAt: null, expiresAt: until() })
    c.audit('renew', 'intake', i.id)
    return { id: i.id, token, mail: mailReady(c.db) && mailBase(c.db) !== null && row.email !== null }
  }),
  mailIntake: firm('stammdaten:write', { id: zId, token: zToken }, async (c, i) => {
    const row = load(c, i.id)
    const base = mailBase(c.db)
    if (!row.email) throw new AppError('Es ist keine E-Mail-Adresse eingetragen.')
    if (!base) throw new AppError('Es fehlt der Postausgang oder die Adresse dieser Installation (Verwaltung, E-Mail).')
    if (row.tokenHash !== hashToken(i.token)) throw new AppError('Dieser Link gilt nicht mehr. Bitte einen neuen erzeugen.')
    const office = getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' }).name
    await sendMail(c.db, { to: row.email, subject: `Ihre Angaben für ${office}`, text: [`Guten Tag ${row.name},`, '', ...(row.note ? [row.note, ''] : []), `bitte tragen Sie Ihre Daten hier ein und laden Sie die Unterlagen hoch. Das geht auch am Handy und dauert etwa zehn Minuten. Der Link gilt ${validDays} Tage:`, '', `${base.replace(/\/$/, '')}/aufnahme#${i.token}`, '', 'Mit freundlichen Grüßen', office].join('\n') })
    c.db.tx(() => c.audit('mail', 'intake', i.id, { to: row.email }))
    return { to: row.email }
  }),
  revokeIntake: firm('stammdaten:write', { id: zId }, (c, i) => {
    if (load(c, i.id).status === 'done') throw new AppError('Dieser Bogen ist schon übernommen.')
    // Personal data nobody needs any more goes away with it.
    c.db.update('intakes', i.id, { status: 'revoked', tokenHash: hashToken(newToken()), decidedAt: now(), decidedBy: c.user.id })
    wipe(c.db, i.id)
    c.audit('revoke', 'intake', i.id)
    return true
  }),
  /** The form beside what is stored. */
  intake: firm('stammdaten:write', { id: zId }, (c, i) => {
    const { tokenHash: _, data, ...row } = load(c, i.id)
    const client = row.clientId ? c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [row.clientId]) : null
    const form = data ? formOf(c.db, { ...row, data, tokenHash: '' }) : null
    return {
      ...row, form, files: filesOf(c.db, row.id), clientName: client?.name ?? null,
      fields: form ? fields.map((key) => ({ key, label: intakeFields[key], now: client?.[key] ?? null, given: form[key], differs: form[key] !== null && form[key] !== (client?.[key] ?? null) })) : [],
    }
  }),
  /** Puts the chosen fields, papers and people into the file of the client. */
  takeIntake: firm('stammdaten:write', { id: zId, clientId: zId, fields: z.array(z.enum(fields)).max(fields.length), files: z.array(zId).max(20), people: z.boolean() }, async (c, i) => {
    const check = () => {
      const row = load(c, i.id)
      if (!c.can('stammdaten:write', i.clientId) || (row.clientId !== null && row.clientId !== i.clientId)) throw new AppError('Für diesen Mandanten fehlt das Recht.', undefined, 403)
      if (row.status !== 'submitted') throw new AppError(row.status === 'done' ? 'Dieser Bogen ist schon übernommen.' : 'Dieser Bogen ist noch nicht ausgefüllt.')
      return row
    }
    const row = check()
    const form = formOf(c.db, row)
    const pdf = await formPdf(c.db, form, row.submittedAt!)
    c.db.tx(() => {
      check()
      const before = c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [i.clientId])!
      const change = Object.fromEntries(i.fields.filter((k) => form[k] !== null && form[k] !== before[k]).map((k) => [k, form[k]]))
      if (Object.keys(change).length) {
        c.db.update('clients', i.clientId, change)
        c.audit('update', 'client', i.clientId, { before: Object.fromEntries(Object.keys(change).map((k) => [k, before[k as IntakeField]])), after: change })
      }
      const file = { clientId: i.clientId, kind: 'contract', status: 'filed', source: 'intake', date: localDay(row.submittedAt!), userId: c.user.id } as const
      saveDocument(c.db, { ...file, name: 'Aufnahmebogen.pdf', title: 'Aufnahmebogen', mime: 'application/pdf', bytes: pdf, data: { confidential: true } })
      for (const f of filesOf(c.db, row.id)) if (i.files.includes(f.id)) saveDocument(c.db, { ...file, name: f.name, title: fileKinds[f.kind], mime: f.mime, bytes: bytesOf(c.db, f.id), data: f.kind === 'id' ? { confidential: true } : {} })
      const known = new Set(c.db.all<{ name: string }>('SELECT name FROM clientContacts WHERE clientId = ?', [i.clientId]).map((k) => k.name.toLowerCase()))
      if (i.people) for (const p of form.people) if (!known.has(p.name.toLowerCase())) {
        // § 3 Abs. 2 GwG: more than a quarter of the capital or the votes.
        addContact(c.db, { clientId: i.clientId, role: p.role === 'owner' ? 'managing' : p.role, name: p.name, share: p.share, email: p.email, phone: p.phone, birthday: p.birthDate, street: p.street, zip: p.zip, city: p.city, beneficial: p.role === 'owner' || (p.share ?? 0) > 25 })
      }
      c.db.update('intakes', row.id, { status: 'done', clientId: i.clientId, decidedAt: now(), decidedBy: c.user.id })
      c.audit('take', 'intake', row.id, { clientId: i.clientId, fields: Object.keys(change), files: i.files.length, people: i.people })
    })
    return true
  }),
  /** Starts the check under the Geldwäschegesetz with what the client wrote. Who was identified and how decides the firm. */
  intakeIdentity: firm('stammdaten:write', { clientId: zId }, (c, i) => {
    if (!c.can('stammdaten:write', i.clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const row = c.db.one<IntakeRow>("SELECT * FROM intakes WHERE clientId = ? AND status = 'done' AND data IS NOT NULL ORDER BY id DESC", [i.clientId])
    if (!row) return null
    const { people } = formOf(c.db, row)
    const first = people.find((p) => p.idNumber) ?? people[0]
    if (!first) return null
    const owners = people.filter((p) => p.role === 'owner' || (p.share ?? 0) > 25).map((p) => (p.share ? `${p.name} (${p.share.toLocaleString('de-DE')} %)` : p.name)).join(', ')
    return { person: first.name, idKind: first.idKind ?? ('idcard' as const), idNumber: first.idNumber, idAuthority: first.idAuthority, idExpires: first.idExpires, owners, pep: people.some((p) => p.pep), submittedAt: row.submittedAt }
  }),

  intakeOpen: open({ token: zToken }, (c, i) => {
    const row = byToken(c.db, i.token, c.ip)
    if (!row.openedAt) c.db.update('intakes', row.id, { openedAt: now() })
    const office = getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' })
    const client = row.clientId ? c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [row.clientId]) : null
    return {
      firm: { name: office.name, phone: office.phone, email: office.email }, name: row.name, email: row.email, note: row.note, expiresAt: row.expiresAt, files: filesOf(c.db, row.id),
      known: client && (Object.fromEntries(fields.map((k) => [k, client[k]])) as Record<IntakeField, string | null>),
    }
  }),
  intakeUpload: open({ token: zToken, kind: z.enum(Object.keys(fileKinds) as [FileKind]), name: z.string().max(200), body: z.base64().max(Math.ceil(maxFile / 3) * 4 + 4) }, (c, i) => {
    const row = byToken(c.db, i.token, c.ip)
    const bytes = Buffer.from(i.body, 'base64')
    if (bytes.length > maxFile) throw new AppError('Die Datei ist zu groß (höchstens 10 MB).')
    const mime = sniff(bytes)
    if (!mime) throw new AppError('Bitte ein Foto (JPG, PNG) oder ein PDF schicken.')
    if (filesOf(c.db, row.id).length >= 8) throw new AppError('Mehr als acht Dateien gehen nicht. Weitere können Sie später im Portal hochladen.')
    c.db.insert('intakeFiles', { intakeId: row.id, kind: i.kind, name: cleanName(i.name), mime, size: bytes.length, body: seal(c.db, bytes.toString('base64')) })
    return filesOf(c.db, row.id)
  }),
  intakeRemove: open({ token: zToken, id: zId }, (c, i) => {
    const row = byToken(c.db, i.token, c.ip)
    if (!c.db.run('DELETE FROM intakeFiles WHERE id = ? AND intakeId = ?', [i.id, row.id]).changes) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    return filesOf(c.db, row.id)
  }),
  intakeSubmit: open({ token: zToken, form: zIntake }, (c, i) => {
    const row = byToken(c.db, i.token, c.ip)
    const form = cleanNumbers(i.form)
    c.db.update('intakes', row.id, { status: 'submitted', submittedAt: now(), data: seal(c.db, JSON.stringify(form)) })
    if (row.createdBy) notify(c.db, { userId: row.createdBy, clientId: row.clientId, title: `${row.name} hat den Aufnahmebogen ausgefüllt`, href: `/mandanten?ansicht=aufnahme&bogen=${row.id}` })
    return true
  }),
}

function office(c: RouteCtx): IntakeRow {
  if (c.user.kind !== 'staff' || !c.can('stammdaten:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
  return load(c, Number(c.params.id))
}
export const intakeRoutes = {
  'GET /clients/intakes/:id/form.pdf': async (c: RouteCtx) => {
    const row = office(c)
    return fileResponse(await formPdf(c.db, formOf(c.db, row), row.submittedAt!), 'Aufnahmebogen.pdf', 'application/pdf', true)
  },
  'GET /clients/intakes/:id/registration.pdf': async (c: RouteCtx) => fileResponse(await registrationPdf(c.db, formOf(c.db, office(c))), 'Steuerliche Erfassung.pdf', 'application/pdf', true),
  'GET /clients/intakes/:id/files/:file': (c: RouteCtx) => {
    const file = filesOf(c.db, office(c).id).find((f) => f.id === Number(c.params.file))
    if (!file) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    return fileResponse(bytesOf(c.db, file.id), file.name, file.mime, true)
  },
}

/** The papers are in the client's file by then. What was never handed in goes a month after the link has ended. */
export function forgetIntakes(db: Db): void {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  for (const { id } of db.all<{ id: number }>("SELECT id FROM intakes WHERE (status = 'done' AND data IS NOT NULL AND decidedAt < ?) OR (status = 'open' AND expiresAt < ?)", [ago(90), ago(30)])) wipe(db, id)
}
