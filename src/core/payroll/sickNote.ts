import { splitStreet } from '../bank/sepa.ts'
import type { IsoDate } from '../dates.ts'
import type { EmployeeRecord } from './record.ts'
import { latin1 } from './recordFormat.ts'
import { type Firm, splitName, type SvFrame } from './svBuild.ts'
import { textBelow, type XmlFields, type XmlRead } from './xmlSchema.ts'

/** The employer asks the health insurer for the sick note (§ 109 SGB IV), record 3.0.0 valid from 2027. */
export interface SickNoteSource {
  /** UUID; one that was sent may not be used again. */
  id: string
  record: EmployeeRecord
  number: number
  /** First day of the illness, or the day after the end the insurer already told. */
  from: IsoDate
  receiver: string
  firm: Firm
  contact: { name: string; phone: string; email: string }
}
export function sickNoteRecord(x: SvFrame, s: SickNoteSource): XmlFields {
  const { record: e, firm, contact } = s
  const at = splitStreet(firm.street ?? '')
  return { Anforderung_eAU_AG: {
    '@Versionsnummer': '3.0.0',
    Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: s.receiver, Datum_Erstellung: x.created.slice(0, 19), Datensatz_ID: s.id, Aktenzeichen_Verursacher: String(s.number) },
    Art_der_Meldung: { Anforderung: {
      Betriebsnummer_Verursacher: x.company, BBNR_Abrechnungsstelle: x.sender === x.company ? null : x.sender, Abrechnungsprogramm: '1',
      // Nobody has to be named, but then with a phone number.
      ...(contact.name && contact.phone ? { Ansprechpartner: {
        Name_Ansprechpartner: latin1(contact.name), Telefon_Ansprechpartner: contact.phone, E_Mail_Ansprechpartner: contact.email, Name: latin1(firm.name), PLZ: firm.zip, Ort: latin1(firm.city ?? ''), Strasse: latin1(at.street), Haus_Nr: at.number,
      } } : {}),
      Angaben_zum_Arbeitnehmer: {
        // Titles and words like "von" keep the insurer from finding the person (Verfahrensbeschreibung 3.1).
        eAU_Grundangabe_Name: { Vorname: latin1(e.firstName), Familienname: latin1(splitName(e.lastName).name) },
        Angaben_Identifikation: e.svNumber ? { VSNR: e.svNumber } : { Geburtsname: latin1(splitName(e.birthName ?? e.lastName).name), Geburtsort: latin1(e.birthPlace ?? '') },
        Geburtsdatum: e.birthDate,
      },
      Abwesenheit_ab_AG: s.from,
    } },
  } }
}

/** Answers that are not the last word: no note yet, still checking, passed on to another insurer (Verfahrensbeschreibung 3.1.3). */
export const interimMarks = ['4', '7', '9']
/** Days after which the employer may ask again; whoever gets the request passed on answers it unasked. */
export const askAgainAfter: Record<string, number> = { '4': 14, '7': 28 }

/** Takes a request back (3.1.3), with the data it was sent with. */
export function sickNoteWithdrawal(x: SvFrame, s: { id: string; of: string; receiver: string; sent: XmlRead }): XmlFields {
  const [name, birthName] = ['Familienname', 'Geburtsname'].map((n) => textBelow(s.sent, n))
  const svNumber = textBelow(s.sent, 'VSNR')
  return { Anforderung_eAU_AG: {
    '@Versionsnummer': '3.0.0',
    Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: s.receiver, Datum_Erstellung: x.created.slice(0, 19), Datensatz_ID: s.id, Aktenzeichen_Verursacher: textBelow(s.sent, 'Aktenzeichen_Verursacher') },
    Art_der_Meldung: { Stornierung: {
      Datensatz_ID_Ursprungsmeldung: s.of, Angaben_zur_Identifikation: svNumber ? { VSNR: svNumber } : { Geburtsname: birthName, Geburtsort: textBelow(s.sent, 'Geburtsort') },
      Familienname: name, Vorname: textBelow(s.sent, 'Vorname'), Geburtsdatum: textBelow(s.sent, 'Geburtsdatum'),
    } },
  } }
}
