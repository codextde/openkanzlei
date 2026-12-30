import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readWithAi } from '../assistant/read.ts'
import { bankAccounts } from '../bank/accounts.ts'
import { readDocument } from '../files/service.ts'
import { autoApproval } from './approvals.ts'
import { sentWith, tieIfClear } from './asked.ts'
import { loadRate, printedOf, valued } from './currency.ts'
import { autoRun } from './flows.ts'
import { readFile } from './read/extract.ts'
import type { Context } from './read/heuristics.ts'
import type { Known } from './read/parties.ts'
import { ReadError, type Reading } from './read/types.ts'
import { dataOf, type Doc, type DocData, unsure } from './store.ts'
import { retentionFor } from './types.ts'

export const contextFor = (db: Db, client: Client): Context => ({
  self: { name: client.name, vatId: client.vatId, taxNumber: client.taxNumber, iban: client.iban, ibans: bankAccounts(db, client.id).flatMap((a) => a.iban ?? []), street: client.street, zip: client.zip },
  partners: db.all<Known>('SELECT id, kind, name, vatId, taxNumber, iban, email FROM partners WHERE clientId = ?', [client.id]),
})

/** Writes what was read into the document, unless a person was faster. */
export function applyReading(db: Db, doc: Doc, reading: Reading, text: string): void {
  const { autoKind } = dataOf(doc)
  // Where a person has chosen the kind there is nothing left to ask.
  const data: DocData = { ...dataOf(doc), reading: autoKind ? reading : { ...reading, unclear: undefined }, error: undefined }
  const kind = autoKind ? reading.kind : doc.kind
  const f = reading.fields
  const date = f.date?.value ?? doc.date
  const printed = f.gross ? (reading.credit ? -f.gross.value : f.gross.value) : printedOf(doc)
  const money = valued(db, { currency: f.currency?.value ?? doc.currency, printed, date })
  db.update('documents', doc.id, {
    kind, text, data: JSON.stringify(data), readState: 'done', readTries: 0, number: f.number?.value ?? doc.number, date, dueDate: f.dueDate?.value ?? null, partnerId: reading.partnerId, partnerName: f.partner?.value ?? doc.partnerName, ...money,
    keepUntil: retentionFor(db, { ...doc, kind, date }), duplicateOf: duplicateOf(db, { ...doc, number: f.number?.value ?? null, ...money, partnerId: reading.partnerId, partnerName: f.partner?.value ?? null }),
  })
}

/** The same file again, or the same number, amount and issuer: the invoice came twice, by mail and on paper. */
export function duplicateOf(db: Db, d: Pick<Doc, 'id' | 'clientId' | 'sha' | 'number' | 'amount' | 'fxAmount' | 'currency' | 'partnerId' | 'partnerName'>): number | null {
  const same = db.value<number>("SELECT id FROM documents WHERE clientId = ? AND id < ? AND sha = ? AND deletedAt IS NULL ORDER BY status = 'booked' DESC, id LIMIT 1", [d.clientId, d.id, d.sha])
  if (same) return same
  const printed = printedOf(d)
  if (!d.number || !printed) return null
  return db.value<number>(
    `SELECT id FROM documents WHERE clientId = $clientId AND id <> $id AND deletedAt IS NULL AND COALESCE(fxAmount, amount) = $printed AND COALESCE(currency, 'EUR') = $currency AND upper(replace(number, ' ', '')) = upper(replace($number, ' ', ''))
     AND (partnerId IS $partnerId OR lower(partnerName) = lower($partnerName)) ORDER BY status = 'booked' DESC, id LIMIT 1`,
    { clientId: d.clientId, id: d.id, printed, currency: d.currency ?? 'EUR', number: d.number, partnerId: d.partnerId, partnerName: d.partnerName },
  )
}

async function readOne(db: Db, doc: Doc): Promise<void> {
  const client = getClient(db, doc.clientId!)
  const context = contextFor(db, client)
  const bytes = readDocument(db, doc)
  let { reading, text } = await readFile(bytes, doc.mime, context)
  if (reading.source !== 'xml' && (unsure(reading).length > 0 || (text.trim().length < 40 && doc.mime !== 'text/plain'))) reading = (await readWithAi(db, client, { id: doc.id, bytes, mime: doc.mime, text, reading, context })) ?? reading
  await loadRate(db, reading.fields.currency?.value, reading.fields.date?.value)
  db.tx(() => {
    const now = db.one<Doc>('SELECT * FROM documents WHERE id = ?', [doc.id])
    // Someone may have replaced or removed the file in the meantime.
    if (!now || now.sha !== doc.sha || now.readState !== 'waiting') return
    applyReading(db, now, reading, text)
    tieIfClear(db, now.id)
    if (!sentWith(db, now)?.entry) autoApproval(db, client, now.id)
    autoRun(db, now.id)
  })
}

/** A file that took the server down with it must not do so at every start. */
const mostTries = 2

const running = new WeakMap<Db, Promise<void>>()
/** Works off everything that waits, one after the other. Calling it again while it runs joins in. */
export function readWaiting(db: Db): Promise<void> {
  const current = running.get(db)
  if (current) return current
  const work = (async () => {
    for (;;) {
      const doc = db.one<Doc>("SELECT * FROM documents WHERE readState = 'waiting' AND deletedAt IS NULL AND clientId IS NOT NULL ORDER BY id LIMIT 1")
      if (!doc) return
      try {
        if (doc.readTries >= mostTries) throw new ReadError('Das Lesen wurde mehrfach abgebrochen. Bitte die Angaben selbst eintragen.')
        db.update('documents', doc.id, { readTries: doc.readTries + 1 })
        await readOne(db, doc)
        // Nothing changed: do not run in circles.
        if (db.value<string>('SELECT readState FROM documents WHERE id = ? AND sha = ?', [doc.id, doc.sha]) === 'waiting') db.update('documents', doc.id, { readState: 'failed', readTries: 0 })
      } catch (error) {
        const reason = error instanceof ReadError ? error.message : /password/i.test(String(error)) ? 'Die PDF-Datei ist mit einem Passwort geschützt.' : 'Die Datei ließ sich nicht lesen.'
        console.error('documents.read', doc.id, error instanceof Error ? error.message : error)
        db.update('documents', doc.id, { readState: 'failed', readTries: 0, data: JSON.stringify({ ...dataOf(doc), error: reason }) })
        writeAudit(db, null, doc.clientId, 'readFailed', 'document', doc.id, { reason })
      }
    }
  })().finally(() => running.delete(db))
  running.set(db, work)
  return work
}
/** Starts reading after the current request is answered. */
export const readSoon = (db: Db): void => void setTimeout(() => void readWaiting(db).catch((error) => console.error('documents.read', error)), 0)
