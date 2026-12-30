import * as lists from './code-lists.ts'
import { type Charge, find, type Invoice, tidy, under } from './model.ts'
import type { Finding } from './rule.ts'
import { pathOf, type XmlElement } from './xml.ts'

/** The rules BR-CL: a value has to come from its code list. */

export const isIn = (list: string, code: string): boolean => code !== '' && !code.includes(' ') && ` ${list} `.includes(` ${code} `)
export const mimeTypes = ['application/pdf', 'image/png', 'image/jpeg', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet']

interface CodeRule {
  id: string
  /** What the code stands for, with its BT number. */
  what: string
  hint: string
  /** Elements in question, for each syntax. */
  ubl: (i: Invoice) => XmlElement[]
  cii: (i: Invoice) => XmlElement[]
  /** Attribute that carries the code; the text of the element when missing. */
  attribute?: string
  ok: (code: string, element: XmlElement, invoice: Invoice) => boolean
}
const from = (list: string) => (code: string) => isIn(list, code)
const inside = (name: string, ...parents: string[]) => (i: Invoice) => i.named(name).filter((e) => parents.includes(e.parent?.name ?? ''))
const named = (...names: string[]) => (i: Invoice) => names.flatMap(i.named)
const reasons = (charge: boolean) => (i: Invoice) => i.everyCharge.filter((c: Charge) => c.charge === charge && c.node.name !== 'AppliedTradeAllowanceCharge').flatMap((c) => c.reasonCode)
const country = (code: string, _: XmlElement, i: Invoice) => (i.syntax === 'cii' && code === 'SS' ? false : isIn(lists.countries, code) || (i.syntax === 'cii' && code === 'AN'))
const amounts = ['Amount', 'BaseAmount', 'PriceAmount', 'TaxAmount', 'TaxableAmount', 'LineExtensionAmount', 'TaxExclusiveAmount', 'TaxInclusiveAmount', 'AllowanceTotalAmount', 'ChargeTotalAmount', 'PrepaidAmount', 'PayableRoundingAmount', 'PayableAmount']
/** The three elements that the extension of XRechnung checks against longer lists; see extension.ts. */
export const partyIds = { ubl: inside('ID', 'PartyIdentification'), cii: (i: Invoice) => i.named('GlobalID').filter((e) => !under(e, 'SpecifiedTradeProduct') && !under(e, 'ShipToTradeParty')) }
export const legalIds = { ubl: inside('CompanyID', 'PartyLegalEntity'), cii: (i: Invoice) => i.named('ID').filter((e) => !under(e, 'SpecifiedTaxRegistration')) }
export const itemIds = { ubl: inside('ID', 'StandardItemIdentification'), cii: inside('GlobalID', 'SpecifiedTradeProduct') }
export const placeIds = { ubl: inside('ID', 'DeliveryLocation'), cii: (i: Invoice) => i.named('GlobalID').filter((e) => e.parent?.name === 'ShipToTradeParty' && e.parent.parent?.name === 'ApplicableHeaderTradeDelivery') }
export const addresses = { ubl: named('EndpointID'), cii: inside('URIID', 'URIUniversalCommunication') }
export const attachments = { ubl: named('EmbeddedDocumentBinaryObject'), cii: named('AttachmentBinaryObject') }
/** SEPA marks the creditor identifier and is allowed for whoever gets the money. */
export const isCreditor = (code: string, e: XmlElement, i: Invoice): boolean => i.syntax === 'ubl' && code === 'SEPA' && (under(e, 'AccountingSupplierParty') || under(e, 'PayeeParty'))

const rules: CodeRule[] = [
  {
    id: 'BR-CL-01', what: 'Die Art der Rechnung (BT-3)', hint: 'Üblich sind 380 für Rechnungen und 381 für Gutschriften', ubl: (i) => i.typeCode, cii: (i) => i.typeCode,
    ok: (code, e, i) => isIn(i.syntax === 'cii' ? `${lists.invoiceTypes} ${lists.creditNoteTypes}` : e.name === 'InvoiceTypeCode' ? lists.invoiceTypes : lists.creditNoteTypes, code),
  },
  { id: 'BR-CL-03', what: 'Die Währung eines Betrags', hint: 'Richtig ist zum Beispiel EUR', ubl: named(...amounts), cii: (i) => i.named('TaxTotalAmount').filter((e) => e.attrs.currencyID !== undefined), attribute: 'currencyID', ok: from(lists.currencies) },
  { id: 'BR-CL-04', what: 'Die Währung der Rechnung (BT-5)', hint: 'Richtig ist zum Beispiel EUR', ubl: named('DocumentCurrencyCode'), cii: named('InvoiceCurrencyCode'), ok: from(lists.currencies) },
  { id: 'BR-CL-05', what: 'Die Währung der Umsatzsteuer (BT-6)', hint: 'Richtig ist zum Beispiel EUR', ubl: named('TaxCurrencyCode'), cii: named('TaxCurrencyCode'), ok: from(lists.currencies) },
  { id: 'BR-CL-06', what: 'Der Zeitpunkt der Umsatzsteuer (BT-8)', hint: 'In UBL sind 3, 35 und 432 erlaubt, in CII 5, 29 und 72', ubl: inside('DescriptionCode', 'InvoicePeriod'), cii: named('DueDateTypeCode'), ok: (code, _, i) => isIn(i.syntax === 'ubl' ? '3 35 432' : '5 29 72', code) },
  {
    id: 'BR-CL-07', what: 'Die Art des Objekts, auf das sich die Rechnung bezieht (BT-18, BT-128),', hint: 'Die Codes stehen in der Liste UNTDID 1153', attribute: 'schemeID',
    ubl: (i) => inside('ID', 'AdditionalDocumentReference', 'DocumentReference')(i).filter((e) => e.attrs.schemeID !== undefined && find(e.parent!, 'DocumentTypeCode').some((c) => c.text === '130')), cii: named('ReferenceTypeCode'), ok: from(lists.references),
  },
  { id: 'BR-CL-08', what: 'Der Betreff einer Bemerkung (BT-21)', hint: 'Die Codes stehen in der Liste UNTDID 4451, zum Beispiel AAI', ubl: (i) => find(i.root, 'Note'), cii: named('SubjectCode'), ok: (code, e, i) => (i.syntax === 'cii' ? isIn(`${lists.subjects} ${lists.subjectsOnlyCii}`, code) : subject(e)) },
  { id: 'BR-CL-10', what: 'Das Verzeichnis einer Kennung des Verkäufers, Käufers oder Zahlungsempfängers (BT-29, BT-46, BT-60)', hint: 'Erlaubt sind die Codes aus ISO 6523, zum Beispiel 0088 für GLN', ...partyIds, attribute: 'schemeID', ok: (code, e, i) => isIn(lists.identifierSchemes, code) || isCreditor(code, e, i) },
  { id: 'BR-CL-11', what: 'Das Verzeichnis einer Registernummer (BT-30, BT-47, BT-61)', hint: 'Erlaubt sind die Codes aus ISO 6523; im Zweifel das Attribut weglassen', ...legalIds, attribute: 'schemeID', ok: from(lists.identifierSchemes) },
  { id: 'BR-CL-13', what: 'Das Verzeichnis des Klassifizierungscodes (BT-158)', hint: 'Die Codes stehen in der Liste UNTDID 7143, zum Beispiel STI für CPV', ubl: inside('ItemClassificationCode', 'CommodityClassification'), cii: named('ClassCode'), attribute: 'listID', ok: from(lists.itemClasses) },
  { id: 'BR-CL-14', what: 'Das Land einer Anschrift', hint: 'Richtig ist der zweistellige Code, zum Beispiel DE', ubl: inside('IdentificationCode', 'Country'), cii: named('CountryID'), ok: country },
  { id: 'BR-CL-15', what: 'Das Herkunftsland eines Artikels (BT-159)', hint: 'Richtig ist der zweistellige Code, zum Beispiel DE', ubl: inside('IdentificationCode', 'OriginCountry'), cii: inside('ID', 'OriginTradeCountry'), ok: country },
  { id: 'BR-CL-16', what: 'Die Zahlungsart (BT-81)', hint: 'Üblich sind 58 für die SEPA-Überweisung und 59 für die SEPA-Lastschrift', ubl: inside('PaymentMeansCode', 'PaymentMeans'), cii: inside('TypeCode', 'SpecifiedTradeSettlementPaymentMeans'), ok: from(lists.paymentMeans) },
  { id: 'BR-CL-17', what: 'Die Steuerkategorie', hint: 'Üblich sind S, Z, E, AE, K, G und O', ubl: inside('ID', 'TaxCategory'), cii: inside('CategoryCode', 'CategoryTradeTax'), ok: from(lists.taxCategories) },
  { id: 'BR-CL-18', what: 'Die Steuerkategorie', hint: 'Üblich sind S, Z, E, AE, K, G und O', ubl: inside('ID', 'ClassifiedTaxCategory'), cii: inside('CategoryCode', 'ApplicableTradeTax'), ok: from(lists.taxCategories) },
  { id: 'BR-CL-19', what: 'Der Grund eines Nachlasses (BT-98, BT-140)', hint: 'Üblich sind 95 für Rabatt und 64 für eine Sondervereinbarung', ubl: reasons(false), cii: reasons(false), ok: from(lists.allowanceReasons) },
  { id: 'BR-CL-20', what: 'Der Grund eines Zuschlags (BT-105, BT-145)', hint: 'Üblich ist FC für Fracht', ubl: reasons(true), cii: reasons(true), ok: from(lists.chargeReasons) },
  { id: 'BR-CL-21', what: 'Das Verzeichnis der Artikelnummer (BT-157)', hint: 'Erlaubt sind die Codes aus ISO 6523, zum Beispiel 0160 für GTIN', ...itemIds, attribute: 'schemeID', ok: from(lists.identifierSchemes) },
  { id: 'BR-CL-22', what: 'Der Grund der Steuerbefreiung (BT-121)', hint: 'Die Codes beginnen mit VATEX, zum Beispiel VATEX-EU-AE', ubl: named('TaxExemptionReasonCode'), cii: named('ExemptionReasonCode'), ok: (code) => isIn(lists.exemptionReasons, code.toUpperCase()) },
  { id: 'BR-CL-23', what: 'Die Einheit einer Menge (BT-130, BT-150)', hint: 'Die Codes stehen in UN/ECE Rec. 20 und 21, zum Beispiel H87 für Stück und HUR für Stunde', ubl: named('InvoicedQuantity', 'BaseQuantity', 'CreditedQuantity'), cii: named('BasisQuantity', 'BilledQuantity'), attribute: 'unitCode', ok: from(lists.unitCodes) },
  { id: 'BR-CL-24', what: 'Die Dateiart einer Anlage (BT-125)', hint: 'Erlaubt sind PDF, PNG, JPEG, CSV, XLSX und ODS', ...attachments, attribute: 'mimeCode', ok: (_, e) => mimeTypes.includes(e.attrs.mimeCode!) },
  { id: 'BR-CL-25', what: 'Die Art der elektronischen Adresse (BT-34, BT-49)', hint: 'Üblich sind EM für E-Mail und 0204 für die Leitweg-ID', ...addresses, attribute: 'schemeID', ok: from(lists.addressSchemes) },
  { id: 'BR-CL-26', what: 'Das Verzeichnis der Kennung des Lieferorts (BT-71)', hint: 'Erlaubt sind die Codes aus ISO 6523, zum Beispiel 0088 für GLN', ...placeIds, attribute: 'schemeID', ok: from(lists.identifierSchemes) },
]

/** "#AAI#Text": in UBL the subject stands in front of the note. Any other # is part of the text. */
function subject(note: XmlElement): boolean {
  const code = /#([^#]*)#/.exec(note.text)?.[1]
  return code?.length !== 3 || ` ${lists.subjects} `.includes(code)
}

export function codes(invoice: Invoice, findings: Finding[]): void {
  for (const rule of rules) {
    for (const element of rule[invoice.syntax](invoice)) {
      const attribute = rule.attribute && !(rule.id === 'BR-CL-07' && invoice.syntax === 'cii') ? rule.attribute : null
      // A missing attribute is a matter of other rules; only the currency of an amount is asked for here.
      if (attribute && element.attrs[attribute] === undefined && rule.id !== 'BR-CL-03') continue
      const code = tidy(attribute ? element.attrs[attribute] : element.text)
      if (rule.ok(code, element, invoice)) continue
      const shown = rule.id === 'BR-CL-08' && invoice.syntax === 'ubl' ? /#([^#]*)#/.exec(element.text)![1]! : code
      findings.push({ rule: rule.id, severity: 'error', message: `${rule.what} ${shown ? `hat den unbekannten Code „${shown.slice(0, 40)}“` : 'ist leer'}. ${rule.hint}.`, path: pathOf(element) + (attribute ? `/@${attribute}` : '') })
    }
  }
}
