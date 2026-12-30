import { type Address, type Charge, find, type Invoice, type Line, type Party, type Payment, type Period, type Tax, truth } from './model.ts'
import type { XmlElement } from './xml.ts'

const settlementPath = 'SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement'
const agreementPath = 'SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement'
const deliveryPath = 'SupplyChainTradeTransaction/ApplicableHeaderTradeDelivery'

const tax = (node: XmlElement): Tax => {
  const codes = find(node, 'CategoryCode')
  return { node, codes, code: codes[0]?.text ?? '', vat: find(node, 'TypeCode').some((e) => e.text.toUpperCase() === 'VAT'), rate: find(node, 'RateApplicablePercent') }
}
const address = (node: XmlElement): Address => ({ node, city: find(node, 'CityName'), zip: find(node, 'PostcodeCode'), country: find(node, 'CountryID') })
const day = (node: XmlElement | undefined, path: string) => find(node, `${path}/DateTimeString`)
const period = (node: XmlElement): Period => ({ node, line: node.parent?.name === 'SpecifiedLineTradeSettlement', start: find(node, 'StartDateTime'), end: find(node, 'EndDateTime'), code: [] })

function charge(node: XmlElement): Charge {
  const indicator = find(node, 'ChargeIndicator/Indicator')
  const parent = node.parent?.name
  return {
    node, level: parent === 'ApplicableHeaderTradeSettlement' ? 'document' : parent === 'SpecifiedLineTradeSettlement' ? 'line' : 'price', charge: truth(indicator), spelled: /^(true|false)$/.test(indicator[0]?.text ?? ''), amount: find(node, 'ActualAmount'), base: find(node, 'BasisAmount'), percent: find(node, 'CalculationPercent'),
    reason: find(node, 'Reason'), reasonCode: find(node, 'ReasonCode'), taxes: find(node, 'CategoryTradeTax').map(tax),
  }
}

function party(node: XmlElement | undefined): Party {
  const registrations = find(node, 'SpecifiedTaxRegistration/ID')
  const contact = find(node, 'DefinedTradeContact')[0]
  const place = find(node, 'PostalTradeAddress')[0]
  return {
    node, name: find(node, 'Name'), shortName: find(node, 'Name'), ids: [...find(node, 'ID'), ...find(node, 'GlobalID')], legalIds: find(node, 'SpecifiedLegalOrganization/ID'),
    vat: registrations.filter((r) => r.attrs.schemeID === 'VA'), tax: registrations.filter((r) => r.attrs.schemeID === 'VA' || r.attrs.schemeID === 'FC'),
    address: place && address(place), endpoints: find(node, 'URIUniversalCommunication/URIID'),
    contact: contact && { node: contact, name: [...find(contact, 'PersonName'), ...find(contact, 'DepartmentName')], phone: find(contact, 'TelephoneUniversalCommunication/CompleteNumber'), email: find(contact, 'EmailURIUniversalCommunication/URIID') },
  }
}

function payment(node: XmlElement): Payment {
  return {
    node, code: find(node, 'TypeCode'), accounts: find(node, 'PayeePartyCreditorFinancialAccount').map((a) => ({ node: a, id: [...find(a, 'IBANID'), ...find(a, 'ProprietaryID')], iban: find(a, 'IBANID') })),
    cards: find(node, 'ApplicableTradeSettlementFinancialCard').map((c) => ({ node: c, number: find(c, 'ID') })), payerIban: find(node, 'PayerPartyDebtorFinancialAccount/IBANID'),
  }
}

function line(node: XmlElement): Line {
  const net = find(node, 'SpecifiedLineTradeAgreement/NetPriceProductTradePrice')[0]
  const gross = find(node, 'SpecifiedLineTradeAgreement/GrossPriceProductTradePrice')[0]
  const settlement = find(node, 'SpecifiedLineTradeSettlement')[0]
  return {
    node, id: find(node, 'AssociatedDocumentLineDocument/LineID'), quantity: find(node, 'SpecifiedLineTradeDelivery/BilledQuantity'), net: find(settlement, 'SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount'), name: find(node, 'SpecifiedTradeProduct/Name'), price: find(net, 'ChargeAmount'), grossPrice: find(gross, 'ChargeAmount'),
    priceQuantity: [...find(net, 'BasisQuantity'), ...find(gross, 'BasisQuantity')], taxes: find(settlement, 'ApplicableTradeTax').map(tax), charges: find(settlement, 'SpecifiedTradeAllowanceCharge').map(charge), standardId: find(node, 'SpecifiedTradeProduct/GlobalID'), classCodes: find(node, 'SpecifiedTradeProduct/DesignatedProductClassification/ClassCode'),
    periods: find(settlement, 'BillingSpecifiedPeriod').map(period),
  }
}

export function readCii(root: XmlElement, elements: XmlElement[], named: Invoice['named']): Invoice {
  const settlement = find(root, settlementPath)[0]
  const agreement = find(root, agreementPath)[0]
  const delivery = find(root, deliveryPath)[0]
  const everyCharge = [...named('SpecifiedTradeAllowanceCharge'), ...named('AppliedTradeAllowanceCharge')].map(charge)
  const breakdown = find(settlement, 'ApplicableTradeTax').map((node) => ({ node, base: find(node, 'BasisAmount'), amount: find(node, 'CalculatedAmount'), tax: tax(node), reason: find(node, 'ExemptionReason'), reasonCode: find(node, 'ExemptionReasonCode') }))
  const issued = day(root, 'ExchangedDocument/IssueDateTime')
  return {
    syntax: 'cii', root, elements, named, specification: find(root, 'ExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID'), process: find(root, 'ExchangedDocumentContext/BusinessProcessSpecifiedDocumentContextParameter/ID'), number: find(root, 'ExchangedDocument/ID'), issueDate: issued.filter((d) => d.attrs.format === '102'), typeCode: find(root, 'ExchangedDocument/TypeCode'),
    currency: find(settlement, 'InvoiceCurrencyCode'), taxCurrency: find(settlement, 'TaxCurrencyCode'), buyerReference: find(agreement, 'BuyerReference'), terms: find(settlement, 'SpecifiedTradePaymentTerms/Description'),
    seller: party(find(agreement, 'SellerTradeParty')[0]), sellerGroup: find(agreement, 'SellerTradeParty')[0], buyer: party(find(agreement, 'BuyerTradeParty')[0]), representatives: named('SellerTaxRepresentativeTradeParty').map(party),
    payees: named('PayeeTradeParty').map((node) => ({ node, name: find(node, 'Name'), ids: find(node, 'ID'), legalIds: find(node, 'SpecifiedLegalOrganization/ID') })),
    deliveryDate: day(delivery, 'ActualDeliverySupplyChainEvent/OccurrenceDateTime'), deliveryAddresses: find(delivery, 'ShipToTradeParty/PostalTradeAddress').map(address), periods: named('BillingSpecifiedPeriod').map(period),
    payments: named('SpecifiedTradeSettlementPaymentMeans').map(payment), documents: named('AdditionalReferencedDocument').map((node) => ({ node, id: find(node, 'IssuerAssignedID') })), preceding: find(settlement, 'InvoiceReferencedDocument').map((node) => ({ node, id: find(node, 'IssuerAssignedID') })),
    everyCharge, charges: everyCharge.filter((c) => c.level === 'document'),
    breakdown, everyBreakdown: breakdown,
    lineTaxes: named('ApplicableTradeTax').filter((node) => node.parent?.name === 'SpecifiedLineTradeSettlement').map(tax),
    totals: named('SpecifiedTradeSettlementHeaderMonetarySummation').map((node) => ({
      node, lines: find(node, 'LineTotalAmount'), allowances: find(node, 'AllowanceTotalAmount'), charges: find(node, 'ChargeTotalAmount'), net: find(node, 'TaxBasisTotalAmount'), gross: find(node, 'GrandTotalAmount'), prepaid: find(node, 'TotalPrepaidAmount'), rounding: find(node, 'RoundingAmount'), payable: find(node, 'DuePayableAmount'),
    })),
    taxTotals: find(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation/TaxTotalAmount'), lines: named('IncludedSupplyChainTradeLineItem').map(line), subLines: [],
    attributes: named('ApplicableProductCharacteristic').map((node) => ({ node, name: find(node, 'Description'), value: find(node, 'Value') })),
    vatIds: named('SpecifiedTaxRegistration').flatMap((node) => find(node, 'ID')).filter((id) => id.attrs.schemeID === 'VA').map((node) => ({ node, id: [node] })),
  }
}
