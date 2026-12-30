import type { IsoDate } from '../dates.ts'
import { ownInsurer, statutory } from './a1Office.ts'
import { type A1Kind, imoNumber, publicJob, rows } from './a1Kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { latin1 } from './recordFormat.ts'
import type { Answers } from './requestKinds.ts'
import { nationality } from './survey.ts'
import { type Firm, siteOf, splitName, type SvFrame } from './svBuild.ts'
import { address, moment, yes } from './svXml.ts'
import type { XmlFields } from './xmlSchema.ts'

/** Records of the applications for work abroad (schemas A1A 3.0.0). Keys of the answers: a1Kinds.ts, exceptionKind.ts. */

export const text = (a: Answers, key: string, length = 1000) => (a[key] === null || a[key] === undefined ? null : latin1(String(a[key])).slice(0, length))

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
  /** Id of the first application of the case; a new one after a cancellation keeps it. */
  caseId?: string | null
}
export const controls = (x: SvFrame, s: Pick<A1Source, 'id' | 'number' | 'receiver' | 'caseId'>) => ({ Absendernummer: x.sender, Empfaengernummer: s.receiver, Datum_Erstellung: moment(x.created), Datensatz_Id: s.id, Vorgangs_Id: s.caseId ?? s.id, Aktenzeichen_Verursacher: String(s.number) })
export function personName(e: EmployeeRecord) {
  const { name, prefix } = splitName(e.lastName)
  return {
    Grundangaben_Name: { Geschlecht: { m: 'M', w: 'W', d: 'D', x: 'X' }[e.sex], Vorname: latin1(e.firstName), Familienname: latin1(name), Vorsatzwort: prefix, Namenszusatz: e.nameAddition ? latin1(e.nameAddition) : null, Titel: e.title },
    Namensergaenzungen: { Geburtsname: e.birthName && latin1(e.birthName), Geburtsdatum: e.birthDate, Geburtsort: e.birthPlace && latin1(e.birthPlace), Geburtsland: e.birthCountry && nationality(e.birthCountry), Versicherungsnummer: e.svNumber, Staatsangehoerigkeit: nationality(e.nationality) },
  }
}
export const short = (name: string) => latin1(name).slice(0, 50)
export const home = (e: EmployeeRecord) => ({ ...address(e.street, e.zip, e.city), Adresszusatz: e.addressExtra ? latin1(e.addressExtra) : null, Land: nationality(e.country) })

export const firmFacts = (x: SvFrame, s: A1Source) => ({ Telefonnummer: s.contact.phone || null, Email_Adresse: text(s.answers, 'email', 70), Rechtsform: text(s.answers, 'legalForm'), Bbnr_Vu: siteOf(x, s.record) })
export const small = (e: EmployeeRecord) => yes(e.personGroup === '109' || e.personGroup === '110')
/** Who gets the letters. */
export const letters = ({ answers: a, contact }: A1Source) => ({
  Schriftwechsel: a.agent === true ? 2 : 1,
  ...(a.agent === true ? { Bezeichnung_Bevollmaechtigte_Stelle: text(a, 'agentName', 50), Aktenzeichen_Schriftwechsel_Kontakt: text(a, 'agentFile', 32), ...(a.agentZip ? { Postalischer_Kontakt: { ...placed(a, 'agentStreet', 'agentZip', 'agentCity'), Land: nationality('DE') } } : {}) } : {}),
  ...(contact.phone ? { Elektronischer_Kontakt: { Telefonnummer: contact.phone, Email_Adresse: text(a, 'email', 70) } } : {}),
})
export const placed = (a: Answers, street = 'street', zip = 'zip', city = 'city') => address(text(a, street), text(a, zip), text(a, city))
const land = (a: Answers) => nationality(String(a.country ?? ''))

export const aboard = (a: Answers): XmlFields => ({ Name_Schiff: text(a, 'shipName', 50), Imo_Nummer: imoNumber(a) })

/** Application for a posting (Anlage 4). */
function postingRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const country = land(a)
  const [given = '', ...family] = String(a.replacedName ?? '').split(' ')
  return { A1_Antrag_Entsendung: {
    Steuerungsdaten: controls(x, s),
    Angaben_Zur_Person_A1: { Name: personName(e), Abhaengige_Beschaeftigung: yes(e.personGroup !== ''), Anschrift_Wohnstaat: home(e), Mitgliedsnummer: e.pensionFund > 0 ? e.pensionFundNumber : null },
    Angaben_Entsendung: {
      Grunddaten_Entsendung: { Mitgliedsstaat_Flaggenstaat: country, Beginn: s.start, Ende: s.end, Taetigkeit: text(a, 'activity') },
      Angaben_Zur_Beschaeftigungsstelle: a.onShip === true ? { Schiff: aboard(a) } : a.noFixed === true ? { Keine_Feste_Beschaeftigungsstelle: 'J' } : { Beschaeftigungsstelle: { Name: text(a, 'place', 50), Anschrift_Beschaeftigungsstelle: placed(a) } },
      Angaben_Entsendung_Arbeitnehmer: {
        ...(a.earlier === true ? { Zeitraum_Entsendung: [{ Beginn_Ez: text(a, 'earlierFrom'), Ende_Ez: text(a, 'earlierTo') }] } : {}), An_Ueberlassung: yes(a.leased), An_Abloesung: yes(a.replaces),
        ...(a.replaces === true ? { Angaben_Abgeloeste_Person: { Name: { Geschlecht: text(a, 'replacedSex'), Vorname: latin1(given), Familienname: latin1(family.join(' ')) }, Geburtsdatum: text(a, 'replacedBirth'), Beginn_Gez: text(a, 'plannedFrom'), Ende_Gez: text(a, 'plannedTo'), Beginn_Tez: text(a, 'actualFrom'), Ende_Tez: text(a, 'actualTo'), Grund: text(a, 'reason') } } : {}),
      },
    },
    Angaben_Beschaeftigung_Deutschland: {
      Angaben_Arbeitsverhaeltnis: { Taetigkeit: e.activityKey?.slice(0, 5), Geringfuegige_Beschaeftigung: small(e), Geltung: yes(a.insuredBefore), Eg_Anspruch: yes(a.bound) },
      Verantwortlichkeit_Ag: { Anwerbung: yes(a.bound), Arbeitsvertrag: yes(a.bound), Entlassung: yes(a.bound), Aufgaben: yes(a.bound) },
    },
    Angaben_Arbeitgeber_Deutschland: { Grunddaten: { Name: short(firm.name), Anschrift_Arbeitgeber: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...firmFacts(x, s) }, Angaben_Geschaeftstaetigkeit: { Umsatzanteil: yes(a.turnover), Personal: yes(a.staff) }, Wirtschaftssektor: text(a, 'sector') },
    Erklaerung_Arbeitgeber: { Angaben: 'J' },
  } }
}
/** Application for an exception agreement (Anlage 6, 3.1.0). */
function exceptionRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const country = land(a)
  const both = Boolean(a.homeShare)
  return { A1_Ausnahmevereinbarung_Arbeitgeber: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person_Av: { Name: personName(e), Anschrift_Wohnstaat: home(e) },
    Angaben_Arbeitgeber_Av: {
      Grunddaten: { Firmenname: short(firm.name), Firmenanschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...firmFacts(x, s) },
      Schriftwechsel_Kontakt: letters(s),
      Angaben_Geschaeftstaetigkeit: { Umsatzanteil: yes(a.turnover), Personal: yes(a.staff) },
      Angaben_Arbeitsverhaeltnis: { Taetigkeit: e.activityKey?.slice(0, 5), Geltung: yes(a.insuredBefore), Arbeitsvertrag: text(a, 'contract'), Erfuellung_Melde_Und_Beitragspflichten: yes(a.duties), Berichtspflicht: yes(a.reports), Altersvorsorge: yes(a.pension), Einsatzzeiten: yes(a.counts), Ende_Bv: text(a, 'contractEnd') },
    },
    Angaben_Zur_Beschaeftigung_Im_Ausland: {
      // The question of the form is whether the work is done in the named places only.
      Grundangaben_Zur_Auslandsbeschaeftigung: { Beginn: s.start, Ende: s.end, Taetigkeit: text(a, 'activity'), Mehrere_Staaten: both ? 'N' : 'J', Abloesung: yes(a.replaces), Gesamtdauer: yes(a.total), Begruendung_Ueber_5_Jahre: text(a, 'over5'), Begruendung_Besondere_Umstaende: text(a, 'reason'), Arbeitnehmer_Erklaerung: yes(a.consent) },
      ...(a.earlier === true ? { Angaben_Zur_Auslandsbeschaeftigung: { Beginn: text(a, 'earlierFrom'), Ende: text(a, 'earlierTo'), Geltung_Rechtsvorschriften: yes(a.earlierGerman), Name: text(a, 'place', 50), Ort: text(a, 'city', 34), Land: country } } : {}),
      Einsatzorte: [
        { Name: text(a, 'place', 50), Telearbeit_Anteil: a.telework ? String(a.telework) : null, Anschrift: { ...placed(a), Land: country } },
        ...(both ? [{ Name: text(a, 'homeShare', 50), Anschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') } }] : []),
      ],
      Rahmenbedingungen: { Unternehmensverbund: yes(a.group) },
    },
    Bbnr_Kk: e.insurer, Antragspflichtvers_Rv: yes(a.voluntary), Erklaerung: { Angaben: 'J' },
  } }
}


const site = (p: Answers) => ({ Bezeichnung_Feste_Einsatzstelle: text(p, 'place', 50), Anschrift_Einsatzstelle: placed(p) })
/** Civil servants and employees of public employers (Anlage 1). */
function officialRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  return { A1_Antrag_Beamte: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person_A1: { Name: personName(e), Anschrift_Wohnstaat: home(e), Mitgliedsnummer: e.pensionFund > 0 ? e.pensionFundNumber : null },
    Angaben_Auslandseinsatz: {
      Grunddaten_Auslandseinsatz: { Beginn: s.start, Ende: s.end, Weitere_Taetigkeit_Mitgliedstaat: yes(a.otherWork) },
      Angaben_Zur_Taetigkeit_Im_Ausland: rows(a, 'places').map((p) => ({ Land: land(p), ...(p.noFixed === true ? { Keine_Feste_Einsatzstelle_Ausland: 'J' } : { Feste_Einsatzstelle_Ausland: site(p) }) })),
    },
    Angaben_Arbeitsverhaeltnis_Deutschland: a.status === 'official' ? { Beamte: { Aktives_Beamtenverhaeltnis: yes(a.active), Beurlaubung: text(a, 'leave') } } : { Beschaeftigte_Person: { Aktives_Beschaeftigungsverhaeltnis_Im_Oeffentlichen_Dienst: yes(a.active), Geltung: yes(a.insuredBefore), Geringfuegige_Beschaeftigung: small(e) } },
    Angaben_Arbeitgeber_Dienstherr_Deutschland: { Grunddaten: { Name: short(firm.name), Anschrift_Arbeitgeber_Dienstherr: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, Telefonnummer: s.contact.phone || null, Email_Adresse: text(a, 'email', 70), Bbnr_Vu: siteOf(x, s.record) } },
    Erklaerung_Arbeitgeber: { Angaben: 'J' },
  } }
}

/** The insurer that would collect the contributions under German law. */
function insurance(s: A1Source): XmlFields {
  const { record: e, answers: a } = s
  const insurer = ownInsurer(e)
  if (statutory(e)) return { Gkv: { Bbnr_Kk: insurer } }
  const fund = e.pensionFund > 0 && a.fundName ? { Bezeichnung_Versorgungseinrichtung: { Name_Versorgungswerk: text(a, 'fundName', 50), Mitgliedsnummer: e.pensionFundNumber } } : {}
  return { Pkv: { ...(e.personGroup === '' ? { Keine_Versicherungspflicht: { Bbnr_Kk: insurer } } : { Bbnr_Kk: insurer }), ...fund } }
}
/** Places of work, those in Germany apart; null without one abroad. */
function sites(list: Answers[], usual: boolean): XmlFields | null {
  const [here, away] = [list.filter((p) => p.country === 'DE'), list.filter((p) => p.country !== 'DE')]
  if (!away.length) return null
  return {
    Angaben_Taetigkeit_In_Deutschland: here.length ? here.map((p) => (p.noFixed === true ? { Keine_Feste_Einsatzstelle_In_Deutschland: 'J' } : { Feste_Einsatzstelle_In_Deutschland: site(p) })) : [{ Keine_Taetigkeit_In_Deutschland: 'J' }],
    Angaben_Taetigkeit_Im_Ausland: away.map((p) => ({ ...(usual ? { Bestaetigung_Gewoehnlichkeit: 'J' } : {}), Land: land(p), ...(p.noFixed === true ? { Keine_Feste_Einsatzstelle_Im_Ausland: 'J' } : { Feste_Einsatzstelle_Ausland: site(p) }) })),
  }
}
const period = (s: A1Source) => ({ Antragszeitraum: { Beginn: s.start, Ende: s.end }, ...(s.answers.lastFrom ? { Bisherige_A1: { Beginn_A1: text(s.answers, 'lastFrom'), Ende_A1: text(s.answers, 'lastTo') } } : {}) })
const inside = (e: EmployeeRecord) => ({ Name: personName(e), Anschrift_Wohnstaat: home(e) })

/** One employer, usually in several states (§ 106a, Anlage 2). */
function severalRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  return { Antrag_Gme_Ein_Arbeitgeber: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person_A1: inside(e),
    Arbeitgeber_Deutschland: {
      Grunddaten: { Name: short(firm.name), Anschrift_Arbeitgeber: address(firm.street, firm.zip, firm.city), ...firmFacts(x, s), Wirtschaftssektor: text(a, 'sector'), Beginn_Beschaeftigung: e.start, Ende_Beschaeftigung: e.end, Geringfuegige_Beschaeftigung: small(e) },
      Allgemeine_Angaben: period(s),
      Angaben_Auslandseinsatz: { Grunddaten_Auslandseinsatz: { Beginn: text(a, 'abroadFrom'), Ende: text(a, 'abroadTo') }, ...sites(rows(a, 'places'), true), Umfang_Taetigkeit_Deutschland: yes(a.share) },
    },
    Erklaerung_Antragsteller: { Angaben: 'J' }, Angaben_Zum_Antragsteller: { Antragsteller: 2, Schriftwechsel_Kontakt: letters(s), Bestaetigung_Antragsteller: yes(a.informed) }, Angaben_Sv: insurance(s),
  } }
}

const reach = (a: Answers) => ({ Telefonnummer: text(a, 'phone'), Email_Adresse: null, Wirtschaftssektor: text(a, 'sector') })
/** Work abroad for one of the others: from the first day of the application, or of the job when that is later. */
function abroadWork(s: A1Source, o: Answers, head: string): XmlFields {
  const work = sites(rows(o, 'places'), false)
  const from = String(o.from ?? '')
  return work ? { Angaben_Auslandseinsatz: { [head]: { Beginn: from > s.start ? from : s.start, Ende: text(o, 'to') }, ...work } } : {}
}
/** Several employers, or an own business beside the job (§ 106a, Anlage 3). */
function globalRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const others = rows(a, 'employers')
  const german = (o: Answers) => o.country === 'DE'
  const status = a.status === 'official' ? { Beamte: { Aktives_Beamtenverhaeltnis: yes(a.active), Beurlaubung: text(a, 'leave') } } : { Beschaeftigte_Person: { Aktives_Beschaeftigungsverhaeltnis_Im_Oeffentlichen_Dienst: yes(a.active), Geltung: yes(a.insuredBefore) } }
  const mine = sites(rows(a, 'places'), false)
  const isPublic = a.legalForm === '2'
  const anyPublic = publicJob(a)
  const since = (from: string | null, to: string | null) => (anyPublic ? { Beschaeftigungsbeginn: from, Beschaeftigungsende: to } : { Beschaeftigungsbeginn_Arbeitgeber_Deutschland: from, Beschaeftigungsende_Arbeitgeber_Deutschland: to })
  const own = {
    Grunddaten: {
      Name: short(firm.name), [isPublic ? 'Anschrift_Dienstherr_Oeffentlicher_Arbeitgeber' : 'Anschrift_Arbeitgeber']: address(firm.street, firm.zip, firm.city), ...firmFacts(x, s), ...(isPublic ? { Rechtsform: null, Rechtsform_Oeffentlicher_Ag: 'J' } : {}), Wirtschaftssektor: text(a, 'sector'),
      ...(isPublic ? { Beschaeftigungsbeginn: e.start, Beschaeftigungsende: e.end } : since(e.start, e.end)), Geringfuegige_Beschaeftigung: small(e), Marginalitaet: yes(a.marginal),
    },
    Antragsteller: 'J', ...(mine ? { Angaben_Auslandseinsatz: { Grunddaten: { Beginn: text(a, 'abroadFrom') ?? s.start, Ende: text(a, 'abroadTo') }, ...mine } } : {}), ...(isPublic ? status : {}),
  }
  const here = (o: Answers) => ({
    Grunddaten: {
      Name: text(o, 'name', 50), [o.public === true ? 'Anschrift_Dienstherr_Oeffentlicher_Arbeitgeber' : 'Anschrift_Arbeitgeber']: placed(o), ...reach(o), Bbnr_Vu: text(o, 'companyNumber'), ...(o.public === true ? { Rechtsform_Oeffentlicher_Ag: 'J', Beschaeftigungsbeginn: text(o, 'from'), Beschaeftigungsende: text(o, 'to') } : { Rechtsform: text(o, 'legalForm'), ...since(text(o, 'from'), text(o, 'to')) }),
      Geringfuegige_Beschaeftigung: yes(o.mini), Marginalitaet: yes(o.marginal),
    },
    Antragsteller: 'N', ...abroadWork(s, o, 'Grunddaten'), ...(o.public === true ? status : {}),
  })
  const there = (o: Answers) => ({
    Grunddaten: {
      Name: text(o, 'name', 50), [o.public === true ? 'Anschrift_Dienstherr_Oeffentlicher_Arbeitgeber_Ausland' : 'Anschrift_Arbeitgeber']: { ...placed(o), Land: land(o) }, ...reach(o), ...(o.public === true ? { Rechtsform_Oeffentlicher_Ag_Ausland: 'J' } : { Rechtsform: text(o, 'legalForm'), Bezeichnung_Rechtsform: text(o, 'formName', 20) }),
      Beschaeftigungsbeginn: text(o, 'from'), Beschaeftigungsende: text(o, 'to'), Marginalitaet: yes(o.marginal),
    },
    Antragsteller: 'N', ...abroadWork(s, o, 'Grunddaten_Auslandseinsatz'),
  })
  const business = (o: Answers) => ({
    Grunddaten: { Name: text(o, 'name', 50), Anschrift: german(o) ? placed(o) : { ...placed(o), Land: land(o) }, ...reach(o), ...(german(o) ? { Rechtsform: text(o, 'legalForm') } : { Bezeichnung_Rechtsform: text(o, 'formName', 20) }), Taetigkeitsbeginn: text(o, 'from'), Taetigkeitsende: text(o, 'to'), Funktion: text(o, 'role', 70) },
    ...abroadWork(s, o, 'Grunddaten_Auslandseinsatz'),
  })
  const [plain, offices] = [others.filter((o) => o.public !== true), others.filter((o) => o.public === true)]
  const jobs = { Arbeitgeber_Deutschland: [...(isPublic ? [] : [own]), ...plain.filter(german).map(here)], Arbeitgeber_Ausland: plain.filter((o) => !german(o)).map(there) }
  const declared = { Erklaerung_Antragsteller: { Angaben: 'J' } }
  const selfs = rows(a, 'own')
  const ending = selfs.length ? { Selbststaendige_Taetigkeit: { Selbststaendige_Taetigkeit_Deutschland: selfs.filter(german).map(business), Selbststaendige_Taetigkeit_Ausland: selfs.filter((o) => !german(o)).map(business), ...declared } } : declared
  const employed = jobs.Arbeitgeber_Deutschland.length + jobs.Arbeitgeber_Ausland.length > 0
  return { Antrag_Gme_Global: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person: { ...inside(e), Antragsteller: 'N' }, Angaben_Sv: insurance(s),
    Angaben_Zum_Antragsteller: {
      Schriftwechsel_Kontakt: letters(s), Erklaerung_Antragsteller: yes(a.informed), Erklaerung_Antragsteller_Status: 'J', Allgemeine_Angaben: period(s), Angaben_Bezug_Geldleistung: { Bezug_Geldleistung: yes(a.benefit), Geldleistung: a.benefit === true ? text(a, 'benefitKind') : null },
      ...(anyPublic ? { Beamter_Oder_Beschaeftigt_Im_Oeffentlichen_Dienst: {
        Dienstherr_Oeffentlicher_Arbeitgeber: { Dienstherr_Oeffentlicher_Arbeitgeber_Deutschland: [...(isPublic ? [own] : []), ...offices.filter(german).map(here)], Dienstherr_Oeffentlicher_Arbeitgeber_Ausland: offices.filter((o) => !german(o)).map(there), Umfang_Der_Taetigkeit: offices.some((o) => !german(o)) ? yes(a.share) : null },
        ...(employed ? { Beschaeftigungen: { ...jobs, ...ending } } : { Keine_Abhaengige_Beschaeftigung: ending }),
      } } : { Kein_Beamter: { Beschaeftigungen: { ...jobs, Umfang_Der_Taetigkeit: yes(a.share), ...ending } } }),
    },
  } }
}

/** Living abroad, working in Germany only (Anlage 5). */
function borderRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const { Bbnr_Vu, ...facts } = firmFacts(x, s)
  return { A1_Antrag_Grenzgaenger: {
    Steuerungsdaten: controls(x, s), Angaben_Zum_Antragssteller: 2, Angaben_Zur_Person: { ...inside(e), Angaben_Personengruppe: 1, Mitgliedsnummer: e.pensionFund > 0 ? e.pensionFundNumber : null, Angabe_Erwerbstaetigkeit_Ausland: yes(a.worksAbroad) },
    Angaben_Arbeitgeber_Selbststaendige_Taetigkeit: { Grunddaten: { Name: short(firm.name), Anschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...facts } }, Bbnr_Vu,
    ...(a.noFixed === true ? { Keine_Feste_Beschaeftigungsstelle: 'J' } : { Beschaeftigungsstelle_Deutschland: a.place ? { Name: text(a, 'place', 50), Anschrift_Beschaeftigungsstelle: placed(a) } : { Name: short(firm.name), Anschrift_Beschaeftigungsstelle: address(firm.street, firm.zip, firm.city) } }),
    Antragszeitraum: { Beginn_Datum: s.start, Ende_Datum: s.end }, Erklaerung: { Angaben: 'J' },
  } }
}

/** Crews of aircraft (Anlage 3): the home base decides, and the DVKA is in charge only for one in Germany. */
function crewRecord(x: SvFrame, s: A1Source): XmlFields {
  const { record: e, answers: a, firm } = s
  const { Rechtsform, ...facts } = firmFacts(x, s)
  return { Antrag_Flug_Und_Kabinenbesatzungen: {
    Steuerungsdaten: controls(x, s), Angaben_Zur_Person: inside(e), Art_Der_Taetigkeit: 1, Erklaerung_Sozialversicherungsrechtlicher_Status: 'J',
    Arbeitnehmer: {
      Angaben_Arbeitgeber: { Grunddaten: { Firmenname: short(firm.name), Firmenanschrift: { ...address(firm.street, firm.zip, firm.city), Land: nationality('DE') }, ...facts }, Angaben_Unternehmen: { Rechtsform, Wirtschaftssektor: text(a, 'sector') } },
      Angaben_Beschaeftigung: {
        Weitere_Taetigkeit: yes(a.otherWork), Heimatbasis: { Iata: text(a, 'iata', 3)?.toUpperCase(), Name_Flughafen: text(a, 'airport', 50), Ort: text(a, 'city', 34), Land: nationality('DE'), Beginn_Zuweisung: text(a, 'assignedFrom') },
        Antragszeitraum: { Beginn: s.start, Ende: s.end }, Erklaerung_Antragsteller: { Angaben: 'J' },
      },
    },
    Angaben_Zum_Antragsteller: { Antragsteller: 2, Schriftwechsel_Kontakt: letters(s), Erklaerung_Antragsteller: yes(a.informed) }, Angaben_Sv: insurance(s),
  } }
}

export const a1Records: Record<A1Kind | 'exception', (x: SvFrame, s: A1Source) => XmlFields> = { a1: postingRecord, a1Official: officialRecord, a1Several: severalRecord, a1Global: globalRecord, a1Border: borderRecord, a1Crew: crewRecord, exception: exceptionRecord }
/** Applications that go to the DVKA. */
export const atDvka = (kind: string): boolean => ['exception', 'a1Several', 'a1Global', 'a1Crew', 'svaException'].includes(kind)
