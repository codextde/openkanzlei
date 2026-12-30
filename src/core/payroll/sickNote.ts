import { splitStreet } from '../bank/sepa.ts'
import { addDays, type IsoDate } from '../dates.ts'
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
  /** First day of the illness, or the day after the end that is known. */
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
/** Days after an interim answer until the employer may ask again (Verfahrensbeschreibung 3.2.2.5). */
export const askAgainAfter: Record<string, number> = { '4': 14, '7': 28, '9': 14 }
/** Days without any answer until then. */
const SILENT_DAYS = 5
/** From when the same illness may be asked for once more: null after the last word of the insurer, at once where it is not in charge. */
export const askAgainFrom = (sentOn: IsoDate, last: { mark: string | null; created: IsoDate } | undefined): IsoDate | null =>
  !last?.mark ? addDays(sentOn, SILENT_DAYS) : last.mark === '1' ? last.created : askAgainAfter[last.mark] ? addDays(last.created, askAgainAfter[last.mark]!) : null
/** Notes lie with the insurers since October 2021 and for four years after the year of the illness (§ 125 SGB V, § 109 SGB IV). */
export const isKept = (start: IsoDate, today: IsoDate): boolean => start >= '2021-10-01' && Number(today.slice(0, 4)) <= Number(start.slice(0, 4)) + 4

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
