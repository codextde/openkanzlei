import lists from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import type { IsoDate } from '../dates.ts'
import { type FirmReason, withData } from './firmReasons.ts'
import { latin1 } from './recordFormat.ts'
import { countryMark, type Firm, type SvFrame } from './svBuild.ts'
import { nameLines } from './svRecords.ts'
import { firmReceiver, moment } from './svXml.ts'
import { below, textBelow, type XmlFields, type XmlRead } from './xmlSchema.ts'

/** Data of the firm for its Betriebsnummer (§ 18i SGB IV). Since 2027 the XML record DXBD stands in place of the DSBD. */
export const firmForms = lists.firmForms
/** What the Bundesagentur finds, by its number (Ba_Fehlernummer). */
export const firmErrors: Record<string, string> = lists.firmErrors
/** Each finding has its confirmation: F0102 of the name is answered with P0100. Those of group 08 call for a new notice (list of the Bundesagentur, version 6). */
export const confirmationOf = (error: string): string | null => (/^F0[1-6]\d\d$/.test(error) ? `P${error.slice(1, 3)}00` : null)

/** Where letters go when that is not the address of the firm. */
export interface PostAddress {
  name: string
  street: string
  /** Number of the PO box. */
  box: string
  zip: string
  city: string
  /** ISO code, empty for Germany. */
  country: string
}
export interface FirmNotice {
  reason: FirmReason
  /** Day of the change. */
  date: IsoDate | null
  /** Key of the legal form (list of the Bundesagentur) and Wirtschaftsunterklasse, five digits each. */
  form: string
  branch: string
  /** Record of the Bundesagentur this one answers, and the confirmations. */
  answers?: string | null
  confirmed?: string[]
}
export interface FirmFacts {
  firm: Firm
  /** Unternehmensnummer of the accident insurance. */
  accident: string
  contact: { phone: string; email: string }
  post: PostAddress | null
}
/** 1 house, 2 PO box, 3 large receiver with a postal code of its own, 4 abroad. */
const postKind = (p: PostAddress) => (p.country && p.country !== 'DE' ? '4' : p.box ? '2' : p.street ? '1' : '3')
function postFields(p: PostAddress): XmlFields {
  const [name1, name2, name3] = nameLines(p.name)
  const at = splitStreet(p.street)
  const kind = postKind(p)
  return {
    Name_Postanschrift_Teil_1: name1, Name_Postanschrift_Teil_2: name2, Name_Postanschrift_Teil_3: name3, Postleitzahl_Postanschrift: p.zip, Ort_Postanschrift: latin1(p.city), Strasse_Postanschrift: p.box && kind === '2' ? null : latin1(at.street), Hausnummer_Postanschrift: p.box && kind === '2' ? null : at.number,
    Postfachnummer: p.box, Laenderkennzeichen: kind === '4' ? countryMark(p.country) : null, Art_Der_Postanschrift: kind,
  }
}
function firmFields(s: FirmFacts, form: string, branch: string): XmlFields {
  const [name1, name2, name3] = nameLines(s.firm.name)
  const at = splitStreet(s.firm.street ?? '')
  return {
    Unternehmensnummer: s.accident, Wirtschaftsunterklasse: branch, Rechtsformschluessel: form, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_1: name1, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_2: name2, Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_3: name3,
    Postleitzahl_Beschaeftigungsbetrieb: s.firm.zip, Ort_Beschaeftigungsbetrieb: latin1(s.firm.city ?? ''), Strasse_Beschaeftigungsbetrieb: latin1(at.street), Hausnummer_Beschaeftigungsbetrieb: at.number, Telefonnummer_Ansprechpartner_Meldeverfahren: s.contact.phone, Email_Ansprechpartner_Meldeverfahren: s.contact.email,
    Kennzeichen_Zur_Loeschung_Der_Abweichenden_Postanschrift: s.post ? 'N' : 'J', ...(s.post ? { Daten_Abweichende_Postanschrift: postFields(s.post) } : {}),
  }
}
export function firmRecord(x: SvFrame, s: FirmFacts & { id: string; notice: FirmNotice }): XmlFields {
  const { notice: n } = s
  return { DXBD: {
    Abgabegrund: n.reason, Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: firmReceiver, Datum_Erstellung: moment(x.created), Abrechnungsprogramm: '1', Datensatz_Id: s.id },
    Daten_Adressierung: { Betriebsnummer_Beschaeftigungsbetrieb: x.company, Betriebsnummer_Abrechnungsstelle: x.sender },
    ...(n.answers ? { Referenz_Id: n.answers } : {}),
    ...(withData(n.reason) ? { Ereignisdatum: n.date, Daten_Beschaeftigungsbetrieb: firmFields(s, n.form, n.branch) } : {}),
    ...(n.confirmed?.length ? { Pruefbestaetigungen: { Pruefbestaetigung: n.confirmed } } : {}),
  } }
}

/** The data as they stand in a record, to compare what is known with what holds now. */
export type FirmData = Record<string, string>
const flat = (v: XmlFields): FirmData => Object.fromEntries(Object.entries(v).flatMap(([k, x]): [string, string][] => (x === null || x === undefined || x === '' ? [] : typeof x === 'object' ? Object.entries(flat(x as XmlFields)) : [[k, String(x).trim()]])))
export const firmData = (x: Pick<SvFrame, 'sender'>, s: FirmFacts, n: Pick<FirmNotice, 'form' | 'branch'>): FirmData => ({ Betriebsnummer_Abrechnungsstelle: x.sender, ...flat(firmFields(s, n.form, n.branch)) })
export function sentFirmData(e: XmlRead): FirmData | null {
  const [data] = below(e, 'Daten_Beschaeftigungsbetrieb')
  if (!data) return null
  const leaves = (r: XmlRead): [string, string][] => (r.children.length ? r.children.flatMap(leaves) : [[r.name, r.text.trim()]])
  return { Betriebsnummer_Abrechnungsstelle: textBelow(e, 'Betriebsnummer_Abrechnungsstelle') ?? '', ...Object.fromEntries(leaves(data).filter(([, v]) => v)) }
}
/** Which notice the new data call for: another office that does the payroll is a new Bestandsmeldung, everything else a change. */
export function firmChange(now: FirmData, before: FirmData): 'A01' | 'A02' | null {
  const other = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((k) => (now[k] ?? '') !== (before[k] ?? ''))
  return !other.length ? null : other.every((k) => k === 'Betriebsnummer_Abrechnungsstelle') ? 'A01' : 'A02'
}

/** What a notice lacks. The name has to show the legal form (F0102), a phone number at least seven digits with its area code (DXBD602, DXBD608). */
export function firmGaps(n: FirmNotice, s: FirmFacts, created: string): string[] {
  if (!withData(n.reason)) return []
  const { firm, post } = s
  const form = firmForms.find((f) => f.key === n.form)
  const words = form && 'words' in form ? (form.words as string[]) : null
  const { phone } = s.contact
  return [
    !s.accident && 'Unternehmensnummer der Unfallversicherung',
    !n.date ? 'Tag, ab dem die Angaben gelten' : n.date > created.slice(0, 10) && 'Tag der Änderung, er liegt noch in der Zukunft',
    !form && 'Rechtsform des Betriebs', words && !words.some((w) => firm.name.toLowerCase().includes(w.toLowerCase())) && `Rechtsform im Namen, zum Beispiel ${words[0]}`,
    !(firm.street && firm.zip && firm.city) && 'Anschrift des Mandanten',
    !(/^[+0(]/.test(phone) && !/^\+\s*0/.test(phone) && phone.replace(/\D/g, '').length >= 7) && 'Telefon des Ansprechpartners mit Vorwahl',
    post && !(post.name && post.city && post.zip) && 'Name, Postleitzahl und Ort der Postanschrift',
  ].filter((g) => typeof g === 'string')
}
