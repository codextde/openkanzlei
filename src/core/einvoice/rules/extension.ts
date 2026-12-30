import { add, cents, equal, subtract, sum, zero } from './decimal.ts'
import { addressSchemes, identifierSchemes, itemClasses } from './code-lists.ts'
import { addresses, attachments, isCreditor, isIn, itemIds, legalIds, mimeTypes, partyIds, placeIds } from './codes.ts'
import { decimalsOf, find, type Invoice, numberOf, some, textOf, tidy, type Totals } from './model.ts'
import { apply, applyOnce, type Finding, type Rule, type Severity } from './rule.ts'
import type { XmlElement } from './xml.ts'

/** What XRechnung adds for its extension (BR-DEX) and for the procurement of clean vehicles (CVD). */

type Node = { node: XmlElement }
const nodes = (list: XmlElement[]): Node[] => list.map((node) => ({ node }))
const isUbl = (i: Invoice) => i.syntax === 'ubl'

const digital = 'XR01 XR02 XR03'
const schemes: [id: string, what: string, list: string, where: typeof partyIds][] = [
  ['BR-DEX-04', 'einer Kennung von Verkäufer, Käufer oder Zahlungsempfänger', identifierSchemes, partyIds], ['BR-DEX-05', 'einer Registernummer', identifierSchemes, legalIds], ['BR-DEX-06', 'der Artikelnummer (BT-157)', identifierSchemes, itemIds],
  ['BR-DEX-07', 'der elektronischen Adresse', addressSchemes, addresses], ['BR-DEX-08', 'der Kennung des Lieferorts (BT-71)', identifierSchemes, placeIds],
]
const schemeRule = ([id, what, list]: (typeof schemes)[number]): Rule<Node> => ({
  // An empty code passes: the official lists have a double blank.
  id, ok: ({ node }, i) => tidy(node.attrs.schemeID) === '' || isIn(`${digital} ${list}`, tidy(node.attrs.schemeID)) || (id === 'BR-DEX-04' && isCreditor(tidy(node.attrs.schemeID), node, i)),
  text: ({ node }) => `Das Verzeichnis ${what} hat den unbekannten Code „${tidy(node.attrs.schemeID)}“.`,
})

const files: Rule<Node>[] = [{ id: 'BR-DEX-01', ok: ({ node }) => [...mimeTypes, 'application/xml'].includes(node.attrs.mimeCode ?? ''), text: ({ node }) => `Die Dateiart „${node.attrs.mimeCode ?? ''}“ einer Anlage (BT-125) ist nicht erlaubt. Möglich sind PDF, PNG, JPEG, CSV, XLSX, ODS und XML.` }]
const parts = (node: XmlElement) => find(node, 'SubInvoiceLine')
const net = (node: XmlElement) => numberOf(find(node, 'LineExtensionAmount'))
const subLines: Rule<Node>[] = [{ id: 'BR-DEX-02', only: 'ubl', severity: 'warning', ok: ({ node }) => equal(net(node), sum(parts(node).map((p) => net(p) ?? zero))), text: 'Der Nettobetrag einer Position ist nicht die Summe ihrer Unterpositionen.', at: ({ node }) => find(node, 'LineExtensionAmount')[0] }]
const subItems: Rule<Node>[] = [{ id: 'BR-DEX-03', only: 'ubl', ok: ({ node }) => find(node, 'Item').every((item) => find(item, 'ClassifiedTaxCategory').length === 1), text: 'Jede Unterposition braucht genau eine Steuerkategorie.' }]

const thirdParty = (i: Invoice) => sum(find(i.root, 'PrepaidPayment/PaidAmount').map((e) => numberOf([e]) ?? zero))
const totals: Rule<Totals>[] = [
  {
    id: 'BR-DEX-09', only: 'ubl', at: (t) => t.payable[0], text: 'Der fällige Betrag (BT-115) muss Gesamtbetrag minus Anzahlungen plus Rundung plus durchlaufende Zahlungen an Dritte sein.',
    ok: (t, i) => {
      const [payable, gross] = [numberOf(t.payable), numberOf(t.gross)]
      return payable !== null && gross !== null && equal(cents(subtract(payable, numberOf(t.rounding) ?? zero)), cents(add(subtract(gross, numberOf(t.prepaid) ?? zero), thirdParty(i))))
    },
  },
]
const has = (id: string, name: string, bt: string): Rule<Node> => ({ id, ok: ({ node }) => find(node, name).some((e) => tidy(e.text) !== ''), text: `Bei einer Zahlung an Dritte fehlt ${bt}.` })
const payments: Rule<Node>[] = [
  has('BR-DEX-10', 'ID', 'die Art (BT-DEX-001)'), has('BR-DEX-11', 'PaidAmount', 'der Betrag (BT-DEX-002)'), has('BR-DEX-12', 'InstructionID', 'die Beschreibung (BT-DEX-003)'),
  { id: 'BR-DEX-13', ok: ({ node }) => decimalsOf(find(node, 'PaidAmount')[0]) <= 2, text: 'Eine Zahlung an Dritte hat mehr als zwei Nachkommastellen.' },
  { id: 'BR-DEX-14', ok: ({ node }, i) => find(node, 'PaidAmount').some((e) => i.currency.some((c) => c.text === e.attrs.currencyID)), text: 'Eine Zahlung an Dritte steht nicht in der Währung der Rechnung.' },
]
const parents: Rule<Node>[] = [{ id: 'BR-DEX-15', only: 'cii', severity: 'warning', ok: (_, i) => !some(i.named('ParentLineID')), text: 'Unterpositionen (ParentLineID) werden in CII noch nicht von allen Empfängern verstanden.' }]

export function extension(i: Invoice, findings: Finding[]): void {
  for (const scheme of schemes) apply([schemeRule(scheme)], nodes(scheme[3][i.syntax](i).filter((e) => e.attrs.schemeID !== undefined)), i, findings)
  apply(files, nodes(attachments[i.syntax](i)), i, findings)
  apply(subLines, nodes([...i.lines.map((l) => l.node), ...i.named('SubInvoiceLine')].filter((n) => some(parts(n)))), i, findings)
  apply(subItems, nodes(i.named('SubInvoiceLine')), i, findings)
  apply(totals, i.totals, i, findings)
  if (isUbl(i)) apply(payments, nodes(find(i.root, 'PrepaidPayment')), i, findings)
  apply(parents, nodes(i.lines.flatMap((l) => find(l.node, 'AssociatedDocumentLineDocument'))), i, findings)
}

const items = (i: Invoice) => i.lines.flatMap((l) => find(l.node, isUbl(i) ? 'Item' : 'SpecifiedTradeProduct'))
const classes = (item: XmlElement) => [...find(item, 'CommodityClassification/ItemClassificationCode'), ...find(item, 'DesignatedProductClassification/ClassCode')]
const vehicles = (item: XmlElement) => classes(item).filter((c) => c.attrs.listID === 'CVD')
const features = (item: XmlElement) => [...find(item, 'AdditionalItemProperty'), ...find(item, 'ApplicableProductCharacteristic')].filter((p) => [...find(p, 'Name'), ...find(p, 'Description')].some((n) => n.text === 'cva'))
const documentNumber = (i: Invoice, ubl: string, cii: string, kind?: string) => (isUbl(i) ? find(i.root, `${ubl}/ID`) : find(i.root, `SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement/${cii}`).filter((d) => !kind || textOf(find(d, 'TypeCode')) === kind).flatMap((d) => find(d, 'IssuerAssignedID'))).some((e) => tidy(e.text) !== '')

const order: Rule<Invoice>[] = [
  { id: 'BR-DE-CVD-01', ok: (i) => documentNumber(i, 'ContractDocumentReference', 'ContractReferencedDocument'), text: 'Die Vertragsnummer fehlt (BT-12). Für saubere Fahrzeuge (CVD) ist sie Pflicht.' },
  { id: 'BR-DE-CVD-02', ok: (i) => documentNumber(i, 'OriginatorDocumentReference', 'AdditionalReferencedDocument', '50'), text: 'Die Vergabe- oder Losnummer fehlt (BT-17). Für saubere Fahrzeuge (CVD) ist sie Pflicht.' },
  { id: 'BR-DE-CVD-03', ok: (i) => items(i).some((item) => some(vehicles(item)) && some(features(item))), text: 'Mindestens eine Position muss die Fahrzeugklasse (BT-158 mit Verzeichnis CVD) und die Eigenschaft cva (BT-160) nennen.' },
]
const vehicle: Rule<Node>[] = [
  { id: 'BR-DE-CVD-06-a', ok: ({ node }) => !some(vehicles(node)) || features(node).length === 1, text: 'Zu einer Fahrzeugklasse (CVD) gehört in derselben Position genau eine Eigenschaft cva (BT-160).' },
  { id: 'BR-DE-CVD-06-b', ok: ({ node }) => !some(features(node)) || vehicles(node).length === 1, text: 'Zur Eigenschaft cva (BT-160) gehört in derselben Position genau eine Fahrzeugklasse (CVD, BT-158).' },
]
const classCodes: Rule<Node>[] = [
  { id: 'BR-TMP-CVD-01', ok: ({ node }) => isIn(`CVD ${itemClasses}`, tidy(node.attrs.listID)), text: 'Das Verzeichnis des Klassifizierungscodes (BT-158) ist unbekannt.' },
  { id: 'BR-DE-CVD-04', ok: ({ node }) => tidy(node.attrs.listID) !== 'CVD' || ['M1', 'M2', 'M3', 'N1', 'N2', 'N3'].includes(tidy(node.text)), text: 'Als Fahrzeugklasse (BT-158) sind M1, M2, M3, N1, N2 und N3 erlaubt.' },
]
const cleanliness: Rule<Node>[] = [{ id: 'BR-DE-CVD-05', ok: ({ node }) => ['clean', 'zero-emission', 'other'].includes(textOf(find(node, 'Value'))), text: 'Die Eigenschaft cva (BT-161) muss clean, zero-emission oder other sein.' }]

export function cleanVehicles(i: Invoice, findings: Finding[]): void {
  applyOnce(order, i, findings)
  apply(vehicle, nodes(items(i)), i, findings)
  apply(classCodes, nodes(items(i).flatMap(classes)), i, findings)
  apply(cleanliness, nodes(items(i).flatMap(features)), i, findings)
}

/** Weights that scenarios.xml of the KoSIT configuration gives to rules of CEN, for XRechnung and its two variants. */
const standard: Record<string, Severity> = { 'BR-CL-21': 'warning', 'BR-CL-23': 'warning', 'UBL-CR-646': 'error', 'CII-SR-452': 'error', 'CII-SR-453': 'error', 'CII-SR-454': 'error', 'CII-SR-465': 'error', 'CII-SR-466': 'error' }
export function weights(kind: 'xrechnung' | 'extension' | 'vehicles', syntax: Invoice['syntax']): Record<string, Severity> {
  if (kind === 'xrechnung') return standard
  if (kind === 'vehicles') return { ...standard, 'BR-CL-13': 'info' }
  // Rules of the extension take the place of these.
  return { ...standard, 'UBL-CR-646': 'info', 'BR-CL-10': 'info', 'BR-CL-11': 'info', 'BR-CL-21': 'info', 'BR-CL-24': 'info', 'BR-CL-25': 'info', 'BR-CL-26': 'info', ...(syntax === 'ubl' && { 'BR-CO-16': 'info' }) }
}

/** Rules for which the profile EXTENDED of Factur-X/ZUGFeRD has a version of its own, mostly because of sub lines. There they are only a hint. */
export const softInExtended = /^BR-(2[2-46-8]|38|44|54|CO-(04|1[0-35-7]|22|24)|(S|Z|E|AE|IC|G|O|AF|AG)-0[18]|S-(09|10)|Z-10|O-(0[2-4]|1[1-4]))$/
