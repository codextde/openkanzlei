import { decimalsOf, find, type Invoice, isVat, some, tidy } from './model.ts'
import type { Finding } from './rule.ts'
import { pathOf, type XmlElement } from './xml.ts'

/**
 * Rules on the shape of a UBL file: UBL-SR and UBL-DT as far as they are errors, and the UBL-CR that are errors or that
 * the KoSIT configuration makes one. The other UBL-CR ("should not include …") are only warnings and are left out.
 */

/** [number, element it is counted in ("" = the whole invoice), path, what it is]: at most once. */
const once: [id: string, base: string, path: string, name: string][] = [
  ['UBL-SR-01', '', 'ContractDocumentReference/ID', 'Die Vertragsnummer (BT-12)'], ['UBL-SR-02', '', 'ReceiptDocumentReference/ID', 'Die Wareneingangsmeldung (BT-15)'], ['UBL-SR-03', '', 'DespatchDocumentReference/ID', 'Der Lieferschein (BT-16)'],
  ['UBL-SR-05', '', 'PaymentTerms/Note', 'Die Gruppe der Zahlungsbedingungen (BT-20)'], ['UBL-SR-08', '', 'InvoicePeriod', 'Der Abrechnungszeitraum (BG-14)'], ['UBL-SR-09', '', 'AccountingSupplierParty/Party/PartyLegalEntity/RegistrationName', 'Der Name des Verkäufers (BT-27)'],
  ['UBL-SR-10', '', 'AccountingSupplierParty/Party/PartyName/Name', 'Der Handelsname des Verkäufers (BT-28)'], ['UBL-SR-11', '', 'AccountingSupplierParty/Party/PartyLegalEntity/CompanyID', 'Die Registernummer des Verkäufers (BT-30)'], ['UBL-SR-14', '', 'AccountingSupplierParty/Party/PartyLegalEntity/CompanyLegalForm', 'Die Zeile mit rechtlichen Angaben des Verkäufers (BT-33)'],
  ['UBL-SR-15', '', 'AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName', 'Der Name des Käufers (BT-44)'], ['UBL-SR-16', '', 'AccountingCustomerParty/Party/PartyIdentification/ID', 'Die Kennung des Käufers (BT-46)'], ['UBL-SR-17', '', 'AccountingCustomerParty/Party/PartyLegalEntity/CompanyID', 'Die Registernummer des Käufers (BT-47)'],
  ['UBL-SR-24', '', 'Delivery', 'Die Lieferung (BG-13)'], ['UBL-SR-39', '', 'ProjectReference/ID', 'Das Projekt (BT-11)'], ['UBL-SR-40', '', 'AccountingCustomerParty/Party/PartyName/Name', 'Der Handelsname des Käufers (BT-45)'], ['UBL-SR-45', '', 'PaymentMeans/PaymentDueDate', 'Das Fälligkeitsdatum (BT-9)'],
  ['UBL-SR-49', '', 'InvoicePeriod/DescriptionCode', 'Der Code für den Zeitpunkt der Umsatzsteuer (BT-8)'], ['UBL-SR-54', '', 'PaymentMeans/CardAccount', 'Die Karte (BG-18)'], ['UBL-SR-55', '', 'PaymentMeans/PaymentMandate', 'Das Lastschriftmandat (BG-19)'], ['UBL-SR-56', '', 'OriginatorDocumentReference/ID', 'Die Vergabenummer (BT-17)'],
  ['UBL-SR-34', 'Line', 'Note', 'Die Bemerkung zu einer Position (BT-127)'], ['UBL-SR-35', 'Line', 'OrderLineReference/LineID', 'Die Bestellposition (BT-132)'], ['UBL-SR-36', 'Line', 'InvoicePeriod', 'Der Zeitraum einer Position (BG-26)'], ['UBL-SR-37', 'Line', 'Price/AllowanceCharge/Amount', 'Der Preisnachlass (BT-147)'], ['UBL-SR-50', 'Line', 'Item/Description', 'Die Beschreibung des Artikels (BT-154)'], ['UBL-SR-52', 'Line', 'DocumentReference', 'Das Objekt einer Position (BT-128)'],
  ['UBL-SR-33', 'AdditionalDocumentReference', 'DocumentDescription', 'Die Beschreibung einer Unterlage (BT-123)'], ['UBL-SR-25', 'Delivery', 'DeliveryParty/PartyName/Name', 'Der Name des Warenempfängers (BT-70)'], ['UBL-SR-26', 'PaymentMeans', 'PaymentID', 'Der Verwendungszweck (BT-83)'], ['UBL-SR-27', 'PaymentMeans', 'PaymentMeansCode', 'Die Zahlungsart (BT-81)'], ['UBL-SR-28', 'PaymentMeans', 'PaymentMandate/ID', 'Die Mandatsreferenz (BT-89)'],
  ['UBL-SR-06', 'BillingReference', 'InvoiceDocumentReference', 'Die frühere Rechnung in einem Verweis (BG-3)'], ['UBL-SR-22', 'TaxRepresentativeParty', 'PartyName/Name', 'Der Name des Steuervertreters (BT-62)'], ['UBL-SR-23', 'TaxRepresentativeParty', 'PartyTaxScheme/CompanyID', 'Die USt-IdNr. des Steuervertreters (BT-63)'], ['UBL-SR-32', 'TaxSubtotal', 'TaxCategory/TaxExemptionReason', 'Der Grund der Steuerbefreiung (BT-120)'],
  ['UBL-SR-51', 'Address', 'AddressLine', 'Die dritte Zeile einer Anschrift (BT-162)'],
]
const bases: Record<string, (i: Invoice) => XmlElement[]> = {
  '': (i) => [i.root], Line: (i) => i.lines.map((l) => l.node), Address: (i) => [...i.named('PostalAddress'), ...i.named('Address')],
}

export function syntaxUbl(i: Invoice, findings: Finding[]): void {
  const report = (rule: string, node: XmlElement, message: string, severity: Finding['severity'] = 'error') => void findings.push({ rule, severity, message, path: pathOf(node) })
  const most = (rule: string, list: XmlElement[], name: string) => list.length > 1 && report(rule, list[1]!, `${name} darf nur einmal vorkommen, hier steht ${name.startsWith('Die ') ? 'sie' : name.startsWith('Das ') ? 'es' : 'er'} ${list.length}-mal.`)
  for (const [id, base, path, name] of once) for (const node of (bases[base] ?? ((x: Invoice) => x.named(base)))(i)) most(id, find(node, path), name)

  const taxIds = (party: XmlElement | undefined, vat: boolean) => find(party, 'PartyTaxScheme').filter((s) => (vat ? isVat(find(s, 'TaxScheme/ID')) : some(find(s, 'TaxScheme/ID')) && !isVat(find(s, 'TaxScheme/ID')))).flatMap((s) => find(s, 'CompanyID'))
  most('UBL-SR-12', taxIds(i.seller.node, true), 'Die USt-IdNr. des Verkäufers (BT-31)')
  most('UBL-SR-13', taxIds(i.seller.node, false), 'Die Steuernummer des Verkäufers (BT-32)')
  most('UBL-SR-18', taxIds(i.buyer.node, true), 'Die USt-IdNr. des Käufers (BT-48)')
  most('UBL-SR-29', i.named('PartyIdentification').flatMap((p) => find(p, 'ID')).filter((id) => id.attrs.schemeID?.toUpperCase() === 'SEPA'), 'Die Gläubiger-ID (BT-90)')
  most('UBL-SR-46', find(i.root, 'PaymentMeans/PaymentMeansCode').filter((c) => c.attrs.name !== undefined), 'Die Bezeichnung der Zahlungsart (BT-82)')
  if (find(i.root, 'AccountingSupplierParty/Party').some((p) => find(p, 'PartyTaxScheme').length > 2)) report('UBL-SR-42', i.seller.node!, 'Der Verkäufer darf höchstens zwei Steuernummern haben: die USt-IdNr. (BT-31) und die Steuernummer (BT-32).')

  const differs = (list: XmlElement[]) => list.find((e) => e.text !== list[0]!.text)
  const reference = differs(i.named('PaymentID'))
  if (reference) report('UBL-SR-44', reference, 'Es stehen verschiedene Verwendungszwecke (BT-83) in der Rechnung. Er muss bei allen Zahlungswegen gleich sein.')
  const means = differs(i.named('PaymentMeansCode'))
  if (means) report('UBL-SR-47', means, 'Es stehen verschiedene Zahlungsarten (BT-81) in der Rechnung. Nur eine ist erlaubt, mehrere Konten dafür schon.')

  documents(i, report, most)
  payees(i, report)
  for (const charge of i.everyCharge) if (charge.charge !== null) most(charge.charge ? 'UBL-SR-31' : 'UBL-SR-30', charge.reason, `Der Grund eines ${charge.charge ? 'Zuschlags (BT-104)' : 'Nachlasses (BT-97)'}`)
  for (const l of i.lines) if (l.taxes.length !== 1) report('UBL-SR-48', l.taxes[1]?.node ?? l.node, `Jede Position braucht genau eine Steuerkategorie (BG-30), hier sind es ${l.taxes.length}.`)
  for (const b of i.preceding) if (!some(b.id)) report('UBL-SR-07', b.node, 'Zum Verweis auf eine frühere Rechnung fehlt deren Nummer (BT-25).')
  for (const s of i.named('PartyTaxScheme')) if (!some(find(s, 'TaxScheme/ID')) || !some(find(s, 'CompanyID'))) report('UBL-SR-53', s, 'Zu einer Steuernummer gehören die Nummer selbst und die Steuerart, zum Beispiel VAT. Eines davon fehlt.')
  const sub = i.lines.flatMap((l) => find(l.node, 'SubInvoiceLine'))[0]
  if (sub) report('UBL-CR-646', sub, 'Unterpositionen gibt es nur in der Erweiterung der XRechnung (Extension). Bitte sie als eigene Positionen schreiben.', 'warning')

  for (const e of i.elements) {
    if (e.name.endsWith('Amount') && !e.name.endsWith('PriceAmount') && decimalsOf(e) > 2 && !(e.parent?.name === 'AllowanceCharge' && e.parent.parent?.name === 'Price')) report('UBL-DT-01', e, `Der Betrag ${tidy(e.text)} hat mehr als zwei Nachkommastellen.`)
    if (!e.name.endsWith('BinaryObject')) continue
    if (e.attrs.mimeCode === undefined) report('UBL-DT-06', e, 'Zu einer Anlage fehlt die Dateiart (mimeCode), zum Beispiel application/pdf.')
    if (e.attrs.filename === undefined) report('UBL-DT-07', e, 'Zu einer Anlage fehlt der Dateiname (filename).')
  }
}

type Report = (rule: string, node: XmlElement, message: string) => void

function documents(i: Invoice, report: Report, most: (rule: string, list: XmlElement[], name: string) => void): void {
  const typed = (node: XmlElement, code: string) => find(node, 'DocumentTypeCode').some((c) => c.text === code)
  most('UBL-SR-04', find(i.root, 'AdditionalDocumentReference').filter((d) => typed(d, '130')).flatMap((d) => find(d, 'ID')), 'Das Objekt, auf das sich die Rechnung bezieht (BT-18),')
  for (const { node, id } of i.documents) {
    const tender = i.root.name === 'CreditNote' && typed(node, '50')
    if (!typed(node, '130') && !tender && (id.some((e) => e.attrs.schemeID !== undefined) || some(find(node, 'DocumentTypeCode')))) report('UBL-SR-43', node, 'Eine Unterlage darf nur dann eine Art (DocumentTypeCode) oder schemeID haben, wenn sie das Objekt der Rechnung ist (Code 130).')
    if (typed(node, '130') && some(find(node, 'Attachment'))) report('UBL-CR-666', node, 'Das Objekt der Rechnung (Code 130, BT-18) darf keine Anlage haben. Bitte die Anlage als eigene Unterlage anfügen.')
    if (typed(node, '130') && some(find(node, 'DocumentDescription'))) report('UBL-CR-673', node, 'Das Objekt der Rechnung (Code 130, BT-18) darf keine Beschreibung haben.')
  }
}

function payees(i: Invoice, report: Report): void {
  for (const { node, name, ids, legalIds } of i.payees) {
    const other = name.some((n) => i.seller.name.some((s) => s.text !== n.text))
    const text = (what: string) => (other ? `${what} des Zahlungsempfängers darf nur einmal vorkommen.` : 'Der Zahlungsempfänger (BG-10) muss einen anderen Namen haben als der Verkäufer. Ist es derselbe, bitte die Gruppe weglassen.')
    if (name.length > 1 || !other) report('UBL-SR-19', node, text('Der Name (BT-59)'))
    if (ids.filter((id) => id.attrs.schemeID?.toUpperCase() !== 'SEPA').length > 1 || !other) report('UBL-SR-20', node, text('Die Kennung (BT-60)'))
    if (legalIds.length > 1 || !other) report('UBL-SR-21', node, text('Die Registernummer (BT-61)'))
  }
}
