import data from '../../data/lohn/sv-schemas.json' with { type: 'json' }
import lists from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import type { IsoDate } from '../dates.ts'
import type { firmReasons } from './firmReasons.ts'
import type { EmployeeRecord } from './record.ts'
import { latin1, type RecordFinding } from './recordFormat.ts'
import type { Answers } from './requestKinds.ts'
import { kugVersion } from './shortTimeRecord.ts'
import { nationality } from './survey.ts'
import { type Firm, splitName, type SvFrame } from './svBuild.ts'
import { nameLines, type SvSender } from './svRecords.ts'
import { checkXml, type XmlFields, type XmlSchema, writeXml } from './xmlSchema.ts'

/** Records of the procedures that use XML: A1 applications (§ 106 SGB IV), pay data for the pension insurance (rvBEA), sick notes (§ 109 SGB IV), claims for Kurzarbeitergeld (§ 323 SGB III), data of the firm (§ 18i SGB IV).
    `mark`: Verfahrensmerkmal (Gemeinsame Grundsätze Technik, Anlage 4). */
export const xmlProcedures = {
  a1: { mark: 'A1A', schema: 'a1', title: 'A1-Anträge' },
  payData: { mark: 'ARV', schema: 'rvbea', title: 'Entgeltdaten auf Anforderung (rvBEA)' },
  sickNote: { mark: 'EAA', schema: 'sickNote', title: 'Krankschreibungen abrufen (eAU)' },
  shortTime: { mark: 'KUG', schema: 'shortTime', title: 'Anträge auf Kurzarbeitergeld (KEA)' },
  firm: { mark: 'XBD', schema: 'firm', title: 'Betriebsdaten für die Betriebsnummer' },
} as const
export type XmlProcedure = keyof typeof xmlProcedures
const schemas = data as unknown as Record<(typeof xmlProcedures)[XmlProcedure]['schema'], XmlSchema>
export const xmlSources = data.sources
export const firmReceiver = '76665732'
export const firmForms = lists.firmForms

export interface XmlEnvelope {
  procedure: XmlProcedure
  receiver: string
  number: number
  created: string
  sender: SvSender
}
const moment = (iso: string) => iso.slice(0, 19)
const versions = { a1: '3.0.0', firm: '1.0.0', shortTime: '1.0.0' } as const
/** One file. The pay data stand alone: the schema of their envelope is not published freely. */
export function xmlFile(e: XmlEnvelope, records: XmlFields[]): string {
  const { mark, schema } = xmlProcedures[e.procedure]
  if (e.procedure === 'payData') return writeXml(schemas[schema], records[0]!.DXEB as XmlFields)
  const { sender: s } = e
  const [name1, name2, name3] = nameLines(s.name)
  const people = { Name_Dateiersteller: name1, Name_Dateiersteller_2: name2, Name_Dateiersteller_3: name3, PLZ_Betrieb: s.zip, Ort_Betrieb: latin1(s.city), Strasse_Betrieb: latin1(s.street), Hausnummer_Betrieb: s.houseNumber, Anrede_Ansprechpartner: s.contact.sex, Name_Ansprechpartner: latin1(s.contact.name), Telefonnummer_Ansprechpartner: s.contact.phone, Faxnummer_Ansprechpartner: s.contact.fax, EMail_Ansprechpartner: s.contact.email }
  if (e.procedure === 'sickNote') {
    return writeXml(schemas[schema], {
      '@verfahren': 'EAU', '@release': '3.0.0',
      Header: { '@versionsnummer': '1.0.0', Verfahrensmerkmal: mark, Absender: s.companyNumber, Empfaenger: e.receiver, Datum_Erstellung: moment(e.created), Dateifolgenummer: String(e.number).padStart(6, '0'), Kommunikationsdaten: people },
      Body: { Anforderung_eAU_AG: records.map((r) => r.Anforderung_eAU_AG as XmlFields) },
    })
  }
  const version = { '@Versionsnummer': versions[e.procedure] }
  const name = Object.keys(records[0]!)[0]!
  return writeXml(schemas[schema], {
    ...version,
    SendungHeaderAGTOSV: {
      ...version, Vorlaufsatz: { Verfahrensmerkmal: mark, Absendernummer: s.companyNumber, Empfaengernummer: e.receiver, Datum_Erstellung: moment(e.created), Dateifolgenummer: String(e.number).padStart(6, '0') },
      Kommunikationsdaten: people,
    },
    Sendungs_Body: e.procedure === 'shortTime' ? { KugAntraege: { '@KugVersion': kugVersion, Antrag: records.map((r) => r.Antrag as XmlFields) } } : { [name]: records.map((r) => r[name] as XmlFields) },
  })
}
const wrapper = /^\/AGTOSV\/((Sendungs_)?Body\/(KugAntraege\/)?)?/
/** Findings of the schema and of the rules around it. Numbers of the ITSG are still missing and left out. */
export function checkXmlFile(procedure: XmlProcedure, document: string): RecordFinding[] {
  const schema = schemas[xmlProcedures[procedure].schema]
  const { findings } = checkXml(schema, document)
  return findings.filter((f) => !/(Prod_ID|Mod_ID|Produkt_Identifier|Modifikations_Identifier)$/.test(f.path)).map((f) => {
    const [record = '', ...path] = f.path.replace(wrapper, '').replace(/^\//, '').split('/')
    return { record, line: 0, who: null, field: path.at(-1) ?? record, code: '', text: f.text }
  })
}

const yes = (v: unknown) => (v === true ? 'J' : 'N')
const address = (street: string | null, zip: string | null, city: string | null) => {
  const at = splitStreet(street ?? '')
  return { Strasse: latin1(at.street), Hausnummer: at.number, Postleitzahl: zip, Ort: latin1(city ?? '') }
}
const text = (a: Answers, key: string, length = 1000) => (a[key] === null || a[key] === undefined ? null : latin1(String(a[key])).slice(0, length))

export interface A1Source {
  id: string
  record: EmployeeRecord
  number: number
  start: IsoDate
  end: IsoDate
  answers: Answers
  receiver: string
  firm: Firm
  contact: { phone: string }
}
const controls = (x: SvFrame, s: Pick<A1Source, 'id' | 'number' | 'receiver'>) => ({ Absendernummer: x.sender, Empfaengernummer: s.receiver, Datum_Erstellung: moment(x.created), Datensatz_Id: s.id, Vorgangs_Id: s.id, Aktenzeichen_Verursacher: String(s.number) })
function personName(e: EmployeeRecord) {
  const { name, prefix } = splitName(e.lastName)
  return {
    Grundangaben_Name: { Geschlecht: { m: 'M', w: 'W', d: 'D', x: 'X' }[e.sex], Vorname: latin1(e.firstName), Familienname: latin1(name), Vorsatzwort: prefix, Titel: e.title },
    Namensergaenzungen: { Geburtsname: e.birthName && latin1(e.birthName), Geburtsdatum: e.birthDate, Geburtsort: e.birthPlace && latin1(e.birthPlace), Geburtsland: e.birthCountry && nationality(e.birthCountry), Versicherungsnummer: e.svNumber, Staatsangehoerigkeit: nationality(e.nationality) },
  }
}
const home = (e: EmployeeRecord) => ({ ...address(e.street, e.zip, e.city), Land: nationality(e.country) })

const firmFacts = (x: SvFrame, s: A1Source) => ({ Telefonnummer: s.contact.phone || null, Email_Adresse: text(s.answers, 'email', 70), Rechtsform: text(s.answers, 'legalForm'), Bbnr_Vu: x.company })

/** Application for a posting (Anlage 4). */
export function postingRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const country = nationality(String(a.country ?? ''))
  const [given = '', ...family] = String(a.replacedName ?? '').split(' ')
  return { A1_Antrag_Entsendung: {
    Steuerungsdaten: controls(x, s),
    Angaben_Zur_Person_A1: { Name: personName(e), Abhaengige_Beschaeftigung: yes(e.personGroup !== ''), Anschrift_Wohnstaat: home(e), Mitgliedsnummer: e.pensionFund > 0 ? e.pensionFundNumber : null },
    Angaben_Entsendung: {
      Grunddaten_Entsendung: { Mitgliedsstaat_Flaggenstaat: country, Beginn: s.start, Ende: s.end, Taetigkeit: text(a, 'activity') },
      Angaben_Zur_Beschaeftigungsstelle: a.noFixed === true ? { Keine_Feste_Beschaeftigungsstelle: 'J' } : { Beschaeftigungsstelle: { Name: text(a, 'place', 50), Anschrift_Beschaeftigungsstelle: address(text(a, 'street'), text(a, 'zip'), text(a, 'city')) } },
      Angaben_Entsendung_Arbeitnehmer: {
        ...(a.earlier === true ? { Zeitraum_Entsendung: [{ Beginn_Ez: text(a, 'earlierFrom'), Ende_Ez: text(a, 'earlierTo') }] } : {}), An_Ueberlassung: yes(a.leased), An_Abloesung: yes(a.replaces),
        ...(a.replaces === true ? { Angaben_Abgeloeste_Person: { Name: { Geschlecht: text(a, 'replacedSex'), Vorname: latin1(given), Familienname: latin1(family.join(' ')) }, Geburtsdatum: text(a, 'replacedBirth'), Beginn_Gez: text(a, 'plannedFrom'), Ende_Gez: text(a, 'plannedTo'), Beginn_Tez: text(a, 'actualFrom'), Ende_Tez: text(a, 'actualTo'), Grund: text(a, 'reason') } } : {}),
      },
    },
    Angaben_Beschaeftigung_Deutschland: {
      Angaben_Arbeitsverhaeltnis: { Taetigkeit: e.activityKey?.slice(0, 5), Geringfuegige_Beschaeftigung: yes(e.personGroup === '109' || e.personGroup === '110'), Geltung: yes(a.insuredBefore), Eg_Anspruch: yes(a.bound) },
      Verantwortlichkeit_Ag: { Anwerbung: yes(a.bound), Arbeitsvertrag: yes(a.bound), Entlassung: yes(a.bound), Aufgaben: yes(a.bound) },
    },
    Angaben_Arbeitgeber_Deutschland: { Grunddaten: { Name: latin1(firm.name).slice(0, 50), Anschrift_Arbeitgeber: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...firmFacts(x, s) }, Angaben_Geschaeftstaetigkeit: { Umsatzanteil: yes(a.turnover), Personal: yes(a.staff) }, Wirtschaftssektor: text(a, 'sector') },
    Erklaerung_Arbeitgeber: { Angaben: 'J' },
  } }
}
/** Application for an exception agreement (Anlage 6, 3.1.0). */
export function exceptionRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const country = nationality(String(a.country ?? ''))
  const agent = a.agent === true
  const both = Boolean(a.homeShare)
  return { A1_Ausnahmevereinbarung_Arbeitgeber: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person_Av: { Name: personName(e), Anschrift_Wohnstaat: home(e) },
    Angaben_Arbeitgeber_Av: {
      Grunddaten: { Firmenname: latin1(firm.name).slice(0, 50), Firmenanschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...firmFacts(x, s) },
      Schriftwechsel_Kontakt: { Schriftwechsel: agent ? 2 : 1, ...(agent ? { Bezeichnung_Bevollmaechtigte_Stelle: text(a, 'agentName', 50), Aktenzeichen_Schriftwechsel_Kontakt: text(a, 'agentFile', 32) } : {}), ...(s.contact.phone ? { Elektronischer_Kontakt: { Telefonnummer: s.contact.phone, Email_Adresse: text(a, 'email', 70) } } : {}) },
      Angaben_Geschaeftstaetigkeit: { Umsatzanteil: yes(a.turnover), Personal: yes(a.staff) },
      Angaben_Arbeitsverhaeltnis: { Taetigkeit: e.activityKey?.slice(0, 5), Geltung: yes(a.insuredBefore), Arbeitsvertrag: text(a, 'contract'), Erfuellung_Melde_Und_Beitragspflichten: yes(a.duties), Berichtspflicht: yes(a.reports), Altersvorsorge: yes(a.pension), Einsatzzeiten: yes(a.counts), Ende_Bv: text(a, 'contractEnd') },
    },
    Angaben_Zur_Beschaeftigung_Im_Ausland: {
      // The question of the form is whether the work is done in the named places only.
      Grundangaben_Zur_Auslandsbeschaeftigung: { Beginn: s.start, Ende: s.end, Taetigkeit: text(a, 'activity'), Mehrere_Staaten: both ? 'N' : 'J', Abloesung: yes(a.replaces), Gesamtdauer: yes(a.total), Begruendung_Ueber_5_Jahre: text(a, 'over5'), Begruendung_Besondere_Umstaende: text(a, 'reason'), Arbeitnehmer_Erklaerung: yes(a.consent) },
      ...(a.earlier === true ? { Angaben_Zur_Auslandsbeschaeftigung: { Beginn: text(a, 'earlierFrom'), Ende: text(a, 'earlierTo'), Geltung_Rechtsvorschriften: yes(a.earlierGerman), Name: text(a, 'place', 50), Ort: text(a, 'city', 34), Land: country } } : {}),
      Einsatzorte: [
        { Name: text(a, 'place', 50), Telearbeit_Anteil: a.telework ? String(a.telework) : null, Anschrift: { ...address(text(a, 'street'), text(a, 'zip'), text(a, 'city')), Land: country } },
        ...(both ? [{ Name: text(a, 'homeShare', 50), Anschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') } }] : []),
      ],
      Rahmenbedingungen: { Unternehmensverbund: yes(a.group) },
    },
    Bbnr_Kk: e.insurer, Antragspflichtvers_Rv: yes(a.voluntary), Erklaerung: { Angaben: 'J' },
  } }
}

/** Answer to a request of the pension insurance; `use`: BEEG for the Elterngeld, ZUZA for the co-payment of a rehabilitation. */
export function payDataRecord(x: SvFrame, s: { id: string; record: EmployeeRecord; number: number; use: 'BEEG' | 'ZUZA'; version: string; reference: string | null; xml: XmlFields }): XmlFields {
  return { DXEB: {
    '@Versionsnummer': '3.0.0', Steuerungsdaten: { Ds_Id: s.id, Bbnras: x.sender, Bbnrvu: x.company, Bezugs_Id: s.reference, Vsnr: s.record.svNumber, Azvu: String(s.number), Anfgr: s.use, Anfgr_Vers: s.version }, ...(s.xml.DXEB as XmlFields),
  } }
}

export interface FirmNotice {
  reason: keyof typeof firmReasons
  /** Day of the change. */
  date: IsoDate | null
  /** Key of the legal form (list of the Bundesagentur) and Wirtschaftsunterklasse, five digits each. */
  form: string
  branch: string
}
/** Data of the firm for its Betriebsnummer. Since 2027 the XML record DXBD stands in place of the DSBD. */
export function firmRecord(x: SvFrame, s: { id: string; notice: FirmNotice; firm: Firm; accident: string; contact: { phone: string; email: string } }): XmlFields {
  const { notice: n, firm } = s
  const [name1, name2, name3] = nameLines(firm.name)
  const at = splitStreet(firm.street ?? '')
  return { DXBD: {
    Abgabegrund: n.reason, Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: firmReceiver, Datum_Erstellung: moment(x.created), Abrechnungsprogramm: '1', Datensatz_Id: s.id },
    Daten_Adressierung: { Betriebsnummer_Beschaeftigungsbetrieb: x.company, Betriebsnummer_Abrechnungsstelle: x.sender },
    ...(n.reason === 'A09' ? {} : {
      Ereignisdatum: n.date,
      Daten_Beschaeftigungsbetrieb: {
        Unternehmensnummer: s.accident, Wirtschaftsunterklasse: n.branch, Rechtsformschluessel: n.form, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_1: name1, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_2: name2, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_3: name3,
        Postleitzahl_Beschaeftigungsbetrieb: firm.zip, Ort_Beschaeftigungsbetrieb: latin1(firm.city ?? ''), Strasse_Beschaeftigungsbetrieb: latin1(at.street), Hausnummer_Beschaeftigungsbetrieb: at.number, Telefonnummer_Ansprechpartner_Meldeverfahren: s.contact.phone, Email_Ansprechpartner_Meldeverfahren: s.contact.email, Kennzeichen_Zur_Loeschung_Der_Abweichenden_Postanschrift: 'J',
      },
    }),
  } }
}
/** The name has to show the legal form (error F0102 of the Bundesagentur). */
export function firmGaps(n: FirmNotice, firm: Firm, accident: string): string[] {
  if (n.reason === 'A09') return []
  const form = firmForms.find((f) => f.key === n.form)
  const words = form && 'words' in form ? (form.words as string[]) : null
  return [!accident && 'Unternehmensnummer der Unfallversicherung', !n.date && 'Tag der Änderung', !form && 'Rechtsform des Betriebs', words && !words.some((w) => firm.name.toLowerCase().includes(w.toLowerCase())) && `Rechtsform im Namen, zum Beispiel ${words[0]}`, !(firm.street && firm.zip && firm.city) && 'Anschrift des Mandanten'].filter((g) => typeof g === 'string')
}
