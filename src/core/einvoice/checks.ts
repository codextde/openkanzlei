import { isBic, isIban, isVatId } from '../checks.ts'
import { isDate } from '../dates.ts'
import { category, compute, type Totals } from './compute.ts'
import { isSettled } from './cii.ts'
import { cleanIban, cleanVatId, euCountries, isCountry, isCreditorId, isEmail, isLeitwegId, isTaxNumber, looksLikeLeitwegId } from './ids.ts'
import type { Format, Invoice, Party, TaxKind } from './types.ts'
import { isUnit } from './units.ts'

export interface Issue {
  /** Path of the field: "buyer.vatId", "lines.2.unitPrice". */
  path: string
  /** Errors block the invoice, warnings point at a probable mistake. */
  level: 'error' | 'warning'
  message: string
}

const blank = (value: string | null | undefined) => !value || !/[\p{L}\p{N}\p{S}\p{P}]/u.test(value)

/** What § 14 UStG, EN 16931 and, for XRechnung, the German rules ask for. */
export function check(invoice: Invoice, format: Format, today: string): Issue[] {
  const issues: Issue[] = []
  const error = (path: string, message: string) => void issues.push({ path, level: 'error', message })
  const warning = (path: string, message: string) => void issues.push({ path, level: 'warning', message })
  const totals = compute(invoice)
  const xrechnung = format === 'xrechnung'
  const uses = (kind: TaxKind) => totals.taxes.some((t) => category(t.kind) === category(kind))
  /** Up to 250 euros an invoice need not name the customer's address (§ 33 UStDV). */
  const small = (invoice.currency || 'EUR') === 'EUR' && Math.abs(totals.gross) <= 25_000

  head(invoice, totals, { error, warning, today, small, euSupply: uses('K') })
  seller(invoice.seller, { error, warning, xrechnung, abroad: uses('K') || uses('G') })
  buyer(invoice, { error, warning, xrechnung, small, uses })
  lines(invoice, totals, { error, warning })
  payment(invoice, totals, { error, warning, xrechnung })
  if (blank(invoice.buyerReference)) {
    if (xrechnung) error('buyerReference', 'Bitte die Leitweg-ID oder Referenz des Kunden eintragen. Ist er keine Behörde, genügt ein Strich.')
  } else if (looksLikeLeitwegId(invoice.buyerReference!) && !isLeitwegId(invoice.buyerReference!)) warning('buyerReference', 'In der Leitweg-ID steckt wohl ein Tippfehler.')
  return issues
}

type Report = (path: string, message: string) => void
interface Out {
  error: Report
  warning: Report
}

function head(invoice: Invoice, totals: Totals, o: Out & { today: string; small: boolean; euSupply: boolean }): void {
  if (blank(invoice.number)) o.error('number', 'Die Rechnungsnummer fehlt.')
  if (!invoice.issueDate) o.error('issueDate', 'Das Rechnungsdatum fehlt.')
  for (const path of ['issueDate', 'deliveryDate', 'periodStart', 'periodEnd', 'dueDate'] as const) if (invoice[path] && !isDate(invoice[path]!)) o.error(path, 'Dieses Datum gibt es nicht.')
  if (invoice.issueDate > o.today) o.warning('issueDate', 'Das Rechnungsdatum liegt in der Zukunft.')
  if (invoice.dueDate && invoice.dueDate < invoice.issueDate) o.warning('dueDate', 'Die Fälligkeit liegt vor dem Rechnungsdatum.')
  if (invoice.periodStart && invoice.periodEnd && invoice.periodEnd < invoice.periodStart) o.error('periodEnd', 'Das Ende der Leistung liegt vor dem Anfang.')
  if (!invoice.deliveryDate && !invoice.periodStart && !invoice.periodEnd) {
    if (o.euSupply) o.error('deliveryDate', 'Bitte das Lieferdatum eintragen. Bei Lieferungen in andere EU-Länder ist es Pflicht.')
    else if (invoice.type === 'invoice') (o.small ? o.warning : o.error)('deliveryDate', 'Bitte eintragen, wann geliefert oder gearbeitet wurde (§ 14 Abs. 4 UStG).')
  }
  if (invoice.type === 'correction' && !invoice.preceding?.some((r) => !blank(r.number))) o.warning('preceding', 'Bitte die Nummer der Rechnung eintragen, die berichtigt wird.')
  if (invoice.type === 'invoice' && totals.gross < 0) o.warning('type', 'Der Betrag ist negativ. Soll das eine Gutschrift sein?')
}

function vatNumber(o: Out, side: 'seller' | 'buyer', party: Party): void {
  if (blank(party.vatId)) return
  const id = cleanVatId(party.vatId!)
  if (!/^(EL|XI)/.test(id) && !isCountry(id.slice(0, 2))) o.error(`${side}.vatId`, 'Die USt-IdNr. muss mit dem Land beginnen, zum Beispiel mit DE.')
  else if ([...euCountries, 'DE', 'EL'].includes(id.slice(0, 2)) && !isVatId(id)) o.warning(`${side}.vatId`, 'In der USt-IdNr. steckt wohl ein Tippfehler.')
}

function seller(p: Party, o: Out & { xrechnung: boolean; abroad: boolean }): void {
  if (blank(p.name)) o.error('seller.name', 'Der Name Ihres Unternehmens fehlt in den Stammdaten.')
  if (blank(p.street) && blank(p.extra)) o.error('seller.street', 'Ihre Straße fehlt in den Stammdaten.')
  if (blank(p.zip) || blank(p.city)) o.error('seller.city', 'Postleitzahl oder Ort Ihres Unternehmens fehlt in den Stammdaten.')
  if (blank(p.vatId) && o.abroad) o.error('seller.vatId', 'Ihre USt-IdNr. fehlt in den Stammdaten. Bei Lieferungen ins Ausland ist sie Pflicht.')
  else if (blank(p.vatId) && blank(p.taxNumber)) o.error('seller.taxNumber', 'Steuernummer oder USt-IdNr. Ihres Unternehmens fehlt in den Stammdaten (§ 14 Abs. 4 Nr. 2 UStG).')
  if ((p.country || 'DE') === 'DE' && !blank(p.taxNumber) && !isTaxNumber(p.taxNumber!)) o.warning('seller.taxNumber', 'Ihre Steuernummer hat eine ungewöhnliche Länge.')
  if (o.xrechnung) {
    if (blank(p.contact)) o.error('seller.contact', 'Eine XRechnung braucht einen Ansprechpartner in Ihrem Unternehmen.')
    if (blank(p.phone) || p.phone!.replace(/\D/g, '').length < 3) o.error('seller.phone', 'Eine XRechnung braucht Ihre Telefonnummer.')
    if (blank(p.email)) o.error('seller.email', 'Eine XRechnung braucht Ihre E-Mail-Adresse.')
  }
  if (!blank(p.email) && !isEmail(p.email!)) o.warning('seller.email', 'In Ihrer E-Mail-Adresse steckt wohl ein Tippfehler.')
  vatNumber(o, 'seller', p)
}

function buyer(invoice: Invoice, o: Out & { xrechnung: boolean; small: boolean; uses: (kind: TaxKind) => boolean }): void {
  const p = invoice.buyer
  const country = p.country || 'DE'
  const report = o.small && !o.xrechnung ? o.warning : o.error
  if (blank(p.name)) o.error('buyer.name', 'Der Name des Kunden fehlt.')
  if (!isCountry(country)) o.error('buyer.country', 'Das Land des Kunden stimmt nicht.')
  if (blank(p.street) && blank(p.extra)) (o.small ? o.warning : o.error)('buyer.street', 'Die Straße des Kunden fehlt.')
  if (blank(p.city)) report('buyer.city', 'Der Ort des Kunden fehlt.')
  if (blank(p.zip)) (country === 'DE' || o.xrechnung ? report : o.warning)('buyer.zip', 'Die Postleitzahl des Kunden fehlt.')
  const prefix = blank(p.vatId) ? '' : cleanVatId(p.vatId!).slice(0, 2)
  if (o.uses('K')) {
    if (!prefix) o.error('buyer.vatId', 'Für die steuerfreie Lieferung in ein anderes EU-Land braucht es die USt-IdNr. des Kunden (§ 6a UStG).')
    else if (prefix === 'DE' || ![...euCountries, 'EL', 'XI'].includes(prefix)) o.error('buyer.vatId', 'Die USt-IdNr. des Kunden muss aus einem anderen EU-Land sein.')
  }
  if (o.uses('AE') && !prefix && blank(p.registerId)) o.error('buyer.vatId', 'Der Kunde schuldet die Steuer. Dafür braucht es seine USt-IdNr.')
  if (o.xrechnung && blank(p.email) && !isLeitwegId(invoice.buyerReference ?? '')) o.error('buyer.email', 'Eine XRechnung braucht die E-Mail-Adresse des Kunden oder eine Leitweg-ID.')
  if (!blank(p.email) && !isEmail(p.email!)) o.warning('buyer.email', 'In der E-Mail-Adresse des Kunden steckt wohl ein Tippfehler.')
  vatNumber(o, 'buyer', p)
}

function lines(invoice: Invoice, totals: Totals, o: Out): void {
  if (invoice.lines.length === 0) o.error('lines', 'Es fehlt mindestens eine Position.')
  invoice.lines.forEach((l, i) => {
    const at = (field: string) => `lines.${i}.${field}`
    const where = `Position ${i + 1}: `
    if (blank(l.name) && blank(l.details)) o.error(at('name'), `${where}Die Bezeichnung fehlt.`)
    if (l.quantity === 0) o.warning(at('quantity'), `${where}Die Menge ist 0.`)
    if (!isUnit(l.unit)) o.error(at('unit'), `${where}Die Einheit fehlt.`)
    const discount = l.discountPercent ?? 0
    if (discount < 0 || discount > 100) o.error(at('discountPercent'), `${where}Der Rabatt liegt zwischen 0 und 100 %.`)
    if (l.tax.kind === 'S' && !(l.tax.rate > 0 && l.tax.rate < 100)) o.error(at('tax'), `${where}Der Steuersatz fehlt.`)
  })
  const kinds = new Set(totals.taxes.map((t) => t.kind))
  if (kinds.has('O') && kinds.size > 1) o.error('lines', 'Nicht steuerbare Positionen brauchen eine eigene Rechnung.')
  if (kinds.has('KU') && kinds.size > 1) o.error('lines', 'Als Kleinunternehmer weisen Sie auf keiner Position Umsatzsteuer aus.')
  if (kinds.has('E') && blank(invoice.exemptionReason)) o.warning('exemptionReason', 'Bitte eintragen, warum keine Umsatzsteuer anfällt, zum Beispiel „Heilbehandlung, § 4 Nr. 14 UStG“.')
}

function payment(invoice: Invoice, totals: Totals, o: Out & { xrechnung: boolean }): void {
  const p = invoice.payment
  const settled = isSettled(invoice, totals)
  const iban = cleanIban(p.iban ?? '')
  const must = o.xrechnung ? o.error : o.warning
  if (p.means === 'transfer' && !iban && !settled) must('payment.iban', 'Ihre IBAN fehlt in den Stammdaten.')
  if (p.means === 'none' && o.xrechnung && !settled) o.error('payment.means', 'Eine XRechnung braucht die Zahlungsart.')
  if (p.means === 'debit') {
    if (!iban) must('payment.iban', 'Für die Lastschrift fehlt die IBAN des Kunden.')
    if (blank(p.mandate)) must('payment.mandate', 'Für die Lastschrift fehlt die Mandatsreferenz.')
    if (blank(p.creditorId)) must('payment.creditorId', 'Für die Lastschrift fehlt Ihre Gläubiger-ID in den Stammdaten.')
    else if (!isCreditorId(p.creditorId!)) o.warning('payment.creditorId', 'In der Gläubiger-ID steckt wohl ein Tippfehler.')
  }
  if (iban && !isIban(iban)) o.warning('payment.iban', 'In der IBAN steckt wohl ein Tippfehler.')
  if (p.means === 'transfer' && !blank(p.bic) && !isBic(p.bic!)) o.warning('payment.bic', 'In der BIC steckt wohl ein Tippfehler.')
  if (!settled && !invoice.dueDate && blank(invoice.terms)) o.warning('dueDate', 'Bis wann soll der Kunde zahlen?')
}
