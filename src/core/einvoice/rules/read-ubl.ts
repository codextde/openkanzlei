import { type Address, type Breakdown, type Charge, find, type Invoice, isVat, type Line, type Party, type Payment, type Period, type Tax, tidy, truth } from './model.ts'
import type { XmlElement } from './xml.ts'

const lineNames = ['InvoiceLine', 'CreditNoteLine']

const tax = (node: XmlElement): Tax => {
  const codes = find(node, 'ID')
  return { node, codes, code: tidy(codes[0]?.text), vat: isVat(find(node, 'TaxScheme/ID')), rate: find(node, 'Percent') }
}
const address = (node: XmlElement): Address => ({ node, city: find(node, 'CityName'), zip: find(node, 'PostalZone'), country: find(node, 'Country/IdentificationCode') })
const period = (node: XmlElement): Period => ({ node, line: lineNames.includes(node.parent?.name ?? ''), start: find(node, 'StartDate'), end: find(node, 'EndDate'), code: find(node, 'DescriptionCode') })

function charge(node: XmlElement): Charge {
  const parent = node.parent!
  return {
    node, level: parent.parent === null ? 'document' : parent.name === 'Price' ? 'price' : 'line', charge: truth(find(node, 'ChargeIndicator')), spelled: /^(true|false)$/.test(tidy(find(node, 'ChargeIndicator')[0]?.text)), amount: find(node, 'Amount'), base: find(node, 'BaseAmount'), percent: find(node, 'MultiplierFactorNumeric'),
    reason: find(node, 'AllowanceChargeReason'), reasonCode: find(node, 'AllowanceChargeReasonCode'), taxes: find(node, 'TaxCategory').map(tax),
  }
}

function party(node: XmlElement | undefined): Party {
  const schemes = find(node, 'PartyTaxScheme')
  const contact = find(node, 'Contact')[0]
  const place = find(node, 'PostalAddress')[0]
  return {
    node, name: find(node, 'PartyLegalEntity/RegistrationName'), shortName: find(node, 'PartyName/Name'), ids: find(node, 'PartyIdentification/ID'), legalIds: find(node, 'PartyLegalEntity/CompanyID'),
    vat: schemes.filter((s) => isVat(find(s, 'TaxScheme/ID'))).flatMap((s) => find(s, 'CompanyID')), tax: schemes.flatMap((s) => find(s, 'CompanyID')),
    address: place && address(place), endpoints: find(node, 'EndpointID'), contact: contact && { node: contact, name: find(contact, 'Name'), phone: find(contact, 'Telephone'), email: find(contact, 'ElectronicMail') },
  }
}

function payment(node: XmlElement): Payment {
  return {
    node, code: find(node, 'PaymentMeansCode'), accounts: find(node, 'PayeeFinancialAccount').map((a) => ({ node: a, id: find(a, 'ID'), iban: find(a, 'ID') })),
    cards: find(node, 'CardAccount').map((c) => ({ node: c, number: find(c, 'PrimaryAccountNumberID') })), payerIban: find(node, 'PaymentMandate/PayerFinancialAccount/ID'),
  }
}

function line(node: XmlElement): Line {
  return {
    node, id: find(node, 'ID'), quantity: [...find(node, 'InvoicedQuantity'), ...find(node, 'CreditedQuantity')], net: find(node, 'LineExtensionAmount'), name: find(node, 'Item/Name'), price: find(node, 'Price/PriceAmount'), grossPrice: find(node, 'Price/AllowanceCharge/BaseAmount'), priceQuantity: find(node, 'Price/BaseQuantity'),
    taxes: find(node, 'Item/ClassifiedTaxCategory').map(tax), charges: find(node, 'AllowanceCharge').map(charge), standardId: find(node, 'Item/StandardItemIdentification/ID'), classCodes: find(node, 'Item/CommodityClassification/ItemClassificationCode'), periods: find(node, 'InvoicePeriod').map(period),
  }
}

function breakdown(node: XmlElement): Breakdown {
  const category = find(node, 'TaxCategory')[0]
  return { node, base: find(node, 'TaxableAmount'), amount: find(node, 'TaxAmount'), tax: category && tax(category), reason: find(category, 'TaxExemptionReason'), reasonCode: find(category, 'TaxExemptionReasonCode') }
}

export function readUbl(root: XmlElement, elements: XmlElement[], named: Invoice['named']): Invoice {
  const everyCharge = named('AllowanceCharge').map(charge)
  const everyBreakdown = named('TaxSubtotal').filter((node) => node.parent?.name === 'TaxTotal').map(breakdown)
  return {
    syntax: 'ubl', root, elements, named, specification: find(root, 'CustomizationID'), process: find(root, 'ProfileID'), number: find(root, 'ID'), issueDate: find(root, 'IssueDate'), typeCode: [...find(root, 'InvoiceTypeCode'), ...find(root, 'CreditNoteTypeCode')], currency: find(root, 'DocumentCurrencyCode'), taxCurrency: find(root, 'TaxCurrencyCode'), buyerReference: find(root, 'BuyerReference'), terms: find(root, 'PaymentTerms/Note'),
    seller: party(find(root, 'AccountingSupplierParty/Party')[0]), sellerGroup: find(root, 'AccountingSupplierParty')[0], buyer: party(find(root, 'AccountingCustomerParty/Party')[0]), representatives: named('TaxRepresentativeParty').map((node) => ({ ...party(node), name: find(node, 'PartyName/Name') })),
    payees: named('PayeeParty').map((node) => ({ node, name: find(node, 'PartyName/Name'), ids: find(node, 'PartyIdentification/ID'), legalIds: find(node, 'PartyLegalEntity/CompanyID') })),
    deliveryDate: find(root, 'Delivery/ActualDeliveryDate'), deliveryAddresses: find(root, 'Delivery/DeliveryLocation/Address').map(address), periods: named('InvoicePeriod').map(period),
    payments: named('PaymentMeans').map(payment), documents: named('AdditionalDocumentReference').map((node) => ({ node, id: find(node, 'ID') })), preceding: named('BillingReference').map((node) => ({ node, id: find(node, 'InvoiceDocumentReference/ID') })),
    everyCharge, charges: everyCharge.filter((c) => c.level === 'document'),
    everyBreakdown, breakdown: everyBreakdown.filter((b) => b.node.parent!.parent === root),
    lineTaxes: named('ClassifiedTaxCategory').map(tax),
    totals: named('LegalMonetaryTotal').map((node) => ({
      node, lines: find(node, 'LineExtensionAmount'), allowances: find(node, 'AllowanceTotalAmount'), charges: find(node, 'ChargeTotalAmount'), net: find(node, 'TaxExclusiveAmount'), gross: find(node, 'TaxInclusiveAmount'), prepaid: find(node, 'PrepaidAmount'), rounding: find(node, 'PayableRoundingAmount'), payable: find(node, 'PayableAmount'),
    })),
    taxTotals: find(root, 'TaxTotal/TaxAmount'), lines: lineNames.flatMap(named).map(line), subLines: named('SubInvoiceLine').map(line),
    attributes: named('AdditionalItemProperty').map((node) => ({ node, name: find(node, 'Name'), value: find(node, 'Value') })),
    vatIds: named('PartyTaxScheme').filter((node) => isVat(find(node, 'TaxScheme/ID'))).map((node) => ({ node, id: find(node, 'CompanyID') })),
  }
}
