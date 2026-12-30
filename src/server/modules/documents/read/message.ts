import { recordName } from '../../../../core/legal/xjustiz.ts'
import { baseName, type ReceivedRecord, readRecord } from '../../../../core/legal/xjustizRead.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError, type ZipFile } from '../../../../core/zip.ts'
import { ReadError } from './types.ts'

/** A message as the beA exports it: a ZIP with the attachments, the record of the court and a dozen technical files. */
export interface ReceivedMessage {
  /** Null for a message without a readable record. */
  record: ReceivedRecord | null
  files: { name: string; title: string; kind: string; date: string | null; bytes: Uint8Array }[]
  /** The export itself: it holds the proofs of signature and origin. */
  zip: Uint8Array
}
const most = { messages: 100, record: 10 * 1024 * 1024 }
/** Records, proofs and signatures stay in the ZIP. */
const technical = /\.(p7s|p7m|pkcs7|xml|xsl|xslt|html?|zip)$|VerificationReport|BusinessCard|Pr(ü|ue)fprotokoll/i
const nothing = 'Darin steckt keine Nachricht aus dem beA. Bitte die ZIP-Datei wählen, die das beA beim Exportieren anlegt.'

function open(zip: Uint8Array, inside: ZipFile[]): ReceivedMessage {
  const data = inside.find((f) => baseName(f.name).toLowerCase() === recordName)
  if (data && data.size > most.record) throw new ReadError('Der Strukturdatensatz ist zu groß für diese Datei.')
  const record = data ? readRecord(new TextDecoder().decode(data.bytes())) : null
  const about = new Map(record?.documents.flatMap((d) => d.files.map((name, n) => [name, { title: n ? '' : d.title, kind: d.kind, date: d.date }] as const)))
  const files = inside.filter((f) => !technical.test(f.name)).map((f) => {
    const name = baseName(f.name)
    const known = about.get(name)
    return { name, title: known?.title || name.replace(/\.\w+$/, ''), kind: known?.kind ?? '', date: known?.date ?? null, bytes: f.bytes() }
  })
  if (!record && !files.length) throw new ReadError(nothing)
  return { record, files, zip }
}
/** One message, or several in a ZIP around their ZIPs. */
export function readMessages(bytes: Uint8Array): ReceivedMessage[] {
  if (!isZip(bytes)) throw new ReadError(nothing)
  try {
    const budget: ZipBudget = zipBudget(400, 3000)
    const inside = openZip(bytes, { budget })
    if (!inside.length) throw new ReadError(nothing)
    if (!inside.every((f) => /\.zip$/i.test(f.name))) return [open(bytes, inside)]
    if (inside.length > most.messages) throw new ReadError(`Bitte höchstens ${most.messages} Nachrichten auf einmal.`)
    return inside.map((f) => {
      const zip = f.bytes()
      return open(zip, openZip(zip, { budget }))
    })
  } catch (cause) {
    throw cause instanceof ZipError || cause instanceof RangeError ? new ReadError(cause.message) : cause
  }
}

/** What a court would refuse or not be able to read in a PDF (ERVB 2025 Nr. 1). */
export interface PdfCheck {
  /** No PDF, or one that nobody can open */
  broken: boolean
  /** Password or limited rights */
  locked: boolean
  script: boolean
  /** Names of embedded files */
  embedded: string[]
  pages: number
  /** Pages that are only a picture */
  scans: number
}
