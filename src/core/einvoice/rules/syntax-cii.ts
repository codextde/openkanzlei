import { skipped } from './business.ts'
import { find, type Invoice, some, textOf, tidy } from './model.ts'
import type { Finding } from './rule.ts'
import { pathOf, type XmlElement } from './xml.ts'

/**
 * Rules on the shape of a CII file: CII-SR and CII-DT as far as they are errors or become one in the KoSIT configuration.
 * The other CII-SR ("should not be present") are only warnings and are left out.
 */
type Report = (rule: string, node: XmlElement, message: string, severity?: Finding['severity']) => void

const line = 'IncludedSupplyChainTradeLineItem'
/** [number, element, path below it, what it is]: at most once. */
const once: [id: string, base: string, path: string, name: string][] = [
  ['CII-SR-441', 'SpecifiedLineTradeAgreement', 'NetPriceProductTradePrice/ChargeAmount', 'Der Nettopreis (BT-146)'], ['CII-SR-471', 'SpecifiedTradeAllowanceCharge', 'RateApplicablePercent', 'Der Steuersatz eines Nachlasses oder Zuschlags'], ['CII-SR-472', 'SpecifiedTradeAllowanceCharge', 'CategoryTradeTax', 'Die Steuerkategorie eines Nachlasses oder Zuschlags'],
  ['CII-SR-473', 'SpecifiedTradeAllowanceCharge', 'ActualAmount', 'Der Betrag eines Nachlasses oder Zuschlags'], ['CII-SR-440', 'AppliedTradeAllowanceCharge', 'ActualAmount', 'Der Preisnachlass (BT-147)'],
  ['CII-SR-455', 'ApplicableHeaderTradeAgreement', 'SellerTradeParty/DefinedTradeContact', 'Der Ansprechpartner des Verkäufers (BG-6)'], ['CII-SR-456', 'ApplicableHeaderTradeAgreement', 'BuyerTradeParty/DefinedTradeContact', 'Der Ansprechpartner des Käufers (BG-9)'],
  ['CII-SR-459', 'ApplicableHeaderTradeAgreement', 'SellerTradeParty/URIUniversalCommunication', 'Die elektronische Adresse des Verkäufers (BT-34)'], ['CII-SR-460', 'ApplicableHeaderTradeAgreement', 'BuyerTradeParty/URIUniversalCommunication', 'Die elektronische Adresse des Käufers (BT-49)'],
  ['CII-SR-461', 'ApplicableHeaderTradeSettlement', 'ApplicableTradeTax/TaxPointDate', 'Der Zeitpunkt der Umsatzsteuer (BT-7)'],
  ...([['477', 'LineTotalAmount'], ['478', 'ChargeTotalAmount'], ['479', 'AllowanceTotalAmount'], ['480', 'TaxBasisTotalAmount'], ['481', 'RoundingAmount'], ['482', 'GrandTotalAmount'], ['483', 'InformationAmount'], ['484', 'TotalPrepaidAmount'], ['485', 'TotalDiscountAmount'], ['486', 'TotalAllowanceChargeAmount'], ['487', 'DuePayableAmount'], ['488', 'RetailValueExcludingTaxInformationAmount'], ['489', 'TotalDepositFeeInformationAmount'], ['490', 'ProductValueExcludingTobaccoTaxInformationAmount'], ['491', 'TotalRetailValueInformationAmount'], ['492', 'GrossLineTotalAmount'], ['493', 'NetLineTotalAmount'], ['494', 'NetIncludingTaxesLineTotalAmount']] as const)
    .map(([id, name]): [string, string, string, string] => [`CII-SR-${id}`, 'SpecifiedTradeSettlementHeaderMonetarySummation', name, `Die Summe ${name}`]),
]
/** Warnings of CEN that the KoSIT configuration turns into errors for an XRechnung. */
const onceWarning: typeof once = [
  ['CII-SR-452', 'ApplicableHeaderTradeSettlement', 'SpecifiedTradePaymentTerms', 'Die Gruppe der Zahlungsbedingungen (BT-9, BT-20)'], ['CII-SR-453', 'ApplicableHeaderTradeSettlement', 'SpecifiedTradePaymentTerms/Description', 'Der Text der Zahlungsbedingungen (BT-20)'],
]

/** Elements of the CII schema that EN 16931 has no use for: [first number, elements in the order of the numbers]. */
const unwanted: [base: string, first: number, names: string[]][] = [
  ['BillingSpecifiedPeriod', 68, ['StartDateTime/DateTime', 'DurationMeasure', 'InclusiveIndicator', 'Description', 'EndDateTime/DateTime', 'CompleteDateTime', 'OpenIndicator', 'SeasonCode', 'ID', 'Name', 'SequenceNumeric', 'StartDateFlexibilityCode', 'ContinuousIndicator', 'PurposeCode']],
  ['PostalTradeAddress', 82, ['ID', 'PostOfficeBox', 'BuildingName', '', 'LineFour', 'LineFive', 'StreetName', 'CitySubDivisionName', 'CountryName', 'CountrySubDivisionID', 'AttentionOf', 'CareOf', 'BuildingNumber', 'DepartmentName', 'AdditionalStreetName']],
]
/** For a reference to a document: [number, element, kinds of additional documents that may have it]. */
const inReference: [id: string, name: string, kinds: string[]][] = [
  ['CII-DT-015', 'URIID', ['916']], ['CII-DT-016', 'StatusCode', []], ['CII-DT-017', 'CopyIndicator', []], ['CII-DT-018', 'TypeCode', ['50', '130', '916']], ['CII-DT-019', 'GlobalID', []], ['CII-DT-020', 'RevisionID', []], ['CII-DT-021', 'Name', ['916']], ['CII-DT-022', 'AttachmentBinaryObject', ['916']], ['CII-DT-023', 'Information', []],
  ['CII-DT-024', 'ReferenceTypeCode', ['130']], ['CII-DT-025', 'SectionName', []], ['CII-DT-026', 'PreviousRevisionID', []], ['CII-DT-028', 'EffectiveSpecifiedPeriod', []], ['CII-DT-029', 'IssuerTradeParty', []], ['CII-DT-030', 'AttachedSpecifiedBinaryFile', []],
]

/** Identifiers with rules of their own: BT-24, BT-1, BT-126 and BT-155. */
const bareIds = [['ID', 'GuidelineSpecifiedDocumentContextParameter'], ['ID', 'ExchangedDocument'], ['LineID', 'AssociatedDocumentLineDocument'], ['SellerAssignedID', 'SpecifiedTradeProduct']]
const isBare = (e: XmlElement) => bareIds.some(([name, parent]) => e.name === name && e.parent?.name === parent) && (e.name !== 'SellerAssignedID' || e.parent!.parent?.name === line)
const attributesOf = (e: XmlElement): [prefix: string, first: number, names: string[]][] => {
  if (e.name.endsWith('ID')) return isBare(e) ? [['CII-DT-', 1, ['schemeName', 'schemeAgencyName', 'schemeDataURI', 'schemeURI', 'schemeID', 'schemeAgencyID', 'schemeVersionID']]] : [['CII-DT-', 101, ['schemeName', 'schemeAgencyName', 'schemeDataURI', 'schemeURI']]]
  if (e.name === 'TypeCode') return [['CII-DT-', 8, ['name', 'listURI']]]
  if (e.name.endsWith('Amount') && e.name !== 'TaxTotalAmount') return [['CII-DT-', 31, ['currencyID', 'currencyCodeListVersionID']]]
  if (e.name.endsWith('Quantity')) return [['CII-DT-', 34, ['unitCodeListID', 'unitCodeListAgencyID', 'unitCodeListAgencyName']]]
  return e.name === 'CrossIndustryInvoice' ? [['CII-DT-', 13, ['languageID', 'languageLocaleID']]] : []
}
const number = (prefix: string, n: number) => `${prefix}${String(n).padStart(3, '0')}`

export function syntaxCii(i: Invoice, findings: Finding[]): void {
  const report: Report = (rule, node, message, severity = 'error') => void findings.push({ rule, severity, message, path: pathOf(node) })
  const most = (id: string, nodes: XmlElement[], path: string, name: string, severity: Finding['severity'] = 'error') => {
    for (const node of nodes) {
      const found = find(node, path)
      if (found.length > 1) report(id, found[1]!, `${name} darf nur einmal vorkommen, hier steht ${name.startsWith('Der ') ? 'er' : 'sie'} ${found.length}-mal.`, severity)
    }
  }
  for (const [id, base, path, name] of once) most(id, i.named(base), path, name)
  for (const [id, base, path, name] of onceWarning) most(id, i.named(base), path, name, 'warning')
  // The schema allows these twice and no rule forbids it, but the official validator breaks off while working on the rule named here.
  const [lines, groups] = [i.lines.map((l) => l.node), i.breakdown.filter((b) => !skipped(b, i)).map((b) => b.node)]
  most('BR-24', lines, 'SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount', 'Der Nettobetrag einer Position (BT-131)')
  most('BR-25', lines, 'SpecifiedTradeProduct/Name', 'Die Bezeichnung des Artikels (BT-153)')
  most('BR-45', groups, 'BasisAmount', 'Der Nettobetrag einer Steuerkategorie (BT-116)')
  most('BR-46', groups, 'CalculatedAmount', 'Der Steuerbetrag einer Steuerkategorie (BT-117)')
  shape(i, report)

  for (const e of i.elements) {
    for (const [prefix, first, names] of attributesOf(e)) names.forEach((name, n) => e.attrs[name] !== undefined && report(number(prefix, first + n), e, `Das Attribut ${name} ist am Element ${e.name} nicht erlaubt. Bitte weglassen.`))
    if (e.name.endsWith('TradeTax') && some(find(e, 'TypeCode')) && !find(e, 'TypeCode').some((c) => c.text === 'VAT')) report('CII-DT-037', e, 'Die Steuerart muss VAT heißen.')
    if (e.name.endsWith('ReferencedDocument')) reference(e, report)
    if (e.name === 'DateTimeString' && e.space.includes('UnqualifiedDataType') && e.attrs.format === '102' && !/^\s*\d{4}(1[0-2]|0[1-9])(3[01]|[12]\d|0[1-9])\s*$/.test(e.text)) report('CII-DT-097', e, `Das Datum „${tidy(e.text).slice(0, 30)}“ muss die Form JJJJMMTT haben, zum Beispiel 20261231.`)
  }
  for (const [base, first, names] of unwanted) for (const node of i.named(base)) names.forEach((name, n) => name && some(find(node, name)) && report(number('CII-DT-', first + n), find(node, name)[0]!, `Das Element ${name} gibt es in EN 16931 nicht. Bitte weglassen.`))
  if (!i.named('BilledQuantity').some((q) => q.attrs.unitCode !== undefined)) for (const e of i.elements) if (e.name.endsWith('Quantity') && e.attrs.unitCode !== undefined) report('CII-DT-033', e, 'Hier steht eine Einheit, aber bei keiner Position an der berechneten Menge (BT-130).')
}

function reference(e: XmlElement, report: Report): void {
  const kind = e.name === 'AdditionalReferencedDocument' ? find(e, 'TypeCode').map((c) => c.text) : []
  for (const [id, name, kinds] of inReference) {
    const found = find(e, name)[0]
    if (found && !kinds.some((k) => kind.includes(k))) report(id, found, name === 'TypeCode' ? `Die Art der Unterlage „${tidy(found.text)}“ ist hier nicht erlaubt. Möglich sind 50, 130 und 916 bei AdditionalReferencedDocument.` : `Das Element ${name} ist in diesem Verweis nicht erlaubt. Bitte weglassen.`)
  }
  const date = find(e, 'FormattedIssueDateTime')[0]
  if (date && e.name !== 'InvoiceReferencedDocument') report('CII-DT-027', date, 'Ein Datum steht nur beim Verweis auf eine frühere Rechnung (BT-26).')
}

function shape(i: Invoice, report: Report): void {
  const context = find(i.root, 'ExchangedDocumentContext')[0]
  if (context && find(context, 'GuidelineSpecifiedDocumentContextParameter').length !== 1) report('CII-SR-009', context, 'Die Gruppe mit der Kennung der Spezifikation (BT-24) muss genau einmal vorkommen.')
  if (context && i.specification.length !== 1) report('CII-SR-010', context, 'Die Kennung der Spezifikation (BT-24) muss genau einmal vorkommen.')
  const document = find(i.root, 'ExchangedDocument')[0]
  if (document && i.typeCode.length !== 1) report('CII-SR-014', document, 'Die Art der Rechnung (BT-3) muss genau einmal vorkommen.')
  for (const { node } of i.lines) {
    const product = find(node, 'SpecifiedTradeProduct')[0]
    const global = find(product, 'GlobalID')
    if (some(global) && !global.some((g) => g.attrs.schemeID !== undefined)) report('CII-SR-046', global[0]!, 'Zur Artikelnummer (BT-157) fehlt das Verzeichnis (schemeID), zum Beispiel 0160 für GTIN.')
    const origin = find(product, 'OriginTradeCountry')
    if (some(origin) && find(product, 'OriginTradeCountry/ID').length !== 1) report('CII-SR-090', origin[0]!, 'Das Herkunftsland des Artikels (BT-159) muss genau einmal dastehen.')
    for (const feature of find(product, 'ApplicableProductCharacteristic')) {
      if (find(feature, 'Description').length !== 1) report('CII-SR-069', feature, 'Eine Artikeleigenschaft braucht genau einen Namen (BT-160).')
      if (find(feature, 'Value').length !== 1) report('CII-SR-072', feature, 'Eine Artikeleigenschaft braucht genau einen Wert (BT-161).')
    }
    for (const agreement of find(node, 'SpecifiedLineTradeAgreement')) if (find(agreement, 'NetPriceProductTradePrice/ChargeAmount').length !== 1) report('CII-SR-439', agreement, 'Der Nettopreis der Position (BT-146) muss genau einmal dastehen.')
    for (const settlement of find(node, 'SpecifiedLineTradeSettlement')) if (find(settlement, 'ApplicableTradeTax').length !== 1) report('CII-SR-454', settlement, 'Jede Position braucht genau eine Steuerkategorie (BG-30).', 'warning')
  }
  for (const node of i.named('SpecifiedTradeAllowanceCharge')) if (!some(find(node, 'ChargeIndicator'))) report('CII-SR-463', node, 'Es fehlt die Angabe, ob es ein Nachlass oder ein Zuschlag ist (ChargeIndicator).')

  const agreement = find(i.root, 'SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement')[0]
  for (const [id, party, who, bt] of [['CII-SR-465', 'SellerTradeParty', 'Verkäufers', 'BT-41'], ['CII-SR-466', 'BuyerTradeParty', 'Käufers', 'BT-56']] as const) {
    const contact = `${party}/DefinedTradeContact`
    if (some(find(agreement, `${contact}/PersonName`)) && some(find(agreement, `${contact}/DepartmentName`))) report(id, find(agreement, contact)[0]!, `Der Ansprechpartner des ${who} (${bt}) steht doppelt da, als Person und als Abteilung. Bitte nur eines angeben.`, 'warning')
  }

  const settlement = find(i.root, 'SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement')[0]
  const points = i.named('DueDateTypeCode').filter((c) => c.parent?.name === 'ApplicableTradeTax')
  if (settlement && new Set(points.map((c) => c.text)).size > 1) report('CII-SR-462', points[1]!, 'Der Code für den Zeitpunkt der Umsatzsteuer (BT-8) muss in allen Steuergruppen gleich sein.')
  const open = i.payments.find((p) => ['30', '58'].includes(textOf(p.code)) && !p.accounts.some((a) => some(a.id)))
  if (settlement && open) report('CII-SR-470', open.node, 'Bei einer Überweisung muss das Konto des Empfängers angegeben sein (IBAN, BT-84).')
  const differs = (list: XmlElement[]) => list.find((e) => tidy(e.text) !== tidy(list[0]!.text))
  const means = differs(i.payments.flatMap((p) => p.code))
  if (means) report('CII-SR-467', means, 'Es stehen verschiedene Zahlungsarten (BT-81) in der Rechnung. Nur eine ist erlaubt, mehrere Konten dafür schon.')
  const text = differs(i.payments.flatMap((p) => find(p.node, 'Information')))
  if (text) report('CII-SR-468', text, 'Die Bezeichnung der Zahlungsart (BT-82) muss bei allen Zahlungswegen gleich sein.')
  if (find(settlement, 'PaymentReference').length > 1) report('CII-SR-469', find(settlement, 'PaymentReference')[1]!, 'Der Verwendungszweck (BT-83) darf nur einmal vorkommen.')
}
