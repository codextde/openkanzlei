import { z } from 'zod'
import { isIban } from '../../../core/checks.ts'
import { check } from '../../../core/einvoice/checks.ts'
import { buildCii } from '../../../core/einvoice/cii.ts'
import { embedZugferd } from '../../../core/einvoice/pdfa.ts'
import { counterYear, formatNumber, revenueOf } from '../../../core/einvoice/sales.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, fileResponse, firm, type RouteCtx, zCents, zId } from '../../module.ts'
import { type DocumentRow, readDocument, saveDocument } from '../files/service.ts'
import { type Partner, post, savePartner } from '../ledger/service.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'
import { clientFees, feeSettings } from './feeData.ts'
import { eInvoice, invoicePdf } from './feePdf.ts'
import { draftOf, type InvoiceRow, linesOf, loadInvoice, release } from './fees.ts'
import { clientAddress } from './letters.ts'
import { inOffice, rowOf } from './rights.ts'

const reload = (db: Db, id: number) => db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!

/** § 14 Abs. 4 Nr. 4 UStG: unique and consecutive, no number is ever lost to a draft. */
function nextNumber(db: Db, credit: boolean, date: string): string {
  const settings = feeSettings(db)
  const pattern = credit ? settings.creditPattern : settings.pattern
  const key = `practice.counter.${credit ? 'credit' : 'invoice'}.${counterYear(pattern, date)}`
  let counter = getSetting(db, key, 0)
  let number: string
  do number = formatNumber(pattern, ++counter, date)
  while (db.value('SELECT id FROM feeInvoices WHERE number = ?', [number]))
  setSetting(db, key, counter)
  return number
}

/** What would make the invoice wrong or unenforceable. */
export function problems(db: Db, row: InvoiceRow, client: Client): string[] {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const fees = clientFees(client)
  const lines = linesOf(db, row.id)
  const list: string[] = []
  if (lines.length === 0) list.push('Die Rechnung hat keine Position.')
  if (lines.some((l) => l.amount === 0)) list.push('Eine Position hat keinen Betrag. Bitte Gegenstandswert, Stunden oder Preis ergänzen.')
  if (row.kind !== 'credit' && row.gross - row.deducted < 0) list.push('Der Betrag ist negativ.')
  if (!own.taxNumber && !own.vatId) list.push('In den Kanzleidaten fehlt die Steuernummer oder USt-IdNr. (§ 14 Abs. 4 Nr. 2 UStG).')
  if (!own.street || !own.city) list.push('In den Kanzleidaten fehlt die Anschrift (§ 14 Abs. 4 Nr. 1 UStG).')
  if (!client.street || !client.city) list.push('Beim Mandanten fehlt die Anschrift (§ 14 Abs. 4 Nr. 1 UStG).')
  if (row.payment === 'debit' && row.kind !== 'credit' && (!client.iban || !isIban(client.iban) || !fees.mandateRef || !fees.mandateDate)) list.push('Für die Lastschrift fehlen IBAN oder Mandat des Mandanten.')
  if (row.payment === 'debit' && row.kind !== 'credit' && !feeSettings(db).creditorId) list.push('Für die Lastschrift fehlt die Gläubiger-ID der Kanzlei (Honorare, Einstellungen).')
  if (fees.format !== 'pdf' && list.length === 0) list.push(...check(eInvoice(db, { ...row, number: row.number ?? 'X' }, client), fees.format, today()).filter((i) => i.level === 'error').map((i) => i.message))
  return list
}

/** Books the invoice in the firm's own accounts; a customer there carries the client's number. */
export function book(db: Db, row: InvoiceRow, client: Client, userId: number | null): void {
  const { ownClientId } = feeSettings(db)
  if (!ownClientId || row.bookedEntryId) return
  const own = getClient(db, ownClientId)
  const amount = row.gross - row.deducted
  if (amount === 0) return
  const known = db.one<Partner>("SELECT * FROM partners WHERE clientId = ? AND kind = 'customer' AND customerNumber = ?", [ownClientId, String(client.number)])
  const partnerId = known?.id ?? savePartner(db, own, { kind: 'customer', name: client.name, street: client.street, zip: client.zip, city: client.city, country: client.country, email: client.email, vatId: client.vatId, iban: client.iban, bic: client.bic, customerNumber: String(client.number) })
  const account = known?.account ?? db.value<string>('SELECT account FROM partners WHERE id = ?', [partnerId])!
  const [entryId] = post(db, ownClientId, [{ date: row.date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra: revenueOf(row.taxCase, row.vatRate, own.chart).account, doc1: row.number, text: `${row.title} ${client.name}`.slice(0, 60), dueDate: row.due, serviceDate: row.serviceTo, origin: `practice:${row.id}` }], { userId, origin: 'invoices' })
  db.update('feeInvoices', row.id, { bookedEntryId: entryId })
}

/** From here on the invoice is fixed: number, recipient, totals. */
export function issue(db: Db, row: InvoiceRow, userId: number | null): InvoiceRow {
  return db.tx(() => {
    const client = getClient(db, row.clientId)
    const wrong = problems(db, row, client)
    if (wrong.length) throw new AppError(`${client.name}: ${wrong[0]}`)
    db.update('feeInvoices', row.id, { number: nextNumber(db, row.kind === 'credit', row.date), status: 'issued', recipient: JSON.stringify(clientAddress(client)), signedBy: userId, issuedAt: new Date().toISOString() })
    const issued = reload(db, row.id)
    for (const l of linesOf(db, row.id)) if (l.engagementId && !l.period && issued.kind === 'invoice') db.run("UPDATE engagements SET status = 'done' WHERE id = ? AND billing IN ('stbvv','flat')", [l.engagementId])
    book(db, issued, client, userId)
    writeAudit(db, userId, row.clientId, 'issue', 'feeInvoice', row.id, { number: issued.number, gross: issued.gross })
    return issued
  })
}

/** The PDF of an issued invoice is made once and then only read. */
export async function documentOf(db: Db, id: number, userId: number | null, userName: string): Promise<{ row: InvoiceRow; doc: DocumentRow; bytes: Uint8Array }> {
  let row = reload(db, id)
  const client = getClient(db, row.clientId)
  if (!row.documentId) {
    const { format } = clientFees(client)
    const xml = format === 'pdf' ? null : buildCii(eInvoice(db, row, client), format)
    const plain = await invoicePdf(db, row, client, userName)
    const bytes = format === 'zugferd' && xml ? embedZugferd(plain, xml) : plain
    db.tx(() => {
      if (reload(db, id).documentId) return
      // Where we keep the books, our own bill waits there to be booked like any other.
      const keepsBooks = db.value("SELECT id FROM engagements WHERE clientId = ? AND kind = 'bookkeeping' AND status <> 'done' LIMIT 1", [row.clientId]) !== null
      const file = { clientId: row.clientId, kind: 'invoice_in' as const, status: keepsBooks ? ('new' as const) : ('filed' as const), number: row.number, date: row.date, amount: row.gross, partnerName: getSetting<FirmProfile>(db, 'firm', { name: '' }).name, source: 'practice', userId }
      const documentId = saveDocument(db, { ...file, name: `${row.number!.replace(/[/\\:]/g, '-')}.pdf`, mime: 'application/pdf', bytes, title: `Honorar ${row.number}` })
      const eDocumentId = format === 'xrechnung' && xml ? saveDocument(db, { ...file, name: `${row.number!.replace(/[/\\:]/g, '-')}.xml`, mime: 'application/xml', bytes: new TextEncoder().encode(xml), title: `XRechnung ${row.number}` }) : null
      db.update('feeInvoices', id, { documentId, eDocumentId, eFormat: format === 'pdf' ? null : format })
    })
    row = reload(db, id)
  }
  const doc = db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [row.documentId])!
  return { row, doc, bytes: readDocument(db, doc) }
}

async function mailInvoice(db: Db, id: number, to: string, userId: number | null, userName: string): Promise<void> {
  const { row, doc, bytes } = await documentOf(db, id, userId, userName)
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const extra = row.eDocumentId ? db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [row.eDocumentId]) : null
  const files = [...(extra ? [{ name: extra.name, mime: extra.mime, bytes: readDocument(db, extra) }] : []), { name: doc.name, mime: doc.mime, bytes }]
  await sendMail(db, { to, subject: `${row.title} ${row.number} von ${own.name}`, text: `Guten Tag,\n\nanbei erhalten Sie unsere ${row.title} ${row.number} vom ${formatDate(row.date)} über ${formatEuro(row.gross - row.deducted)}.\n\nMit freundlichen Grüßen\n${own.name}`, fromName: own.name, replyTo: own.email, attachments: files })
  db.tx(() => {
    db.update('feeInvoices', id, { sentAt: new Date().toISOString(), sentTo: to })
    writeAudit(db, userId, row.clientId, 'mail', 'feeInvoice', id, { to })
  })
}

/** A correction with negative amounts for the whole or a part of an invoice. */
function correct(db: Db, row: InvoiceRow, net: number | null, text: string, userId: number): number {
  const left = row.net + (db.value<number>("SELECT COALESCE(SUM(net), 0) FROM feeInvoices WHERE cancels = ? AND status = 'issued'", [row.id]) ?? 0)
  if (row.status !== 'issued' || row.kind === 'credit') throw new AppError('Korrigieren lässt sich nur eine ausgestellte Rechnung.')
  if (row.cancelledBy || left <= 0) throw new AppError('Diese Rechnung ist schon vollständig korrigiert.')
  if (net !== null && net > left) throw new AppError(`Mehr als ${formatEuro(left)} netto lässt sich nicht mehr gutschreiben.`, 'net')
  if (row.kind === 'advance' && db.value('SELECT invoiceId FROM feeDeductions WHERE advanceId = ? LIMIT 1', [row.id])) throw new AppError('Dieser Vorschuss ist schon in einer Rechnung verrechnet.')
  const whole = net === null || net === left
  const id = db.insert('feeInvoices', { kind: 'credit', clientId: row.clientId, date: today(), serviceFrom: row.serviceFrom, serviceTo: row.serviceTo, due: today(), title: 'Rechnungskorrektur', taxCase: row.taxCase, vatRate: row.vatRate, intro: `wir korrigieren unsere Rechnung ${row.number} vom ${formatDate(row.date)}: ${text}`, closing: '', postage: 0, cancels: row.id, createdAt: new Date().toISOString(), createdBy: userId })
  const first = whole && left === row.net
  if (first) for (const l of linesOf(db, row.id)) db.insert('feeLines', { invoiceId: id, position: l.position, engagementId: l.engagementId, kind: l.kind, service: l.service, law: l.law, table: l.table, text: l.text, value: l.value, rate: l.rate, hectares: l.hectares, quantity: l.quantity, minutes: l.minutes, fullFee: l.fullFee, amount: -l.amount, detail: l.detail })
  else db.insert('feeLines', { invoiceId: id, position: 0, engagementId: linesOf(db, row.id)[0]?.engagementId, kind: 'flat', text, quantity: 1, amount: -(net ?? left) })
  const amount = net ?? left
  const vat = whole ? row.vat + (db.value<number>("SELECT COALESCE(SUM(vat), 0) FROM feeInvoices WHERE cancels = ? AND status = 'issued'", [row.id]) ?? 0) : Math.round((amount * row.vatRate) / 100)
  db.update('feeInvoices', id, { net: -amount, vat: -vat, gross: -amount - vat, deducted: first ? -row.deducted : 0 })
  issue(db, reload(db, id), userId)
  if (whole) {
    db.update('feeInvoices', row.id, { cancelledBy: id })
    release(db, row.id)
    db.run('DELETE FROM feeDeductions WHERE invoiceId = ?', [row.id])
  }
  return id
}

export const feeIssueApi = {
  invoiceProblems: firm('kanzlei:read', { id: zId }, (c, i) => {
    const row = rowOf<InvoiceRow>(c, 'feeInvoices', i.id, 'Diese Rechnung', 'read')
    return row.status === 'draft' ? problems(c.db, row, getClient(c.db, row.clientId)) : []
  }),
  issueInvoices: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), mail: z.boolean().default(false) }, async (c, i) => {
    const issued = c.db.tx(() => i.ids.map((id) => issue(c.db, draftOf(c, id), c.user.id)))
    let mailed = 0
    const failed: string[] = []
    for (const row of issued) {
      await documentOf(c.db, row.id, c.user.id, c.user.name)
      if (!i.mail) continue
      const client = getClient(c.db, row.clientId)
      const to = clientFees(client).email || client.email
      if (!to) failed.push(`${client.name}: keine E-Mail-Adresse`)
      else
        try {
          await mailInvoice(c.db, row.id, to, c.user.id, c.user.name)
          mailed++
        } catch (error) {
          failed.push(`${client.name}: ${error instanceof Error ? error.message : 'nicht verschickt'}`)
        }
    }
    return { issued: issued.length, mailed, failed, mailReady: mailReady(c.db) }
  }),
  mailInvoice: firm('kanzlei:write', { id: zId, to: z.email('Die E-Mail-Adresse stimmt nicht.') }, async (c, i) => {
    if (loadInvoice(c, i.id).status !== 'issued') throw new AppError('Bitte die Rechnung zuerst ausstellen.')
    await mailInvoice(c.db, i.id, i.to, c.user.id, c.user.name)
    return true
  }),
  /** Printed or handed over: the client has the bill, so the fee may be claimed (§ 9 Abs. 1 StBVV). */
  markSent: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    for (const id of i.ids) if (loadInvoice(c, id).status === 'issued') c.db.run("UPDATE feeInvoices SET sentAt = ?, sentTo = 'Post' WHERE id = ? AND sentAt IS NULL", [new Date().toISOString(), id])
    return true
  }),
  correctInvoice: firm('kanzlei:write', { id: zId, net: zCents.positive().nullable(), text: z.string().trim().min(5, 'Bitte den Grund nennen').max(300) }, async (c, i) => {
    const id = c.db.tx(() => correct(c.db, loadInvoice(c, i.id), i.net, i.text, c.user.id))
    await documentOf(c.db, id, c.user.id, c.user.name)
    return { id }
  }),
}

/** ?xml=1 gives the structured file. Drafts are rendered on the fly. */
async function file(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const row = rowOf<InvoiceRow>(c, 'feeInvoices', Number(c.params.id), 'Diese Rechnung', 'read')
  const client = getClient(c.db, row.clientId)
  if (c.url.searchParams.get('xml') === '1') {
    const format = row.eFormat ?? 'xrechnung'
    if (row.status === 'draft') throw new AppError('Die E-Rechnung entsteht beim Ausstellen.')
    return fileResponse(buildCii(eInvoice(c.db, row, client), format), `${row.number}.xml`, 'application/xml')
  }
  if (row.status === 'draft') return fileResponse(await invoicePdf(c.db, row, client, c.user.name), `Entwurf ${client.name}.pdf`, 'application/pdf', true)
  const { doc, bytes } = await documentOf(c.db, row.id, c.user.id, c.user.name)
  return fileResponse(bytes, doc.name, doc.mime, c.url.searchParams.get('download') !== '1')
}
export const feeRoutes = { 'GET /practice/invoices/:id/file': file }
