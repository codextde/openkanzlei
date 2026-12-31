import { localDay } from '../../../core/dates.ts'
import { AppError } from '../../module.ts'

const starts = (bytes: Uint8Array, ...signature: number[]) => signature.every((b, i) => bytes[i] === b)
const ascii = (bytes: Uint8Array, from: number, to: number) => new TextDecoder('latin1').decode(bytes.subarray(from, to))

export const outlook = 'application/vnd.ms-outlook'
const byExtension: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv', txt: 'text/plain', msg: outlook, tif: 'image/tiff', tiff: 'image/tiff',
}
const programs = /\.(exe|bat|cmd|com|scr|js|jse|vbs|vbe|wsf|msi|ps1|lnk|hta|jar|pif|reg|dll|app|dmg|html?|svg)$/i

/** The type follows the bytes; the name only helps with office files. */
export function typeOf(name: string, bytes: Uint8Array): string {
  if (programs.test(name)) throw new AppError(`„${name}“ nehmen wir nicht an. Möglich sind PDF, Fotos, E-Rechnungen, E-Mails und Office-Dateien.`)
  if (bytes.byteLength === 0) throw new AppError(`„${name}“ ist leer.`)
  if (ascii(bytes, 0, 1024).includes('%PDF-')) return 'application/pdf'
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp'
  if (ascii(bytes, 4, 8) === 'ftyp' && /^(hei[cfsx]|mif1|avif)/.test(ascii(bytes, 8, 12))) throw new AppError(`„${name}“ ist ein HEIC-Foto. Bitte als JPEG speichern oder direkt mit der Kamera im Browser aufnehmen.`)
  const extension = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (starts(bytes, 0x50, 0x4b, 3, 4)) return byExtension[extension] ?? 'application/zip'
  const head = ascii(bytes, 0, 400).replace(/^\u00ef\u00bb\u00bf/, '').trimStart()
  if (head.startsWith('<?xml') || (extension === 'xml' && head.startsWith('<'))) return 'application/xml'
  if (extension === 'eml' || /^(received|return-path|delivered-to|from|mime-version|message-id|date|subject):\s/i.test(head)) return 'message/rfc822'
  const type = byExtension[extension] ?? 'application/octet-stream'
  return type === outlook && !starts(bytes, 0xd0, 0xcf, 0x11, 0xe0) ? 'application/octet-stream' : type
}

/** Types whose content we read. */
export const readable = (mime: string): boolean => ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/xml', 'text/plain'].includes(mime)

export interface MailPart {
  name: string
  mime: string
  bytes: Uint8Array
}
export interface ParsedMail {
  from: string
  subject: string
  date: string
  text: string
  attachments: MailPart[]
}

interface Headers {
  get(name: string): string
}
/** Longer than any head people write, with room for thousands of receivers. What stands behind it is not read. */
export const longestHead = 256 * 1024
function headers(block: string): Headers {
  const lines = block.slice(0, longestHead).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  const map = new Map<string, string>()
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon > 0 && !map.has(line.slice(0, colon).toLowerCase())) map.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim())
  }
  return { get: (name) => map.get(name) ?? '' }
}

const decodeText = (bytes: Uint8Array, charset: string): string => {
  try {
    return new TextDecoder(charset.toLowerCase().replace(/^"|"$/g, '') || 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('latin1').decode(bytes)
  }
}
const latin = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff)
const quoted = (text: string): Uint8Array => latin(text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))))

/** "=?UTF-8?Q?R=C3=BCck?=" */
const encodedWords = (text: string): string =>
  text.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset: string, kind: string, body: string) => decodeText(kind.toUpperCase() === 'B' ? new Uint8Array(Buffer.from(body, 'base64')) : quoted(body.replace(/_/g, ' ')), charset))

/** Parameter of a header, also in the forms name*=UTF-8''… and name*0=…; name*1=… */
function parameter(header: string, name: string): string {
  const simple = new RegExp(`[;\\s]${name}=(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))`, 'i').exec(` ${header}`)
  if (simple) return encodedWords((simple[1] ?? simple[2] ?? '').replace(/\\(.)/g, '$1'))
  const pieces = [...header.matchAll(new RegExp(`${name}\\*(?:(\\d+)\\*?)?=(?:"([^"]*)"|([^;\\s]+))`, 'gi'))].sort((a, b) => Number(a[1] ?? 0) - Number(b[1] ?? 0)).map((m) => m[2] ?? m[3] ?? '')
  const joined = pieces.join('')
  const marked = /^([\w-]*)'[^']*'(.*)$/.exec(joined)
  return marked ? decodeText(latin(marked[2]!.replace(/%([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))), marked[1]!) : joined
}

/** Reads a mail with its attachments, also those inside forwarded mails. */
export function parseMail(bytes: Uint8Array): ParsedMail {
  const attachments: MailPart[] = []
  let text = ''
  const visit = (raw: string, depth: number): Headers => {
    const split = /\r?\n\r?\n/.exec(raw)
    const head = headers(split ? raw.slice(0, split.index) : raw)
    const body = split ? raw.slice(split.index + split[0].length) : ''
    const type = head.get('content-type') || 'text/plain'
    const mime = type.split(';')[0]!.trim().toLowerCase()
    if (depth > 12) return head
    if (mime.startsWith('multipart/')) {
      const boundary = parameter(type, 'boundary')
      if (boundary) for (const part of `\n${body}`.split(new RegExp(`\\r?\\n--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?=\\r?\\n|$)`)).slice(1)) if (part.trim()) visit(part.replace(/^\r?\n/, ''), depth + 1)
      return head
    }
    const encoding = head.get('content-transfer-encoding').toLowerCase()
    const content = encoding === 'base64' ? new Uint8Array(Buffer.from(body, 'base64')) : encoding === 'quoted-printable' ? quoted(body) : latin(body)
    const disposition = head.get('content-disposition')
    const name = parameter(disposition, 'filename') || parameter(type, 'name')
    if (mime === 'message/rfc822') visit(new TextDecoder('latin1').decode(content), depth + 1)
    else if (name || /^attachment/i.test(disposition)) attachments.push({ name: name || `Anhang ${attachments.length + 1}`, mime, bytes: content })
    else if (mime === 'text/plain' && !text) text = decodeText(content, parameter(type, 'charset'))
    return head
  }
  const head = visit(new TextDecoder('latin1').decode(bytes), 0)
  const date = new Date(head.get('date'))
  const from = encodedWords(head.get('from'))
  return { from, subject: encodedWords(head.get('subject')), date: Number.isNaN(date.getTime()) ? '' : date.toISOString(), text: text.trim(), attachments }
}

export interface MailHead {
  from: string
  subject: string
  /** Day in Germany, empty when the mail says none. */
  day: string
  senders: string[]
  receivers: string[]
  id: string
  /** The sender marked it as personal or private (Sensitivity, RFC 4021). */
  personal: boolean
}
/** Addresses in a header, names in quotes left out. An open quote ends the search, so that no character is looked at twice. */
export const addressesIn = (header: string): string[] =>
  [...new Set(header.replace(/"(?:[^"\\]|\\[\s\S])*(?:"|\\?$)/g, '').split(/[\s<>,;:()]+/).filter((part) => /^[^@]+@./.test(part)).map((address) => address.toLowerCase()))]
/** Who wrote to whom; the text is not looked at. */
export function mailHead(bytes: Uint8Array): MailHead {
  const text = new TextDecoder('latin1').decode(bytes.subarray(0, longestHead))
  const head = headers(text.slice(0, /\r?\n\r?\n/.exec(text)?.index ?? text.length))
  const date = new Date(head.get('date'))
  return {
    from: encodedWords(head.get('from')), subject: encodedWords(head.get('subject')), day: Number.isNaN(date.getTime()) ? '' : localDay(date.toISOString()), id: head.get('message-id').replace(/[<>\s]/g, '').slice(0, 998),
    senders: addressesIn(head.get('from')), receivers: addressesIn(`${head.get('to')},${head.get('cc')},${head.get('bcc')}`), personal: /^(personal|private)$/i.test(head.get('sensitivity').trim()),
  }
}
