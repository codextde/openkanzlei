import { request as plain } from 'node:http'
import { request as secure } from 'node:https'
import { type ExtraAnswer, ExtraError, type Message } from '../../../../core/payroll/transport/extra.ts'
import type { Identity } from '../../../../core/payroll/transport/cms.ts'
import { AppError } from '../../../module.ts'
import { readReply } from '../../documents/read/extract.ts'
import { checkTarget, publicAddress } from '../../system/outside.ts'

/** The server never got the message, or turned it away: it may go out again. Any other error leaves that open. */
export class NotSent extends AppError {}

/** 60 MB with MTOM, answers of 20 MB and a little more, 180 seconds (Anlage 13, sections 3.2.3 and 3.2.4). */
export const largestMessage = 60_000_000
const largestAnswer = 60_000_000
const patience = 180_000

/** The tests talk to a server on this machine. */
const ownServer = (url: string) => process.env.NODE_ENV === 'test' && /^https?:\/\/localhost[:/]/.test(url)
export const serverAddress = (url: string): URL => (ownServer(url) ? new URL(url) : checkTarget(url))

const pem = (der: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`
/** Errors from before the first byte of the message. */
const before = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|DEPTH_|CERT_|UNABLE_|ERR_TLS_CERT|SELF_SIGNED)|^ERR_SSL_.*(CERTIFICATE|HANDSHAKE|PROTOCOL|VERSION|UNKNOWN_CA)/

/** Sends to exactly the public address that was checked, with the certificate of the sender (Anlage 13, section 1.5.2). Follows no redirects. */
export async function post(url: string, message: Message, by: Identity, ca?: string): Promise<{ type: string; body: Uint8Array }> {
  if (message.body.length > largestMessage) throw new NotSent('Die Datei ist zu groß für den Kommunikationsserver (höchstens 60 MB).')
  const target = serverAddress(url)
  const silent = `Der Server ${target.hostname} antwortet nicht.`
  const address = ownServer(url)
    ? null
    : await publicAddress(target.hostname).catch((error: NodeJS.ErrnoException) => {
        throw new NotSent(error.code ? `Der Server ${target.hostname} ist nicht zu finden.` : error.message)
      })
  const family = address?.includes(':') ? 6 : 4
  return new Promise((done, fail) => {
    const call = (target.protocol === 'https:' ? secure : plain)(
      target,
      {
        method: 'POST', agent: false, signal: AbortSignal.timeout(patience), headers: { 'content-type': message.type, 'content-length': message.body.length, soapaction: '""', accept: 'multipart/related, application/xop+xml, text/xml' },
        cert: [by.certificate, ...by.path].map((c) => pem(c.der)).join(''), key: by.key, minVersion: 'TLSv1.2', ...(ca && { ca }),
        ...(address && { lookup: (_host, options, found) => (options.all ? found(null, [{ address, family }]) : found(null, address, family)) }),
      },
      (response) => {
        const status = response.statusCode ?? 0
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          size += part.length
          if (size <= largestAnswer) return void parts.push(part)
          response.destroy()
          fail(new AppError('Die Antwort des Kommunikationsservers ist zu groß.'))
        })
        response.on('end', () => {
          const type = response.headers['content-type'] ?? ''
          // SOAP says what is wrong with status 500 (SOAP 1.1 section 6.2).
          if (status === 200 || (status === 500 && /xml|multipart/i.test(type))) return done({ type, body: Buffer.concat(parts) })
          fail(status >= 300 && status < 500 ? new NotSent(`Der Kommunikationsserver hat die Verbindung abgelehnt (HTTP ${status}). Oft passt dann das Zertifikat nicht.`) : new AppError(`Der Kommunikationsserver antwortet mit Fehler ${status}.`))
        })
        response.on('error', () => fail(new AppError(silent)))
      },
    )
    call.on('error', (error: NodeJS.ErrnoException) => fail(before.test(error.code ?? '') ? new NotSent(/^E[A-Z]/.test(error.code!) && !error.code!.startsWith('ERR') ? silent : `Mit ${target.hostname} kam keine sichere Verbindung zustande.`) : new AppError(silent)))
    call.end(message.body)
  })
}
/** Sends a message and reads what the server says to it, in the thread for files of strangers. */
export async function talk(url: string, message: Message, by: Identity): Promise<ExtraAnswer> {
  const { type, body } = await post(url, message, by)
  const reply = await readReply(body, type)
  if ('failed' in reply) throw new ExtraError(reply.failed.text, reply.failed.code, reply.failed.refused)
  return reply.answer
}
