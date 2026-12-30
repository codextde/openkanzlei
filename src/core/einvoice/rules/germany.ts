import { filled, find, type Invoice, type Party, type Payment, some, textOf, tidy } from './model.ts'
import { apply, applyOnce, type Finding, type Rule } from './rule.ts'
import type { XmlElement } from './xml.ts'

/** The German rules of XRechnung: BR-DE, BR-DE-TMP and BR-TMP. They run only when the file calls itself an XRechnung. */

const taxed = ['S', 'Z', 'E', 'AE', 'K', 'G', 'L', 'M']
const usual = ['326', '380', '384', '389', '381', '875', '876', '877']
const settlement = 'SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement'
const isUbl = (i: Invoice) => i.syntax === 'ubl'

/** What a direct debit consists of: mandate (BT-89), creditor (BT-90), account of the payer (BT-91). */
const debit = (i: Invoice) => ({
  mandate: isUbl(i) ? find(i.root, 'PaymentMeans/PaymentMandate') : find(i.root, `${settlement}/SpecifiedTradePaymentTerms/DirectDebitMandateID`),
  creditor: isUbl(i) ? [...i.seller.ids, ...i.payees.flatMap((p) => p.ids)].filter((id) => id.attrs.schemeID === 'SEPA') : find(i.root, `${settlement}/CreditorReferenceID`),
  account: i.payments.flatMap((p) => p.payerIban),
})
const isDebit = (i: Invoice) => some(debit(i).mandate) || (!isUbl(i) && (some(debit(i).creditor) || some(debit(i).account)))
const attachments = (i: Invoice) => i.documents.map((d) => ({ node: d.node, file: isUbl(i) ? find(d.node, 'Attachment/EmbeddedDocumentBinaryObject') : find(d.node, 'AttachmentBinaryObject') }))

/** Payment terms with cash discount: each line starting with # follows one pattern, and the last one ends with a line break. */
function skonto(terms: XmlElement[]): boolean {
  const notes = terms.filter((t) => t.parent!.children.find((c) => c.name === t.name) === t)
  const rest = notes[0]?.text.split(/#.+#/).at(-1) ?? ''
  return notes.every((note) => note.text.split('\n').every((l) => !tidy(l).startsWith('#') || (/^#SKONTO#TAGE=\d+#PROZENT=\d+\.\d{2}(#BASISBETRAG=-?\d+\.\d{2})?#$/.test(tidy(l)) && /^[ \t\n]*\n/.test(rest))))
}

const head: Rule<Invoice>[] = [
  { id: 'BR-DE-1', ok: (i) => some(isUbl(i) ? find(i.root, 'PaymentMeans') : find(i.root, `${settlement}/SpecifiedTradeSettlementPaymentMeans`)), text: 'Die Zahlungsanweisung fehlt (BG-16). Eine XRechnung muss die Zahlungsart nennen, zum Beispiel 58 für die SEPA-Überweisung.' },
  { id: 'BR-DE-15', ok: (i) => i.buyerReference.some((e) => tidy(e.text) !== ''), text: 'Die Leitweg-ID oder Referenz des Käufers fehlt (BT-10).', at: (i) => i.buyerReference[0] },
  {
    id: 'BR-DE-16', text: 'Die USt-IdNr. (BT-31) oder Steuernummer (BT-32) des Verkäufers fehlt.', at: (i) => i.seller.node,
    ok: (i) => some(i.representatives) || i.seller.tax.some((t) => tidy(t.text) !== '') || ![...i.lines.flatMap((l) => l.taxes.filter((t) => t.vat || isUbl(i))), ...(isUbl(i) ? i.charges.flatMap((c) => c.taxes) : [])].some((t) => t.codes.some((c) => taxed.includes(c.text))),
  },
  { id: 'BR-DE-17', severity: 'warning', ok: (i) => usual.includes(textOf(i.typeCode)), text: (i) => `Die Rechnungsart ${textOf(i.typeCode)} (BT-3) ist in Deutschland nicht üblich. Verwendet werden ${usual.join(', ')}.`, at: (i) => i.typeCode[0] },
  { id: 'BR-DE-18', ok: (i) => skonto(i.terms), text: 'Skonto in den Zahlungsbedingungen (BT-20) muss so aussehen: #SKONTO#TAGE=14#PROZENT=2.00# in einer eigenen Zeile, danach ein Zeilenumbruch.', at: (i) => i.terms[0] },
  {
    id: 'BR-DE-22', text: 'Zwei Anlagen haben denselben Dateinamen (BT-125). Jeder Name darf nur einmal vorkommen.',
    ok: (i) => {
      const all = attachments(i).map((a) => ({ parent: a.node.parent, names: a.file.map((f) => f.attrs.filename).filter((n) => n !== undefined) }))
      return all.every((a, n) => !all.slice(0, n).some((b) => b.parent === a.parent && b.names.some((name) => a.names.includes(name))))
    },
  },
  { id: 'BR-DE-26', severity: 'warning', ok: (i) => textOf(i.typeCode) !== '384' || some(isUbl(i) ? find(i.root, 'BillingReference/InvoiceDocumentReference') : i.preceding), text: 'Eine Rechnungskorrektur (384) sollte die Nummer der berichtigten Rechnung nennen (BG-3).' },
  { id: 'BR-DE-30', ok: (i) => !isDebit(i) || some(debit(i).creditor), text: 'Für die Lastschrift fehlt die Gläubiger-ID (BT-90).' },
  { id: 'BR-DE-31', ok: (i) => !isDebit(i) || some(debit(i).account), text: 'Für die Lastschrift fehlt das Konto des Käufers (IBAN, BT-91).' },
  {
    id: 'BR-DE-TMP-32', severity: 'info', text: 'Es fehlt, wann geliefert oder geleistet wurde: Lieferdatum (BT-72), Abrechnungszeitraum (BG-14) oder der Zeitraum in jeder Position (BG-26).',
    ok: (i) => some(isUbl(i) ? i.deliveryDate : find(i.root, 'SupplyChainTradeTransaction/ApplicableHeaderTradeDelivery/ActualDeliverySupplyChainEvent/OccurrenceDateTime')) || i.periods.some((p) => !p.line) || i.lines.every((l) => some(l.periods)),
  },
]

const seller: Rule<Party & { node: XmlElement }>[] = [
  { id: 'BR-DE-2', ok: (p) => p.contact !== undefined, text: 'Der Ansprechpartner des Verkäufers fehlt (BG-6). Eine XRechnung braucht Name, Telefon und E-Mail.' },
  { id: 'BR-DE-3', ok: (p) => !p.address || filled(p.address.city), text: 'In der Anschrift des Verkäufers fehlt der Ort (BT-37).', at: (p) => p.address?.node },
  { id: 'BR-DE-4', ok: (p) => !p.address || filled(p.address.zip), text: 'In der Anschrift des Verkäufers fehlt die Postleitzahl (BT-38).', at: (p) => p.address?.node },
  { id: 'BR-DE-5', ok: (p) => !p.contact || p.contact.name.some((n) => tidy(n.text) !== ''), text: 'Der Name des Ansprechpartners fehlt (BT-41).', at: (p) => p.contact?.node },
  { id: 'BR-DE-6', ok: (p) => !p.contact || p.contact.phone.some((n) => tidy(n.text) !== ''), text: 'Die Telefonnummer des Ansprechpartners fehlt (BT-42).', at: (p) => p.contact?.node },
  { id: 'BR-DE-7', ok: (p) => !p.contact || p.contact.email.some((n) => tidy(n.text) !== ''), text: 'Die E-Mail-Adresse des Ansprechpartners fehlt (BT-43).', at: (p) => p.contact?.node },
  { id: 'BR-DE-27', severity: 'warning', ok: (p) => !p.contact || (textOf(p.contact.phone).match(/\d/g)?.length ?? 0) >= 3, text: 'Die Telefonnummer des Ansprechpartners (BT-42) sollte mindestens drei Ziffern haben.', at: (p) => p.contact?.phone[0] ?? p.contact?.node },
  { id: 'BR-DE-28', severity: 'warning', ok: (p) => !p.contact || /^[^@ ]+@([^@. ]+\.)+[^@. ]+$/.test(textOf(p.contact.email)), text: 'Die E-Mail-Adresse des Ansprechpartners (BT-43) sieht nicht richtig aus.', at: (p) => p.contact?.email[0] ?? p.contact?.node },
]
const buyer: Rule<{ node: XmlElement; city: XmlElement[]; zip: XmlElement[] }>[] = [
  { id: 'BR-DE-8', ok: (a) => filled(a.city), text: 'In der Anschrift des Käufers fehlt der Ort (BT-52).' },
  { id: 'BR-DE-9', ok: (a) => filled(a.zip), text: 'In der Anschrift des Käufers fehlt die Postleitzahl (BT-53).' },
]
const delivery: typeof buyer = [
  { id: 'BR-DE-10', ok: (a) => filled(a.city), text: 'In der Lieferanschrift fehlt der Ort (BT-77).' },
  { id: 'BR-DE-11', ok: (a) => filled(a.zip), text: 'In der Lieferanschrift fehlt die Postleitzahl (BT-78).' },
]
const breakdown: Rule<Invoice['breakdown'][number]>[] = [{ id: 'BR-DE-14', ok: (b) => Boolean(b.tax?.rate.some((r) => tidy(r.text) !== '')), text: 'Umsatzsteuer: Der Steuersatz fehlt (BT-119). Bei steuerfreien Umsätzen ist er 0.' }]

/** Letters count A = 10 … Z = 35; small letters do not pass, as in the official check. */
function ibanFits(text: string): boolean {
  const iban = text.replace(/[ \t\n\r]/g, '')
  if (!/^[A-Z]{2}\d{2}[a-zA-Z0-9]{0,30}$/.test(iban)) return false
  let rest = 0
  for (const char of iban.slice(4) + iban.slice(0, 4)) for (const digit of String(/\d/.test(char) ? char : char.charCodeAt(0) - 55)) rest = (rest * 10 + Number(digit)) % 97
  return rest === 1
}

const uses = (...codes: string[]) => (p: Payment) => codes.includes(textOf(p.code))
const [transfer, sepa, card, sepaDebit] = [uses('30', '58'), uses('58'), uses('48', '54', '55'), uses('59')]
const hasDebit = (p: Payment, i: Invoice) => (isUbl(i) ? some(find(p.node, 'PaymentMandate')) : some(debit(i).mandate) || some(debit(i).creditor) || some(p.payerIban))
const payments: Rule<Payment>[] = [
  { id: 'BR-DE-19', severity: 'warning', ok: (p) => !sepa(p) || ibanFits(p.accounts[0]?.iban[0]?.text ?? ''), text: 'Die IBAN des Empfängers (BT-84) ist nicht richtig. Bitte auf Tippfehler prüfen.', at: (p) => p.accounts[0]?.iban[0] ?? p.accounts[0]?.node },
  { id: 'BR-DE-20', severity: 'warning', ok: (p) => !sepaDebit(p) || ibanFits(p.payerIban[0]?.text ?? ''), text: 'Die IBAN des Käufers (BT-91) ist nicht richtig. Bitte auf Tippfehler prüfen.', at: (p) => p.payerIban[0] },
  { id: 'BR-DE-23-a', ok: (p) => !transfer(p) || some(p.accounts), text: 'Bei einer Überweisung (30, 58) fehlt das Konto des Empfängers (BG-17).' },
  { id: 'BR-DE-23-b', ok: (p, i) => !transfer(p) || (!some(p.cards) && !hasDebit(p, i)), text: 'Bei einer Überweisung (30, 58) dürfen keine Angaben zu Karte (BG-18) oder Lastschrift (BG-19) stehen.' },
  { id: 'BR-DE-24-a', ok: (p) => !card(p) || some(p.cards), text: 'Bei Kartenzahlung (48, 54, 55) fehlen die Angaben zur Karte (BG-18).' },
  { id: 'BR-DE-24-b', ok: (p, i) => !card(p) || (!some(p.accounts) && !hasDebit(p, i)), text: 'Bei Kartenzahlung (48, 54, 55) dürfen keine Angaben zu Überweisung (BG-17) oder Lastschrift (BG-19) stehen.' },
  { id: 'BR-DE-25-a', ok: (p, i) => !sepaDebit(p) || hasDebit(p, i), text: 'Bei der SEPA-Lastschrift (59) fehlen Mandat, Gläubiger-ID und Konto des Käufers (BG-19).' },
  { id: 'BR-DE-25-b', ok: (p) => !sepaDebit(p) || (!some(p.accounts) && !some(p.cards) && !some(find(p.node, 'PayeeSpecifiedCreditorFinancialInstitution')) && !some(find(p.node, 'PayerSpecifiedDebtorFinancialInstitution'))), text: 'Bei der SEPA-Lastschrift (59) dürfen keine Angaben zu Überweisung (BG-17) oder Karte (BG-18) stehen.' },
]

const address = /^[a-zA-Z][a-zA-Z0-9+.-]+:/
const isFile = (node: XmlElement) => find(node, 'TypeCode').some((c) => c.text === '916')
const documents: Rule<{ node: XmlElement }>[] = [
  {
    id: 'BR-TMP-2', text: 'Der Link zu einer Unterlage (BT-124) muss vollständig sein, zum Beispiel https://…',
    ok: ({ node }, i) => (isUbl(i) ? find(node, 'Attachment/ExternalReference').every((e) => address.test(find(e, 'URI')[0]?.text ?? '')) : !isFile(node) || find(node, 'URIID').every((e) => address.test(e.text))),
  },
  { id: 'BR-TMP-4', only: 'cii', severity: 'warning', ok: ({ node }) => !isFile(node) || find(node, 'Name').length <= 1, text: 'Eine Unterlage hat mehrere Beschreibungen (BT-123). Vorgesehen ist eine.' },
  { id: 'BR-TMP-5', only: 'cii', severity: 'warning', ok: ({ node }) => !isFile(node) || find(node, 'AttachmentBinaryObject').length <= 1, text: 'Eine Unterlage hat mehrere Anlagen (BT-125). Vorgesehen ist eine.' },
]
const ublDates = ['IssueDate', 'DueDate', 'StartDate', 'EndDate', 'ActualDeliveryDate', 'TaxPointDate', 'PaymentDueDate']
const dates: Rule<{ node: XmlElement }>[] = [
  { id: 'BR-TMP-6', only: 'ubl', severity: 'warning', ok: ({ node }) => /^\d{4}-\d{2}-\d{2}$/.test(tidy(node.text)), text: ({ node }) => `Das Datum „${tidy(node.text).slice(0, 30)}“ sollte nur aus Jahr, Monat und Tag bestehen (JJJJ-MM-TT).` },
  { id: 'BR-TMP-7', only: 'cii', severity: 'warning', ok: ({ node }) => tidy(node.attrs.format) === '102' && /^\d{8}$/.test(tidy(node.text)), text: ({ node }) => `Das Datum „${tidy(node.text).slice(0, 30)}“ sollte im Format 102 stehen (JJJJMMTT).` },
]

/** Both prices of a CII line name the quantity they are for; the official rule compares the text, so 1 is not 1.0. */
const lines: Rule<Invoice['lines'][number]>[] = [
  {
    id: 'BR-TMP-3', only: 'cii', text: 'Brutto- und Nettopreis einer Position müssen sich auf dieselbe Menge und Einheit beziehen (BT-149, BT-150).',
    ok: ({ node }) => {
      const [gross, net] = ['Gross', 'Net'].map((kind) => find(node, `SpecifiedLineTradeAgreement/${kind}PriceProductTradePrice/BasisQuantity`)[0])
      return !gross || !net || (gross.text === net.text && (gross.attrs.unitCode === undefined || net.attrs.unitCode === undefined || gross.attrs.unitCode === net.attrs.unitCode))
    },
  },
]

export function germany(i: Invoice, findings: Finding[]): void {
  applyOnce(head, i, findings)
  if (i.sellerGroup) apply(seller, [{ ...i.seller, node: i.sellerGroup }], i, findings)
  if (i.buyer.address) apply(buyer, [i.buyer.address], i, findings)
  apply(delivery, i.deliveryAddresses, i, findings)
  apply(breakdown, i.breakdown, i, findings)
  apply(payments, i.payments, i, findings)
  apply(documents, isUbl(i) ? i.documents : i.documents.filter((d) => d.node.parent?.name === 'ApplicableHeaderTradeAgreement'), i, findings)
  apply(dates, (isUbl(i) ? ublDates : ['DateTimeString', 'DateString']).flatMap(i.named).map((node) => ({ node })), i, findings)
  apply(lines, i.lines, i, findings)
}
