import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import { salutation } from '../../../core/practice/letters.ts'
import { type Candidate, type MailingFilter, mailingText, type Purpose, purposes, recipientsOf, type Sender, wrongFields } from '../../../core/practice/mailing.ts'
import { madeHere, ofSite, visibleClients, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { type Mail, mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, type Ctx, firm, legalForms, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import type { ContactRow, CrmSettings } from './crm.ts'
import { engagementKinds, type mailingStates } from './kinds.ts'
import { inSight, seen } from './rights.ts'

export const mailingSchema = `
  ALTER TABLE clientContacts ADD COLUMN mailingAt TEXT;
  ALTER TABLE clientContacts ADD COLUMN mailingHow TEXT;
  ALTER TABLE clientContacts ADD COLUMN mailingOff TEXT;
  UPDATE clientContacts SET mailingAt = substr(createdAt, 1, 10) WHERE mailing = 1;
  CREATE TABLE mailings (
    id INTEGER PRIMARY KEY, purpose TEXT NOT NULL CHECK (purpose IN ('news','mandate')), subject TEXT NOT NULL, body TEXT NOT NULL, filter TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sending','sent')),
    base TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, sentAt TEXT, sentBy INTEGER);
  CREATE TABLE mailingRecipients (
    id INTEGER PRIMARY KEY, mailingId INTEGER NOT NULL REFERENCES mailings(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), contactId INTEGER, name TEXT NOT NULL, email TEXT, greeting TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting','sent','failed','skipped')), reason TEXT, token TEXT UNIQUE, sentAt TEXT);
  CREATE INDEX mailingRecipientsByMailing ON mailingRecipients(mailingId);
  CREATE INDEX mailingRecipientsByClient ON mailingRecipients(clientId);
  CREATE TRIGGER mailingsNoChange BEFORE UPDATE OF subject, body, purpose, filter ON mailings WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Dieses Rundschreiben ist verschickt.'); END;
  CREATE TRIGGER mailingsNoDelete BEFORE DELETE ON mailings WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Verschickte Rundschreiben bleiben erhalten.'); END;`

export interface MailingRow {
  id: number
  purpose: Purpose
  subject: string
  body: string
  filter: string
  status: keyof typeof mailingStates
  /** Address of this installation when it was sent, for the link to unsubscribe. */
  base: string | null
  createdAt: string
  createdBy: number | null
  sentAt: string | null
  sentBy: number | null
}
export interface RecipientRow {
  id: number
  mailingId: number
  clientId: number
  contactId: number | null
  name: string
  email: string | null
  greeting: string
  state: 'waiting' | 'sent' | 'failed' | 'skipped'
  reason: string | null
  token: string | null
  sentAt: string | null
}
const load = (c: Ctx, id: number): MailingRow => {
  const row = c.db.one<MailingRow>('SELECT * FROM mailings WHERE id = ?', [id])
  if (!row || !ofSite(c.db, c.user, row.createdBy)) throw new AppError('Dieses Rundschreiben gibt es nicht.', undefined, 404)
  return row
}

const greet = (name: string | null) => (name ? `Guten Tag ${name}` : 'Guten Tag')
/** News go to the people who agreed; a word about the mandate goes to the address of the client. */
export function candidates(db: Db, clientIds: number[], purpose: Purpose, f: MailingFilter): Candidate[] {
  const visible = new Set(clientIds)
  const orders = Map.groupBy(db.all<{ clientId: number; kind: string }>("SELECT DISTINCT clientId, kind FROM engagements WHERE status <> 'done' OR year >= CAST(strftime('%Y') AS INTEGER) - 1"), (r) => r.clientId)
  const people = Map.groupBy(db.all<ContactRow>('SELECT * FROM clientContacts ORDER BY mailing DESC, id'), (r) => r.clientId)
  return db.all<Client>('SELECT * FROM clients WHERE archived = 0 ORDER BY number').flatMap((c): Candidate[] => {
    if (!visible.has(c.id)) return []
    const crm = clientSetting<Partial<CrmSettings>>(c, 'practice.crm', {})
    if (f.tags.length && !f.tags.some((t) => crm.tags?.includes(t))) return []
    if (f.legalForms.length && !f.legalForms.includes(c.legalForm)) return []
    if (f.kinds.length && !(orders.get(c.id) ?? []).some((o) => f.kinds.includes(o.kind))) return []
    if (f.leadId && crm.leadId !== f.leadId) return []
    const main = salutation({ name: c.contact, form: crm.salutation })
    const own = (name: string | null) => (name === c.contact && crm.salutation ? main : greet(name))
    const contacts = people.get(c.id) ?? []
    if (purpose === 'mandate') return [{ clientId: c.id, contactId: null, name: c.contact ?? c.name, client: c.name, email: c.email, consent: false, consentAt: null, greeting: crm.salutation ? main : greet(c.contact) }]
    const agreed = contacts.filter((p) => p.mailing)
    // Without anybody who agreed the client shows up once, among those left out.
    return (agreed.length ? agreed : [null]).map((p) => ({ clientId: c.id, contactId: p?.id ?? null, name: p?.name ?? c.contact ?? c.name, client: c.name, email: p ? p.email ?? (p.name === c.contact ? c.email : null) : c.email, consent: Boolean(p), consentAt: p?.mailingAt ?? null, greeting: own(p?.name ?? c.contact) }))
  })
}

const sender = (db: Db, base: string | null, token: string): Sender => {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return { name: own.name, address: [own.street, [own.zip, own.city].filter(Boolean).join(' '), own.phone && `Telefon ${own.phone}`].filter(Boolean).join('\n'), unsubscribe: base && `${base}/api/practice/abmelden/${token}` }
}
const compose = (db: Db, m: Pick<MailingRow, 'body' | 'purpose' | 'base'>, r: { greeting: string; clientId: number; token: string | null }): string => {
  const client = db.one<{ name: string; number: number }>('SELECT name, number FROM clients WHERE id = ?', [r.clientId])!
  return mailingText(m.body, m.purpose, { anrede: r.greeting, mandant: client.name, 'mandant.nummer': String(client.number) }, sender(db, m.base, r.token ?? 'beispiel'))
}

const zFilter = z.object({ tags: z.array(z.string().max(30)).max(30), legalForms: z.array(z.enum(Object.keys(legalForms) as [string])).max(30), kinds: z.array(z.enum(Object.keys(engagementKinds) as [string])).max(10), leadId: zId.nullable(), without: z.array(zId).max(5000) })
const zPurpose = z.enum(Object.keys(purposes) as [Purpose])
const totals = `(SELECT COUNT(*) FROM mailingRecipients WHERE mailingId = m.id AND state = 'sent') AS delivered, (SELECT COUNT(*) FROM mailingRecipients WHERE mailingId = m.id AND state = 'failed') AS failed, (SELECT COUNT(*) FROM mailingRecipients WHERE mailingId = m.id AND state = 'waiting') AS waiting`

export const mailingApi = {
  mailings: firm('kanzlei:read', {}, (c) => c.db.all<Omit<MailingRow, 'body' | 'filter'> & { userName: string | null; delivered: number; failed: number; waiting: number }>(`SELECT m.id, m.purpose, m.subject, m.status, m.createdAt, m.sentAt, u.name AS userName, ${totals} FROM mailings m LEFT JOIN users u ON u.id = m.createdBy WHERE ${madeHere(c.user, 'm.createdBy')} ORDER BY m.id DESC LIMIT 1000`)),
  mailing: firm('kanzlei:read', { id: zId }, (c, i) => {
    const m = load(c, i.id)
    const log = m.status === 'draft' ? [] : c.db.all<Omit<RecipientRow, 'token'> & { clientName: string }>(`SELECT r.id, r.mailingId, r.clientId, r.contactId, r.name, r.email, r.greeting, r.state, r.reason, r.sentAt, c.name AS clientName FROM mailingRecipients r JOIN clients c ON c.id = r.clientId WHERE r.mailingId = $id AND ${inSight('r.clientId')} ORDER BY r.state = 'skipped', c.number`, { id: i.id, seen: seen(c) })
    return { ...m, filter: json<MailingFilter>(m.filter, { tags: [], legalForms: [], kinds: [], leadId: null, without: [] }), log, /** As the first one got it. */ example: log[0] ? compose(c.db, { ...m, base: null }, { ...log[0], token: null }) : null }
  }),
  /** The mail as the first one gets it, and everybody it goes to or not. */
  previewMailing: firm('kanzlei:read', { purpose: zPurpose, subject: z.string().max(300), body: z.string().max(20_000), filter: zFilter, at: z.number().int().min(0).default(0) }, (c, i) => {
    const { to, out } = recipientsOf(candidates(c.db, visibleClients(c.db, c.user, 'kanzlei:read'), i.purpose, i.filter), i.purpose, i.filter.without)
    const first = to[Math.min(i.at, to.length - 1)]
    const base = getSetting<string | null>(c.db, 'url', null) ?? c.origin ?? null
    return { to, out, wrong: wrongFields(`${i.subject}\n${i.body}`), text: first ? compose(c.db, { body: i.body, purpose: i.purpose, base }, { ...first, token: null }) : null, mailReady: mailReady(c.db) }
  }),
  saveMailing: firm('kanzlei:write', { id: zId.optional(), purpose: zPurpose, subject: z.string().trim().min(3, 'Betreff fehlt').max(300), body: z.string().trim().min(10, 'Text fehlt').max(20_000), filter: zFilter }, (c, { id, filter, ...i }) => {
    const wrong = wrongFields(`${i.subject}\n${i.body}`)
    if (wrong.length) throw new AppError(`Diesen Platzhalter gibt es hier nicht: ${wrong[0]}`, 'body')
    if (/\{\{/.test(i.subject)) throw new AppError('Im Betreff gehen keine Platzhalter.', 'subject')
    const row = { ...i, filter: JSON.stringify(filter) }
    if (id) {
      if (load(c, id).status !== 'draft') throw new AppError('Dieses Rundschreiben ist verschickt.')
      c.db.update('mailings', id, row)
    } else id = c.db.insert('mailings', { ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('save', 'mailing', id, { purpose: i.purpose })
    return { id }
  }),
  removeMailing: firm('kanzlei:write', { id: zId }, (c, i) => {
    if (load(c, i.id).status !== 'draft') throw new AppError('Verschickte Rundschreiben bleiben erhalten.')
    c.audit('delete', 'mailing', i.id)
    return c.db.remove('mailings', i.id) > 0
  }),
  /** The mail to oneself, before it goes to everybody. */
  testMailing: firm('kanzlei:write', { id: zId }, async (c, i) => {
    const m = load(c, i.id)
    const { to } = recipientsOf(candidates(c.db, visibleClients(c.db, c.user, 'kanzlei:read'), m.purpose, readRow('Rundschreiben', m, (r) => JSON.parse(r.filter) as MailingFilter)), m.purpose, [])
    if (!to[0]) throw new AppError('Es ist noch niemand ausgewählt.')
    await sendMail(c.db, { ...envelope(c.db), to: c.user.email, subject: `Probe: ${m.subject}`, text: compose(c.db, { ...m, base: null }, { ...to[0], token: null }) })
    return { to: c.user.email }
  }),
  /** Fixes the list and hands it to the job; `expected` is the number the person saw. */
  sendMailing: firm('kanzlei:commit', { id: zId, expected: z.number().int().positive() }, (c, i) => {
    const m = load(c, i.id)
    if (m.status !== 'draft') throw new AppError('Dieses Rundschreiben ist schon unterwegs.')
    if (!mailReady(c.db)) throw new AppError('Es ist noch kein Postausgang eingerichtet (Verwaltung, E-Mail).')
    const filter = readRow('Rundschreiben', m, (r) => JSON.parse(r.filter) as MailingFilter)
    const { to, out } = recipientsOf(candidates(c.db, visibleClients(c.db, c.user, 'kanzlei:read'), m.purpose, filter), m.purpose, filter.without)
    if (to.length === 0) throw new AppError('Niemand auf der Liste darf diese E-Mail bekommen.')
    if (to.length !== i.expected) throw new AppError(`Inzwischen wären es ${to.length} Empfänger statt ${i.expected}. Bitte die Liste noch einmal ansehen.`)
    const now = new Date().toISOString()
    const row = (r: Candidate) => ({ mailingId: m.id, clientId: r.clientId, contactId: r.contactId, name: r.name, email: r.email, greeting: r.greeting })
    for (const r of to) c.db.insert('mailingRecipients', { ...row(r), state: 'waiting', token: randomBytes(24).toString('base64url') })
    for (const r of out) c.db.insert('mailingRecipients', { ...row(r), state: 'skipped', reason: r.reason })
    c.db.update('mailings', m.id, { status: 'sending', sentAt: now, sentBy: c.user.id, base: getSetting<string | null>(c.db, 'url', null) ?? c.origin ?? null })
    c.audit('send', 'mailing', m.id, { to: to.length, out: out.length })
    return { to: to.length }
  }),
  retryMailing: firm('kanzlei:commit', { id: zId }, (c, i) => {
    load(c, i.id)
    const { changes } = c.db.run("UPDATE mailingRecipients SET state = 'waiting', reason = NULL WHERE mailingId = ? AND state = 'failed'", [i.id])
    if (changes) c.db.update('mailings', i.id, { status: 'sending' })
    return changes
  }),
}

const envelope = (db: Db) => {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return { fromName: own.name, replyTo: own.email }
}
/** A few mails a minute, so that the provider does not take them for spam. Consent counts at the moment of sending. */
export async function sendWaiting(db: Db, send: (db: Db, mail: Mail) => Promise<void> = sendMail, limit = 30): Promise<number> {
  const rows = db.all<RecipientRow & Pick<MailingRow, 'subject' | 'body' | 'purpose' | 'base'>>("SELECT r.*, m.subject, m.body, m.purpose, m.base FROM mailingRecipients r JOIN mailings m ON m.id = r.mailingId WHERE m.status = 'sending' AND r.state = 'waiting' ORDER BY r.id LIMIT ?", [limit])
  let sent = 0
  let broken = 0
  for (const r of rows) {
    if (r.purpose === 'news' && !db.value('SELECT id FROM clientContacts WHERE id = ? AND mailing = 1', [r.contactId])) {
      db.update('mailingRecipients', r.id, { state: 'skipped', reason: 'Zwischenzeitlich abgemeldet' })
      continue
    }
    // Noted first: after a crash one mail may be missing, but nobody gets it twice.
    db.update('mailingRecipients', r.id, { state: 'sent', sentAt: new Date().toISOString() })
    try {
      await send(db, { ...envelope(db), to: r.email!, subject: r.subject, text: compose(db, r, r) })
      sent++
      broken = 0
    } catch (e) {
      db.update('mailingRecipients', r.id, { state: 'failed', reason: e instanceof Error ? e.message : String(e), sentAt: null })
      if (++broken === 3) break
    }
  }
  db.run("UPDATE mailings SET status = 'sent' WHERE status = 'sending' AND NOT EXISTS (SELECT 1 FROM mailingRecipients WHERE mailingId = mailings.id AND state = 'waiting')")
  return sent
}

const page = (title: string, content: string, status = 200) =>
  new Response(`<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem}button{font:inherit;padding:.6rem 1.1rem}</style><h1 style="font-size:1.4rem">${title}</h1>${content}</html>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
  })
const escape = (text: string) => text.replace(/[&<>"]/g, (x) => `&#${x.charCodeAt(0)};`)
type Public = { db: Db; params: Record<string, string> }
const found = ({ db, params }: Public) => db.one<RecipientRow>('SELECT * FROM mailingRecipients WHERE token = ?', [params.token ?? ''])
const unknown = () => page('Dieser Link ist nicht gültig', '<p>Bitte antworten Sie einfach auf die E-Mail, dann nehmen wir Sie aus dem Verteiler.</p>', 404)

/** Only asks: scanners open the links of a mail, and nobody shall be unsubscribed by that. */
function askLeave(c: Public): Response {
  const r = found(c)
  return r ? page('Vom Rundschreiben abmelden', `<p>${escape(r.email!)} bekommt danach keine Neuigkeiten von ${escape(getSetting<FirmProfile>(c.db, 'firm', { name: '' }).name)} mehr. Post zum laufenden Mandat kommt weiter.</p><form method="post"><button>Abmelden</button></form>`) : unknown()
}
function leave(c: Public): Response {
  const r = found(c)
  if (!r) return unknown()
  const now = new Date().toISOString()
  // The address may stand in the files of several clients.
  for (const p of c.db.all<{ id: number; clientId: number }>('SELECT p.id, p.clientId FROM clientContacts p JOIN clients c ON c.id = p.clientId WHERE p.mailing = 1 AND (p.id = $id OR lower(COALESCE(p.email, c.email)) = $email)', { id: r.contactId, email: r.email })) {
    c.db.update('clientContacts', p.id, { mailing: 0, mailingOff: now.slice(0, 10) })
    writeAudit(c.db, null, p.clientId, 'unsubscribe', 'contact', p.id, { mailing: r.mailingId, on: formatDate(now.slice(0, 10)) })
  }
  return page('Sie sind abgemeldet', '<p>Wir schicken Ihnen keine Neuigkeiten mehr.</p>')
}
export const mailingRoutes = { 'GET /practice/abmelden/:token': askLeave, 'POST /practice/abmelden/:token': leave }
