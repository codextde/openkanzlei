import { XMLParser } from 'fast-xml-parser'
import { isDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'

/** Reads XRechnung and ZUGFeRD/Factur-X (all profiles, also ZUGFeRD 1.0) into one structure. */
export interface EInvoice {
  syntax: 'cii' | 'ubl'
  /** "XRechnung 3.0", "ZUGFeRD Basic", … */
  profile: string
  profileId: string
  /** UNTDID 1001: 380 invoice, 381 credit note, 384 correction, 389 self-billed. */
  typeCode: string
  credit: boolean
  number: string
  issueDate: string
  currency: string
  deliveryDate: string
  periodStart: string
  periodEnd: string
  dueDate: string
  terms: string
  skonto: { days: number; percent: number }[]
  buyerReference: string
  orderNumber: string
  contractNumber: string
  precedingNumber: string
  seller: EParty
  buyer: EParty
  lines: ELine[]
  adjustments: EAdjustment[]
  taxes: ETax[]
  totals: ETotals
  payment: { code: string; iban: string; bic: string; holder: string; reference: string; mandate: string; creditorId: string }
  notes: string[]
}
export interface EParty {
  name: string
  street: string
  zip: string
  city: string
  country: string
  vatId: string
  taxNumber: string
  /** Seller number at the buyer or register number. */
  id: string
  contact: string
  phone: string
  email: string
}
export interface ELine {
  id: string
  name: string
  details: string
  quantity: number | null
  unit: string
  /** In currency units, may have more than two decimals. */
  price: number | null
  net: Cents
  category: string
  rate: number
}
export interface EAdjustment {
  label: string
  charge: boolean
  amount: Cents
  category: string
  rate: number
}
export interface ETax {
  /** UNCL 5305: S, Z, E, AE, K, G, O. */
  category: string
  rate: number
  base: Cents
  tax: Cents
  reason: string
}
export interface ETotals {
  lines: Cents
  net: Cents
  tax: Cents
  gross: Cents
  prepaid: Cents
  payable: Cents
}

type Node = { [key: string]: unknown }

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, parseAttributeValue: false, trimValues: true, htmlEntities: true })

const list = (value: unknown): Node[] => (value === undefined || value === null || value === '' ? [] : (Array.isArray(value) ? value : [value]).map((v) => (typeof v === 'object' ? (v as Node) : { '#text': v })))
/** Follows a path; every step may name alternatives: "A|B/C". Takes the first of repeated elements. */
function all(node: Node | undefined, path: string): Node[] {
  let nodes: Node[] = node ? [node] : []
  for (const step of path.split('/')) nodes = nodes.flatMap((n) => step.split('|').map((name) => list(n[name])).find((l) => l.length > 0) ?? [])
  return nodes
}
const at = (node: Node | undefined, path: string): Node | undefined => all(node, path)[0]
const value = (node: Node | undefined): string => String(node?.['#text'] ?? '').replace(/\s+/g, ' ').trim()
const text = (node: Node | undefined, path: string): string => value(at(node, path))
const decimal = (raw: string): number | null => (/^[-+]?\d*\.?\d+$/.test(raw) ? Number(raw) : null)
const cents = (raw: string): Cents => round((decimal(raw) ?? 0) * 100)
const rate = (raw: string): number => decimal(raw) ?? 0
/** Some issuers give the time of supply only per line. */
function span(head: [string, string], lines: [string, string][]): { periodStart: string; periodEnd: string } {
  if (head[0] || head[1]) return { periodStart: head[0], periodEnd: head[1] }
  return { periodStart: lines.map((l) => l[0]).filter(Boolean).sort()[0] ?? '', periodEnd: lines.map((l) => l[1]).filter(Boolean).sort().at(-1) ?? '' }
}
const yes = (raw: string): boolean => raw === 'true' || raw === '1'

/** "20261112", "2026-11-12", "2026-11-12T00:00:00" -> ISO. */
function day(raw: string): string {
  const digits = raw.replace(/-/g, '').slice(0, 8)
  const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  return isDate(date) ? date : ''
}

const profiles: [RegExp, string][] = [
  [/xrechnung.*?_?(\d\.\d)/i, 'XRechnung'],
  [/extended/i, 'ZUGFeRD Extended'],
  [/minimum/i, 'ZUGFeRD Minimum'],
  [/basicwl/i, 'ZUGFeRD Basic WL'],
  [/basic/i, 'ZUGFeRD Basic'],
  [/comfort/i, 'ZUGFeRD Comfort'],
  [/peppol/i, 'Peppol BIS Billing'],
  [/en16931/i, 'EN 16931'],
]
function profileName(id: string): string {
  for (const [pattern, name] of profiles) {
    const match = id.match(pattern)
    if (match) return match[1] ? `${name} ${match[1]}` : name
  }
  return 'E-Rechnung'
}

/** XRechnung carries cash discount as "#SKONTO#TAGE=14#PROZENT=2.00#" inside the payment terms. */
function skontoIn(terms: string): EInvoice['skonto'] {
  return [...terms.matchAll(/#SKONTO#TAGE=(\d+)#PROZENT=(\d+(?:\.\d+)?)/g)].map((m) => ({ days: Number(m[1]), percent: Number(m[2]) }))
}
const plainTerms = (terms: string) => terms.replace(/#SKONTO#[^\s]*#/g, '').trim()

export class EInvoiceError extends Error {}

/** Quick look without parsing: is this one of our two syntaxes? */
export const looksLikeEInvoice = (xml: string): boolean => /<(?:\w+:)?(CrossIndustryInvoice|CrossIndustryDocument|Invoice|CreditNote)[\s>]/.test(xml.slice(0, 20_000)) && /crossindustry|oasis:names:specification:ubl|ferd/i.test(xml.slice(0, 20_000))

export function parseEInvoice(xml: string): EInvoice {
  // Entities of its own could blow up a document; no e-invoice needs a DOCTYPE.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new EInvoiceError('Die XML-Datei enthält eine DOCTYPE-Angabe und wird deshalb nicht gelesen.')
  let root: Node
  try {
    root = parser.parse(xml.replace(/^\uFEFF/, '')) as Node
  } catch {
    throw new EInvoiceError('Die XML-Datei ist beschädigt.')
  }
  const cii = at(root, 'CrossIndustryInvoice|CrossIndustryDocument')
  if (cii) return readCii(cii)
  const ubl = at(root, 'Invoice|CreditNote')
  if (ubl) return readUbl(ubl, Boolean(root.CreditNote))
  throw new EInvoiceError('Diese XML-Datei ist keine E-Rechnung (weder UBL noch CII).')
}

function ciiParty(node: Node | undefined): EParty {
  const address = at(node, 'PostalTradeAddress')
  const contact = at(node, 'DefinedTradeContact')
  const registrations = all(node, 'SpecifiedTaxRegistration').flatMap((r) => all(r, 'ID'))
  const tax = (scheme: string) => value(registrations.find((r) => r['@schemeID'] === scheme))
  return {
    name: text(node, 'Name'), street: [text(address, 'LineOne'), text(address, 'LineTwo')].filter(Boolean).join(', '), zip: text(address, 'PostcodeCode'), city: text(address, 'CityName'), country: text(address, 'CountryID') || 'DE',
    vatId: tax('VA').replace(/\s/g, ''), taxNumber: tax('FC'), id: text(node, 'GlobalID|ID') || text(node, 'SpecifiedLegalOrganization/ID'),
    contact: text(contact, 'PersonName|DepartmentName'), phone: text(contact, 'TelephoneUniversalCommunication/CompleteNumber'), email: text(contact, 'EmailURIUniversalCommunication/URIID') || text(node, 'URIUniversalCommunication/URIID'),
  }
}

const ciiPeriod = (settlement: Node | undefined): [string, string] => [day(text(settlement, 'BillingSpecifiedPeriod/StartDateTime/DateTimeString')), day(text(settlement, 'BillingSpecifiedPeriod/EndDateTime/DateTimeString'))]
const ublPeriod = (node: Node): [string, string] => [day(text(node, 'InvoicePeriod/StartDate')), day(text(node, 'InvoicePeriod/EndDate'))]

function readCii(root: Node): EInvoice {
  const context = at(root, 'ExchangedDocumentContext|SpecifiedExchangedDocumentContext')
  const head = at(root, 'ExchangedDocument|HeaderExchangedDocument')
  const trade = at(root, 'SupplyChainTradeTransaction|SpecifiedSupplyChainTradeTransaction')
  const agreement = at(trade, 'ApplicableHeaderTradeAgreement|ApplicableSupplyChainTradeAgreement')
  const delivery = at(trade, 'ApplicableHeaderTradeDelivery|ApplicableSupplyChainTradeDelivery')
  const settlement = at(trade, 'ApplicableHeaderTradeSettlement|ApplicableSupplyChainTradeSettlement')
  const sums = at(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation|SpecifiedTradeSettlementMonetarySummation')
  const profileId = text(context, 'GuidelineSpecifiedDocumentContextParameter/ID')
  const typeCode = text(head, 'TypeCode')
  const termNodes = all(settlement, 'SpecifiedTradePaymentTerms')
  const terms = termNodes.map((t) => all(t, 'Description').map(value).join(' ')).filter(Boolean).join(' ')
  const means = at(settlement, 'SpecifiedTradeSettlementPaymentMeans')
  const taxNodes = (node: Node | undefined, path: string) => {
    const t = at(node, path)
    return { category: text(t, 'CategoryCode') || 'S', rate: rate(text(t, 'RateApplicablePercent|ApplicablePercent')) }
  }
  const taxes = all(settlement, 'ApplicableTradeTax').map((t): ETax => ({ category: text(t, 'CategoryCode') || 'S', rate: rate(text(t, 'RateApplicablePercent|ApplicablePercent')), base: cents(text(t, 'BasisAmount')), tax: cents(text(t, 'CalculatedAmount')), reason: text(t, 'ExemptionReason') || exemptions[text(t, 'ExemptionReasonCode').toUpperCase()] || '' }))
  const currency = text(settlement, 'InvoiceCurrencyCode') || 'EUR'
  const taxTotals = all(sums, 'TaxTotalAmount')
  return {
    syntax: 'cii', profile: profileName(profileId), profileId, typeCode, credit: typeCode === '381',
    number: text(head, 'ID'), issueDate: day(text(head, 'IssueDateTime/DateTimeString')), currency,
    deliveryDate: day(text(delivery, 'ActualDeliverySupplyChainEvent/OccurrenceDateTime/DateTimeString')),
    ...span(ciiPeriod(settlement), all(trade, 'IncludedSupplyChainTradeLineItem/SpecifiedLineTradeSettlement').map(ciiPeriod)),
    dueDate: day(termNodes.map((t) => text(t, 'DueDateDateTime/DateTimeString')).find(Boolean) ?? ''), terms: plainTerms(terms),
    skonto: [...skontoIn(terms), ...termNodes.flatMap((t) => all(t, 'ApplicableTradePaymentDiscountTerms')).flatMap((d) => (text(d, 'BasisPeriodMeasure') && text(d, 'CalculationPercent') ? [{ days: Math.round(rate(text(d, 'BasisPeriodMeasure'))), percent: rate(text(d, 'CalculationPercent')) }] : []))],
    buyerReference: text(agreement, 'BuyerReference'), orderNumber: text(agreement, 'BuyerOrderReferencedDocument/IssuerAssignedID|ID'), contractNumber: text(agreement, 'ContractReferencedDocument/IssuerAssignedID|ID'),
    precedingNumber: text(settlement, 'InvoiceReferencedDocument/IssuerAssignedID|ID'),
    seller: ciiParty(at(agreement, 'SellerTradeParty')), buyer: ciiParty(at(agreement, 'BuyerTradeParty')),
    lines: all(trade, 'IncludedSupplyChainTradeLineItem').flatMap((line): ELine[] => {
      const lineSettlement = at(line, 'SpecifiedLineTradeSettlement|SpecifiedSupplyChainTradeSettlement')
      const name = text(line, 'SpecifiedTradeProduct/Name')
      const net = text(lineSettlement, 'SpecifiedTradeSettlementLineMonetarySummation|SpecifiedTradeSettlementMonetarySummation/LineTotalAmount')
      if (!name && !net) return []
      const quantity = at(line, 'SpecifiedLineTradeDelivery|SpecifiedSupplyChainTradeDelivery/BilledQuantity')
      return [{
        id: text(line, 'AssociatedDocumentLineDocument/LineID'), name, details: text(line, 'SpecifiedTradeProduct/Description'), quantity: decimal(value(quantity)), unit: String(quantity?.['@unitCode'] ?? ''),
        price: decimal(text(line, 'SpecifiedLineTradeAgreement|SpecifiedSupplyChainTradeAgreement/NetPriceProductTradePrice/ChargeAmount')), net: cents(net), ...taxNodes(lineSettlement, 'ApplicableTradeTax'),
      }]
    }),
    adjustments: [
      ...all(settlement, 'SpecifiedTradeAllowanceCharge').map((a): EAdjustment => ({ label: text(a, 'Reason'), charge: yes(text(a, 'ChargeIndicator/Indicator')), amount: cents(text(a, 'ActualAmount')), ...taxNodes(a, 'CategoryTradeTax') })),
      ...all(settlement, 'SpecifiedLogisticsServiceCharge').map((a): EAdjustment => ({ label: text(a, 'Description'), charge: true, amount: cents(text(a, 'AppliedAmount')), ...taxNodes(a, 'AppliedTradeTax') })),
    ],
    taxes,
    totals: totals({
      lines: text(sums, 'LineTotalAmount'), net: text(sums, 'TaxBasisTotalAmount'), tax: value(taxTotals.find((t) => (t['@currencyID'] ?? currency) === currency) ?? taxTotals[0]), gross: text(sums, 'GrandTotalAmount'), prepaid: text(sums, 'TotalPrepaidAmount'), payable: text(sums, 'DuePayableAmount'),
    }),
    payment: {
      code: text(means, 'TypeCode'), iban: text(means, 'PayeePartyCreditorFinancialAccount/IBANID').replace(/\s/g, ''), holder: text(means, 'PayeePartyCreditorFinancialAccount/AccountName'), bic: text(means, 'PayeeSpecifiedCreditorFinancialInstitution/BICID'),
      reference: text(settlement, 'PaymentReference'), mandate: termNodes.map((t) => text(t, 'DirectDebitMandateID')).find(Boolean) ?? '', creditorId: text(settlement, 'CreditorReferenceID'),
    },
    notes: all(head, 'IncludedNote').map((n) => text(n, 'Content')).filter(Boolean),
  }
}

function ublParty(node: Node | undefined): EParty {
  const party = at(node, 'Party')
  const address = at(party, 'PostalAddress')
  const schemes = all(party, 'PartyTaxScheme')
  const scheme = (vat: boolean) => text(schemes.find((s) => (text(s, 'TaxScheme/ID') === 'VAT') === vat), 'CompanyID')
  return {
    name: text(party, 'PartyLegalEntity/RegistrationName') || text(party, 'PartyName/Name'), street: [text(address, 'StreetName'), text(address, 'AdditionalStreetName')].filter(Boolean).join(', '), zip: text(address, 'PostalZone'), city: text(address, 'CityName'), country: text(address, 'Country/IdentificationCode') || 'DE',
    vatId: scheme(true).replace(/\s/g, ''), taxNumber: scheme(false), id: text(party, 'PartyIdentification/ID') || text(party, 'PartyLegalEntity/CompanyID'),
    contact: text(party, 'Contact/Name'), phone: text(party, 'Contact/Telephone'), email: text(party, 'Contact/ElectronicMail') || (at(party, 'EndpointID')?.['@schemeID'] === 'EM' ? text(party, 'EndpointID') : ''),
  }
}

function readUbl(root: Node, creditNote: boolean): EInvoice {
  const profileId = text(root, 'CustomizationID')
  const typeCode = text(root, 'InvoiceTypeCode|CreditNoteTypeCode') || (creditNote ? '381' : '380')
  const terms = all(root, 'PaymentTerms').flatMap((t) => all(t, 'Note').map(value)).join(' ')
  const sums = at(root, 'LegalMonetaryTotal')
  const currency = text(root, 'DocumentCurrencyCode') || 'EUR'
  const taxTotals = all(root, 'TaxTotal')
  const main = taxTotals.find((t) => at(t, 'TaxSubtotal')) ?? taxTotals.find((t) => at(t, 'TaxAmount')?.['@currencyID'] === currency) ?? taxTotals[0]
  const means = at(root, 'PaymentMeans')
  const category = (node: Node | undefined, path: string) => ({ category: text(node, `${path}/ID`) || 'S', rate: rate(text(node, `${path}/Percent`)) })
  return {
    syntax: 'ubl', profile: profileName(profileId), profileId, typeCode, credit: creditNote || typeCode === '381',
    number: text(root, 'ID'), issueDate: day(text(root, 'IssueDate')), currency,
    deliveryDate: day(text(root, 'Delivery/ActualDeliveryDate')), ...span(ublPeriod(root), all(root, 'InvoiceLine|CreditNoteLine').map(ublPeriod)),
    dueDate: day(text(root, 'DueDate') || text(root, 'PaymentMeans/PaymentDueDate')), terms: plainTerms(terms), skonto: skontoIn(terms),
    buyerReference: text(root, 'BuyerReference'), orderNumber: text(root, 'OrderReference/ID'), contractNumber: text(root, 'ContractDocumentReference/ID'), precedingNumber: text(root, 'BillingReference/InvoiceDocumentReference/ID'),
    seller: ublParty(at(root, 'AccountingSupplierParty')), buyer: ublParty(at(root, 'AccountingCustomerParty')),
    lines: all(root, 'InvoiceLine|CreditNoteLine').map((line): ELine => {
      const quantity = at(line, 'InvoicedQuantity|CreditedQuantity')
      return {
        id: text(line, 'ID'), name: text(line, 'Item/Name'), details: text(line, 'Item/Description'), quantity: decimal(value(quantity)), unit: String(quantity?.['@unitCode'] ?? ''), price: decimal(text(line, 'Price/PriceAmount')),
        net: cents(text(line, 'LineExtensionAmount')), ...category(line, 'Item/ClassifiedTaxCategory'),
      }
    }),
    adjustments: all(root, 'AllowanceCharge').map((a): EAdjustment => ({ label: text(a, 'AllowanceChargeReason'), charge: yes(text(a, 'ChargeIndicator')), amount: cents(text(a, 'Amount')), ...category(a, 'TaxCategory') })),
    taxes: all(main, 'TaxSubtotal').map((t): ETax => ({ ...category(t, 'TaxCategory'), base: cents(text(t, 'TaxableAmount')), tax: cents(text(t, 'TaxAmount')), reason: text(t, 'TaxCategory/TaxExemptionReason') || exemptions[text(t, 'TaxCategory/TaxExemptionReasonCode').toUpperCase()] || '' })),
    totals: totals({ lines: text(sums, 'LineExtensionAmount'), net: text(sums, 'TaxExclusiveAmount'), tax: text(main, 'TaxAmount'), gross: text(sums, 'TaxInclusiveAmount'), prepaid: text(sums, 'PrepaidAmount'), payable: text(sums, 'PayableAmount') }),
    payment: {
      code: text(means, 'PaymentMeansCode'), iban: text(means, 'PayeeFinancialAccount/ID').replace(/\s/g, ''), holder: text(means, 'PayeeFinancialAccount/Name'), bic: text(means, 'PayeeFinancialAccount/FinancialInstitutionBranch/ID'),
      reference: text(means, 'PaymentID'), mandate: text(means, 'PaymentMandate/ID'), creditorId: all(root, 'AccountingSupplierParty/Party/PartyIdentification').map((p) => at(p, 'ID')).filter((id) => id?.['@schemeID'] === 'SEPA').map(value)[0] ?? '',
    },
    notes: all(root, 'Note').map((n) => value(n).replace(/^#[A-Z]{3}#/, '')).filter(Boolean),
  }
}

/** The small profiles leave sums out; what follows from the others is filled in. */
function totals(raw: Record<keyof ETotals, string>): ETotals {
  const tax = cents(raw.tax)
  const gross = raw.gross ? cents(raw.gross) : cents(raw.net) + tax
  const net = raw.net ? cents(raw.net) : gross - tax
  const prepaid = cents(raw.prepaid)
  return { lines: raw.lines ? cents(raw.lines) : net, net, tax, gross, prepaid, payable: raw.payable ? cents(raw.payable) : gross - prepaid }
}

/** Codes of the VATEX list that German invoices use. */
const exemptions: Record<string, string> = {
  'VATEX-EU-AE': 'Steuerschuldnerschaft des Leistungsempfängers', 'VATEX-EU-IC': 'Innergemeinschaftliche Lieferung', 'VATEX-EU-G': 'Ausfuhr', 'VATEX-EU-O': 'Nicht steuerbar', 'VATEX-EU-132': 'Steuerbefreit', 'VATEX-EU-D': 'Differenzbesteuerung', 'VATEX-EU-F': 'Differenzbesteuerung', 'VATEX-EU-I': 'Differenzbesteuerung', 'VATEX-EU-J': 'Differenzbesteuerung',
}

export const taxCategories: Record<string, string> = {
  S: 'Umsatzsteuer', Z: 'Nullsatz', E: 'Steuerfrei', AE: 'Steuerschuld beim Empfänger (§ 13b UStG)', K: 'Innergemeinschaftliche Lieferung', G: 'Ausfuhr', O: 'Nicht steuerbar', L: 'IGIC', M: 'IPSI',
}
