import { find } from './model.ts'
import type { XmlElement } from './xml.ts'

export interface Profile {
  syntax: 'ubl' | 'cii' | null
  /** Specification identifier (BT-24) as written in the file. */
  id: string
  /** "EN 16931", "XRechnung 3.0", "XRechnung 3.0 Extension", "Factur-X/ZUGFeRD BASIC", …, "unbekannt". */
  name: string
  kind: 'en16931' | 'xrechnung' | 'extension' | 'vehicles' | 'minimum' | 'basicwl' | 'basic' | 'extended' | 'other' | 'unknown'
  /** The file claims to be an invoice in the sense of EN 16931, with lines and everything it needs. */
  full: boolean
  /** The release of the rules knows this identifier. */
  current: boolean
}

const core = 'urn:cen.eu:en16931:2017'
const xrechnung = `${core}#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0`
const known = new Map<string, [Profile['kind'], string]>([
  [core, ['en16931', 'EN 16931']],
  [xrechnung, ['xrechnung', 'XRechnung 3.0']],
  [`${xrechnung}#conformant#urn:xeinkauf.de:kosit:extension:xrechnung_3.0`, ['extension', 'XRechnung 3.0 Extension']],
  [`${xrechnung}#compliant#urn:xeinkauf.de:kosit:xrechnung:cvd_0.9`, ['vehicles', 'XRechnung 3.0 CVD 0.9']],
])

function syntaxOf(root: XmlElement): 'ubl' | 'cii' | null {
  if (root.name === 'CrossIndustryInvoice' && root.space === 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100') return 'cii'
  return (root.name === 'Invoice' || root.name === 'CreditNote') && root.space === `urn:oasis:names:specification:ubl:schema:xsd:${root.name}-2` ? 'ubl' : null
}

export function readProfile(root: XmlElement | null): Profile {
  const syntax = root && syntaxOf(root)
  if (!root || !syntax) {
    const old = root?.name === 'CrossIndustryDocument'
    return { syntax: null, id: '', name: old ? 'ZUGFeRD 1.0' : 'unbekannt', kind: 'unknown', full: false, current: false }
  }
  const id = find(root, syntax === 'ubl' ? 'CustomizationID' : 'ExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID')[0]?.text ?? ''
  const exact = known.get(id)
  // There is no credit note with extension.
  if (exact && !(exact[0] === 'extension' && root.name === 'CreditNote')) return { syntax, id, name: exact[1], kind: exact[0], full: true, current: true }
  const padded = known.get(id.trim())
  if (padded && id !== id.trim()) return { syntax, id, name: padded[1], kind: padded[0], full: true, current: false }
  const is = (name: string, kind: Profile['kind'], full: boolean): Profile => ({ syntax, id, name, kind, full, current: false })
  const version = /xrechnung[_:](\d+\.\d+)/i.exec(id)?.[1]
  if (/xrechnung/i.test(id)) return is(`XRechnung${version ? ` ${version}` : ''}${/extension/i.test(id) ? ' Extension' : /cvd/i.test(id) ? ' CVD' : ''}`, /extension/i.test(id) ? 'extension' : /cvd/i.test(id) ? 'vehicles' : 'xrechnung', true)
  if (/factur-x|zugferd|ferd/i.test(id)) {
    if (/minimum/i.test(id)) return is('Factur-X/ZUGFeRD MINIMUM', 'minimum', false)
    if (/basicwl/i.test(id)) return is('Factur-X/ZUGFeRD BASIC WL', 'basicwl', false)
    if (/extended/i.test(id)) return is('Factur-X/ZUGFeRD EXTENDED', 'extended', true)
    if (/basic/i.test(id)) return is('Factur-X/ZUGFeRD BASIC', 'basic', true)
  }
  if (/peppol/i.test(id) && id.startsWith(core)) return is('Peppol BIS Billing 3.0', 'other', true)
  const later = /^urn:cen\.eu:en16931:(\d{4})/.exec(id)?.[1]
  if (later && later !== '2017') return is(`EN 16931:${later}`, 'unknown', true)
  return id.trim().startsWith(core) ? is('EN 16931 mit eigenen Regeln', 'other', true) : is('unbekannt', 'unknown', false)
}
