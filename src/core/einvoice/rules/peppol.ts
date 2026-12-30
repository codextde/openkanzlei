import { absolute, add, cents, compare, type Decimal, decimal, divide, equal, isZero, multiply, percentOf, show, subtract, sum, zero } from './decimal.ts'
import { type Charge, find, type Invoice, type Line, minusZero, numberOf, type Payment, some, textOf, tidy } from './model.ts'
import { apply, applyOnce, type Finding, type Rule } from './rule.ts'
import { where } from './business.ts'
import type { XmlElement } from './xml.ts'

/** Rules PEPPOL-EN16931-R…, which XRechnung has taken over since its Schematron 2.x. They run together with germany.ts. */

const isUbl = (i: Invoice) => i.syntax === 'ubl'
const one: Decimal = { digits: 1n, scale: 0 }
/** Rounding differences up to 0.02 are fine, for Hungarian forint up to 0.50. */
const slack = (i: Invoice): Decimal => ({ digits: i.currency[0]?.text === 'HUF' ? 50n : 2n, scale: 2 })
const close = (a: Decimal, b: Decimal, i: Invoice) => compare(absolute(subtract(a, b)), slack(i)) <= 0

const groups = (i: Invoice, withParts: boolean) => find(i.root, 'TaxTotal').filter((t) => some(find(t, 'TaxSubtotal')) === withParts)
const inCurrency = (i: Invoice, code: XmlElement[]) => i.taxTotals.filter((t) => t.attrs.currencyID === (isUbl(i) ? textOf(code) : code[0]?.text))
const other = (i: Invoice) => i.taxTotals.filter((t) => t.attrs.currencyID !== undefined && some(i.currency) && t.attrs.currencyID !== i.currency[0]!.text)

const head: Rule<Invoice>[] = [
  { id: 'PEPPOL-EN16931-R001', ok: (i) => some(i.process), text: 'Die Kennung des Geschäftsprozesses fehlt (BT-23). Üblich ist urn:fdc:peppol.eu:2017:poacc:billing:01:1.0.' },
  { id: 'PEPPOL-EN16931-R005', ok: (i) => !some(i.taxCurrency) || textOf(i.taxCurrency) !== textOf(i.currency), text: 'Die Währung der Umsatzsteuer (BT-6) ist dieselbe wie die der Rechnung (BT-5). Dann bitte weglassen.', at: (i) => i.taxCurrency[0] },
  { id: 'PEPPOL-EN16931-R053', ok: (i) => (isUbl(i) ? groups(i, true).length === 1 : inCurrency(i, i.currency).length <= 1), text: 'Der Gesamtbetrag der Umsatzsteuer mit seiner Aufstellung (BT-110, BG-23) muss genau einmal vorkommen.' },
  { id: 'PEPPOL-EN16931-R054', ok: (i) => (isUbl(i) ? groups(i, false) : other(i)).length === (some(i.taxCurrency) ? 1 : 0), text: 'Ein zweiter Steuerbetrag (BT-111) steht genau dann in der Rechnung, wenn sie eine andere Währung für die Umsatzsteuer nennt (BT-6).' },
  {
    id: 'PEPPOL-EN16931-R055', text: 'Der Steuerbetrag in der Währung der Rechnung (BT-110) und der in der zweiten Währung (BT-111) müssen dasselbe Vorzeichen haben.',
    ok: (i) => {
      const [own, second] = [inCurrency(i, i.currency), inCurrency(i, i.taxCurrency)]
      if (!some(i.taxCurrency) || (!isUbl(i) && !some(own))) return true
      const is = (list: XmlElement[], fits: (sign: number) => boolean) => list.some((e) => fits(minusZero([e]) ? -1 : compare(decimal(e.text) ?? zero, zero)))
      const below = (sign: number) => (isUbl(i) ? sign <= 0 : sign < 0)
      return (is(own, below) && is(second, below)) || (is(own, (s) => s >= 0) && is(second, (s) => s >= 0))
    },
  },
  { id: 'PEPPOL-EN16931-R010', ok: (i) => !i.buyer.node || some(i.buyer.endpoints), text: 'Die elektronische Adresse des Käufers fehlt (BT-49), zum Beispiel seine E-Mail-Adresse oder die Leitweg-ID.', at: (i) => i.buyer.node },
  { id: 'PEPPOL-EN16931-R020', ok: (i) => !i.seller.node || some(i.seller.endpoints), text: 'Die elektronische Adresse des Verkäufers fehlt (BT-34), zum Beispiel seine E-Mail-Adresse.', at: (i) => i.seller.node },
]

const name = (c: Charge) => (c.charge ? 'Zuschlag' : 'Nachlass')
/** First of the three that applies: percentage without base, base without percentage, both. */
const charges: Rule<Charge>[] = [
  { id: 'PEPPOL-EN16931-R041', ok: (c) => !some(c.percent) || some(c.base), text: (c) => `${name(c)}: Zum Prozentsatz fehlt der Grundbetrag, auf den er sich bezieht.` },
  { id: 'PEPPOL-EN16931-R042', ok: (c) => some(c.percent) || !some(c.base), text: (c) => `${name(c)}: Zum Grundbetrag fehlt der Prozentsatz.` },
  {
    id: 'PEPPOL-EN16931-R040', at: (c) => c.amount[0], text: (c) => `${name(c)}: Der Betrag (${textOf(c.amount)}) muss Grundbetrag (${textOf(c.base)}) mal Prozentsatz (${textOf(c.percent)}) sein.`,
    ok: (c, i) => {
      const [base, percent] = [numberOf(c.base), numberOf(c.percent)]
      return !base || !percent || close(numberOf(c.amount) ?? zero, percentOf(base, percent), i)
    },
  },
]
const applied = (c: Charge) => c.node.name === 'AppliedTradeAllowanceCharge'
const word = (id: string, only: Invoice['syntax'], path: string, which: (c: Charge) => boolean): Rule<Charge> => ({
  id, only, ok: (c) => !which(c) || ['true', 'false'].includes(textOf(find(c.node, path))), text: 'Ob es ein Nachlass oder Zuschlag ist, muss als false oder true dastehen, nicht als 0 oder 1.',
})
const words = [word('PEPPOL-EN16931-R043', 'ubl', 'ChargeIndicator', (c) => c.level !== 'price'), word('PEPPOL-EN16931-R043-1', 'cii', 'ChargeIndicator/Indicator', (c) => !applied(c)), word('PEPPOL-EN16931-R043-2', 'cii', 'ChargeIndicator/Indicator', applied)]

const payments: Rule<Payment>[] = [
  {
    id: 'PEPPOL-EN16931-R061', text: 'Für die Lastschrift fehlt die Mandatsreferenz (BT-89).',
    ok: (p, i) => !['49', '59'].includes(textOf(p.code)) || some(isUbl(i) ? find(p.node, 'PaymentMandate/ID') : find(p.node.parent!, 'SpecifiedTradePaymentTerms/DirectDebitMandateID')),
  },
]

/** Quantity times price for its base quantity, less allowances, plus charges. */
function lineTotal(l: Line): Decimal {
  const base = l.priceQuantity.map((q) => decimal(q.text)).find((q) => q && !isZero(q)) ?? one
  const total = (charge: boolean) => cents(sum(l.charges.filter((c) => c.charge === charge && c.spelled).map((c) => numberOf(c.amount) ?? zero)))
  return subtract(add(multiply(numberOf(l.quantity) ?? one, divide(numberOf(l.price) ?? zero, base)), total(true)), total(false))
}
const prices = (l: Line, i: Invoice) => (isUbl(i) ? find(l.node, 'Price') : ['Net', 'Gross'].flatMap((kind) => find(l.node, `SpecifiedLineTradeAgreement/${kind}PriceProductTradePrice`)))
const baseQuantities = (l: Line, i: Invoice) => prices(l, i).flatMap((p) => find(p, isUbl(i) ? 'BaseQuantity' : 'BasisQuantity'))
const lines: Rule<Line>[] = [
  {
    id: 'PEPPOL-EN16931-R120', severity: 'warning', ok: (l, i) => close(numberOf(l.net) ?? zero, lineTotal(l), i), at: (l) => l.net[0],
    text: (l) => `${where(l)}Der Nettobetrag (BT-131) ist ${numberOf(l.net) ? show(numberOf(l.net)!) : 'nichts'}, Menge mal Preis mit Nachlässen und Zuschlägen ergibt ${show(cents(lineTotal(l)))}.`,
  },
  { id: 'PEPPOL-EN16931-R121', ok: (l, i) => baseQuantities(l, i).every((q) => (decimal(q.text)?.digits ?? 1n) > 0n), text: (l) => `${where(l)}Die Menge, für die der Preis gilt (BT-149), muss größer als 0 sein.`, at: (l, i) => baseQuantities(l, i)[0] },
  {
    id: 'PEPPOL-EN16931-R101', text: (l) => `${where(l)}Der Verweis auf ein Objekt (BT-128) braucht den Code 130.`,
    ok: (l, i) => {
      const [reference, code] = isUbl(i) ? ['DocumentReference', 'DocumentTypeCode'] : ['SpecifiedLineTradeSettlement/AdditionalReferencedDocument', 'TypeCode']
      return !some(find(l.node, reference!)) || find(l.node, `${reference}/${code}`).some((c) => c.text === '130')
    },
  },
]

/** Prices of the lines and of those below a line. */
const priced: Rule<Line>[] = [
  { id: 'PEPPOL-EN16931-R130', ok: (l, i) => baseQuantities(l, i).every((q) => q.attrs.unitCode === undefined || (isUbl(i) && !some(l.quantity)) || l.quantity.some((x) => x.attrs.unitCode === q.attrs.unitCode)), text: (l) => `${where(l)}Der Preis nennt eine andere Einheit (BT-150) als die Menge der Position (BT-130).`, at: (l, i) => baseQuantities(l, i)[0] },
  {
    id: 'PEPPOL-EN16931-R044', text: (l) => `${where(l)}Am Preis ist nur ein Nachlass erlaubt, kein Zuschlag (BT-147).`,
    ok: (l, i) => (isUbl(i) ? find(l.node, 'Price/AllowanceCharge').every((c) => textOf(find(c, 'ChargeIndicator')) === 'false') : find(l.node, 'SpecifiedLineTradeAgreement/GrossPriceProductTradePrice').every((p) => !some(find(p, 'AppliedTradeAllowanceCharge/ActualAmount')) || find(p, 'AppliedTradeAllowanceCharge/ChargeIndicator/Indicator').some((c) => c.text === 'false'))),
  },
  {
    id: 'PEPPOL-EN16931-R046', text: (l) => `${where(l)}Der Nettopreis (BT-146) muss Bruttopreis (BT-148) minus Preisnachlass (BT-147) sein, beide höchstens einmal angegeben.`, at: (l) => l.price[0],
    ok: (l, i) => {
      const parts = isUbl(i)
        ? find(l.node, 'Price/AllowanceCharge').map((c) => ({ gross: find(c, 'BaseAmount'), discount: find(c, 'Amount') }))
        : [{ gross: l.grossPrice, discount: find(l.node, 'SpecifiedLineTradeAgreement/GrossPriceProductTradePrice/AppliedTradeAllowanceCharge').flatMap((c) => find(c, 'ActualAmount').slice(0, 1)) }]
      return parts.every(({ gross, discount }) => !some(gross) || (gross.length === 1 && discount.length <= 1 && equal(numberOf(l.price), subtract(numberOf(gross) ?? zero, numberOf(discount) ?? zero))))
    },
  },
]

function periods(i: Invoice): Rule<{ node: XmlElement }>[] {
  const own = i.periods.find((p) => !p.line)
  const day = (list: XmlElement[] | undefined) => tidy(isUbl(i) ? list?.[0]?.text : find(list?.[0], 'DateTimeString')[0]?.text)
  const start = (node: XmlElement) => find(node, isUbl(i) ? 'StartDate' : 'StartDateTime')
  const end = (node: XmlElement) => find(node, isUbl(i) ? 'EndDate' : 'EndDateTime')
  return [
    { id: 'PEPPOL-EN16931-R110', ok: ({ node }) => !some(own?.start ?? []) || !some(start(node)) || day(start(node)) >= day(own?.start), text: 'Der Zeitraum einer Position (BT-134) beginnt vor dem Abrechnungszeitraum der Rechnung (BT-73).' },
    { id: 'PEPPOL-EN16931-R111', ok: ({ node }) => !some(own?.end ?? []) || !some(end(node)) || day(end(node)) <= day(own?.end), text: 'Der Zeitraum einer Position (BT-135) endet nach dem Abrechnungszeitraum der Rechnung (BT-74).' },
  ]
}

const empty: Rule<{ node: XmlElement }>[] = [{ id: 'PEPPOL-EN16931-R008', ok: () => false, text: ({ node }) => `Das Element ${node.name} ist leer. Bitte ausfüllen oder weglassen.` }]
/** Empty on purpose: a missing order number in UBL, and the delivery group that CII wants even without content. */
const mayBeEmpty = (e: XmlElement) => (e.name === 'ID' && e.parent?.name === 'OrderReference') || e.tag === 'ram:ApplicableHeaderTradeDelivery'

export function peppol(i: Invoice, findings: Finding[]): void {
  applyOnce(head, i, findings)
  apply(charges, i.everyCharge.filter((c) => c.level !== 'price'), i, findings)
  apply(words, i.everyCharge.filter((c) => applied(c) || some(c.percent) === some(c.base)), i, findings)
  apply(payments, i.payments, i, findings)
  apply(lines, i.lines, i, findings)
  apply(priced, [...i.lines, ...i.subLines], i, findings)
  apply(periods(i), i.periods.filter((p) => p.line), i, findings)
  apply(empty, i.elements.filter((e) => e.children.length === 0 && tidy(e.text) === '' && !mayBeEmpty(e)).map((node) => ({ node })), i, findings)
}
