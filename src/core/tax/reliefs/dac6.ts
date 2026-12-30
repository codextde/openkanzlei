import type { IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { el, xml, type XmlNode } from '../../xml.ts'
import { badText, wholeEuro } from './xmlRules.ts'

/** Hallmarks of § 138e AO with the codes of the schema DAC6DE 1.07. */
export const hallmarks = {
  DAC6A1: 'A1 Vertraulichkeitsklausel', DAC6A2a: 'A2a Vergütung nach Höhe des Steuervorteils', DAC6A2b: 'A2b Vergütung nur bei Steuervorteil', DAC6A3: 'A3 Standardisierte Dokumente oder Struktur', DAC6B1: 'B1 Erwerb eines Verlustunternehmens', DAC6B2: 'B2 Umwandlung von Einkünften in niedriger besteuerte',
  DAC6B3: 'B3 Zirkuläre Vermögensverschiebung', DAC6C1a: 'C1a Zahlung an Empfänger ohne Ansässigkeitsstaat', DAC6C1bi: 'C1b i Empfänger in Staat ohne Körperschaftsteuer', DAC6C1bii: 'C1b ii Empfänger in nicht kooperativem Staat', DAC6C1c: 'C1c Zahlung dort vollständig steuerfrei',
  DAC6C1d: 'C1d Steuerlich begünstigte Zahlung', DAC6C2: 'C2 Abschreibung in mehreren Staaten', DAC6C3: 'C3 Befreiung von Doppelbesteuerung in mehreren Staaten', DAC6C4: 'C4 Übertragung mit wesentlich anderem Wert', DAC6D1Other: 'D1 Umgehung des Informationsaustauschs, andere Form',
  DAC6D1a: 'D1a Konto, das keines im Sinne des Standards ist', DAC6D1b: 'D1b Übertragung in Staat ohne Austausch', DAC6D1c: 'D1c Umwandlung in nicht gemeldete Einkünfte', DAC6D1d: 'D1d Übertragung auf nicht meldendes Institut', DAC6D1e: 'D1e Rechtsträger, der Meldung ausschließt', DAC6D1f: 'D1f Unterlaufen der Prüfpflichten',
  DAC6D2: 'D2 Intransparente Eigentümerkette', DAC6E1: 'E1 Einseitige Safe-Harbour-Regel', DAC6E2: 'E2 Übertragung schwer zu bewertender immaterieller Werte', DAC6E3: 'E3 Funktionsverlagerung, Gewinn sinkt um mehr als die Hälfte',
} as const
export type Hallmark = keyof typeof hallmarks
export const reasons = { DAC6701: 'Zur Umsetzung bereitgestellt', DAC6702: 'Nutzer ist bereit zur Umsetzung', DAC6703: 'Erster Schritt der Umsetzung gemacht', DAC6704: 'Hilfe, Unterstützung oder Beratung geleistet' } as const
export const dutyRoles = { intermediary: 'Intermediär, der die Gestaltung konzipiert, vermarktet oder verwaltet', helper: 'Intermediär, der nur unterstützt', user: 'Nutzer der Gestaltung' } as const
export const userGrounds = { DAC61104: 'Intermediär ist zur Verschwiegenheit verpflichtet', DAC61105: 'Intermediär sitzt außerhalb der EU', DAC61106: 'Eigene Gestaltung ohne Intermediär' } as const

export interface Dac6Party {
  id: string
  kind: 'person' | 'organisation'
  name: string
  first: string
  birthDate: IsoDate | null
  birthPlace: string
  tin: string
  street: string
  zip: string
  city: string
  country: string
}
export interface Dac6 {
  /** BZSt number or account of the portal, part of the message number. */
  account: string
  /** Given by the BZSt when others reported the arrangement before. */
  arrangementId: string
  disclosureId: string
  discloser: Dac6Party
  role: keyof typeof dutyRoles
  ground: keyof typeof userGrounds
  marketable: boolean
  users: { party: Dac6Party; implementedOn: IsoDate | null }[]
  helpers: Dac6Party[]
  name: string
  summary: string
  provisions: string
  implementedOn: IsoDate | null
  reason: keyof typeof reasons
  hallmarks: Hallmark[]
  otherText: string
  /** The main benefit test of § 138d Abs. 3 Satz 1 Nr. 3 Buchst. a AO is met. */
  mainBenefit: boolean
  /** Empty: unknown. */
  amount: Cents | null
  states: string[]
}
export const emptyParty = (id: string): Dac6Party => ({ id, kind: 'organisation', name: '', first: '', birthDate: null, birthPlace: '', tin: '', street: '', zip: '', city: '', country: 'DE' })
export const emptyDac6 = (): Dac6 => ({
  account: '', arrangementId: '', disclosureId: '', discloser: emptyParty('m'), role: 'intermediary', ground: 'DAC61106', marketable: false, users: [], helpers: [], name: '', summary: '', provisions: '', implementedOn: null, reason: 'DAC6703', hallmarks: [], otherText: '', mainBenefit: false, amount: null, states: ['DE'],
})
/** Hallmarks that count only together with the main benefit test, § 138e Abs. 1 AO: A, B and C1 b i, c, d. */
const needsBenefit = (h: Hallmark) => /^DAC6(A|B|C1bi$|C1c|C1d)/.test(h)

const partyProblems = (p: Dac6Party, who: string): string[] => [
  ...(p.name ? [] : [`${who}: Name`]), ...(p.tin ? [] : [`${who}: Steuernummer, Steuer-ID oder ausländische Nummer`]), ...(p.city ? [] : [`${who}: Ort`]), ...(/^[A-Z]{2}$/.test(p.country) ? [] : [`${who}: Staat`]),
]
export function dac6Problems(d: Dac6): string[] {
  const users = d.role === 'user' ? [] : d.users
  return [
    ...(/^[A-Z0-9]{4,20}$/.test(d.account) ? [] : ['BZSt-Nummer oder Benutzerkonto der meldenden Stelle']), ...partyProblems(d.discloser, 'Meldende Stelle'), ...users.flatMap((u, n) => partyProblems(u.party, u.party.name || `Nutzer ${n + 1}`)), ...d.helpers.flatMap((p, n) => partyProblems(p, p.name || `Intermediär ${n + 1}`)),
    ...(d.role !== 'user' && !d.marketable && !d.users.length ? ['mindestens ein Nutzer'] : []), ...(d.name ? [] : ['Bezeichnung der Gestaltung']), ...(d.summary ? [] : ['Zusammenfassung']), ...(d.provisions ? [] : ['Einschlägige Rechtsvorschriften']), ...(d.implementedOn ? [] : ['Tag des ersten Umsetzungsschritts']),
    ...(d.hallmarks.length ? [] : ['mindestens ein Kennzeichen nach § 138e AO']), ...(d.hallmarks.includes('DAC6D1Other') && !d.otherText ? ['Erläuterung zu Kennzeichen D1'] : []),
    ...(d.hallmarks.length && d.hallmarks.every(needsBenefit) && !d.mainBenefit ? ['Diese Kennzeichen zählen nur, wenn ein steuerlicher Vorteil der Hauptvorteil ist (§ 138e Abs. 1 AO). Dann das Feld ankreuzen, sonst entfällt die Meldung'] : []),
    ...(d.states.length ? [] : ['betroffene EU-Staaten']), ...badText([d.name, d.summary, d.provisions, d.otherText, d.discloser.name]),
  ]
}

const t = (tag: string, ...children: Parameters<typeof el>[2][]) => el(`dac6de:${tag}`, null, ...children)
function party(p: Dac6Party): XmlNode {
  const tin = el('dac6de:TIN', { issuedBy: p.country }, p.tin)
  const address = t('Address', p.street && t('Street', p.street), p.zip && t('PostCode', p.zip), t('City', p.city), t('Country', p.country))
  const living = t('ResCountryCodes', t('ResCountryCode', p.country))
  const unknown = (tag: string, value: string | null) => el(`dac6de:${tag}`, value ? null : { unknown: 'true' }, value || '')
  return p.kind === 'person'
    ? t('Individual', t('IndividualName', unknown('FirstName', p.first), t('LastName', p.name)), unknown('BirthDate', p.birthDate), unknown('BirthPlace', p.birthPlace), tin, address, living)
    : t('Organisation', t('OrganisationName', p.name), tin, address, living)
}

/** File for the XML upload of the BZSt portal: schema DAC6DE 1.07, message number after the record description 3.0. */
export function dac6File(d: Dac6, seq: number, now: string): { xml: string; reference: string } {
  const reference = `DEM${now.slice(0, 10).replaceAll('-', '')}${d.account}${seq}`
  const date = (tag: string, value: IsoDate | null) => el(`dac6de:${tag}`, value ? null : { unknown: 'true' }, value ?? '')
  const liability = d.role === 'user'
    ? t('RelevantTaxpayerDiscloser', t('RelevantTaxpayerNexus', 'RTNEXa'), t('Capacity', d.ground)) : t('IntermediaryDiscloser', t('IntermediaryNexus', 'INEXa'), t('Capacity', d.role === 'helper' ? 'DAC61102' : 'DAC61101'))
  const users = d.role === 'user' ? [{ party: d.discloser, implementedOn: d.implementedOn }, ...d.users] : d.users
  const text = (tag: string, value: string) => el(`dac6de:${tag}`, { language: 'DE' }, value.slice(0, 4000))
  const root = el('dac6de:DAC6_Arrangement', { 'xmlns:dac6de': 'urn:de:bzst:dac6:v1' },
    t('Header', ...[...new Set(['DE', ...d.states])].map((s) => t('ReceivingCountries', s)), t('MessageRefId', reference), t('Timestamp', `${now.slice(0, 19)}.000`), t('MarketableArrangement', String(d.marketable))),
    d.arrangementId && t('ArrangementID', d.arrangementId),
    t('DAC6Disclosure', d.disclosureId && t('DisclosureID', d.disclosureId), t('Language', 'DE'), t('Disclosing', t('ID', party(d.discloser)), t('Liability', liability)), t('InitialDisclosureMA', String(d.marketable && !d.arrangementId)),
      users.length > 0 && t('RelevantTaxPayers', ...users.map((u) => t('RelevantTaxpayer', t('ID', party(u.party)), date('TaxpayerImplementingDate', u.implementedOn)))),
      d.helpers.length > 0 && t('Intermediaries', ...d.helpers.map((p) => t('Intermediary', t('ID', party(p))))),
      t('DisclosureInformation', date('ImplementingDate', d.implementedOn), t('Reason', d.reason), t('Summary', t('Disclosure_Name', d.name.slice(0, 400)), text('Disclosure_Description', d.summary)), t('NationalProvision', text('Text', d.provisions), t('Country', 'DE')),
        d.amount === null ? el('dac6de:Amount', { unknown: 'true' }, '') : el('dac6de:Amount', { currCode: 'EUR' }, String(wholeEuro(d.amount))), t('ConcernedMSs', ...[...new Set(d.states)].map((s) => t('ConcernedMS', s))), t('MainBenefitTest1', String(d.mainBenefit)),
        t('Hallmarks', t('ListHallmarks', ...d.hallmarks.map((h) => t('Hallmark', h))), d.hallmarks.includes('DAC6D1Other') && text('DAC6D1OtherInfo', d.otherText)))))
  return { xml: xml(root), reference }
}
