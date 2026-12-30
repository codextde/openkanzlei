/**
 * Two small invoices of our own and what happens when one thing in them is wrong. validate.test.ts expects exactly these
 * rules, official.ts asks the KoSIT validator about the same files.
 */
const core = 'urn:cen.eu:en16931:2017'
export const xrechnung = `${core}#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0`
const extension = `${xrechnung}#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0`
const vehicles = `${xrechnung}#compliant#urn:xeinkauf.de:kosit:xrechnung:cvd_0.9`

const ublLine = (id: number, quantity: number, price: string, net: string) => `
  <cac:InvoiceLine>
    <cbc:ID>${id}</cbc:ID><cbc:InvoicedQuantity unitCode="HUR">${quantity}</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">${net}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Beratung ${id}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${price}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`

export const ubl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${xrechnung}</cbc:CustomizationID><cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>RE-1</cbc:ID><cbc:IssueDate>2026-01-15</cbc:IssueDate><cbc:DueDate>2026-01-29</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cbc:BuyerReference>04011000-12345-34</cbc:BuyerReference>
  <cac:AccountingSupplierParty><cac:Party>
    <cbc:EndpointID schemeID="EM">rechnung@beispiel.de</cbc:EndpointID>
    <cac:PostalAddress><cbc:StreetName>Hauptstr. 1</cbc:StreetName><cbc:CityName>Köln</cbc:CityName><cbc:PostalZone>50667</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
    <cac:PartyTaxScheme><cbc:CompanyID>DE123456789</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Muster GmbH</cbc:RegistrationName></cac:PartyLegalEntity>
    <cac:Contact><cbc:Name>Erika Muster</cbc:Name><cbc:Telephone>0221 123456</cbc:Telephone><cbc:ElectronicMail>erika@beispiel.de</cbc:ElectronicMail></cac:Contact>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cbc:EndpointID schemeID="EM">eingang@beispiel.org</cbc:EndpointID>
    <cac:PostalAddress><cbc:CityName>Berlin</cbc:CityName><cbc:PostalZone>10115</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
    <cac:PartyLegalEntity><cbc:RegistrationName>Kunde AG</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:Delivery><cbc:ActualDeliveryDate>2026-01-10</cbc:ActualDeliveryDate></cac:Delivery>
  <cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>DE02120300000000202051</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:PaymentTerms><cbc:Note>Zahlbar in 14 Tagen</cbc:Note></cac:PaymentTerms>
  <cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Rabatt</cbc:AllowanceChargeReason><cbc:Amount currencyID="EUR">10.00</cbc:Amount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">45.60</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">240.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">45.60</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">250.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="EUR">240.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">285.60</cbc:TaxInclusiveAmount><cbc:AllowanceTotalAmount currencyID="EUR">10.00</cbc:AllowanceTotalAmount><cbc:PayableAmount currencyID="EUR">285.60</cbc:PayableAmount></cac:LegalMonetaryTotal>${ublLine(1, 2, '100.00', '200.00')}${ublLine(2, 1, '50.00', '50.00')}
</Invoice>`

const ciiLine = (id: number, quantity: number, price: string, net: string) => `
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>${id}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>Beratung ${id}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${price}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="HUR">${quantity}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${net}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`

export const cii = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${xrechnung}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>RE-1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20260115</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>${ciiLine(1, 2, '100.00', '200.00')}${ciiLine(2, 1, '50.00', '50.00')}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>04011000-12345-34</ram:BuyerReference>
      <ram:SellerTradeParty>
        <ram:Name>Muster GmbH</ram:Name>
        <ram:DefinedTradeContact><ram:PersonName>Erika Muster</ram:PersonName><ram:TelephoneUniversalCommunication><ram:CompleteNumber>0221 123456</ram:CompleteNumber></ram:TelephoneUniversalCommunication><ram:EmailURIUniversalCommunication><ram:URIID>erika@beispiel.de</ram:URIID></ram:EmailURIUniversalCommunication></ram:DefinedTradeContact>
        <ram:PostalTradeAddress><ram:PostcodeCode>50667</ram:PostcodeCode><ram:LineOne>Hauptstr. 1</ram:LineOne><ram:CityName>Köln</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="EM">rechnung@beispiel.de</ram:URIID></ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>Kunde AG</ram:Name>
        <ram:PostalTradeAddress><ram:PostcodeCode>10115</ram:PostcodeCode><ram:CityName>Berlin</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="EM">eingang@beispiel.org</ram:URIID></ram:URIUniversalCommunication>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery><ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">20260110</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent></ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>DE02120300000000202051</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:ApplicableTradeTax><ram:CalculatedAmount>45.60</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>240.00</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
      <ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>10.00</ram:ActualAmount><ram:Reason>Rabatt</ram:Reason><ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:CategoryTradeTax></ram:SpecifiedTradeAllowanceCharge>
      <ram:SpecifiedTradePaymentTerms><ram:Description>Zahlbar in 14 Tagen</ram:Description></ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>250.00</ram:LineTotalAmount><ram:AllowanceTotalAmount>10.00</ram:AllowanceTotalAmount><ram:TaxBasisTotalAmount>240.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">45.60</ram:TaxTotalAmount><ram:GrandTotalAmount>285.60</ram:GrandTotalAmount><ram:DuePayableAmount>285.60</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`

/** Replaces the first place, every place with a global expression; a change that finds nothing is a mistake in the table. */
function change(xml: string, ...swaps: [from: string | RegExp, to: string][]): string {
  return swaps.reduce((text, [from, to]) => {
    const next = text.replace(from, to)
    if (next === text) throw new Error(`Nicht gefunden: ${from}`)
    return next
  }, xml)
}
/** The whole invoice in another tax category, without tax; `reason` where the category needs one. */
const free = (xml: string, code: string, reason: string, percent = '0'): string => {
  const noTax = change(xml, [/>45\.60</g, '>0.00<'], [/>285\.60</g, '>240.00<'])
  const rate = (tag: string) => (percent ? `<${tag}>${percent}</${tag}>` : '')
  const moved = xml === cii
    ? change(noTax, [/<ram:CategoryCode>S<\/ram:CategoryCode><ram:RateApplicablePercent>19<\/ram:RateApplicablePercent>/g, `<ram:CategoryCode>${code}</ram:CategoryCode>${rate('ram:RateApplicablePercent')}`])
    : change(noTax, [/<cbc:ID>S<\/cbc:ID><cbc:Percent>19<\/cbc:Percent>/g, `<cbc:ID>${code}</cbc:ID>${rate('cbc:Percent')}`])
  if (!reason) return moved
  return xml === cii ? change(moved, ['<ram:BasisAmount>', `<ram:ExemptionReason>${reason}</ram:ExemptionReason><ram:BasisAmount>`]) : change(moved, [/(?<=<cac:TaxSubtotal>.*?)<cac:TaxScheme>/, `<cbc:TaxExemptionReason>${reason}</cbc:TaxExemptionReason><cac:TaxScheme>`])
}
const buyerVat = (xml: string) => (xml.includes('CrossIndustryInvoice')
  ? change(xml, [/(eingang@beispiel\.org<\/ram:URIID><\/ram:URIUniversalCommunication>)/, '$1<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">ATU12345678</ram:ID></ram:SpecifiedTaxRegistration>'])
  : change(xml, [/(<cbc:PostalZone>10115.*?<\/cac:PostalAddress>)/, '$1<cac:PartyTaxScheme><cbc:CompanyID>ATU12345678</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>']))
const as = (xml: string, id: string) => change(xml, [`>${xrechnung}<`, `>${id}<`])
const total = (name: string, value: string): [RegExp, string] => [new RegExp(`(?<=<ram:SpecifiedTradeSettlementHeaderMonetarySummation>.*<ram:${name}[^>]*>)[^<]*`), value]

/** What is wrong, the file, and every rule it breaks; warnings and hints carry their weight. */
export const cases: [what: string, xml: string, rules: string[]][] = [
  ['UBL ohne Fehler', ubl, []],
  ['CII ohne Fehler', cii, []],
  ['EN 16931 ohne die deutschen Pflichtangaben, UBL', change(as(ubl, core), [/<cac:Contact>.*<\/cac:Contact>/, ''], [/<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, '']), []],
  ['EN 16931 ohne die deutschen Pflichtangaben, CII', change(as(cii, core), [/<ram:DefinedTradeContact>.*<\/ram:DefinedTradeContact>/, ''], [/<ram:BuyerReference>.*<\/ram:BuyerReference>/, '']), []],
  ['Steuer um 10 Cent anders gerundet', change(ubl, [/45\.60/g, '45.70'], [/285\.60/g, '285.70']), []],

  ['Nummer leer', change(as(ubl, core), ['>RE-1<', '> <']), ['BR-02']],
  ['Name des Verkäufers fehlt', change(cii, ['<ram:Name>Muster GmbH</ram:Name>', '']), ['BR-06']],
  ['Land des Käufers fehlt', change(cii, [/(Berlin<\/ram:CityName>)<ram:CountryID>DE<\/ram:CountryID>/, '$1']), ['BR-11']],
  ['Menge ohne Einheit', change(ubl, [' unitCode="HUR"', '']), ['BR-23']],
  ['Preis negativ', change(ubl, ['>100.00</cbc:PriceAmount>', '>-100.00</cbc:PriceAmount>']), ['BR-27', 'PEPPOL-EN16931-R120 warning']],
  ['Zeitraum rückwärts', change(ubl, ['<cac:AccountingSupplierParty>', '<cac:InvoicePeriod><cbc:StartDate>2026-01-31</cbc:StartDate><cbc:EndDate>2026-01-01</cbc:EndDate></cac:InvoicePeriod><cac:AccountingSupplierParty>']), ['BR-29']],
  ['Nachlass ohne Grund', change(cii, ['<ram:Reason>Rabatt</ram:Reason>', '']), ['BR-33', 'BR-CO-21']],
  ['USt-IdNr. ohne Land', change(cii, ['>DE123456789<', '>123456789<']), ['BR-CO-09']],
  ['Überweisung ohne Konto', change(as(ubl, core), [/<cac:PayeeFinancialAccount>.*<\/cac:PayeeFinancialAccount>/, '']), ['BR-61']],
  ['Keine Aufstellung der Umsatzsteuer', change(cii, [/<ram:ApplicableTradeTax><ram:CalculatedAmount>.*?<\/ram:ApplicableTradeTax>/, '']), ['BR-CO-14', 'BR-CO-18', 'BR-S-01']],

  ['Summe der Positionen um 1 Cent falsch', change(ubl, ['>250.00<', '>250.01<']), ['BR-CO-10', 'BR-CO-13']],
  ['Summe der Nachlässe falsch', change(cii, total('AllowanceTotalAmount', '11.00')), ['BR-CO-11', 'BR-CO-13']],
  ['Nettobetrag falsch', change(cii, total('TaxBasisTotalAmount', '241.00')), ['BR-CO-13', 'BR-CO-15']],
  ['Summe der Steuer falsch', change(ubl, ['<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">45.60', '<cac:TaxTotal><cbc:TaxAmount currencyID="EUR">45.61']), ['BR-CO-14', 'BR-CO-15']],
  ['Bruttobetrag um 1 Cent falsch', change(ubl, ['>285.60</cbc:TaxInclusiveAmount>', '>285.61</cbc:TaxInclusiveAmount>']), ['BR-CO-15', 'BR-CO-16']],
  ['Fälliger Betrag falsch', change(cii, total('DuePayableAmount', '285.00')), ['BR-CO-16']],
  ['Steuer passt nicht zum Satz', change(ubl, [/45\.60/g, '55.60'], [/285\.60/g, '295.60']), ['BR-CO-17', 'BR-S-09']],
  ['Drei Nachkommastellen, UBL', change(ubl, ['>10.00</cbc:Amount>', '>10.000</cbc:Amount>']), ['BR-DEC-01', 'UBL-DT-01']],
  ['Drei Nachkommastellen, CII', change(cii, total('GrandTotalAmount', '285.600')), ['BR-DEC-14']],

  ['Nettobetrag der Kategorie S falsch', change(cii, ['<ram:BasisAmount>240.00', '<ram:BasisAmount>240.01']), ['BR-S-08']],
  ['Kategorie S ohne Steuernummer', change(ubl, [/<cac:PartyTaxScheme>.*<\/cac:PartyTaxScheme>/, '']), ['BR-CO-26', 'BR-DE-16', 'BR-S-02', 'BR-S-03']],
  ['Kategorie S mit Satz 0', free(ubl, 'S', ''), ['BR-S-05', 'BR-S-06']],
  ['Kategorie Z richtig', free(cii, 'Z', ''), []],
  ['Kategorie Z mit Grund', free(cii, 'Z', 'Nullsatz'), ['BR-Z-10']],
  ['Kategorie E ohne Grund', free(cii, 'E', ''), ['BR-E-10']],
  ['Kategorie E mit Satz 19', free(ubl, 'E', '§ 4 UStG', '19'), ['BR-CO-17', 'BR-E-05', 'BR-E-06']],
  ['Kategorie AE ohne USt-IdNr. des Käufers', free(ubl, 'AE', 'Reverse Charge'), ['BR-AE-02', 'BR-AE-03']],
  ['Kategorie AE richtig', buyerVat(free(cii, 'AE', 'Reverse Charge')), []],
  ['Kategorie K ohne Lieferland', buyerVat(free(ubl, 'K', 'Innergemeinschaftliche Lieferung')), ['BR-IC-12']],
  ['Kategorie G ohne Grund', free(cii, 'G', ''), ['BR-G-10']],
  ['Kategorie O mit Satz und USt-IdNr.', free(ubl, 'O', 'Nicht steuerbar'), ['BR-O-02', 'BR-O-03', 'BR-O-05', 'BR-O-06']],
  ['Kategorie O neben S', change(as(cii, core), ['<ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent>', '<ram:CategoryCode>O</ram:CategoryCode>']), ['BR-O-02', 'BR-S-08']],
  ['Kategorie L ohne Satz', free(ubl, 'L', '', ''), ['BR-48', 'BR-AF-05', 'BR-AF-06', 'BR-AF-09', 'BR-DE-14']],
  ['Kategorie M mit Grund', free(cii, 'M', 'Ceuta'), ['BR-AG-10']],
  ['Kategorie B in Deutschland', change(ubl, [/<cbc:ID>S<\/cbc:ID>/, '<cbc:ID>B</cbc:ID>']), ['BR-B-01', 'BR-B-02', 'BR-S-08']],

  ['Rechnungsart unbekannt', change(ubl, ['>380<', '>999<']), ['BR-CL-01', 'BR-DE-17 warning']],
  ['Währung unbekannt', change(cii, ['>EUR</ram:InvoiceCurrencyCode>', '>EUX</ram:InvoiceCurrencyCode>']), ['BR-CL-04', 'BR-CO-15', 'PEPPOL-EN16931-R054']],
  ['Land unbekannt', change(ubl, ['>DE</cbc:IdentificationCode>', '>XX</cbc:IdentificationCode>']), ['BR-CL-14']],
  ['Zahlungsart unbekannt', change(cii, ['>58</ram:TypeCode>', '>580</ram:TypeCode>']), ['BR-CL-16']],
  ['Einheit unbekannt', change(cii, ['unitCode="HUR"', 'unitCode="Std"']), ['BR-CL-23 warning']],
  ['Art der Adresse unbekannt', change(ubl, ['schemeID="EM"', 'schemeID="MAIL"']), ['BR-CL-25']],

  ['Ansprechpartner und Leitweg-ID fehlen', change(ubl, [/<cac:Contact>.*<\/cac:Contact>/, ''], [/<cbc:BuyerReference>.*<\/cbc:BuyerReference>/, '']), ['BR-DE-15', 'BR-DE-2']],
  ['Zahlungsanweisung und Orte fehlen', change(cii, [/<ram:SpecifiedTradeSettlementPaymentMeans>.*<\/ram:SpecifiedTradeSettlementPaymentMeans>/, ''], [/<ram:CityName>.*?<\/ram:CityName>/g, '']), ['BR-DE-1', 'BR-DE-3', 'BR-DE-8']],
  ['Skonto falsch geschrieben', change(ubl, ['Zahlbar in 14 Tagen', '#SKONTO#TAGE=14#PROZENT=2#\n']), ['BR-DE-18']],
  ['IBAN mit Tippfehler, seltene Rechnungsart, kurze Telefonnummer, keine E-Mail', change(ubl, ['202051', '202052'], ['>380<', '>751<'], ['0221 123456', '12'], ['erika@beispiel.de', 'erika']), ['BR-DE-17 warning', 'BR-DE-19 warning', 'BR-DE-27 warning', 'BR-DE-28 warning']],
  ['Überweisung mit Lastschrift', change(ubl, ['</cac:PayeeFinancialAccount>', '</cac:PayeeFinancialAccount><cac:PaymentMandate><cbc:ID>M-1</cbc:ID></cac:PaymentMandate>']), ['BR-DE-23-b', 'BR-DE-30', 'BR-DE-31']],
  ['Kein Lieferdatum', change(cii, [/<ram:ActualDeliverySupplyChainEvent>.*<\/ram:ActualDeliverySupplyChainEvent>/, '']), ['BR-DE-TMP-32 info']],
  ['Datum mit Zeitzone', change(ubl, ['2026-01-15', '2026-01-15Z']), ['BR-TMP-6 warning']],
  ['Geschäftsprozess fehlt, Adresse des Käufers fehlt', change(cii, [/<ram:BusinessProcess.*<\/ram:BusinessProcessSpecifiedDocumentContextParameter>/, ''], [/<ram:URIUniversalCommunication><ram:URIID schemeID="EM">eingang.*?<\/ram:URIUniversalCommunication>/, '']), ['PEPPOL-EN16931-R001', 'PEPPOL-EN16931-R010']],
  ['Nachlass mit Grundbetrag ohne Prozentsatz, leeres Element', change(cii, ['<ram:ActualAmount>10.00', '<ram:BasisAmount>250.00</ram:BasisAmount><ram:ActualAmount>10.00'], ['Hauptstr. 1', '']), ['PEPPOL-EN16931-R008', 'PEPPOL-EN16931-R042']],
  ['Menge mal Preis stimmt nicht', change(ubl, ['>100.00</cbc:PriceAmount>', '>90.00</cbc:PriceAmount>']), ['PEPPOL-EN16931-R120 warning']],

  ['Erweiterung ohne Fehler', as(ubl, extension), []],
  ['Erweiterung mit Zahlung an Dritte', change(as(ubl, extension), ['<cac:AllowanceCharge>', '<cac:PrepaidPayment><cbc:ID>1</cbc:ID><cbc:PaidAmount currencyID="USD">5.00</cbc:PaidAmount></cac:PrepaidPayment><cac:AllowanceCharge>']), ['BR-DEX-09', 'BR-DEX-12', 'BR-DEX-14']],
  ['Saubere Fahrzeuge ohne Vertrag und Fahrzeug', as(cii, vehicles), ['BR-DE-CVD-01', 'BR-DE-CVD-02', 'BR-DE-CVD-03']],

  ['Zwei Zahlungsbedingungen', change(ubl, [/(<cac:PaymentTerms>.*<\/cac:PaymentTerms>)/, '$1$1']), ['UBL-SR-05']],
  ['Unterposition außerhalb der Erweiterung', change(ubl, ['</cac:Price>', `</cac:Price><cac:SubInvoiceLine><cbc:ID>1.1</cbc:ID><cbc:InvoicedQuantity unitCode="HUR">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">200.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Teil</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">200.00</cbc:PriceAmount></cac:Price></cac:SubInvoiceLine>`]), ['UBL-CR-646']],
  ['Verschiedene Zahlungsarten', change(cii, [/(<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>)58(.*<\/ram:SpecifiedTradeSettlementPaymentMeans>)/, '$158$2$130$2']), ['CII-SR-467']],
  ['Steuerart ist nicht VAT', change(cii, ['<ram:TypeCode>VAT</ram:TypeCode>', '<ram:TypeCode>GST</ram:TypeCode>']), ['BR-CO-04', 'CII-DT-037']],
  ['Betrag mit Komma', change(ubl, ['>285.60</cbc:PayableAmount>', '>285,60</cbc:PayableAmount>']), ['XSD']],
  ['Elemente vertauscht', change(cii, [/(<ram:ID>RE-1<\/ram:ID>)(<ram:TypeCode>380<\/ram:TypeCode>)/, '$2$1']), ['XSD']],
  ['Unbekanntes Element', change(ubl, ['<cbc:DueDate>', '<cbc:Faellig>ja</cbc:Faellig><cbc:DueDate>']), ['XSD']],
]
