import { closingKey, type TillExport, Unsorted } from '../../../core/cash/export.ts'
import { cashLimit, receiptOver } from '../../../core/cash/limit.ts'
import { signedDay } from '../../../core/cash/tse/der.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { keepUntil, saveDocument } from '../files/service.ts'
import { archiveExport, missingClosings } from './archive.ts'
import type { Book } from './books.ts'
import { archiveDevice, knowsDevice, readDevice, refreshComparisons } from './devices.ts'
import { requireOpenDay } from './entries.ts'
import { type Assigned, importClosings, previewImport } from './reports.ts'
import { type ImportFile, originalOf, readable, type Upload } from './upload.ts'

const formats: Record<TillExport['format'], string> = { dsfinvk: 'DSFinV-K', dfka: 'DFKA-Taxonomie' }
const closingsOf = (upload: Upload) => upload.exports.flatMap((e) => e.closings).sort((a, b) => a.date.localeCompare(b.date))

/** Receipts paid with more than 10,000 euros in cash. Read only when a closing has takings that high. */
function overLimit(upload: Upload) {
  return upload.exports.flatMap((e) => {
    const high = new Map(e.closings.filter((c) => c.date >= cashLimit.from && sum(c.cases.filter((k) => k.gross > 0).map((k) => k.gross)) > cashLimit.amount).map((c) => [closingKey(c), c]))
    const find = (hold: boolean) => [...e.receipts(hold)].flatMap(({ closing, receipts }) => {
      const c = high.get(closing)
      return c ? receipts.flatMap((r) => { const cash = receiptOver(c.date, r); return cash ? [{ date: c.date, closing: c.number, receipt: r.number, cash }] : [] }) : []
    })
    if (!high.size) return []
    try {
      return readable(() => find(false))
    } catch (error) {
      if (!(error instanceof Unsorted)) throw error
      return readable(() => find(true))
    }
  })
}

/** What the import would do, before anything is written. */
export function previewUpload(db: Db, client: Client, book: Book | null, upload: Upload) {
  const closings = closingsOf(upload)
  const shown = previewImport(db, client, book, closings)
  let refused: string | null = null
  try {
    if (book) for (const [i, c] of closings.entries()) if (!shown.closings[i]!.known) requireOpenDay(db, book, c.date)
  } catch (error) {
    if (!(error instanceof AppError)) throw error
    refused = error.message
  }
  const devices = upload.devices.map((d) => {
    const { name, archive } = readDevice(d)
    const { serial, log } = archive
    return { name, serial, messages: log.messages, from: signedDay(log.from), to: signedDay(log.to), known: knowsDevice(db, client.id, archive) }
  })
  return {
    ...shown, formats: [...new Set(upload.exports.map((e) => formats[e.format]))], devices,
    /** Closings the archive does not have yet. */
    fresh: missingClosings(db, client.id, upload.exports),
    /** Why these days cannot go into the cash book any more. */
    refused,
    overLimit: overLimit(upload).slice(0, 20),
  }
}

/** Keeps the original, books the closings (with a book) and files receipts and security devices. All or nothing. */
export function runImport(db: Db, client: Client, book: Book | null, upload: Upload, files: ImportFile[], mapping: Record<string, Assigned>, userId: number | null): { imported: number; skipped: number; receipts: number; devices: number } {
  const original = originalOf(files)
  const name = files.length === 1 ? files[0]!.name : `${files.length} Dateien`
  const closings = closingsOf(upload)
  const devices = upload.devices.map(readDevice)
  const last = closings.at(-1)?.date ?? devices.map((d) => signedDay(d.archive.log.to)!).sort().at(-1)!
  const attempt = (hold: boolean) => db.tx(() => {
    const what = [...new Set(upload.exports.map((e) => formats[e.format])), ...(devices.length ? ['TSE-Export'] : [])]
    const documentId = saveDocument(db, { clientId: client.id, name: original.name, mime: original.mime, bytes: original.bytes, kind: 'cash', status: 'booked', title: `Kassendaten (${what.join(', ')}) bis ${last}`, date: last, source: 'cash', userId })
    // Records of a till are books, not vouchers: ten years.
    db.update('documents', documentId, { keepUntil: keepUntil('report', last) })
    const booked = book && closings.length ? importClosings(db, client, book, upload.exports, mapping, documentId, userId) : { imported: 0, skipped: 0 }
    const filed = upload.exports.map((e) => readable(() => archiveExport(db, client, e, name, { documentId, userId }, hold)))
    const added = devices.filter((d) => archiveDevice(db, client, d, { documentId, userId })).length
    if (!booked.imported && !added && filed.every((f) => !f.closings && !f.receipts)) throw new AppError('Alles in dieser Datei ist schon im Kassenarchiv.')
    refreshComparisons(db, client.id)
    return { ...booked, receipts: filed.reduce((n, f) => n + f.receipts, 0), devices: added }
  })
  try {
    return attempt(false)
  } catch (error) {
    if (!(error instanceof Unsorted)) throw error
    return attempt(true)
  }
}
