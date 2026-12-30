import { type Address, type Charge, filled, type Invoice, type Line, minusZero, numberOf, type Party, type Payee, type Payment, type Period, some, textOf, tidy, type Totals } from './model.ts'
import { countries } from './code-lists.ts'
import { isIn } from './codes.ts'
import { apply, applyOnce, type Finding, type Rule } from './rule.ts'
import type { XmlElement } from './xml.ts'

/** The business rules BR-01 to BR-65 and those of the BR-CO group that ask for something to be there. */

/** Where the UBL rule is content with the element, the CII rule wants something in it. */
const given = (invoice: Invoice, list: XmlElement[]) => (invoice.syntax === 'ubl' ? some(list) : filled(list))
const notNegative = (list: XmlElement[]) => list.some((e) => (numberOf([e])?.digits ?? -1n) >= 0n && !minusZero([e]))
const same = (a: XmlElement[], b: XmlElement[]) => a.some((x) => b.some((y) => x.text === y.text))

const head: Rule<Invoice>[] = [
  { id: 'BR-01', ok: (i) => filled(i.specification), text: 'Die Kennung der Spezifikation fehlt (BT-24). Sie nennt den Standard, für EN 16931 lautet sie urn:cen.eu:en16931:2017.' },
  { id: 'BR-02', ok: (i) => filled(i.number), text: 'Die Rechnungsnummer fehlt (BT-1).' },
  { id: 'BR-03', ok: (i) => filled(i.issueDate), text: (i) => `Das Rechnungsdatum fehlt (BT-2)${i.syntax === 'cii' ? ' oder steht nicht im Format 102 (JJJJMMTT)' : ''}.` },
  { id: 'BR-04', ok: (i) => filled(i.typeCode), text: 'Die Art der Rechnung fehlt (BT-3), zum Beispiel 380 für eine Rechnung oder 381 für eine Gutschrift.' },
  { id: 'BR-05', ok: (i) => filled(i.currency), text: 'Die Währung der Rechnung fehlt (BT-5), zum Beispiel EUR.' },
  { id: 'BR-06', ok: (i) => filled(i.seller.name), text: 'Der Name des Verkäufers fehlt (BT-27).', at: (i) => i.seller.node },
  { id: 'BR-07', ok: (i) => filled(i.buyer.name), text: 'Der Name des Käufers fehlt (BT-44).', at: (i) => i.buyer.node },
  { id: 'BR-08', ok: (i) => i.seller.address !== undefined, text: 'Die Anschrift des Verkäufers fehlt (BG-5).', at: (i) => i.seller.node },
  { id: 'BR-09', ok: (i) => hasCountry(i, i.seller.address), text: 'In der Anschrift des Verkäufers fehlt das Land (BT-40), zum Beispiel DE.', at: (i) => i.seller.address?.node ?? i.seller.node },
  { id: 'BR-10', ok: (i) => i.buyer.address !== undefined, text: 'Die Anschrift des Käufers fehlt (BG-8).', at: (i) => i.buyer.node },
  { id: 'BR-11', ok: (i) => hasCountry(i, i.buyer.address), text: 'In der Anschrift des Käufers fehlt das Land (BT-55), zum Beispiel DE.', at: (i) => i.buyer.address?.node ?? i.buyer.node },
  { id: 'BR-16', ok: (i) => some(i.lines), text: 'Die Rechnung hat keine Position (BG-25). Mindestens eine muss sie haben.' },
  {
    id: 'BR-53', ok: (i) => i.taxCurrency.every((c) => i.taxTotals.some((t) => t.attrs.currencyID === c.text)) && (i.syntax === 'ubl' || !same(i.taxCurrency, i.currency)),
    text: 'Es ist eine Währung für die Umsatzsteuer angegeben (BT-6), aber nicht der Steuerbetrag in dieser Währung (BT-111). Bitte den Betrag ergänzen oder die Währung weglassen, wenn es die der Rechnung ist.', at: (i) => i.taxCurrency[0],
  },
  { id: 'BR-62', ok: (i) => scheme(i, i.seller), text: 'Zur elektronischen Adresse des Verkäufers (BT-34) fehlt die Art der Adresse, zum Beispiel EM für E-Mail.', at: (i) => i.seller.endpoints[0] ?? i.seller.node },
  { id: 'BR-63', ok: (i) => scheme(i, i.buyer), text: 'Zur elektronischen Adresse des Käufers (BT-49) fehlt die Art der Adresse, zum Beispiel EM für E-Mail.', at: (i) => i.buyer.endpoints[0] ?? i.buyer.node },
  {
    id: 'BR-CO-03', ok: (i) => (i.syntax === 'cii' && !i.breakdown.some(general)) || !(some(i.named('TaxPointDate')) && some(taxPointCodes(i))),
    text: 'Der Zeitpunkt der Umsatzsteuer steht als Datum (BT-7) und als Code (BT-8) da. Nur eines von beiden ist erlaubt.', at: (i) => i.named('TaxPointDate')[0],
  },
  { id: 'BR-CO-18', only: 'ubl', ok: (i) => some(i.breakdown), text: 'Die Aufstellung der Umsatzsteuer fehlt (BG-23). Es braucht eine Gruppe je Steuerkategorie und Satz.' },
]
const hasCountry = (i: Invoice, address: Address | undefined) => (address ? filled(address.country) : i.syntax === 'ubl')
/** The electronic address in CII may be there without its identifier. */
const scheme = (i: Invoice, party: Party) => (i.syntax === 'ubl' ? party.endpoints.every((e) => e.attrs.schemeID !== undefined) : tidy(party.endpoints[0]?.attrs.schemeID) !== '' || !party.node?.children.some((c) => c.name === 'URIUniversalCommunication'))
const taxPointCodes = (i: Invoice) => (i.syntax === 'ubl' ? i.periods.filter((p) => p.node.parent === i.root).flatMap((p) => p.code) : i.named('DueDateTypeCode'))
/** The official CII rules leave the categories L, M and O out of the general checks of the breakdown. */
const general = (b: Invoice['breakdown'][number]) => !(b.tax?.vat && ['L', 'M', 'O'].includes(b.tax.code))

const totals: Rule<Totals>[] = [
  { id: 'BR-12', ok: (t) => some(t.lines), text: 'Die Summe der Positionen fehlt (BT-106).' },
  { id: 'BR-13', ok: (t) => some(t.net), text: 'Der Gesamtbetrag ohne Umsatzsteuer fehlt (BT-109).' },
  { id: 'BR-14', ok: (t) => some(t.gross), text: 'Der Gesamtbetrag mit Umsatzsteuer fehlt (BT-112).' },
  { id: 'BR-15', ok: (t) => some(t.payable), text: 'Der fällige Betrag fehlt (BT-115).' },
]

const seller: Rule<Party & { node: XmlElement }>[] = [
  {
    id: 'BR-CO-26', ok: (p, i) => some(p.vat) || some(p.legalIds) || p.ids.some((id) => i.syntax === 'cii' || id.attrs.schemeID !== 'SEPA'),
    text: 'Der Verkäufer ist nicht eindeutig benannt. Bitte die USt-IdNr. (BT-31), die Registernummer (BT-30) oder eine andere Kennung (BT-29) angeben.',
  },
]
const payees: Rule<Payee>[] = [
  {
    id: 'BR-17', ok: (p, i) => some(p.name) && !same(p.name, i.seller.shortName) && !same(p.ids, i.seller.ids.filter((id) => id.name === 'ID')) && (i.syntax === 'ubl' || !same(p.legalIds, i.seller.legalIds)),
    text: 'Ein abweichender Zahlungsempfänger (BG-10) braucht einen Namen (BT-59) und darf nicht der Verkäufer selbst sein.',
  },
]
const representatives: Rule<Party & { node: XmlElement }>[] = [
  { id: 'BR-18', ok: (p) => filled(p.name), text: 'Der Name des Steuervertreters fehlt (BT-62).' },
  { id: 'BR-19', ok: (p) => p.address !== undefined, text: 'Die Anschrift des Steuervertreters fehlt (BG-12).' },
  { id: 'BR-20', ok: (p, i) => hasCountry(i, p.address), text: 'In der Anschrift des Steuervertreters fehlt das Land (BT-69).', at: (p) => p.address?.node },
  { id: 'BR-56', ok: (p, i) => given(i, p.vat) && (i.syntax === 'ubl' || p.vat.length === 1), text: 'Die USt-IdNr. des Steuervertreters (BT-63) muss genau einmal dastehen.' },
]
const delivery: Rule<Address>[] = [{ id: 'BR-57', ok: (a, i) => given(i, a.country), text: 'In der Lieferanschrift fehlt das Land (BT-80).' }]

const lines: Rule<Line>[] = [
  { id: 'BR-21', ok: (l) => filled(l.id), text: 'Die Nummer der Position fehlt (BT-126).' },
  { id: 'BR-22', ok: (l) => some(l.quantity), text: (l) => `${where(l)}Die Menge fehlt (BT-129).` },
  { id: 'BR-23', ok: (l) => l.quantity.some((q) => q.attrs.unitCode !== undefined), text: (l) => `${where(l)}Die Einheit der Menge fehlt (BT-130), zum Beispiel H87 für Stück.`, at: (l) => l.quantity[0] },
  { id: 'BR-24', ok: (l) => some(l.net), text: (l) => `${where(l)}Der Nettobetrag fehlt (BT-131).` },
  { id: 'BR-25', ok: (l) => filled(l.name), text: (l) => `${where(l)}Die Bezeichnung des Artikels fehlt (BT-153).` },
  { id: 'BR-26', ok: (l) => some(l.price), text: (l) => `${where(l)}Der Nettopreis fehlt (BT-146).` },
  { id: 'BR-27', ok: (l) => notNegative(l.price), text: (l) => `${where(l)}Der Nettopreis (BT-146) ${some(l.price) ? 'darf nicht negativ sein. Bei Rückgaben steht das Minus vor der Menge' : 'fehlt'}.`, at: (l) => l.price[0] },
  { id: 'BR-28', ok: (l) => !some(l.grossPrice) || notNegative(l.grossPrice), text: (l) => `${where(l)}Der Bruttopreis (BT-148) darf nicht negativ sein.`, at: (l) => l.grossPrice[0] },
  { id: 'BR-64', ok: (l, i) => (i.syntax === 'ubl' ? l.standardId.every((e) => e.attrs.schemeID !== undefined) : !some(l.standardId) || tidy(l.standardId[0]!.attrs.schemeID) !== ''), text: (l) => `${where(l)}Zur Artikelnummer (BT-157) fehlt das Verzeichnis, aus dem sie stammt, zum Beispiel 0160 für GTIN.`, at: (l) => l.standardId[0] },
  { id: 'BR-65', ok: (l, i) => l.classCodes.every((e) => (i.syntax === 'ubl' ? e.attrs.listID !== undefined : tidy(e.attrs.listID) !== '')), text: (l) => `${where(l)}Zum Klassifizierungscode (BT-158) fehlt das Verzeichnis, aus dem er stammt.`, at: (l) => l.classCodes[0] },
  { id: 'BR-CO-04', ok: (l) => l.taxes.some((t) => t.vat && some(t.codes)), text: (l) => `${where(l)}Die Steuerkategorie fehlt (BT-151), zum Beispiel S für den normalen Satz.` },
  { id: 'BR-CO-18', only: 'cii', ok: (_, i) => some(i.breakdown), text: 'Die Aufstellung der Umsatzsteuer fehlt (BG-23). Es braucht eine Gruppe je Steuerkategorie und Satz.', at: (_, i) => i.totals[0]?.node.parent ?? i.root },
]
/** "Position 3: " */
export const where = (l: Pick<Line, 'id'>): string => (filled(l.id) ? `Position ${textOf(l.id)}: ` : '')

const periods: Rule<Period>[] = [
  { id: 'BR-29', ok: (p) => p.line || inOrder(p), text: 'Der Abrechnungszeitraum endet vor seinem Beginn (BT-73, BT-74).' },
  { id: 'BR-30', ok: (p) => !p.line || inOrder(p), text: 'Der Zeitraum einer Position endet vor seinem Beginn (BT-134, BT-135).' },
  { id: 'BR-CO-19', ok: (p) => p.line || some(p.start) || some(p.end) || some(p.code), text: 'Der Abrechnungszeitraum ist leer. Bitte Beginn (BT-73) oder Ende (BT-74) angeben.' },
  { id: 'BR-CO-20', ok: (p) => !p.line || some(p.start) || some(p.end), text: 'Der Zeitraum einer Position ist leer. Bitte Beginn (BT-134) oder Ende (BT-135) angeben.' },
]
function inOrder(p: Period): boolean {
  const [start, end] = [p.start[0], p.end[0]]
  if (!start || !end) return true
  if (some(start.children) || some(end.children)) {
    const [from, to] = [start, end].map((e) => e.children.find((c) => c.name === 'DateTimeString' && c.attrs.format === '102')?.text)
    return from !== undefined && to !== undefined && to >= from
  }
  return tidy(end.text) >= tidy(start.text)
}

/** Number and BT of the amount, of the tax category and, with its twin, of the reason, for one kind of allowance or charge. */
const chargeRules = (level: Charge['level'], charge: boolean, name: string, amount: [string, string], category: [string, string] | null, reason: [string, string, string]): Rule<Charge>[] => {
  const other = (c: Charge, i: Invoice) => c.level !== level || c.charge !== charge || (i.syntax === 'cii' && !c.spelled)
  const rules: Rule<Charge>[] = [
    { id: amount[0], ok: (c, i) => other(c, i) || some(c.amount), text: `${name}: Der Betrag fehlt (${amount[1]}).` },
    ...[reason[0], reason[1]].map((id): Rule<Charge> => ({ id, ok: (c, i) => other(c, i) || some(c.reason) || some(c.reasonCode), text: `${name}: Der Grund fehlt. Bitte als Text oder Code angeben (${reason[2]}).` })),
  ]
  if (category) rules.push({ id: category[0], ok: (c, i) => other(c, i) || c.taxes.some((t) => t.vat && some(t.codes)), text: `${name}: Die Steuerkategorie fehlt (${category[1]}).` })
  return rules
}
const charges: Rule<Charge>[] = [
  ...chargeRules('document', false, 'Nachlass auf die Rechnung', ['BR-31', 'BT-92'], ['BR-32', 'BT-95'], ['BR-33', 'BR-CO-21', 'BT-97, BT-98']),
  ...chargeRules('document', true, 'Zuschlag auf die Rechnung', ['BR-36', 'BT-99'], ['BR-37', 'BT-102'], ['BR-38', 'BR-CO-22', 'BT-104, BT-105']),
  ...chargeRules('line', false, 'Nachlass auf eine Position', ['BR-41', 'BT-136'], null, ['BR-42', 'BR-CO-23', 'BT-139, BT-140']),
  ...chargeRules('line', true, 'Zuschlag auf eine Position', ['BR-43', 'BT-141'], null, ['BR-44', 'BR-CO-24', 'BT-144, BT-145']),
]

const breakdown: Rule<Invoice['breakdown'][number]>[] = [
  { id: 'BR-45', ok: (b, i) => skipped(b, i) || some(b.base), text: 'Umsatzsteuer: Der Nettobetrag der Steuerkategorie fehlt (BT-116).' },
  { id: 'BR-46', ok: (b, i) => skipped(b, i) || some(b.amount), text: 'Umsatzsteuer: Der Steuerbetrag der Steuerkategorie fehlt (BT-117).' },
  { id: 'BR-47', ok: (b, i) => skipped(b, i) || Boolean(b.tax?.vat && some(b.tax.codes)), text: 'Umsatzsteuer: Der Code der Steuerkategorie fehlt (BT-118), zum Beispiel S für den normalen Satz.' },
  { id: 'BR-48', ok: (b, i) => skipped(b, i) || Boolean(b.tax?.vat && (some(b.tax.rate) || b.tax.code === 'O')), text: 'Umsatzsteuer: Der Steuersatz fehlt (BT-119). Bei steuerfreien Umsätzen ist er 0.' },
]
export const skipped = (b: Invoice['breakdown'][number], i: Invoice): boolean => i.syntax === 'cii' && !general(b)

const transfer = (code: string) => code === '30' || code === '58'
const payments: Rule<Payment>[] = [
  { id: 'BR-49', ok: (p) => some(p.code), text: 'Der Code der Zahlungsart fehlt (BT-81), zum Beispiel 58 für eine SEPA-Überweisung.' },
  { id: 'BR-50', ok: (p) => !p.code.some((c) => transfer(c.text)) || p.accounts.every((a) => a.id.some((id) => tidy(id.text) !== '')), text: 'Für die Überweisung fehlt die Kontonummer (IBAN, BT-84).', at: (p) => p.accounts[0]?.node },
  {
    id: 'BR-61', ok: (p, i) => (i.syntax === 'ubl' ? !transfer(textOf(p.code)) || p.accounts.some((a) => some(a.id)) : !p.code.some((c) => transfer(c.text)) || p.accounts.every((a) => some(a.id))),
    text: 'Bei einer Überweisung muss das Konto des Empfängers angegeben sein (IBAN, BT-84).', at: (p) => p.accounts[0]?.node,
  },
  // The official UBL rule only warns.
  ...(['ubl', 'cii'] as const).map((only): Rule<Payment> => ({
    id: 'BR-51', only, severity: only === 'ubl' ? 'warning' : 'error', ok: (p) => p.cards.every((c) => textOf(c.number).length <= 10),
    text: 'Von der Kartennummer (BT-87) dürfen nur die ersten sechs und die letzten vier Ziffern in der Rechnung stehen.', at: (p) => p.cards[0]?.node,
  })),
]

const referenced = (id: string, text: string, exact: boolean): Rule<{ node: XmlElement; id: XmlElement[] }>[] => [{ id, ok: (d, i) => (exact ? filled(d.id) : given(i, d.id)), text }]
const attributes: Rule<Invoice['attributes'][number]>[] = [{ id: 'BR-54', ok: (a) => some(a.name) && some(a.value), text: 'Eine Artikeleigenschaft (BG-32) braucht einen Namen (BT-160) und einen Wert (BT-161).' }]
/** The official UBL rule looks for two letters anywhere in its list, so blanks pass. */
const prefix = (id: XmlElement[], i: Invoice) => {
  const start = (id[0]?.text ?? '').slice(0, 2)
  return i.syntax === 'ubl' ? ` ${countries} EL `.includes(start) : start === 'AN' || (start !== 'SS' && isIn(`${countries} EL`, start))
}
const vatIds: Rule<Invoice['vatIds'][number]>[] = [
  {
    id: 'BR-CO-09', ok: (v, i) => prefix(v.id, i),
    text: (v) => `Die USt-IdNr. „${textOf(v.id)}“ beginnt nicht mit einem Ländercode. Deutsche Nummern beginnen mit DE, griechische mit EL.`, at: (v) => v.id[0],
  },
]

export function business(invoice: Invoice, findings: Finding[]): void {
  applyOnce(head, invoice, findings)
  apply(totals, invoice.totals, invoice, findings)
  if (invoice.sellerGroup) apply(seller, [{ ...invoice.seller, node: invoice.sellerGroup }], invoice, findings)
  apply(payees, invoice.payees, invoice, findings)
  apply(representatives, invoice.representatives as (Party & { node: XmlElement })[], invoice, findings)
  apply(delivery, invoice.deliveryAddresses, invoice, findings)
  apply(lines, invoice.lines, invoice, findings)
  apply(periods, invoice.periods, invoice, findings)
  apply(charges, invoice.everyCharge, invoice, findings)
  apply(breakdown, invoice.everyBreakdown, invoice, findings)
  apply(payments, invoice.payments, invoice, findings)
  apply(referenced('BR-52', 'Eine beigefügte Unterlage hat keine Bezeichnung (BT-122).', true), invoice.documents, invoice, findings)
  apply(referenced('BR-55', 'Zum Verweis auf eine frühere Rechnung fehlt deren Nummer (BT-25).', false), invoice.preceding, invoice, findings)
  apply(attributes, invoice.attributes, invoice, findings)
  apply(vatIds, invoice.vatIds, invoice, findings)
}
