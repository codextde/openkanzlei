import { connect as connectTls, type TLSSocket } from 'node:tls'
import { connect as connectTcp, type Socket } from 'node:net'
import type { Db } from './db.ts'
import { AppError } from './module.ts'
import { getSetting } from './modules/system/settings.ts'
import { unseal } from './secrets.ts'

/** Setting "mail": host, port, user, password (sealed), from. */
export interface MailSettings {
  host: string
  port: number
  user: string
  password: string
  from: string
}
export interface Mail {
  to: string
  subject: string
  text: string
  replyTo?: string
  /** Display name of the sender; the address stays the firm's. */
  fromName?: string
  attachments?: { name: string; mime: string; bytes: Uint8Array }[]
  /** Gets the message as it went out. */
  sent?: (message: string) => void
}
export const mailReady = (db: Db): boolean => getSetting<MailSettings | null>(db, 'mail', null) !== null

const word = (text: string) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`)
const safe = (text: string) => text.replace(/[\r\n]+/g, ' ').trim()
const lines = (data: Uint8Array | string) => Buffer.from(data).toString('base64').replace(/.{76}/g, '$&\r\n')

export function mimeMessage(mail: Mail, from: string): string {
  const boundary = `ok-${crypto.randomUUID()}`
  const address = from.match(/<([^>]+)>/)?.[1] ?? from
  const parts = [
    `Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines(mail.text)}`,
    ...(mail.attachments ?? []).map((a) => `Content-Type: ${safe(a.mime)}; name="${word(safe(a.name))}"\r\nContent-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(a.name)}\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines(a.bytes)}`),
  ]
  return [
    `From: ${mail.fromName ? `${word(safe(mail.fromName))} <${address}>` : from}`, `To: ${safe(mail.to)}`, ...(mail.replyTo ? [`Reply-To: ${safe(mail.replyTo)}`] : []), `Subject: ${word(safe(mail.subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${crypto.randomUUID()}@${address.split('@')[1]}>`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`, '',
  ].join('\r\n')
}

/** Sends through the firm's own mail server (465 TLS, otherwise STARTTLS). */
export async function sendMail(db: Db, mail: Mail): Promise<void> {
  const s = getSetting<MailSettings | null>(db, 'mail', null)
  if (!s) throw new AppError('Es ist noch kein Postausgang eingerichtet (Verwaltung, E-Mail).')
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(mail.to)) throw new AppError('Die E-Mail-Adresse stimmt nicht.', 'to')
  let socket: Socket | TLSSocket = s.port === 465 ? connectTls({ host: s.host, port: s.port, servername: s.host }) : connectTcp({ host: s.host, port: s.port })
  let buffer = ''
  let wake: (() => void) | null = null
  let failure: Error | null = null
  const listen = () => {
    socket.setTimeout(20_000, () => socket.destroy(new Error('Der Mailserver antwortet nicht.')))
    socket.on('data', (d) => ((buffer += d.toString()), wake?.()))
    socket.on('error', (e) => ((failure = e), wake?.()))
    socket.on('close', () => ((failure ??= new Error('Der Mailserver hat die Verbindung beendet.')), wake?.()))
  }
  listen()
  const read = async (): Promise<string> => {
    for (;;) {
      const end = buffer.match(/^\d{3} .*\r?\n/m)
      if (end) {
        const answer = buffer.slice(0, end.index! + end[0].length)
        buffer = buffer.slice(answer.length)
        return answer
      }
      if (failure) throw failure
      await new Promise<void>((r) => (wake = r))
    }
  }
  const say = async (line: string | null, expect: string): Promise<string> => {
    if (line !== null) socket.write(`${line}\r\n`)
    const answer = await read()
    if (!answer.split(/\r?\n/).at(-2)?.startsWith(expect)) throw new Error(`Mailserver: ${answer.trim()}`)
    return answer
  }
  try {
    await say(null, '2')
    await say('EHLO openkanzlei', '2')
    if (s.port !== 465) {
      await say('STARTTLS', '2')
      socket.removeAllListeners()
      socket = connectTls({ socket: socket as Socket, servername: s.host })
      listen()
      await say('EHLO openkanzlei', '2')
    }
    await say(`AUTH PLAIN ${Buffer.from(`\0${s.user}\0${unseal(db, s.password)}`).toString('base64')}`, '2')
    await say(`MAIL FROM:<${s.from.match(/<([^>]+)>/)?.[1] ?? s.from}>`, '2')
    await say(`RCPT TO:<${mail.to}>`, '2')
    await say('DATA', '3')
    const message = mimeMessage(mail, s.from)
    await say(`${message.replace(/^\./gm, '..')}\r\n.`, '2')
    socket.write('QUIT\r\n')
    mail.sent?.(message)
  } catch (error) {
    throw new AppError(`Die E-Mail ging nicht raus. ${error instanceof Error ? error.message : ''}`.trim())
  } finally {
    socket.removeAllListeners('close')
    socket.end()
  }
}
