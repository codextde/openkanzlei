import { z } from 'zod'
import { addMonths, localDay, today } from '../../../core/dates.ts'
import { allowed, loadUser, visibleClients, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, self, type User, zDate, zId } from '../../module.ts'
import { seal, unseal } from '../../secrets.ts'
import { sightSql } from '../documents/access.ts'
import { follow, type Mailbox, type Place, zFolder } from '../documents/imap.ts'
import { addressesIn, type MailHead, mailHead, parseMail } from '../documents/mime.ts'
import { type DocData, dataOf } from '../documents/store.ts'
import { type DocumentRow, openTo, readDocument, saveDocument } from '../files/service.ts'
import type { MailSettings } from '../../mail.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import type { Contact } from './notes.ts'
import { rowOf } from './rights.ts'

/** Mail with clients and their contacts, and the own mailbox of each person it is read from. */
export const mailSchema = `
  CREATE TABLE clientMails (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), messageId TEXT NOT NULL, date TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), subject TEXT NOT NULL, partner TEXT NOT NULL,
    documentId INTEGER REFERENCES documents(id) ON DELETE CASCADE, userId INTEGER REFERENCES users(id) ON DELETE SET NULL, private INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL);
  CREATE UNIQUE INDEX clientMailsOnce ON clientMails(clientId, messageId);
  CREATE INDEX clientMailsByMessage ON clientMails(messageId);
  CREATE INDEX clientMailsByDocument ON clientMails(documentId);
  CREATE TABLE userMailboxes (
    userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, host TEXT NOT NULL, port INTEGER NOT NULL, user TEXT NOT NULL, password TEXT NOT NULL, sentFolder TEXT NOT NULL DEFAULT '', since TEXT NOT NULL, skip TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
    inboxValidity INTEGER NOT NULL DEFAULT 0, inboxLast INTEGER NOT NULL DEFAULT 0, sentValidity INTEGER NOT NULL DEFAULT 0, sentLast INTEGER NOT NULL DEFAULT 0, lastRun TEXT, lastError TEXT, found INTEGER NOT NULL DEFAULT 0);
  -- A closed account leaves no password behind.
  CREATE TRIGGER userMailboxesClosed AFTER UPDATE OF active, kind ON users WHEN NEW.active = 0 OR NEW.kind <> 'staff' BEGIN
    DELETE FROM userMailboxes WHERE userId = NEW.id;
  END;`

interface MailRow {
  id: number
  clientId: number
  messageId: string
  date: string
  direction: 'in' | 'out'
  subject: string
  partner: string
  /** Null: too large to be kept. */
  documentId: number | null
  /** Whose mailbox it came from, or who had it sent. */
  userId: number | null
  /** Only this person sees it. */
  private: number
}
interface BoxRow {
  userId: number
  host: string
  port: number
  user: string
  password: string
  sentFolder: string
  since: string
  /** Addresses that never appear, one per line. */
  skip: string
  active: number
  inboxValidity: number
  inboxLast: number
  sentValidity: number
  sentLast: number
  lastRun: string | null
  lastError: string | null
  found: number
}

const addressBook = `SELECT lower(email) AS email, id AS clientId, 0 AS further FROM clients WHERE email <> '' UNION ALL SELECT lower(email), clientId, 1 FROM clientContacts WHERE email <> ''
  UNION ALL SELECT lower(u.email), a.clientId, 2 FROM users u JOIN clientAccess a ON a.userId = u.id WHERE u.kind = 'client'`
/** Addresses of the firm and its people. Mail among them is nobody's business here, also when one of them is a client. */
const firmAddresses = (db: Db, box: BoxRow): Set<string> =>
  new Set([box.user, getSetting<FirmProfile>(db, 'firm', { name: '' }).email, ...addressesIn(getSetting<MailSettings | null>(db, 'mail', null)?.from ?? ''), ...db.all<{ email: string }>("SELECT email FROM users WHERE kind = 'staff'").map((u) => u.email)].flatMap((a) => (a ? [a.trim().toLowerCase()] : [])))
/** Clients behind each address, the one it is the main address of first. */
function clientsByAddress(db: Db, person: User, never: Set<string>): Map<string, number[]> {
  const mine = new Set(visibleClients(db, person, 'kanzlei:write'))
  const book = new Map<string, number[]>()
  for (const { email, clientId } of db.all<{ email: string; clientId: number }>(`${addressBook} ORDER BY further, clientId`)) {
    const address = email.trim()
    if (never.has(address) || !mine.has(clientId)) continue
    const list = book.get(address) ?? []
    if (!list.includes(clientId)) book.set(address, [...list, clientId])
  }
  return book
}
interface Match {
  clientIds: number[]
  direction: MailRow['direction']
  partner: string
}
/** Whom a mail belongs to. What comes in counts by its sender; a client among the receivers only when the sender is none. */
function match(head: MailHead, kind: Place['kind'], book: Map<string, number[]>, ours: Set<string>): Match | null {
  const direction = kind === 'sent' || head.senders.some((a) => ours.has(a)) ? 'out' : 'in'
  const sender = direction === 'in' ? head.senders.find((a) => book.has(a)) : undefined
  const address = sender ?? head.receivers.find((a) => book.has(a))
  return address ? { clientIds: book.get(address)!, direction, partner: direction === 'in' ? head.from : address } : null
}

/** Enters a mail once per client. A colleague who got the same mail does not store it again. */
export function enter(db: Db, head: MailHead, m: Match, userId: number | null, file: () => number | null): boolean {
  const messageId = head.id || `${head.day} ${head.senders[0] ?? ''} ${head.subject}`
  const known = db.all<MailRow>('SELECT * FROM clientMails WHERE messageId = ?', [messageId])
  const missing = m.clientIds.filter((id) => !known.some((k) => k.clientId === id))
  if (!missing.length || known.some((k) => k.private)) return false
  return db.tx(() => {
    const documentId = known[0] ? known[0].documentId : file()
    for (const clientId of missing) db.insert('clientMails', { clientId, messageId, date: head.day || today(), direction: m.direction, subject: head.subject.slice(0, 300), partner: m.partner.slice(0, 200), documentId, userId, createdAt: new Date().toISOString() })
    return !known.length
  })
}
/** The mail as it came, beside the other papers of the client and only for the firm. */
export function fileMail(db: Db, clientId: number, bytes: Uint8Array, head: MailHead, userId: number | null): number {
  const { from, subject, date, text } = parseMail(bytes)
  const id = saveDocument(db, {
    clientId, name: `${(subject || 'E-Mail').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 120)}.eml`, mime: 'message/rfc822', bytes, kind: 'letter', status: 'filed', folder: 'E-Mails', title: subject || 'E-Mail ohne Betreff', date: head.day || null, text,
    data: { confidential: true, mail: { from, subject, date } } satisfies DocData & { confidential: boolean }, source: 'mail', userId,
  })
  db.update('documents', id, { internal: 1 })
  return id
}

export async function readOwnBox(db: Db, box: BoxRow, plain = false): Promise<number> {
  const person = loadUser(db, box.userId)
  if (person?.kind !== 'staff') return 0
  const ours = firmAddresses(db, box)
  const book = clientsByAddress(db, person, new Set([...ours, ...box.skip.split('\n')]))
  let found = 0
  let failed = 0
  const places: Place[] = [{ kind: 'inbox', folder: '', validity: box.inboxValidity, last: box.inboxLast }, { kind: 'sent', folder: box.sentFolder, validity: box.sentValidity, last: box.sentLast }]
  const finish = (error: string | null) => db.run('UPDATE userMailboxes SET lastRun = ?, lastError = ?, found = found + ? WHERE userId = ?', [new Date().toISOString(), error, found, box.userId])
  try {
    const complete = await follow({ ...box, password: unseal(db, box.password), folder: 'INBOX', plain }, places, {
      since: box.since,
      wants: (bytes, kind) => {
        const head = mailHead(bytes)
        return !head.personal && match(head, kind, book, ours) !== null
      },
      take: (bytes, headBytes, kind) => {
        try {
          const head = mailHead(headBytes)
          const m = match(head, kind, book, ours)!
          if (enter(db, head, m, box.userId, () => bytes && fileMail(db, m.clientIds[0]!, bytes, head, box.userId))) found++
        } catch (error) {
          // One bad mail never holds up the next.
          console.error('practice.mail', box.userId, error)
          failed++
        }
      },
      reached: (p) => db.run(`UPDATE userMailboxes SET ${p.kind}Validity = ?, ${p.kind}Last = ? WHERE userId = ?`, [p.validity, p.last, box.userId]),
    })
    finish(failed ? `${failed === 1 ? 'Eine E-Mail ließ' : `${failed} E-Mails ließen`} sich nicht ablegen.` : complete ? null : 'Der Ordner für gesendete E-Mails wurde nicht gefunden. Bitte seinen Namen eintragen.')
  } catch (error) {
    finish(error instanceof AppError ? error.message : 'Das Postfach ließ sich nicht lesen.')
    throw error
  }
  return found
}
function forget(db: Db, userId: number, by: number | null): boolean {
  if (!db.run('DELETE FROM userMailboxes WHERE userId = ?', [userId]).changes) return false
  writeAudit(db, by, null, 'delete', 'mailbox', userId)
  return true
}
/** Whoever has lost the right loses the stored password with it. */
export async function readOwnBoxes(db: Db): Promise<void> {
  for (const { userId } of db.all<{ userId: number }>('SELECT userId FROM userMailboxes')) {
    const box = db.one<BoxRow>('SELECT * FROM userMailboxes WHERE userId = ?', [userId])
    const person = loadUser(db, userId)
    if (!person || !allowed(db, person, 'kanzlei:write')) forget(db, userId, null)
    // The reason stands beside the mailbox; the others go on.
    else if (box?.active) await readOwnBox(db, box).catch((error) => error instanceof AppError || console.error('practice.mail', userId, error))
  }
}

/** Mail the program has sent: entered when the address belongs to the client. With `documentId` the paper it was about, otherwise the mail itself. */
export function keepSent(db: Db, message: string, i: { clientId: number; to: string; userId: number | null; documentId?: number }): void {
  if (!db.value(`SELECT 1 FROM (${addressBook}) WHERE clientId = ? AND trim(email) = ?`, [i.clientId, i.to.trim().toLowerCase()])) return
  const bytes = new TextEncoder().encode(message)
  const head = mailHead(bytes)
  try {
    enter(db, head, { clientIds: [i.clientId], direction: 'out', partner: i.to }, i.userId, () => i.documentId ?? fileMail(db, i.clientId, bytes, head, i.userId))
  } catch (error) {
    // It has gone out all the same and must not be sent again.
    console.error('practice.sent', i.clientId, error)
  }
}

/** Documents that came by mail from the client before or beside the own mailboxes; several attachments of one mail are one line. */
function broughtByMail(c: Ctx, clientId: number): Contact[] {
  const own = new Set(c.db.all<{ email: string }>(`SELECT email FROM (${addressBook}) WHERE clientId = ?`, [clientId]).map((r) => r.email.trim()))
  if (!own.size) return []
  const once = new Map<string, Contact>()
  for (const d of c.db.all<Pick<DocumentRow, 'id' | 'data'>>(`SELECT d.id, d.data FROM documents d WHERE ${sightSql(c, clientId)} AND d.deletedAt IS NULL AND d.data LIKE '%"mail":{%' AND NOT EXISTS (SELECT 1 FROM clientMails m WHERE m.documentId = d.id) ORDER BY d.id DESC LIMIT 1000`, { clientId })) {
    const { mail } = dataOf(d)
    if (!mail?.date || !addressesIn(mail.from).some((a) => own.has(a))) continue
    once.set(`${mail.date} ${mail.subject}`, { source: 'mail', id: -d.id, date: localDay(mail.date), title: mail.subject || 'Ohne Betreff', detail: `Eingang: ${mail.from}`, href: `/m/${clientId}/belege/${d.id}` })
  }
  return [...once.values()]
}
export function mailsOf(c: Ctx, clientId: number): Contact[] {
  const rows = c.db.all<MailRow & { home: number | null; person: string | null }>(
    `SELECT m.*, d.clientId AS home, u.name AS person FROM clientMails m LEFT JOIN documents d ON d.id = m.documentId LEFT JOIN users u ON u.id = m.userId
     WHERE m.clientId = $clientId AND (m.private = 0 OR m.userId = $me) AND (d.id IS NULL OR (d.deletedAt IS NULL AND ${openTo(c.user.id)})) ORDER BY m.date DESC, m.id DESC LIMIT 300`, { clientId, me: c.user.id })
  return [
    // An address can stand in the files of several clients: then only for whoever may see the one the mail is filed at.
    ...rows.filter((r) => r.home === null || r.home === clientId || c.can('kanzlei:read', r.home)).map((r): Contact => ({ source: 'mail', id: r.id, date: r.date, title: r.subject || 'Ohne Betreff', detail: `${r.direction === 'in' ? 'Eingang' : 'Ausgang'}: ${r.partner}${r.person ? `, ${r.person}` : ''}`, href: null, private: Boolean(r.private) })),
    ...broughtByMail(c, clientId),
  ]
}

function readable(c: Ctx, id: number): MailRow & { doc: DocumentRow | null } {
  const row = rowOf<MailRow>(c, 'clientMails', id, 'Diese E-Mail', 'read')
  const doc = row.documentId ? c.db.one<DocumentRow>(`SELECT d.* FROM documents d WHERE d.id = ? AND d.deletedAt IS NULL AND ${openTo(c.user.id)}`, [row.documentId]) : null
  if ((row.private && row.userId !== c.user.id) || (row.documentId && (!doc || !c.can('kanzlei:read', doc.clientId!)))) throw new AppError('Diese E-Mail gibt es nicht.', undefined, 404)
  return { ...row, doc }
}
/** Whether it came out of the own mailbox, and whether a colleague has the same mail. Only what nobody else has can be hidden. */
function ownership(c: Ctx, { doc, ...row }: MailRow & { doc: DocumentRow | null }): { own: boolean; alone: boolean } {
  const own = row.userId === c.user.id && (!doc || (doc.source === 'mail' && doc.createdBy === c.user.id))
  return { own, alone: own && c.db.value('SELECT 1 FROM clientMails WHERE messageId = ? AND userId IS NOT ?', [row.messageId, c.user.id]) === null }
}
const zBox = {
  host: z.string().trim().regex(/^[a-z0-9.-]+$/i, 'Server ohne http://').max(200), port: z.number().int().min(1).max(65535).default(993), user: z.string().trim().min(1, 'Benutzername fehlt').max(200), password: z.string().max(400).optional(),
  sentFolder: zFolder.default(''), since: zDate, skip: z.array(z.email('Bitte nur E-Mail-Adressen eintragen')).max(500).default([]), active: z.boolean().default(true),
}
const boxOf = (c: Ctx) => c.db.one<BoxRow>('SELECT * FROM userMailboxes WHERE userId = ?', [c.user.id])

export const mailApi = {
  ownMailbox: self({}, (c) => {
    const row = boxOf(c)
    return row && { host: row.host, port: row.port, user: row.user, sentFolder: row.sentFolder, since: row.since, skip: row.skip.split('\n').filter(Boolean), active: Boolean(row.active), lastRun: row.lastRun, lastError: row.lastError, found: row.found }
  }),
  /** Stores the mailbox after a sign-in that worked. */
  saveOwnMailbox: firm('kanzlei:write', zBox, async (c, { password, skip, ...i }) => {
    const before = boxOf(c)
    const same = before?.host === i.host && before.user === i.user
    const secret = password || (before && same ? unseal(c.db, before.password) : '')
    if (!secret) throw new AppError('Bitte das Passwort eingeben.', 'password')
    if (i.since < addMonths(today(), -24) || i.since > today()) throw new AppError('Möglich sind die letzten zwei Jahre bis heute.', 'since')
    if (i.active) await follow({ ...i, password: secret, folder: 'INBOX' } satisfies Mailbox, [{ kind: 'inbox', folder: '', validity: 0, last: 0 }], { since: today(), wants: () => false, take: () => {}, reached: () => {} }, 0)
    c.db.tx(() => {
      const goesOn = same && before!.since <= i.since && before!.sentFolder === i.sentFolder
      const values = { ...i, password: seal(c.db, secret), skip: skip.map((a) => a.toLowerCase()).join('\n'), lastError: null, ...(goesOn ? {} : { inboxValidity: 0, inboxLast: 0, sentValidity: 0, sentLast: 0 }) }
      if (before) c.db.run(`UPDATE userMailboxes SET ${Object.keys(values).map((k) => `${k} = $${k}`).join(', ')} WHERE userId = $userId`, { ...values, userId: c.user.id })
      else c.db.insert('userMailboxes', { userId: c.user.id, ...values })
      c.audit('save', 'mailbox', c.user.id, { host: i.host, user: i.user, active: i.active, since: i.since })
    })
    return true
  }),
  /** Also without the right: it is the own password. */
  removeOwnMailbox: self({}, (c) => forget(c.db, c.user.id, c.user.id)),
  readOwnMailbox: firm('kanzlei:write', {}, async (c) => {
    const row = boxOf(c)
    if (!row) throw new AppError('Es ist kein Postfach verbunden.')
    return { found: await readOwnBox(c.db, row) }
  }),
  mail: firm('kanzlei:read', { id: zId }, (c, i) => {
    const mail = readable(c, i.id)
    const { doc, ...row } = mail
    const content = doc?.source === 'mail' ? parseMail(readDocument(c.db, doc)) : null
    const seesDocument = doc && c.db.value(`SELECT 1 FROM documents d WHERE d.id = $id AND ${sightSql(c, doc.clientId!)}`, { id: doc.id, clientId: doc.clientId })
    return {
      id: row.id, clientId: row.clientId, date: row.date, direction: row.direction, subject: row.subject, partner: row.partner, private: Boolean(row.private), mine: content !== null && ownership(c, mail).alone,
      text: content?.text ?? null, attachments: content?.attachments.map((a) => a.name) ?? [], document: seesDocument ? `/m/${doc.clientId}/belege/${doc.id}` : null, kept: doc !== null,
    }
  }),
  /** Hides a mail of the own mailbox from everybody else, or shows it again. */
  hideMail: firm('kanzlei:write', { id: zId, private: z.boolean() }, (c, i) => {
    const mail = readable(c, i.id)
    const { doc, ...row } = mail
    const { own, alone } = ownership(c, mail)
    if (!own) throw new AppError('Das geht nur bei E-Mails aus dem eigenen Postfach.', undefined, 403)
    if (!alone) throw new AppError('Diese E-Mail hat auch jemand anders bekommen. Sie bleibt sichtbar.')
    if (Boolean(row.private) === i.private) return true
    if (i.private && doc && c.db.value('SELECT limited FROM documents WHERE id = ?', [doc.id])) throw new AppError('Das Dokument ist schon auf einzelne Personen beschränkt.')
    c.db.tx(() => {
      c.db.run('UPDATE clientMails SET private = ? WHERE messageId = ? AND userId = ?', [Number(i.private), row.messageId, c.user.id])
      if (doc) {
        c.db.run('DELETE FROM documentAccess WHERE documentId = ?', [doc.id])
        if (i.private) c.db.insert('documentAccess', { documentId: doc.id, kind: 'user', refId: c.user.id })
        c.db.update('documents', doc.id, { limited: i.private })
      }
      c.audit('hide', 'clientMail', row.id, { private: i.private })
    })
    return true
  }),
}
