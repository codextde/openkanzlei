import { addMonths } from '../dates.ts'
import type { A1Kind } from './a1Kinds.ts'
import { rows } from './a1Kinds.ts'
import { a1Offices, dvkaReceiver, ownInsurer } from './a1Office.ts'
import { type A1Source, a1Records, aboard, controls, firmFacts, home, letters, personName, placed, short, small, text } from './a1Records.ts'
import { farmFund, insurerName, MINIJOB_CENTER, receivingOffice } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import type { Answers } from './requestKinds.ts'
import { nationality } from './survey.ts'
import type { SvFrame } from './svBuild.ts'
import { extending, inDetail, isCarrier, onFlagShip, type SvaKind, type Treaty, treatyOf } from './svaKinds.ts'
import { address, yes } from './svXml.ts'
import type { XmlFields } from './xmlSchema.ts'

/** Records of the applications for states with an agreement (schemas 106c, 2.0.0). Keys of the answers: svaKinds.ts. */

/** States where the DVKA takes postings of people without contributions to the pension insurance; for the others a paper goes to the Deutsche Rentenversicherung Bund (Gemeinsame Grundsätze SVA, 2.1). */
const dvkaStates = ['BA', 'IL', 'XK', 'MA', 'MD', 'ME', 'CH', 'RS', 'TN', 'TR', 'US']
/** Who takes an application for a posting: the insurer that gets the pension contributions, never the Minijob-Zentrale. */
export function svaOffice(e: EmployeeRecord, country: string): { receiver: string; name: string; gap: string | null } {
  const paid = /^.[13]/.test(e.contributionGroup) && e.insurer !== null && e.insurer !== MINIJOB_CENTER && e.personGroup !== '109'
  if (paid && farmFund(e.insurer)) return { receiver: '', name: insurerName(e.insurer), gap: 'Die landwirtschaftliche Krankenkasse nimmt den Antrag nur auf Papier an' }
  if (paid) return { receiver: receivingOffice(e.insurer!), name: insurerName(e.insurer), gap: null }
  if (!country || dvkaStates.includes(country)) return { receiver: dvkaReceiver, name: a1Offices[dvkaReceiver]!, gap: null }
  return { receiver: '', name: 'Deutsche Rentenversicherung Bund', gap: 'Ohne Rentenbeiträge an eine Krankenkasse geht dieser Antrag nur auf Papier an die Deutsche Rentenversicherung Bund' }
}

const land = (a: Answers) => nationality(String(a.country ?? ''))
const stays = (a: Answers, key = 'earlier') => rows(a, key).map((s) => ({ Beginn: text(s, 'from'), Ende: text(s, 'to'), Name: text(s, 'place', 50), Ort: text(s, 'city', 34) }))
const isNew = (s: A1Source) => s.record.start > addMonths(s.start, -2)
/** Somebody new in the firm: was the job only for the stay abroad? */
const purpose = (s: A1Source, t: Treaty): XmlFields => ({
  Mindestbeschaeftigungszeitraum: yes(!isNew(s)),
  ...(isNew(s) ? { Mindestbeschaeftigungszeitraum_Unterschritten: {
    Beschaeftigt_Seit: s.record.start, Taetigkeit_Vor_Entsendung: text(s.answers, 'work'), ...(t.recent === 'full' ? { Geltung_Deutscher_Rechtsvorschriften: yes(s.answers.lawBefore) } : {}), ...(t.recent ? { Aufenthalt: yes(s.answers.home) } : {}), Weiterbeschaeftigung: yes(s.answers.goesOn),
  } } : {}),
})
const extraFields = { field: 'Taetigkeitsbereich', turnover: 'Umsatzanteil', staff: 'Anteil_Arbeitnehmer', office: 'Verwaltungspersonal' } as const
const extras = (a: Answers, t: Treaty): XmlFields => (t.firm ? { Sva_Zusatzfragen: Object.fromEntries(t.firm.map((k) => [extraFields[k], yes(a[k])])) } : {})
const partner = (a: Answers): XmlFields => ({ Verbundenes_Unternehmen: yes(a.group), ...(a.group === true ? { Angaben_Verbundenes_Unternehmen: { Wirtschaftlicher_Wert: yes(a.value), Weiterbelastung_Lohnkosten: yes(a.charged) } } : {}) })
const before = (a: Answers): XmlFields => ({ Vorherige_Beschaeftigung_Ausland: yes(a.before), ...(a.before === true ? { Angaben_Vorherige_Beschaeftigung: stays(a) } : {}) })
const replacing = (a: Answers): XmlFields => (a.country === 'AL' ? { Abloesung_Vorherige_Person: yes(a.replaces), ...(a.replaces === true ? { Dauer_Entsendung_Abgeloeste_Person: { Beginn_Tez: text(a, 'actualFrom'), Ende_Tez: text(a, 'actualTo') } } : {}) } : {})
function detail(s: A1Source, t: Treaty): XmlFields {
  const a = s.answers
  return {
    Art_Der_Befristung_Voruebergehende_Taetigkeit: text(a, 'limit'), ...partner(a), Arbeitsvertrag_Ausland: yes(a.local), ...(a.local === true && !t.noVisa ? { Entgeltanspruch_Ausland: yes(a.localPay), Arbeitsvisum: yes(a.visaOnly) } : {}),
    ...(Array.isArray(t.earlier) ? before(a) : { Vorherige_Entsendung_Ausland: text(a, 'before12'), ...(a.before12 === '2' ? { Angaben_Vorherige_Entsendung: stays(a) } : a.before12 === '3' ? { Vorherige_Beschaeftigung_Ausland_Anderer_Ag: yes(a.lately) } : {}) }),
    Einstellungszweck: purpose(s, t), ...replacing(a), ...extras(a, t),
  }
}
const abroad = (a: Answers): XmlFields => (a.homeZip && a.homeCity ? { Anschrift_Person_Im_Abkommensstaat: { ...placed(a, 'homeStreet', 'homeZip', 'homeCity'), Land: land(a) } } : {})
/** What the certificate of this state needs besides. */
const papers = (s: A1Source, t: Treaty): XmlFields => ({ ...(t.address ? abroad(s.answers) : {}), ...(t.number ? { [t.number.element]: text(s.answers, 'foreignNumber', 20) } : {}), ...(s.answers.country === 'UY' ? { Geburtsort: s.record.birthPlace } : {}) })
function service(s: A1Source, t: Treaty): XmlFields {
  const a = s.answers
  const more = inDetail(a) ? { Weitere_Angaben: detail(s, t) } : {}
  if (t.service === 'mission') return { Beschaeftigungsverhaeltnis_In_Der_Vertretung: yes(a.mission), ...(a.mission === true ? { Persoenlicher_Geltungsbereich: yes(a.german) } : {}), ...more }
  return { Beschaeftigungsverhaeltnis: text(a, 'service'), ...(a.service !== '4' ? { Persoenlicher_Geltungsbereich: yes(a.german) } : {}), ...(t.lived && a.service === '3' ? { Gewoehnlicher_Aufenthalt_Beschaeftigungsstaat: yes(a.lived) } : {}), ...more }
}
/** Work on a ship under the flag of the state; the insurer wants to know who lives where and who owns it. */
const ship = (a: Answers): XmlFields => {
  if (!onFlagShip(a)) return {}
  const harbour = a.country === 'TR' ? { Einsatz_Hafen: yes(a.harbour) } : {}
  return a.harbour === true ? harbour : { ...harbour, Aufenthalt_Seeschiff: yes(a.shipHome), ...(a.shipHome === true && a.country !== 'CN' ? { Seeschiff_Eigentuemer: yes(a.shipOwner) } : {}) }
}
const simpleNames: Record<string, string> = { IL: 'Vereinfachte_Antragsstellung', TR: 'Vereinfachte_Antragstellung_Tuerkei' }
function state(s: A1Source, t: Treaty): XmlFields {
  const a = s.answers
  const country = String(a.country)
  if (country === 'CA') return { Can_Quebec: yes(a.quebec), [a.quebec === true ? 'Sva_Quebec' : 'Sva_Kanada']: a.quebec === true ? service(s, t) : detail(s, t) }
  if (country === 'CN') return { ...detail(s, t), Entsendung_Seeschiff: yes(a.seaShip), ...ship(a), ...(a.seaShip === true && a.shipHome === true ? { Angaben_Reederei: { Name_Reederei: text(a, 'owner', 50), Anschrift_Reederei: { ...placed(a, 'ownerStreet', 'ownerZip', 'ownerCity'), Land: land(a) } } } : {}), ...papers(s, t) }
  const simple = t.carrier ? { [simpleNames[country] ?? 'Vereinfachte_Antragstellung']: typeof t.carrier === 'object' ? text(a, 'transport') : yes(a.carrier) } : {}
  if (t.carrier && t.service) return { ...simple, ...ship(a), ...(isCarrier(a) ? {} : { Erweiterte_Antragstellung: service(s, t) }), ...papers(s, t) }
  if (t.carrier) return { ...(country === 'BA' ? { Bih_Gebiet: text(a, 'region') } : {}), ...simple, ...(isCarrier(a) ? {} : { Weitere_Angaben: detail(s, t) }) }
  return { ...(t.service ? service(s, t) : detail(s, t)), ...papers(s, t) }
}

const names = (e: EmployeeRecord) => {
  const { Grundangaben_Name, Namensergaenzungen: { Geburtsort: _, Geburtsland: __, ...more } } = personName(e)
  return { Name: { Grundangaben_Name, Namensergaenzungen: more }, Anschrift_Wohnstaat: home(e), ...(ownInsurer(e) ? { Angaben_Sv: { Bbnr_Kk: ownInsurer(e) } } : {}) }
}
const employer = (x: SvFrame, s: A1Source, at: string): XmlFields => ({
  Grunddaten: { Name: short(s.firm.name), [at]: { ...address(s.firm.street, s.firm.zip, s.firm.city), Land: nationality('DE') }, ...firmFacts(x, s) },
  Arbeitnehmerueberlassung: yes(s.answers.leased), ...(s.answers.leased === true ? { Abfrage_Ueberlassung: { Gewerbe_Arbeitnehmerueberlassung: yes(s.answers.leasing), Erlaubnis_Arbeitnehmerueberlassung: yes(s.answers.permit) } } : {}),
  Schriftwechsel_Kontakt: letters(s),
})
const site = (a: Answers): XmlFields =>
  a.onShip === true ? { Schiff: aboard(a) } : a.noFixed === true ? { Keine_Feste_Beschaeftigungsstelle: 'J' } : { Feste_Beschaeftigungsstelle: { Name: text(a, 'place', 50), ...(a.telework ? { Telearbeit_Anteil: text(a, 'telework') } : {}), Anschrift_Beschaeftigungsstelle: placed(a) } }
const work = (s: A1Source): XmlFields => ({ Geringfuegige_Beschaeftigung: small(s.record), Organisatorische_Eingliederung: yes(s.answers.included), Entgeltanspruch: text(s.answers, 'claim') })
const outlook = (a: Answers): XmlFields => ({ Vorherige_Geltung_Rechtsvorschriften: yes(a.insuredBefore), Rueckkehr_Deutschland: yes(a.noReturn) })

/** Posting, and what else an agreement keeps under German law (Anlage 1). */
function svaRecord(x: SvFrame, s: A1Source): XmlFields {
  const a = s.answers
  const t = treatyOf(a)
  return { Sva_Antrag_Entsendung: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person: names(s.record), Angaben_Arbeitgeber: employer(x, s, 'Anschrift_Arbeitgeber'),
    Entsendung_In_Abkommensstaat: { Land_Entsendung: land(a), Beginn: s.start, Ende: s.end, Angaben_Beschaeftigung_Deutschland: { ...work(s), ...outlook(a) }, ...(t ? { [t.element === 'Sva_Quebec' ? 'Sva_Kanada_Quebec' : t.element]: state(s, t) } : {}) },
    Beschaeftigungsstelle_Ausland: site(a), Erklaerung_Antragsteller: { Angaben: 'J' },
  } }
}

const voluntary = (a: Answers, t: Treaty): XmlFields => ({ ...(t.voluntary === 'none' ? {} : { Antragspflichtversicherung_Rv: yes(a.voluntaryPension) }), ...(t.voluntary ? {} : { Antragspflichtversicherung_Av: yes(a.voluntaryJobless) }) })
const lasting = (a: Answers): XmlFields => ({ Gesamtdauer: yes(a.total), ...(a.total === true ? { Begruendung_Ueber_5_Jahre: text(a, 'over5') } : {}) })
/** Exception agreement, or a longer posting where the agreement provides for it (Anlage 3). */
function svaExceptionRecord(x: SvFrame, s: A1Source): XmlFields {
  const { answers: a, record: e } = s
  const t = treatyOf(a)
  const list = rows(a, 'stays').map((r, n) => ({ ...stays(a, 'stays')[n]!, Geltung_Deutscher_Rechtsvorschriften: yes(r.germanLaw), Land: land(a) }))
  const earlier = list.length ? { Angaben_Vorherige_Auslandsbeschaeftigung: list } : {}
  const agreement = (inside: XmlFields): XmlFields => ({
    Angaben_Geschaeftstaetigkeit: { Umsatzanteil: yes(a.turnover), Personal: yes(a.staff), Verwaltungspersonal: yes(a.office) },
    Angaben_Beschaeftigung_Deutschland_Av: {
      Taetigkeit: e.activityKey?.slice(0, 5), Mindestbeschaeftigungszeitraum: yes(!isNew(s)), Beschaeftigt_Seit: isNew(s) ? e.start : null, Erfuellung_Melde_Und_Beitragspflichten: yes(a.duties), Geltung_Deutscher_Rechtsvorschriften_Mindestzeitraum: yes(a.insured2),
      Arbeitsvertrag: text(a, 'contract'), Unternehmensverbund: yes(a.group), Wirtschaftlicher_Wert: yes(a.value), Weiterbelastung_Lohnkosten_Av: text(a, 'charging'), Organisatorische_Eingliederung: yes(a.included),
      ...(a.contract === '3' || a.contract === '4' ? { Berichtspflicht: yes(a.reports), Altersvorsorge: yes(a.pension), Einsatzzeiten: yes(a.counts) } : {}), Ende_Bv: a.contract === '5' ? text(a, 'contractEnd') : null,
    },
    Angaben_Beschaeftigung_Ausland: { Grundangaben_Zur_Auslandsbeschaeftigung: { Beginn: s.start, Ende: s.end, Taetigkeit: text(a, 'activity') }, ...lasting(a), Begruendung_Besondere_Umstaende: text(a, 'reason'), Arbeitnehmer_Erklaerung: yes(a.consent), ...inside },
  })
  const place = (t: Treaty): XmlFields => {
    if (extending(a)) {
      return { [t.element]: { Antrag_Verlaengerung_Entsendung: {
        Angaben_Beschaeftigung_Deutschland: work(s), Angaben_Entsendung: { ...(t.extends === 'total' ? lasting(a) : {}), Beginn: s.start, Ende: s.end, ...outlook(a), Art_Der_Befristung_Voruebergehende_Taetigkeit: text(a, 'limit'), ...partner(a), Arbeitsvertrag_Ausland: yes(a.local), ...before(a) },
        Einstellungszweck: purpose(s, { ...t, recent: 'home' }), ...extras(a, t), Arbeitnehmer_Erklaerung: yes(a.consent), ...voluntary(a, t), ...papers(s, t),
      } } }
    }
    if (t.extends) return { [t.element]: { Antrag_Ausnahmevereinbarung: { ...agreement(earlier), ...voluntary(a, t), ...papers(s, t) } } }
    const own: XmlFields = { ...earlier, ...voluntary(a, t) }
    const inner = a.country === 'CA' ? { Sva_Kanada_Quebec: { Can_Quebec: yes(a.quebec), [a.quebec === true ? 'Sva_Quebec' : 'Sva_Kanada']: own } } : { [t.element]: { ...own, ...(a.country === 'BA' ? { Bih_Gebiet: text(a, 'region') } : {}), ...replacing(a), ...papers(s, t) } }
    return { Sva_Weitere_Staaten: { ...agreement({}), ...inner } }
  }
  return { Sva_Antrag_Av: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person: names(e), Angaben_Arbeitgeber: employer(x, s, 'Anschrift'),
    Angaben_Auslandseinsatz: { Land_Einsatz: land(a), ...(t ? place(t) : {}) }, Beschaeftigungsstelle_Ausland: site(a), Erklaerung: { Angaben: 'J' },
  } }
}

export const svaRecords: Record<SvaKind, (x: SvFrame, s: A1Source) => XmlFields> = { sva: svaRecord, svaException: svaExceptionRecord }
export type AbroadKind = A1Kind | 'exception' | SvaKind
/** All applications for work abroad. */
export const abroadRecords: Record<AbroadKind, (x: SvFrame, s: A1Source) => XmlFields> = { ...a1Records, ...svaRecords }
