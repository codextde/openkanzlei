import { business } from './rules/business.ts'
import { codes } from './rules/codes.ts'
import { cleanVehicles, extension, softInExtended, weights } from './rules/extension.ts'
import { germany } from './rules/germany.ts'
import type { Invoice } from './rules/model.ts'
import { peppol } from './rules/peppol.ts'
import { type Profile, readProfile } from './rules/profile.ts'
import { readCii } from './rules/read-cii.ts'
import { readUbl } from './rules/read-ubl.ts'
import type { Finding, Severity } from './rules/rule.ts'
import { schema } from './rules/schema.ts'
import { syntaxCii } from './rules/syntax-cii.ts'
import { syntaxUbl } from './rules/syntax-ubl.ts'
import { sums } from './rules/totals.ts'
import { vat } from './rules/vat.ts'
import { everything, parseXml, pathOf, XmlError, type XmlElement } from './rules/xml.ts'

/**
 * Checks an e-invoice in UBL or CII against EN 16931 and, when it calls itself an XRechnung, against the German rules.
 * Runs in the browser and on the server, without Java, XSLT or a network.
 *
 * Written from the texts of the standards and the official rules, in our own code:
 * - EN 16931 for UBL and CII, CEN release 1.3.16 (EUPL 1.2), github.com/ConnectingEurope/eInvoicing-EN16931. This is the
 *   release the KoSIT configuration carries; 1.3.17 renames BR-AF and BR-AG to BR-IG and BR-IP.
 * - XRechnung 3.0.2, Schematron 2.6.0 (Apache 2.0), github.com/itplr-kosit/xrechnung-schematron, and the weights in
 *   the validator configuration of 2026-08-31.
 * - XML schemas of UBL 2.1 (OASIS) and CII D16B (UN/CEFACT), see rules/schema.ts.
 *   One difference is on purpose: several earlier invoices (BG-3) in a ZUGFeRD file are a warning, because its current
 *   schema allows them, while the validator still uses D16B and refuses the file.
 *
 * The KoSIT configuration knows EN 16931 and XRechnung 3.0 and refuses every other identifier. Peppol BIS, BASIC and
 * EXTENDED are checked here against the rules of EN 16931, with a hint that this was all.
 *
 * Left out: UBL-CR, CII-SR and UBL-DT that only warn about elements or attributes EN 16931 has no use for; they never
 * change the verdict. An invoice is accepted when there is no finding of severity "error".
 * test/invoicing/official.ts compares the result with the official validator.
 */
export type { Finding, Profile, Severity }

const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2 }

function read(xml: string): { root: XmlElement | null; error: string } {
  try {
    return { root: parseXml(xml), error: '' }
  } catch (error) {
    if (error instanceof XmlError) return { root: null, error: error.message }
    throw error
  }
}

export const profileOf = (xml: string): Profile => readProfile(read(xml).root)

export function validate(xml: string): Finding[] {
  const { root, error } = read(xml)
  if (!root) return [{ rule: 'XML', severity: 'error', message: error, path: '' }]
  const profile = readProfile(root)
  if (!profile.syntax) return [{ rule: 'PROFIL', severity: 'error', message: profile.name === 'ZUGFeRD 1.0' ? 'ZUGFeRD 1.0 entspricht nicht EN 16931 und gilt nicht als E-Rechnung. Bitte eine Rechnung ab ZUGFeRD 2 anfordern.' : 'Das ist keine E-Rechnung: Die Datei ist weder UBL (Invoice, CreditNote) noch CII (CrossIndustryInvoice).', path: `/${root.tag}` }]
  const findings = profileFindings(profile, `/${root.tag}`)
  // Nothing to be gained from rules that were made for something else.
  if (profile.kind === 'minimum' || profile.kind === 'basicwl' || (profile.kind === 'unknown' && profile.full)) return findings

  const elements = everything(root)
  const byName = Map.groupBy(elements, (e) => e.name)
  const invoice = (profile.syntax === 'ubl' ? readUbl : readCii)(root, elements, (name) => byName.get(name) ?? [])
  const german = profile.kind === 'xrechnung' || profile.kind === 'extension' || profile.kind === 'vehicles' ? profile.kind : null
  for (const rules of [business, sums, vat, codes]) rules(invoice, findings)
  if (profile.kind === 'extended') {
    // Its schema is a later one with elements of its own, so neither D16B nor the rules on the syntax fit.
    for (const f of findings) if (softInExtended.test(f.rule)) f.severity = 'warning'
  } else {
    schema(profile.syntax, root, findings)
    if (profile.syntax === 'cii') preceding(invoice, german !== null, findings)
    ;(profile.syntax === 'ubl' ? syntaxUbl : syntaxCii)(invoice, findings)
  }
  if (german) {
    germany(invoice, findings)
    peppol(invoice, findings)
    if (german === 'extension') extension(invoice, findings)
    if (german === 'vehicles') cleanVehicles(invoice, findings)
    const weight = weights(german, profile.syntax)
    for (const f of findings) f.severity = weight[f.rule] ?? f.severity
  }
  return findings.sort((a, b) => rank[a.severity] - rank[b.severity])
}

function preceding(invoice: Invoice, german: boolean, findings: Finding[]): void {
  const second = invoice.preceding[1]?.node
  if (second) findings.push({ rule: 'XSD', severity: german ? 'error' : 'warning', message: `Die Rechnung verweist auf mehrere frühere Rechnungen (BG-3). ${german ? 'Eine XRechnung in CII darf nur eine nennen, weitere gehören in die Bemerkung.' : 'ZUGFeRD erlaubt das in seiner neuen Fassung, das Prüfprogramm der KoSIT lehnt die Datei ab.'}`, path: pathOf(second) })
}

function profileFindings(profile: Profile, path: string): Finding[] {
  const finding = (severity: Severity, message: string): Finding[] => [{ rule: 'PROFIL', severity, message, path }]
  if (profile.current || !profile.id.trim()) return []
  if (profile.id !== profile.id.trim()) return finding('error', 'Vor oder nach der Kennung der Vorgabe (BT-24) stehen Leerzeichen. Bitte entfernen, sonst erkennt sie kein Prüfprogramm.')
  switch (profile.kind) {
    case 'minimum':
    case 'basicwl':
      return finding('error', `Das Profil ${profile.name.replace(/^.* (?=MINIMUM|BASIC)/, '')} enthält keine Positionen und gilt nicht als E-Rechnung nach EN 16931. Bitte eine Rechnung mindestens im Profil BASIC anfordern.`)
    case 'xrechnung':
    case 'extension':
    case 'vehicles':
      return finding('error', `Die Kennung „${profile.id}“ (${profile.name}) gehört zu keiner gültigen XRechnung. Gültig ist die Version 3.0.`)
    case 'unknown':
      if (profile.full) return finding('error', `Die Rechnung folgt der neuen Fassung ${profile.name}. Dafür gibt es noch keine amtlichen Prüfregeln, gültig ist die Fassung von 2017.`)
      return finding('error', `Die Kennung „${profile.id}“ (BT-24) nennt nicht EN 16931. Sie muss mit urn:cen.eu:en16931:2017 beginnen.`)
    case 'extended':
      return finding('info', 'Das Profil EXTENDED geht über EN 16931 hinaus. Geprüft wurden nur die Regeln, die es mit EN 16931 teilt.')
    default:
      return finding('info', `Geprüft wurden die Regeln von EN 16931, nicht die zusätzlichen von ${profile.name}.`)
  }
}
