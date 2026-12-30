import { compactNumber } from '../checks.ts'
import { type Cents, formatCents } from '../money.ts'
import { el, xml, type XmlNode, type XmlValue } from '../xml.ts'
import { category, compute, type LineTotals, rateOf, type TaxTotals, type Totals } from './compute.ts'
import { cleanIban, cleanLeitwegId, cleanVatId, isLeitwegId, isSepaIban } from './ids.ts'
import type { Format, Invoice, InvoiceLine, InvoiceType, Party, Tax } from './types.ts'

export const guidelines: Record<Format, string> = {
  zugferd: 'urn:cen.eu:en16931:2017',
  xrechnung: 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
}
const typeCodes: Record<InvoiceType, string> = { invoice: '380', advance: '386', credit: '381', correction: '384' }

/** The invoice without surrounding blanks and characters XML does not allow; null becomes "". */
const cleaned = (invoice: Invoice): Invoice =>
  JSON.parse(JSON.stringify(invoice, (_, v: unknown) => (v === null ? '' : v)), (_, v: unknown) => (typeof v === 'string' ? v.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/\r\n?/g, '\n').trim() : v)) as Invoice

/** Leaves the element out when nothing is inside. */
const group = (tag: string, ...children: XmlValue[]): XmlNode | null => {
  const list = children.flat(3 as 1).filter((c) => c !== null && c !== undefined && c !== false)
  return list.length ? el(tag, null, ...list) : null
}
const line = (tag: string, value: string | null | undefined, attrs: Record<string, string> | null = null) => (value ? el(tag, attrs, value) : null)
const money = (cents: Cents) => (cents / 100).toFixed(2)
const unlessZero = (tag: string, cents: Cents) => (cents === 0 ? null : line(tag, money(cents)))
/** Cents with fractions as euros, at least two decimals. */
const price = (cents: number) => (cents / 100).toFixed(6).replace(/0{1,4}$/, '')
const plain = (n: number) => String(Number(n.toFixed(6)))
const day = (prefix: 'udt' | 'qdt', date: string | null | undefined) => (date ? el(`${prefix}:DateTimeString`, { format: '102' }, date.replaceAll('-', '')) : null)
const dated = (tag: string, date: string | null | undefined) => group(tag, day('udt', date))

const taxCategory = (tag: string, tax: Tax) =>
  group(tag, line('ram:TypeCode', 'VAT'), line('ram:CategoryCode', category(tax.kind)), tax.kind === 'O' ? null : line('ram:RateApplicablePercent', String(rateOf(tax))))
const indicator = (charge: boolean) => group('ram:ChargeIndicator', line('udt:Indicator', String(charge)))

const item = (l: InvoiceLine, t: LineTotals, index: number) =>
  group('ram:IncludedSupplyChainTradeLineItem',
    group('ram:AssociatedDocumentLineDocument', line('ram:LineID', String(index + 1))),
    group('ram:SpecifiedTradeProduct', line('ram:SellerAssignedID', l.articleNumber), line('ram:Name', l.name || l.details), l.name ? line('ram:Description', l.details) : null),
    group('ram:SpecifiedLineTradeAgreement', group('ram:NetPriceProductTradePrice', line('ram:ChargeAmount', price(t.unitPrice)))),
    group('ram:SpecifiedLineTradeDelivery', line('ram:BilledQuantity', plain(t.quantity), { unitCode: l.unit })),
    group('ram:SpecifiedLineTradeSettlement',
      taxCategory('ram:ApplicableTradeTax', l.tax),
      t.discount !== 0 && group('ram:SpecifiedTradeAllowanceCharge', indicator(false), line('ram:CalculationPercent', plain(l.discountPercent ?? 0)), line('ram:BasisAmount', money(t.net + t.discount)), line('ram:ActualAmount', money(t.discount)), line('ram:Reason', 'Rabatt')),
      group('ram:SpecifiedTradeSettlementLineMonetarySummation', line('ram:LineTotalAmount', money(t.net)))))

const address = (p: Party) =>
  group('ram:PostalTradeAddress', line('ram:PostcodeCode', p.zip), line('ram:LineOne', p.street || p.extra), p.street ? line('ram:LineTwo', p.extra) : null, line('ram:CityName', p.city), line('ram:CountryID', p.country || 'DE'))
const contact = (p: Party) =>
  group('ram:DefinedTradeContact', line('ram:PersonName', p.contact), group('ram:TelephoneUniversalCommunication', line('ram:CompleteNumber', p.phone)), group('ram:EmailURIUniversalCommunication', line('ram:URIID', p.email)))
const endpoint = (id: string | null | undefined, schemeID: string) => group('ram:URIUniversalCommunication', line('ram:URIID', id, { schemeID }))
const registration = (id: string | null | undefined, schemeID: 'VA' | 'FC') => group('ram:SpecifiedTaxRegistration', line('ram:ID', id, { schemeID }))

function seller(p: Party, withVatId: boolean) {
  const vatId = withVatId ? cleanVatId(p.vatId ?? '') : ''
  // Without a VAT number the rules want another identifier; the tax number is the one everybody has.
  const id = vatId || p.registerId ? '' : p.taxNumber || cleanVatId(p.vatId ?? '')
  return group('ram:SellerTradeParty', line('ram:ID', id), line('ram:Name', p.name), group('ram:SpecifiedLegalOrganization', line('ram:ID', p.registerId)), contact(p), address(p), endpoint(p.email, 'EM'), registration(p.taxNumber, 'FC'), registration(vatId, 'VA'))
}
const buyer = ({ buyer: p, customerNumber, buyerReference = '' }: Invoice, withVatId: boolean) =>
  group('ram:BuyerTradeParty', line('ram:ID', customerNumber), line('ram:Name', p.name), group('ram:SpecifiedLegalOrganization', line('ram:ID', p.registerId)), contact(p), address(p),
    isLeitwegId(buyerReference!) ? endpoint(cleanLeitwegId(buyerReference!), '0204') : endpoint(p.email, 'EM'), registration(withVatId ? cleanVatId(p.vatId ?? '') : '', 'VA'))

/** Deliveries within the EU have to name the place they went to. */
const delivery = (invoice: Invoice, totals: Totals) =>
  el('ram:ApplicableHeaderTradeDelivery', null,
    totals.taxes.some((t) => t.kind === 'K') && group('ram:ShipToTradeParty', line('ram:Name', invoice.buyer.name), address(invoice.buyer)),
    group('ram:ActualDeliverySupplyChainEvent', dated('ram:OccurrenceDateTime', invoice.deliveryDate)))

/** Nothing is left to pay for the buyer, so account details are not needed. */
export const isSettled = (invoice: Pick<Invoice, 'type'>, totals: Pick<Totals, 'due'>): boolean => invoice.type === 'credit' || totals.due <= 0

function paymentMeans(invoice: Invoice, totals: Totals, format: Format) {
  const { payment: p, currency } = invoice
  const means = (code: string, ...details: XmlValue[]) => group('ram:SpecifiedTradeSettlementPaymentMeans', line('ram:TypeCode', code), ...details)
  const settled = format === 'xrechnung' && isSettled(invoice, totals)
  // XRechnung wants a code in any case: 97 is offsetting between partners, 1 is not defined.
  const fallback = settled ? means(invoice.type === 'credit' ? '97' : '1') : null
  const iban = cleanIban(p.iban ?? '')
  switch (p.means) {
    case 'transfer':
      if (!iban && (settled || format === 'zugferd')) return fallback
      return means((currency || 'EUR') === 'EUR' && (!iban || isSepaIban(iban)) ? '58' : '30',
        group('ram:PayeePartyCreditorFinancialAccount', line('ram:IBANID', iban), line('ram:AccountName', p.holder)),
        group('ram:PayeeSpecifiedCreditorFinancialInstitution', line('ram:BICID', compactNumber(p.bic ?? ''))))
    case 'debit':
      return means('59', group('ram:PayerPartyDebtorFinancialAccount', line('ram:IBANID', iban)))
    case 'card':
      // XRechnung accepts 48 only with digits of the card number, which nobody prints.
      return format === 'xrechnung' ? means('ZZZ', line('ram:Information', 'Kartenzahlung')) : means('48')
    case 'online':
      return means('68')
    case 'cash':
      return means('10')
    case 'none':
      return fallback
  }
}

const taxSummary = (t: TaxTotals) =>
  group('ram:ApplicableTradeTax', line('ram:CalculatedAmount', money(t.amount)), line('ram:TypeCode', 'VAT'), line('ram:ExemptionReason', t.reason), line('ram:BasisAmount', money(t.basis)), line('ram:CategoryCode', category(t.kind)), line('ram:ExemptionReasonCode', t.reasonCode), line('ram:RateApplicablePercent', String(t.rate)))

const percentText = (n: number) => formatCents(Math.round(n * 100)).replace(/,?0+$/, '')

/** XRechnung reads cash discounts from lines like #SKONTO#TAGE=14#PROZENT=2.00#, each closed by a line break. */
function termsText(invoice: Invoice, format: Format): string {
  const terms = invoice.terms ?? ''
  const offers = (invoice.skonto ?? []).filter((s) => s.percent > 0 && s.percent < 100)
  if (format === 'xrechnung') {
    const codes = offers.map((s) => `#SKONTO#TAGE=${s.days}#PROZENT=${s.percent.toFixed(2)}#\n`).join('')
    const text = terms.replaceAll('#', '').trim()
    if (codes) return text ? `${text}\n${codes}` : codes
    if (text) return text
  } else {
    const written = /skonto/i.test(terms) ? [] : offers.map((s) => `${percentText(s.percent)} % Skonto bei Zahlung innerhalb von ${s.days} Tagen`)
    const text = [terms, ...written].filter(Boolean).join('\n')
    if (text) return text
  }
  return invoice.type === 'credit' && !invoice.dueDate ? 'Der Betrag wird Ihnen gutgeschrieben.' : ''
}

const settlement = (invoice: Invoice, totals: Totals, format: Format) => {
  const currencyID = invoice.currency || 'EUR'
  const foreign = currencyID !== 'EUR' && typeof invoice.taxInEuro === 'number'
  const { payment: p } = invoice
  return group('ram:ApplicableHeaderTradeSettlement',
    p.means === 'debit' ? line('ram:CreditorReferenceID', compactNumber(p.creditorId ?? '')) : null,
    p.means === 'transfer' ? line('ram:PaymentReference', invoice.number) : null,
    foreign ? line('ram:TaxCurrencyCode', 'EUR') : null,
    line('ram:InvoiceCurrencyCode', currencyID),
    paymentMeans(invoice, totals, format),
    ...totals.taxes.map(taxSummary),
    group('ram:BillingSpecifiedPeriod', dated('ram:StartDateTime', invoice.periodStart), dated('ram:EndDateTime', invoice.periodEnd)),
    ...totals.adjustments.filter((a) => a.amount !== 0).map((a) =>
      group('ram:SpecifiedTradeAllowanceCharge', indicator(a.charge), line('ram:ActualAmount', money(a.amount)), line('ram:Reason', a.label || (a.charge ? 'Zuschlag' : 'Rabatt')), taxCategory('ram:CategoryTradeTax', a.tax))),
    group('ram:SpecifiedTradePaymentTerms', line('ram:Description', termsText(invoice, format)), dated('ram:DueDateDateTime', invoice.dueDate), p.means === 'debit' ? line('ram:DirectDebitMandateID', p.mandate) : null),
    group('ram:SpecifiedTradeSettlementHeaderMonetarySummation',
      line('ram:LineTotalAmount', money(totals.lineTotal)),
      unlessZero('ram:ChargeTotalAmount', totals.chargeTotal),
      unlessZero('ram:AllowanceTotalAmount', totals.allowanceTotal),
      line('ram:TaxBasisTotalAmount', money(totals.net)),
      line('ram:TaxTotalAmount', money(totals.tax), { currencyID }),
      foreign ? line('ram:TaxTotalAmount', money(invoice.taxInEuro!), { currencyID: 'EUR' }) : null,
      line('ram:GrandTotalAmount', money(totals.gross)),
      unlessZero('ram:TotalPrepaidAmount', totals.prepaid),
      line('ram:DuePayableAmount', money(totals.due))),
    // The schema of XRechnung takes one reference; further ones belong into the note.
    ...(invoice.preceding ?? []).filter((r) => r.number).slice(0, format === 'xrechnung' ? 1 : undefined).map((r) => group('ram:InvoiceReferencedDocument', line('ram:IssuerAssignedID', r.number), group('ram:FormattedIssueDateTime', day('qdt', r.date)))))
}

/** UN/CEFACT Cross Industry Invoice for ZUGFeRD 2 (profile EN 16931) or XRechnung 3.0. */
export function buildCii(source: Invoice, format: Format = 'zugferd'): string {
  const invoice = cleaned(source)
  const totals = compute(invoice)
  // The rules forbid VAT numbers on invoices that are not subject to VAT.
  const withVatId = !totals.taxes.some((t) => t.kind === 'O')
  const reference = invoice.buyerReference ?? ''
  const ref = (tag: string, id: string | null | undefined) => group(tag, line('ram:IssuerAssignedID', id))
  const type = invoice.type === 'advance' && format === 'xrechnung' ? '380' : typeCodes[invoice.type]
  return xml(
    el('rsm:CrossIndustryInvoice', {
      'xmlns:rsm': 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100',
      'xmlns:qdt': 'urn:un:unece:uncefact:data:standard:QualifiedDataType:100',
      'xmlns:ram': 'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100',
      'xmlns:udt': 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100',
    },
      group('rsm:ExchangedDocumentContext',
        format === 'xrechnung' && group('ram:BusinessProcessSpecifiedDocumentContextParameter', line('ram:ID', 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0')),
        group('ram:GuidelineSpecifiedDocumentContextParameter', line('ram:ID', guidelines[format]))),
      group('rsm:ExchangedDocument', line('ram:ID', invoice.number), line('ram:TypeCode', type), dated('ram:IssueDateTime', invoice.issueDate), group('ram:IncludedNote', line('ram:Content', invoice.note))),
      group('rsm:SupplyChainTradeTransaction',
        ...invoice.lines.map((l, i) => item(l, totals.lines[i]!, i)),
        group('ram:ApplicableHeaderTradeAgreement',
          line('ram:BuyerReference', isLeitwegId(reference) ? cleanLeitwegId(reference) : reference),
          seller(invoice.seller, withVatId),
          buyer(invoice, withVatId),
          ref('ram:BuyerOrderReferencedDocument', invoice.orderNumber),
          ref('ram:ContractReferencedDocument', invoice.contractNumber),
          ...(invoice.attachments ?? []).map((a) => el('ram:AdditionalReferencedDocument', null, line('ram:IssuerAssignedID', a.id), line('ram:TypeCode', '916'), line('ram:Name', a.name),
            el('ram:AttachmentBinaryObject', { mimeCode: a.mime, filename: a.file }, a.data)))),
        delivery(invoice, totals),
        settlement(invoice, totals, format))),
  )
}
