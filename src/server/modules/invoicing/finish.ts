import { today } from '../../../core/dates.ts'
import { isBill, salesKinds } from '../../../core/einvoice/sales.ts'
import type { Db } from '../../db.ts'
import { writeAudit } from '../../access.ts'
import { type Mail, sendMail } from '../../mail.ts'
import { AppError, type Client } from '../../module.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import { getEntry } from '../ledger/service.ts'
import { cancelDoc, enterDoc } from '../margin/docs.ts'
import { advancesOf, bookInvoice, reverseBookings } from './booking.ts'
import { progressOf } from './convert.ts'
import { getDoc, getPartner, issuesOf, partyOf, type SalesDoc, saveDraft, titleOf, totalsOf, zDoc } from './docs.ts'
import { releaseWork } from './projectBill.ts'
import { type Files, fileName, salesFiles } from './render.ts'
import { fill, nextNumber, settingsOf, takeNumber, textFor } from './settings.ts'
import { moveStock } from './stock.ts'
import { dateText, money } from './labels.ts'

/** Down payments count as they are paid today, not as they were when the draft was made. */
export function refreshAdvances(db: Db, client: Client, doc: SalesDoc): SalesDoc {
  if (doc.kind !== 'final' || doc.status !== 'draft' || !doc.orderId) return doc
  const advances = advancesOf(db, client, doc.orderId, today()).map(({ open: _, ...a }) => a)
  if (JSON.stringify(advances) === JSON.stringify(doc.advances)) return doc
  const totals = totalsOf({ ...doc, advances })
  db.update('salesDocs', doc.id, { advances: JSON.stringify(advances), prepaid: totals.prepaid })
  return { ...doc, advances, prepaid: totals.prepaid }
}

function fileDocuments(db: Db, client: Client, doc: SalesDoc, files: Files, userId: number | null): { documentId: number; xmlDocumentId: number | null } {
  const base = {
    clientId: client.id, kind: isBill(doc.kind) ? ('invoice_out' as const) : ('letter' as const), title: `${titleOf(doc)} ${doc.number}`, number: doc.number, date: doc.date, partnerId: doc.partnerId, partnerName: doc.buyer.name,
    amount: doc.kind === 'credit' ? -doc.gross : doc.gross, currency: doc.currency, source: 'invoicing', data: { salesDocId: doc.id }, userId,
  }
  const xmlDocumentId = files.xml ? saveDocument(db, { ...base, name: `${fileName(doc)}.xml`, mime: 'application/xml', bytes: new TextEncoder().encode(files.xml), status: 'filed' }) : null
  return { documentId: saveDocument(db, { ...base, name: `${fileName(doc)}.pdf`, mime: 'application/pdf', bytes: files.pdf, status: isBill(doc.kind) ? 'booked' : 'filed' }), xmlDocumentId }
}

/** Gives the document its number, files it and books it, all or nothing. Afterwards it cannot be changed. */
export async function finalize(db: Db, client: Client, id: number, userId: number | null): Promise<SalesDoc> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const draft = refreshAdvances(db, client, getDoc(db, client.id, id))
    if (draft.status !== 'draft') throw new AppError('Dieses Dokument ist schon fertiggestellt.')
    const problem = issuesOf(db, client, draft).find((i) => i.level === 'error')
    if (problem) throw new AppError(problem.message, problem.path)
    const { number } = nextNumber(db, client, salesKinds[draft.kind].circle, draft.date)
    const rest = draft.kind === 'invoice' && draft.orderId ? progressOf(db, draft.orderId).some((p) => p.quantity - p.invoiced > 1e-9) : false
    const doc: SalesDoc = { ...draft, number, title: draft.title ?? (rest ? (draft.language === 'en' ? 'Partial invoice' : 'Teilrechnung') : null) }
    const files = await salesFiles(db, client, doc, { number, settings: settingsOf(client) })
    const done = db.tx(() => {
      // Lines, address or payments may have changed while the PDF was made; then it is made again.
      if (JSON.stringify(refreshAdvances(db, client, getDoc(db, client.id, id))) !== JSON.stringify(draft) || nextNumber(db, client, salesKinds[doc.kind].circle, doc.date).number !== number) return false
      const { counter, year } = takeNumber(db, client, salesKinds[doc.kind].circle, doc.date)
      const buyer = partyOf(getPartner(db, client.id, doc.partnerId!))
      const documents = fileDocuments(db, client, doc, files, userId)
      const entryIds = isBill(doc.kind) ? bookInvoice(db, client, doc, number, documents.documentId, userId) : []
      moveStock(db, client, doc, userId)
      db.update('salesDocs', id, { ...documents, status: 'final', number, counter, counterYear: year, title: doc.title, buyer: JSON.stringify(buyer), entryIds: JSON.stringify(entryIds), finalizedAt: new Date().toISOString(), finalizedBy: userId })
      if (isBill(doc.kind)) enterDoc(db, client, doc, userId)
      if (doc.sourceId && doc.kind !== 'credit') db.run("UPDATE salesDocs SET status = 'accepted' WHERE id = ? AND clientId = ? AND kind = 'quote' AND status = 'final'", [doc.sourceId, client.id])
      if (doc.orderId && (doc.kind === 'final' || (doc.kind === 'invoice' && progressOf(db, doc.orderId).every((p) => p.quantity - p.invoiced <= 1e-9) && advancesOf(db, client, doc.orderId, doc.date).length === 0))) db.run("UPDATE salesDocs SET status = 'done' WHERE id = ? AND clientId = ? AND kind = 'order'", [doc.orderId, client.id])
      writeAudit(db, userId, client.id, 'finalize', 'salesDoc', id, { number, gross: doc.gross })
      return true
    })
    if (done) return getDoc(db, client.id, id)
  }
  throw new AppError('Das Dokument wurde gleichzeitig geändert. Bitte noch einmal versuchen.', undefined, 409)
}

/** Stornorechnung: the same lines with the opposite sign, and every booking taken back. */
export async function cancelInvoice(db: Db, client: Client, id: number, options: { date: string; reason?: string | null }, userId: number | null): Promise<SalesDoc> {
  const source = getDoc(db, client.id, id)
  if (!['invoice', 'advance', 'final', 'credit'].includes(source.kind)) throw new AppError('Dieses Dokument lässt sich nicht stornieren.')
  if (source.status !== 'final') throw new AppError(source.status === 'cancelled' ? 'Diese Rechnung ist schon storniert.' : 'Einen Entwurf können Sie einfach löschen.')
  if (options.date < source.date) throw new AppError('Das Storno kann nicht vor der Rechnung liegen.', 'date')
  const final = source.kind === 'advance' && source.orderId ? db.value<string>("SELECT number FROM salesDocs WHERE orderId = ? AND kind = 'final' AND status = 'final'", [source.orderId]) : null
  if (final) throw new AppError(`Die Schlussrechnung ${final} zieht diesen Abschlag ab. Bitte zuerst die Schlussrechnung stornieren.`)
  const sign = source.kind === 'credit' ? 1 : -1
  const buyer = JSON.stringify(source.buyer)
  for (let attempt = 0; attempt < 5; attempt++) {
    const { number } = nextNumber(db, client, 'credit', options.date)
    const lines = source.lines.map((l) => ({ ...l, id: 0, quantity: l.quantity * sign, net: l.net * sign, rootLineId: null }))
    const totals = totalsOf({ ...source, lines, advances: [] })
    const doc: SalesDoc = {
      ...source, id: 0, kind: 'cancel', status: 'final', number, date: options.date, title: null, intro: options.reason ? `${textFor(settingsOf(client), 'cancel', 'intro', source.language)}\n${options.reason}` : null, closing: null, lines,
      advances: [], sourceId: source.id, dueDate: null, skontoDays: null, skontoPercent: null, net: totals.net, tax: totals.tax, gross: totals.gross, prepaid: 0, netEuro: source.netEuro * sign, entryIds: [], sentAt: null, sentTo: null,
    }
    const files = await salesFiles(db, client, doc, { number, settings: settingsOf(client) })
    const newId = db.tx(() => {
      if (nextNumber(db, client, 'credit', options.date).number !== number || getDoc(db, client.id, id).status !== 'final') return null
      const { counter, year } = takeNumber(db, client, 'credit', options.date)
      const draftId = saveDraft(db, client, zDoc.parse(doc), { kind: 'cancel', sourceId: source.id, orderId: source.orderId }, userId)
      const documents = fileDocuments(db, client, { ...doc, id: draftId }, files, userId)
      const entryIds = reverseBookings(db, client, source, { date: options.date, text: `Storno ${source.number}`, userId })
      db.update('salesDocs', draftId, { ...documents, number, counter, counterYear: year, status: 'final', buyer, entryIds: JSON.stringify(entryIds), finalizedAt: new Date().toISOString(), finalizedBy: userId })
      db.update('salesDocs', source.id, { status: 'cancelled' })
      cancelDoc(db, client, source.id, draftId, options.date, userId)
      releaseWork(db, source.id)
      if (source.orderId) db.run("UPDATE salesDocs SET status = 'final' WHERE id = ? AND clientId = ? AND kind = 'order' AND status = 'done'", [source.orderId, client.id])
      moveStock(db, client, getDoc(db, client.id, draftId), userId)
      writeAudit(db, userId, client.id, 'cancel', 'salesDoc', source.id, { number, reason: options.reason })
      return draftId
    })
    if (newId) return getDoc(db, client.id, newId)
  }
  throw new AppError('Die Rechnung wurde gleichzeitig geändert. Bitte noch einmal versuchen.', undefined, 409)
}

/** The filed PDF; documents taken over from other programs get theirs on first use. */
export async function pdfOf(db: Db, client: Client, id: number): Promise<{ bytes: Uint8Array; name: string }> {
  const doc = refreshAdvances(db, client, getDoc(db, client.id, id))
  if (doc.documentId) return { bytes: readDocument(db, getDocument(db, client.id, doc.documentId)), name: `${fileName(doc)}.pdf` }
  const files = await salesFiles(db, client, doc, { number: doc.number ?? '', settings: settingsOf(client) })
  if (doc.status === 'draft' || !doc.number) return { bytes: files.pdf, name: `${fileName(doc)}.pdf` }
  db.tx(() => {
    if (getDoc(db, client.id, id).documentId) return
    const documents = fileDocuments(db, client, doc, files, null)
    db.update('salesDocs', id, documents)
  })
  return { bytes: files.pdf, name: `${fileName(doc)}.pdf` }
}

export function mailFor(client: Client, doc: SalesDoc): { to: string; subject: string; text: string } {
  const s = settingsOf(client)
  const values = { Titel: titleOf(doc), Nummer: doc.number ?? '', Datum: dateText(doc.date, doc.language), Betrag: money(doc.gross - doc.prepaid, doc.language, doc.currency), Faellig: doc.dueDate ? dateText(doc.dueDate, doc.language) : '', Firma: client.name, Kunde: doc.buyer.name }
  return { to: doc.buyer.email ?? '', subject: fill(textFor(s, 'mail', 'subject', doc.language), values), text: fill(textFor(s, 'mail', 'text', doc.language), values) }
}

/** Sends the filed document through the firm's mail server, in the name of the client. */
export async function sendDoc(db: Db, client: Client, id: number, mail: { to: string; subject: string; text: string }, userId: number | null): Promise<void> {
  const doc = getDoc(db, client.id, id)
  if (doc.status === 'draft') throw new AppError('Bitte zuerst fertigstellen.')
  const pdf = await pdfOf(db, client, id)
  const attachments: Mail['attachments'] = [{ name: pdf.name, mime: 'application/pdf', bytes: pdf.bytes }]
  const xml = getDoc(db, client.id, id).xmlDocumentId
  if (xml) attachments.unshift({ name: `${fileName(doc)}.xml`, mime: 'application/xml', bytes: readDocument(db, getDocument(db, client.id, xml)) })
  await sendMail(db, { ...mail, fromName: client.name, replyTo: client.email ?? undefined, attachments })
  db.tx(() => {
    db.update('salesDocs', id, { sentAt: new Date().toISOString(), sentTo: mail.to })
    writeAudit(db, userId, client.id, 'send', 'salesDoc', id, { to: mail.to })
  })
}

export const entriesOf = (db: Db, clientId: number, doc: SalesDoc) =>
  doc.entryIds.flatMap((id) => (db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, clientId]) ? [getEntry(db, clientId, id)] : [])).map((e) => ({ id: e.id, date: e.date, amount: e.reversal ? -e.amount : e.amount, side: e.side, account: e.account, contra: e.contra, text: e.text, journalNo: e.journalNo }))
