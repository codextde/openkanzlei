import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro, round, sum } from '../../../core/money.ts'
import { check, type Issue } from '../../../core/einvoice/checks.ts'
import { foreignRate, isBill, itemsOf, type SalesKind, salesKinds, type SalesLine, salesParts, salesTotals, taxCaseInfo, type TaxCase, taxCases } from '../../../core/einvoice/sales.ts'
import type { Invoice, Party } from '../../../core/einvoice/types.ts'
import { isUnit } from '../../../core/einvoice/units.ts'
import { importLimit, inSpan, ossCountry, ossRateProblem, smallNoImport } from '../../../core/vat/oss.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import type { Partner } from '../ledger/service.ts'
import { checkMarginLines, marginIssues, marginNote } from '../margin/docs.ts'
import { creditLimits } from '../opos/service.ts'
import { isSmall, thresholdWaiver } from '../vat/service.ts'
import { type Language, type OutputFormat, settingsOf } from './settings.ts'

export type SalesStatus = 'draft' | 'final' | 'accepted' | 'rejected' | 'done' | 'cancelled'
export type Means = 'transfer' | 'debit' | 'cash' | 'card' | 'online' | 'none'

/** A received down payment as the final invoice takes it off (§ 14 Abs. 5 Satz 2 UStG). */
export interface Advance {
  docId: number
  number: string
  date: string
  gross: number
  taxes: { rate: number; basis: number; amount: number }[]
}
export interface SalesDocRow {
  id: number
  clientId: number
  kind: SalesKind
  status: SalesStatus
  number: string | null
  date: string
  partnerId: number | null
  buyer: string
  language: Language
  currency: string
  /** Units of the currency for one euro. */
  fxRate: number | null
  taxCase: TaxCase
  grossPrices: number
  deliveryDate: string | null
  periodStart: string | null
  periodEnd: string | null
  dueDate: string | null
  validUntil: string | null
  skontoDays: number | null
  skontoPercent: number | null
  discountPercent: number | null
  intro: string | null
  closing: string | null
  exemptionReason: string | null
  buyerReference: string | null
  orderNumber: string | null
  contractNumber: string | null
  /** "Teilrechnung" instead of "Rechnung", or the name of the project. */
  title: string | null
  format: OutputFormat
  paymentMeans: Means
  advances: string
  net: number
  tax: number
  gross: number
  prepaid: number
  netEuro: number
  sourceId: number | null
  orderId: number | null
  subscriptionId: number | null
  /** Prints the hours and expenses behind this invoice as further pages. */
  timeSheet: number
  entryIds: string
  documentId: number | null
  xmlDocumentId: number | null
  finalizedAt: string | null
  sentAt: string | null
  sentTo: string | null
  createdAt: string
  updatedAt: string
}
export interface SalesDoc extends Omit<SalesDocRow, 'buyer' | 'advances' | 'entryIds' | 'grossPrices'> {
  grossPrices: boolean
  buyer: Party
  advances: Advance[]
  entryIds: number[]
  lines: (SalesLine & { id: number; net: number })[]
}

const text = (max: number) => z.string().max(max).nullable().default(null)
const date = zDate.nullable().default(null)
const percent = z.number().min(0).max(100).nullable().default(null)
export const zLine = z.object({
  type: z.enum(['item', 'text']).default('item'), articleId: zId.nullable().default(null), articleNumber: text(40), name: z.string().max(300), details: text(4000), quantity: z.number().min(-1e9).max(1e9), unit: z.string().refine(isUnit, 'Einheit'),
  unitPrice: z.number().min(-1e12).max(1e12), discountPercent: percent, rate: z.number().min(0).max(30), costCenter: text(36), rootLineId: zId.nullable().default(null),
  marginItemId: zId.nullable().optional(), marginTripId: zId.nullable().optional(),
})
export const zDoc = z.object({
  date: zDate, partnerId: zId.nullable(), language: z.enum(['de', 'en']).default('de'), currency: z.string().regex(/^[A-Z]{3}$/).default('EUR'), fxRate: z.number().positive().nullable().default(null),
  taxCase: z.enum(Object.keys(taxCases) as [TaxCase]).default('domestic'), grossPrices: z.boolean().default(false), deliveryDate: date, periodStart: date, periodEnd: date, dueDate: date, validUntil: date,
  skontoDays: z.number().int().min(0).max(365).nullable().default(null), skontoPercent: percent, discountPercent: percent, intro: text(3000), closing: text(3000), exemptionReason: text(300), buyerReference: text(100), orderNumber: text(60),
  contractNumber: text(60), title: text(80), format: z.enum(['zugferd', 'xrechnung', 'pdf']).default('zugferd'), paymentMeans: z.enum(['transfer', 'debit', 'cash', 'card', 'online', 'none']).default('transfer'),
  lines: z.array(zLine).max(500),
})
export type DocInput = z.infer<typeof zDoc>

export function partyOf(p: Partner): Party {
  return { name: p.name, contact: p.contact, street: p.street, zip: p.zip, city: p.city, country: p.country, vatId: p.vatId, taxNumber: p.taxNumber, phone: p.phone, email: p.email }
}
export function getPartner(db: Db, clientId: number, id: number): Partner {
  const row = db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Adresse gibt es nicht.', 'partnerId')
  return row
}

export function getDoc(db: Db, clientId: number, id: number): SalesDoc {
  const row = db.one<SalesDocRow>('SELECT * FROM salesDocs WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
  const partner = row.status === 'draft' && row.partnerId ? getPartner(db, clientId, row.partnerId) : null
  const kept = readRow('Rechnung oder Angebot', row, () => ({ buyer: json<Partial<Party>>(row.buyer, {}), advances: json<Advance[]>(row.advances, []), entryIds: json<number[]>(row.entryIds, []) }))
  return {
    ...row, grossPrices: Boolean(row.grossPrices), buyer: partner ? partyOf(partner) : { name: '', ...kept.buyer }, advances: kept.advances, entryIds: kept.entryIds,
    lines: db.all('SELECT id, type, articleId, articleNumber, name, details, quantity, unit, unitPrice, discountPercent, rate, costCenter, rootLineId, marginItemId, marginTripId, net FROM salesLines WHERE docId = ? ORDER BY position', [id]),
  }
}

export const toEuro = (cents: number, fxRate: number | null): number => (fxRate ? round(cents / fxRate) : cents)
export const totalsOf = (doc: Pick<SalesDoc, 'lines' | 'taxCase' | 'grossPrices' | 'discountPercent' | 'advances' | 'exemptionReason'>) => salesTotals({ ...doc, prepaid: sum(doc.advances.map((a) => a.gross)) })

export interface DraftLinks {
  kind: SalesKind
  sourceId?: number | null
  orderId?: number | null
  subscriptionId?: number | null
  advances?: Advance[]
}
/** Writes a draft with its lines and sums. Finished documents are refused. */
export function saveDraft(db: Db, client: Client, input: DocInput, target: { id: number } | DraftLinks, userId: number | null): number {
  if (input.partnerId) getPartner(db, client.id, input.partnerId)
  for (const id of new Set(input.lines.flatMap((l) => l.articleId ?? []))) if (!db.value('SELECT id FROM articles WHERE id = ? AND clientId = ?', [id, client.id])) throw new AppError('Diesen Artikel gibt es nicht.', 'lines')
  checkMarginLines(db, client.id, input.lines)
  const existing = 'id' in target ? getDoc(db, client.id, target.id) : null
  if (existing && existing.status !== 'draft') throw new AppError('Dieses Dokument ist fertiggestellt und lässt sich nicht mehr ändern.')
  const advances = existing?.advances ?? (target as DraftLinks).advances ?? []
  const totals = totalsOf({ ...input, advances, lines: input.lines as SalesDoc['lines'] })
  const { lines, ...head } = input
  if (head.currency === 'EUR') head.fxRate = null
  // The time is the version finalize() compares, so it moves on even when two saves fall into one millisecond.
  const now = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)).toISOString()
  const row = { ...head, net: totals.net, tax: totals.tax, gross: totals.gross, prepaid: totals.prepaid, netEuro: toEuro(totals.net, head.fxRate), updatedAt: now }
  let id: number
  if (existing) {
    id = existing.id
    db.update('salesDocs', id, row)
    db.run('DELETE FROM salesLines WHERE docId = ?', [id])
  } else {
    const { kind, sourceId, orderId, subscriptionId } = target as DraftLinks
    id = db.insert('salesDocs', { ...row, clientId: client.id, kind, sourceId, orderId, subscriptionId, advances: JSON.stringify(advances), createdAt: now, createdBy: userId })
  }
  let item = 0
  lines.forEach((l, position) => db.insert('salesLines', { ...l, docId: id, clientId: client.id, position, net: l.type === 'item' ? totals.lines[item++]!.net : 0 }))
  return id
}

export function sellerOf(client: Client): Party {
  return {
    name: client.name, contact: client.contact, street: client.street, zip: client.zip, city: client.city, country: client.country, vatId: client.vatId, taxNumber: client.taxNumber,
    registerId: client.registerNumber, phone: client.phone, email: client.email,
  }
}

export const titleOf = (doc: Pick<SalesDoc, 'kind' | 'title' | 'language'>): string => (doc.title?.trim() || (doc.language === 'en' ? salesKinds[doc.kind].en : salesKinds[doc.kind].title))

/** What the document says about tax and about payments already received. */
export function statements(db: Db, doc: SalesDoc): string[] {
  const margin = marginNote(db, doc, doc.language)
  if (margin) return [margin.text]
  const info = taxCaseInfo[doc.taxCase]
  const law = doc.language === 'en' ? info.en : info.text
  return [doc.taxCase === 'exempt' && doc.exemptionReason?.trim() ? doc.exemptionReason.trim() : law].filter((t): t is string => Boolean(t))
}

/** The document in the terms of EN 16931. */
export function toInvoice(db: Db, client: Client, doc: SalesDoc, number: string): Invoice {
  const parts = salesParts({ ...doc, prepaid: sum(doc.advances.map((a) => a.gross)) })
  const source = doc.sourceId ? db.one<Pick<SalesDocRow, 'number' | 'date' | 'kind'>>('SELECT number, date, kind FROM salesDocs WHERE id = ? AND clientId = ?', [doc.sourceId, client.id]) : null
  const debit = doc.paymentMeans === 'debit' && doc.partnerId ? getPartner(db, client.id, doc.partnerId) : null
  const totals = totalsOf(doc)
  const margin = marginNote(db, doc, doc.language)
  const plain = (t: string | null) => (t ? `${t.replace(/\{Bezug\}/g, source?.number ?? '')}` : '')
  return {
    ...parts, ...(margin ? { exemptionReason: margin.text, exemptionCode: margin.code } : {}),
    type: doc.kind === 'advance' ? 'advance' : doc.kind === 'credit' ? 'credit' : doc.kind === 'cancel' ? 'correction' : 'invoice',
    number, issueDate: doc.date, currency: doc.currency, deliveryDate: doc.deliveryDate, periodStart: doc.periodStart, periodEnd: doc.periodEnd, dueDate: doc.kind === 'credit' || doc.kind === 'cancel' ? null : doc.dueDate,
    skonto: doc.skontoDays && doc.skontoPercent ? [{ days: doc.skontoDays, percent: doc.skontoPercent }] : [],
    buyerReference: doc.buyerReference, orderNumber: doc.orderNumber, contractNumber: doc.contractNumber,
    customerNumber: doc.partnerId ? db.value<string>('SELECT COALESCE(customerNumber, account) FROM partners WHERE id = ?', [doc.partnerId]) : null,
    preceding: (doc.kind === 'credit' || doc.kind === 'cancel') && source?.number ? [{ number: source.number, date: source.date }] : doc.advances.map((a) => ({ number: a.number, date: a.date })),
    seller: sellerOf(client),
    buyer: doc.buyer,
    payment: doc.paymentMeans === 'debit' ? { means: 'debit', iban: debit?.iban, bic: debit?.bic, mandate: debit?.mandateRef, creditorId: client.creditorId } : { means: doc.paymentMeans, iban: client.iban, bic: client.bic, holder: client.name },
    note: [plain(doc.intro), ...statements(db, doc), ...doc.advances.map((a) => `Abschlag ${a.number} vom ${formatDate(a.date)}: ${a.taxes.map((t) => `${(t.basis / 100).toFixed(2)} netto, ${(t.amount / 100).toFixed(2)} USt ${t.rate} %`).join('; ')}`), plain(doc.closing)].filter(Boolean).join('\n'),
    taxInEuro: doc.currency === 'EUR' ? null : toEuro(totals.tax, doc.fxRate),
  }
}

/** The hours on the invoice were changed by hand and differ from the time sheet that goes with it. */
function sheetMismatch(db: Db, doc: SalesDoc): string | null {
  if (!doc.timeSheet) return null
  const minutes = db.value<number>('SELECT SUM(minutes) FROM salesTimes WHERE docId = ?', [doc.id]) ?? 0
  const lines = itemsOf(doc).filter((l) => l.unit === 'HUR')
  const billed = sum(lines.map((l) => l.quantity))
  // Every line is rounded to a hundredth of an hour.
  if (Math.abs(billed - minutes / 60) <= 0.005 * lines.length + 0.001) return null
  const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
  return `Der Stundennachweis nennt ${hours(minutes / 60)} Stunden, auf der Rechnung stehen ${hours(billed)}.`
}

/** When the tax on money before the delivery arises, § 13 Abs. 1 Nr. 1 Buchst. g UStG does not say and Art. 65 of the VAT directive sees differently: the invoice over the whole price has no such question. */
export const noOssAdvance = 'Für Verkäufe im One-Stop-Shop schreiben Sie bitte keine Abschlagsrechnung, sondern eine Rechnung über den ganzen Preis mit dem Tag der Lieferung. Zahlungen des Kunden ordnen Sie dieser Rechnung zu.'

const soldOn = (doc: SalesDoc): string => doc.deliveryDate ?? doc.periodEnd ?? doc.date
/** A consumer in another EU country without the tax of that country, though the client is registered for the One-Stop-Shop (§ 3f UStG). */
export function waiverProblem(db: Db, client: Client, doc: SalesDoc): string | null {
  const country = doc.buyer.country ?? 'DE'
  if (!['domestic', 'small'].includes(doc.taxCase) || doc.kind === 'credit' || country === 'DE' || !ossCountry(country) || doc.buyer.vatId || !inSpan(thresholdWaiver(db, client), soldOn(doc))) return null
  const start = 'Privatkunde in einem anderen EU-Staat, und der Mandant ist zum One-Stop-Shop angemeldet: Für Waren und elektronische Leistungen gilt der Steuersatz des Landes (§ 3f UStG).'
  return doc.taxCase === 'small' ? `${start} § 19 UStG befreit nur Umsätze in Deutschland. Ohne Steuer bleibt es, wenn der Mandant auch dort als Kleinunternehmer befreit ist (§ 19a UStG).` : start
}

/** What stops the document from being finished, and what looks odd. */
export function issuesOf(db: Db, client: Client, doc: SalesDoc): Issue[] {
  const issues: Issue[] = []
  const error = (path: string, message: string) => void issues.push({ path, level: 'error', message })
  if (!doc.partnerId) error('partnerId', doc.kind === 'purchase' ? 'Bitte einen Lieferanten wählen.' : 'Bitte einen Kunden wählen.')
  const items = itemsOf(doc)
  const credit = doc.partnerId && ['order', 'delivery', 'invoice', 'advance', 'final'].includes(doc.kind) ? creditLimits(db, client.id).get(getPartner(db, client.id, doc.partnerId).account) : undefined
  const owed = credit && credit.open + toEuro(totalsOf(doc).due, doc.fxRate)
  if (credit && owed! > credit.limit) issues.push({ path: 'creditLimit', level: 'warning', message: `Das Kreditlimit von ${formatEuro(credit.limit)} ist überschritten: ${formatEuro(credit.open)} sind offen, mit diesem Beleg ${formatEuro(owed!)}.` })
  if (!isBill(doc.kind)) {
    if (items.length === 0) error('lines', 'Es fehlt mindestens eine Position.')
    items.forEach((l, i) => !l.name.trim() && error(`lines.${i}.name`, `Position ${i + 1}: Die Bezeichnung fehlt.`))
    return issues
  }
  const settings = settingsOf(client)
  if (doc.currency !== 'EUR' && !doc.fxRate) error('fxRate', `Bitte den Umrechnungskurs für ${doc.currency} eintragen.`)
  if (settings.smallBusiness && doc.taxCase === 'domestic') error('taxCase', 'Als Kleinunternehmer dürfen Sie keine Umsatzsteuer ausweisen (§ 19 UStG).')
  if (!settings.smallBusiness && client.vatMethod === 'none' && doc.taxCase === 'domestic') error('taxCase', 'Für dieses Unternehmen ist keine Umsatzsteuer eingerichtet. Bitte „Kleinunternehmer“ oder „Steuerfrei“ wählen.')
  if (doc.kind === 'advance' && foreignRate(doc.taxCase)) error('taxCase', noOssAdvance)
  const waived = waiverProblem(db, client, doc)
  if (waived) issues.push({ path: 'taxCase', level: 'warning', message: waived })
  // A correction keeps the rate of its invoice.
  if (foreignRate(doc.taxCase) && doc.kind !== 'credit' && doc.partnerId) items.forEach((l, i) => {
    const problem = ossRateProblem(doc.buyer.country ?? 'DE', l.rate, soldOn(doc))
    if (problem) issues.push({ path: `lines.${i}.rate`, level: problem.level, message: `Position ${i + 1}: ${problem.message}` })
  })
  if (doc.taxCase === 'ioss' && doc.kind !== 'credit' && soldOn(doc) >= smallNoImport && isSmall(client)) error('taxCase', 'Kleinunternehmer sind seit 2027 vom Import-One-Stop-Shop ausgeschlossen (§ 18k Abs. 1 Satz 4 UStG). Die Ware wird dann ohne dieses Verfahren eingeführt und versteuert.')
  if (doc.taxCase === 'ioss' && doc.partnerId && !ossCountry(doc.buyer.country ?? '')) error('taxCase', 'Der Import-One-Stop-Shop gilt nur für Kunden in der EU.')
  if (doc.taxCase === 'ioss' && doc.kind !== 'credit' && ['transfer', 'debit'].includes(doc.paymentMeans)) issues.push({ path: 'date', level: 'warning', message: 'Im Import-One-Stop-Shop zählt der Monat, in dem der Kunde die Zahlung zugesagt oder bezahlt hat (§ 13 Abs. 1 Nr. 1 Buchst. h UStG). Geben Sie der Rechnung dieses Datum.' })
  if (doc.taxCase === 'ioss' && Math.abs(toEuro(totalsOf(doc).net, doc.fxRate)) > importLimit) issues.push({ path: 'taxCase', level: 'warning', message: 'Über 150 € ohne Steuer: Als eine Sendung gehört das nicht in den Import-One-Stop-Shop (§ 18k Abs. 1 UStG).' })
  issues.push(...marginIssues(db, client, doc).map((i): Issue => ({ level: 'error', ...i })))
  const found = doc.partnerId ? check(toInvoice(db, client, doc, 'X'), doc.format === 'xrechnung' ? 'xrechnung' : 'zugferd', today()) : []
  for (const a of doc.advances) if (a.gross === 0) error('advances', `Die Abschlagsrechnung ${a.number} ist noch nicht bezahlt. Bitte die Zahlung buchen oder die Abschlagsrechnung stornieren.`)
  const mismatch = sheetMismatch(db, doc)
  if (mismatch) issues.push({ path: 'timeSheet', level: 'warning', message: mismatch })
  const totals = totalsOf(doc)
  if (totals.gross === 0 && items.length > 0) error('lines', 'Der Rechnungsbetrag ist 0.')
  if (totals.due < 0 && doc.kind === 'final') issues.push({ path: 'advances', level: 'warning', message: 'Die Abschläge sind höher als die Rechnung. Der Kunde bekommt Geld zurück.' })
  return [...issues, ...found]
}

