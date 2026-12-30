import { z } from 'zod'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client } from '../../module.ts'
import { seal, unseal } from '../../secrets.ts'
import { requireStaff } from './access.ts'
import { collect, type Mailbox } from './imap.ts'
import { parseMail } from './mime.ts'
import { readSoon } from './reader.ts'
import { type Incoming, keepMail, takeIn, usable } from './store.ts'

interface MailboxRow {
  clientId: number
  host: string
  port: number
  user: string
  password: string
  folder: string
  active: number
  lastRun: string | null
  lastError: string | null
  imported: number
}
const rowOf = (db: Db, clientId: number) => db.one<MailboxRow>('SELECT * FROM documentMailboxes WHERE clientId = ?', [clientId])

/** The client, one of the contacts or somebody with access writes, not a supplier. */
const ownAddress = (db: Db, clientId: number, from: string): boolean => {
  const address = /[^\s<>"]+@[^\s<>"]+/.exec(from)?.[0]
  return Boolean(address) && db.value('SELECT 1 WHERE lower($address) IN (SELECT lower(email) FROM clients WHERE id = $clientId UNION SELECT lower(email) FROM clientContacts WHERE clientId = $clientId UNION SELECT lower(u.email) FROM users u JOIN clientAccess a ON a.userId = u.id WHERE a.clientId = $clientId AND u.kind = \'client\')', { address, clientId }) !== null
}

/** Brings new mail with attachments into the inbox, and what the client writes without one. Other mail is left as read and not stored. One bad mail never holds up the next. */
export async function fetchMail(db: Db, row: MailboxRow, plain = false): Promise<number> {
  let files = 0
  const failed: string[] = []
  const take = (bytes: Uint8Array | null) => {
    let mail = { from: '', subject: '', date: '' }
    const note = (reason: string) => {
      failed.push(mail.subject ? `„${mail.subject.slice(0, 80)}“: ${reason}` : reason)
      writeAudit(db, null, row.clientId, 'mailFailed', 'mailbox', row.clientId, { from: mail.from, subject: mail.subject, reason })
    }
    if (!bytes) return note('Eine E-Mail ist größer als 60 MB und wurde nicht geholt. Bitte im Postfach ansehen.')
    const letter: Incoming = { name: 'Mail.eml', bytes, source: 'mail', target: 'inbox' }
    try {
      const { from, subject, date, attachments } = parseMail(bytes)
      mail = { from, subject, date }
      // Newsletters and the like are left out, but not what the client writes.
      if (usable(attachments).length === 0 && !ownAddress(db, row.clientId, from)) return
      files += db.tx(() => takeIn(db, row.clientId, letter)).filter((t) => !t.known).length
    } catch (error) {
      if (!(error instanceof AppError)) console.error('documents.mail', row.clientId, error)
      const reason = error instanceof AppError ? error.message : 'Die E-Mail ließ sich nicht öffnen.'
      note(reason)
      db.tx(() => keepMail(db, row.clientId, letter, mail, reason))
    }
  }
  const finish = (error: string | null) => db.run('UPDATE documentMailboxes SET lastRun = ?, lastError = ?, imported = imported + ? WHERE clientId = ?', [new Date().toISOString(), error, files, row.clientId])
  try {
    await collect({ ...row, password: unseal(db, row.password), plain }, take)
  } catch (error) {
    finish(error instanceof AppError ? error.message : 'Das Postfach ließ sich nicht abrufen.')
    throw error
  }
  finish(failed.length > 0 ? `${failed.slice(0, 3).join(' ')}${failed.length > 3 ? ` Und ${failed.length - 3} weitere.` : ''}` : null)
  return files
}

export async function fetchAllMail(db: Db): Promise<void> {
  for (const row of db.all<MailboxRow>('SELECT m.* FROM documentMailboxes m JOIN clients c ON c.id = m.clientId WHERE m.active = 1 AND c.archived = 0')) {
    // The reason stands beside the mailbox; the others go on.
    await fetchMail(db, row).catch((error) => {
      if (!(error instanceof AppError)) console.error('documents.mail', row.clientId, error)
    })
  }
  readSoon(db)
}

const zBox = { host: z.string().trim().regex(/^[a-z0-9.-]+$/i, 'Server ohne http://').max(200), port: z.number().int().min(1).max(65535).default(993), user: z.string().trim().min(1, 'Benutzername fehlt').max(200), password: z.string().max(400).optional(), folder: z.string().trim().min(1).max(200).default('INBOX'), active: z.boolean().default(true) }

export const mailboxApi = {
  mailbox: client('belege:write', {}, (c) => {
    requireStaff(c)
    const row = rowOf(c.db, c.clientId)
    if (!row) return null
    const { password: _, ...rest } = row
    return rest
  }),
  /** Stores the mailbox after a sign-in that worked. */
  saveMailbox: client('belege:write', zBox, async (c, { password, ...i }) => {
    requireStaff(c)
    const before = rowOf(c.db, c.clientId)
    const sameServer = before?.host === i.host && before.user === i.user
    const secret = password || (before && sameServer ? unseal(c.db, before.password) : '')
    if (!secret) throw new AppError('Bitte das Passwort eingeben.', 'password')
    if (i.active) await collect({ ...i, password: secret } satisfies Mailbox, () => {}, 0)
    c.db.tx(() => {
      c.db.run(
        `INSERT INTO documentMailboxes (clientId, host, port, user, password, folder, active) VALUES ($clientId, $host, $port, $user, $password, $folder, $active)
         ON CONFLICT(clientId) DO UPDATE SET host = $host, port = $port, user = $user, password = $password, folder = $folder, active = $active, lastError = NULL`,
        { ...i, clientId: c.clientId, password: seal(c.db, secret) },
      )
      c.audit('save', 'mailbox', c.clientId, { ...i, password: password ? 'neu' : 'unverändert' })
    })
    return true
  }),
  removeMailbox: client('belege:write', {}, (c) => {
    requireStaff(c)
    c.audit('delete', 'mailbox', c.clientId)
    return c.db.run('DELETE FROM documentMailboxes WHERE clientId = ?', [c.clientId]).changes > 0
  }),
  fetchMailbox: client('belege:write', {}, async (c) => {
    requireStaff(c)
    const row = rowOf(c.db, c.clientId)
    if (!row) throw new AppError('Es ist kein Postfach eingerichtet.')
    const files = await fetchMail(c.db, row)
    writeAudit(c.db, c.user.id, c.clientId, 'fetch', 'mailbox', c.clientId, { files })
    readSoon(c.db)
    return { files }
  }),
}
