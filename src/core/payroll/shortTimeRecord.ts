import { splitStreet } from '../bank/sepa.ts'
import type { IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { agencyReceiver } from './agencyRecord.ts'
import type { EmployeeRecord } from './record.ts'
import { latin1 } from './recordFormat.ts'
import type { ShortTimeKind, ShortTimeRow } from './shortTime.ts'
import { type Firm, splitName, type SvFrame } from './svBuild.ts'
import type { SvSender } from './svRecords.ts'
import type { XmlFields } from './xmlSchema.ts'

export const kugVersion = '1.0.2'

export interface ShortTimePerson extends ShortTimeRow {
  number: number
  record: EmployeeRecord
  /** Zusatzbeitrag of the health insurer in percent. */
  supplement: number | null
  hired: IsoDate | null
  /** In a transfer company: came later than it began, or leaves before it ends. */
  moved?: { entered: IsoDate | null; left: IsoDate | null }
  /** Day the notice was given, the agreement made or the pension applied for. */
  left: { how: 'notice' | 'agreement' | 'pension'; on: IsoDate } | null
  /** First day of the month under a measure of the Infektionsschutzgesetz. */
  quarantine: IsoDate | null
}
export interface ShortTimeSource {
  id: string
  /** One for the Kug number, the month and the Arbeitsausfall: the same for every claim about them. */
  process: string
  kind: ShortTimeKind
  month: string
  number: number
  kugNumber: string
  caseNumber: string | null
  department: string | null
  companyNumber: string
  /** Betriebskontonummer of the Umlage; seasonal short-time work only. */
  levyAccount: string
  iban: string
  firm: Firm
  sender: SvSender
  contact: { name: string; sex: string; phone: string; email: string }
  employed: number
  people: ShortTimePerson[]
  /** What was handed in last, for a corrected claim. */
  last: ShortTimeList | null
  /** Hired in the month and not on the list, by the first five digits of the key. */
  hired: Record<string, number>
}

const money = (c: Cents) => (c / 100).toFixed(2)
const hours = (h: number) => String(Math.round(h * 100) / 100)
const place = (street: string | null, zip: string | null, city: string | null) => {
  const at = splitStreet(street ?? '')
  return { Strasse: latin1(at.street), Hausnummer: at.number, PLZ: zip, Ort: latin1(city ?? '') }
}

/** What lost hours cost: only for people with Kurzarbeitergeld, the others get Wintergeld alone. */
function lossOf(p: ShortTimePerson): XmlFields {
  const f = p.figures
  if (!f || !p.hours) return {}
  const all = p.hours + (f.sickHours ?? 0)
  return {
    Steuerklasse_IV_Faktor: f.factor !== null && f.factor < 1 ? String(f.factor) : null, Krankenstunden: f.sickHours ? hours(f.sickHours) : null,
    Durchschnittliche_Leistung: money(Math.round((f.high - f.low) / all)), Auszuzahlendes_Kug: money(p.benefit), Ausfallstunden: hours(p.hours), Stunden_Insgesamt: hours(all),
    Entgelt_Soll: money(f.target), Entgelt_Ist: money(f.actual), Lohnsteuerklasse: String(f.taxClass), Leistungssatz: String(f.rate), Leistungssatz_Soll_Entgelt: money(f.high), Leistungssatz_Ist_Entgelt: money(f.low),
  }
}
function entry(p: ShortTimePerson, kind: ShortTimeKind): XmlFields {
  const { record: e, left } = p
  const seasonal = kind === 'seasonal'
  const { name, prefix } = splitName(e.lastName)
  return {
    Identifikation: String(p.number), Vorname: latin1(e.firstName), Nachname: latin1(name), Vorsatzwort: prefix, Namenszusatz: e.nameAddition ? latin1(e.nameAddition) : null, Titel: e.title && latin1(e.title), Versicherungsnummer: e.svNumber,
    ...(kind === 'transfer' ? { Spaeterer_Eintritt_am: p.moved?.entered ?? null, Vorzeitiger_Austritt_am: p.moved?.left ?? null } : {
      Eintrittsdatum_am: p.hired, Kuendigung_am: left?.how === 'notice' ? left.on : null, Aufhebung_am: left?.how === 'agreement' ? left.on : null, Altersrente_ab: left?.how === 'pension' ? left.on : null, Quarantaene_ab: p.quarantine,
    }),
    Beitragsgruppenschluessel: e.contributionGroup, Personengruppenschluessel: e.personGroup, Statuskennzeichen: e.family ? '1' : e.kind === 'director' ? '2' : null, Taetigkeitsschluessel_lang: e.activityKey, ...lossOf(p),
    ...(seasonal ? {
      ...(p.extra.hours ? { Geleistete_Stunden_MWG: hours(p.extra.hours), Betrag_MWG: money(p.extra.amount) } : {}), ...(p.bonus.hours ? { Ausfallstunden_ZWG: hours(p.bonus.hours), Ausfallstunden_ZWG_Betrag: money(p.bonus.amount) } : {}),
      ...(p.refund ? { Kassenindividueller_Zusatzbeitrag: p.supplement === null ? null : String(p.supplement), SV_Erstattung_Umlage_Arbeitnehmer: money(p.refund) } : {}),
    } : {}),
  }
}

/** The list as it was handed in, and how many people the firm or the department had (0 where nobody asks: seasonal work and a transfer company). */
export interface ShortTimeList {
  employed: number
  entries: XmlFields[]
}
/** A change of these asks for a corrected claim (Verfahrensbeschreibung KEA 1.0.2, chapter 3), and one of the amounts that are paid. */
const counting = [
  'Vorname', 'Nachname', 'Versicherungsnummer', 'Entgelt_Soll', 'Entgelt_Ist', 'Ausfallstunden', 'Auszuzahlendes_Kug', 'Eintrittsdatum_am', 'Altersrente_ab', 'Kuendigung_am', 'Aufhebung_am', 'Beitragsgruppenschluessel', 'Personengruppenschluessel',
  'Statuskennzeichen', 'Betrag_MWG', 'Ausfallstunden_ZWG_Betrag', 'Kassenindividueller_Zusatzbeitrag', 'SV_Erstattung_Umlage_Arbeitnehmer',
]
/** Of a transfer company only the first ones do. */
const countingFor = (kind: ShortTimeKind) => (kind === 'transfer' ? counting.slice(0, counting.indexOf('Eintrittsdatum_am')) : counting)
const paid = ['Auszuzahlendes_Kug', 'Betrag_MWG', 'Ausfallstunden_ZWG_Betrag', 'SV_Erstattung_Umlage_Arbeitnehmer']
export const shortTimeList = (people: ShortTimePerson[], kind: ShortTimeKind, employed: number): ShortTimeList => ({ employed: kind === 'normal' ? employed : 0, entries: people.map((p) => entry(p, kind)) })

/** Everybody of the last claim and of the new one. Who is no longer entitled stays with zero (Grundsätze KEA 4.3). */
export function mergeLists(last: ShortTimeList, now: ShortTimeList, kind: ShortTimeKind): { list: ShortTimeList; changed: Set<string>; differs: boolean } {
  const id = (e: XmlFields) => String(e.Identifikation)
  const before = new Map(last.entries.map((e) => [id(e), e]))
  const gone = last.entries.filter((e) => !now.entries.some((n) => id(n) === id(e))).map((e) => ({ ...e, ...Object.fromEntries(paid.filter((k) => e[k]).map((k) => [k, '0.00'])) }))
  const entries = [...now.entries, ...gone]
  const same = (a: XmlFields | undefined, b: XmlFields) => a !== undefined && countingFor(kind).every((k) => (a[k] || null) === (b[k] || null))
  const changed = new Set(entries.filter((e) => !same(before.get(id(e)), e)).map(id))
  return { list: { employed: now.employed, entries }, changed, differs: changed.size > 0 || last.employed !== now.employed }
}

/** Claim for a month (§ 323 Abs. 2 SGB III) in the procedure KEA of the Bundesagentur für Arbeit. */
export function shortTimeRecord(x: SvFrame, s: ShortTimeSource): XmlFields {
  const seasonal = s.kind === 'seasonal'
  const [kind, words] = { normal: ['KKug', 'Kug'], seasonal: ['SKug', 'S-Kug'], transfer: ['TKug', 'TKug'] }[s.kind] as [string, string]
  const working = s.people.filter((p) => p.hours > 0)
  const count = (sex: EmployeeRecord['sex']) => String(working.filter((p) => p.record.sex === sex).length)
  const bySex = { Anzahl_nach_Geschlecht: { Anzahl_Maennlich: count('m'), Anzahl_Weiblich: count('w'), Anzahl_Divers: count('d'), Anzahl_Unbestimmt: count('x') } }
  const { contact, sender, firm } = s
  const now = shortTimeList(s.people, s.kind, s.employed)
  const { list, changed } = s.last ? mergeLists(s.last, now, s.kind) : { list: now, changed: new Set<string>() }
  return {
    DatensatzId: s.id,
    Kug: {
      '@KugVersion': kugVersion,
      Steuerungsdaten: { Steuerungsdaten_KEA: { Absendernummer: x.sender, Empfaengernummer: agencyReceiver, Datum_Erstellung: x.created.slice(0, 19), Datensatz_ID: s.id, Vorgangs_ID: s.process, Aktenzeichen_Verursacher: String(s.number) } },
      Leistungsantrag: {
        Antragsteller: {
          Betriebsnummer: s.companyNumber, Name: latin1(firm.name), Ansprechpartner: latin1(contact.name), Anrede_Ansprechpartner: contact.name && { W: 'Frau', M: 'Herr' }[contact.sex], Telefon: contact.phone, Mail: contact.email, IBAN: s.iban,
          Anschrift: place(firm.street, firm.zip, firm.city),
        },
        ...(x.sender === x.company ? {} : { BevollmaechtigterDritter: { Betriebsnummer: x.sender, Anschrift: { Strasse: latin1(sender.street), Hausnummer: sender.houseNumber, PLZ: sender.zip, Ort: latin1(sender.city) }, Name: latin1(sender.name) } }),
        Antrag: {
          Kug_Nr_TKug_Nr: s.kugNumber, Abrechnungsmonat: String(Number(s.month.slice(5))), Abrechnungsjahr: s.month.slice(0, 4), Abteilung: s.kind === 'transfer' ? null : s.department && latin1(s.department), Korrektur: s.last !== null,
          [kind]: { Arbeitsausfallnummer: s.kind === 'transfer' ? null : s.caseNumber, Umlage_Kontonummer: seasonal ? s.levyAccount : null, ErgaenzendeErklaerungen: `Mit Uebersenden der Antragsdaten werden die ergaenzenden Erklaerungen zu ${words} aus Abschnitt 4.4 der KEA-Grundsaetze bestaetigt.` },
        },
        Geschlecht: { [kind]: seasonal ? (working.length ? bySex : { Anzahl_nach_Geschlecht: null }) : { ...bySex, ...(s.kind === 'normal' ? { Anzahl_Gesamt: String(s.employed) } : {}) } },
      },
      [`Abrechnungsliste${kind}`]: { Abrechnung: { AbrechnungsEintrag: list.entries.map((e) => ({ ...e, Korrektur: changed.has(String(e.Identifikation)) })) } },
      Neueinstellungen: Object.keys(s.hired).length ? { Neueinstellung: Object.entries(s.hired).map(([key, n]) => ({ Taetigkeitsschluessel: key, Anzahl: String(n) })) } : null,
    },
  }
}
