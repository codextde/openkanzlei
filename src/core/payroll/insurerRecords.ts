import type { IsoDate } from '../dates.ts'
import type { EmployeeRecord } from './record.ts'
import { latin1 } from './recordFormat.ts'
import type { Firm, SvFrame } from './svBuild.ts'
import { address, moment } from './svXml.ts'
import type { XmlFields } from './xmlSchema.ts'

/** Records for the insurers that are neither notices nor contributions. */

/** Question to the GKV-Spitzenverband which insurer somebody belongs to (§ 28a Abs. 3e SGB IV; Grundsätze zum elektronischen Abruf der zuständigen Krankenkasse of 16 March 2023, Anlage 1); `company`: Betriebsnummer, or the Zahlstellennummer for the recipient of a pension. */
export const membershipRecord = (x: SvFrame, s: { id: string; receiver: string; company: string; record: Pick<EmployeeRecord, 'svNumber'>; number: number }): XmlFields => ({
  Abfrage_Mitgliedschaft_KK: {
    '@Versionsnummer': '1.0.0', Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: s.receiver, Datum_Erstellung: moment(x.created), Datensatz_ID: s.id, Aktenzeichen_Verursacher: String(s.number) },
    Angaben_AG: { BBNR_VU: s.company }, Angaben_Person: { Versicherungsnummer: s.record.svNumber },
  },
})

/** How often a certificate about paid contributions comes (Grundsätze § 108b SGB IV of 20 May 2025, 2.1). */
export const clearanceRhythms = { '1': 'Einmalig', '2': 'Monatlich', '3': 'Vierteljährlich', '4': 'Halbjährlich' } as const
export type ClearanceRhythm = keyof typeof clearanceRhythms
interface Person {
  name: string
  phone: string
  email: string
}
export interface ClearanceSource {
  id: string
  insurer: string
  rhythm: ClearanceRhythm
  start: IsoDate | null
  english: boolean
  contact: Person
  /** Whoever asks for the employer, with the proof as base64 where one is needed. */
  agent: { firm: Firm; contact: Person; proof: string | null } | null
  /** Ends a subscription from now on. */
  revoke?: boolean
  /** Id of the wrong application this one withdraws. */
  cancels?: string
}
const reach = (p: Person) => ({ Name_Ansprechpartner: latin1(p.name).slice(0, 30), Telefon_Ansprechpartner: p.phone, EMail_Ansprechpartner: p.email })
/** Application for an Unbedenklichkeitsbescheinigung (§ 108b SGB IV, Anlage 1). */
export const clearanceRecord = (x: SvFrame, s: ClearanceSource): XmlFields => ({
  UB_AG: {
    '@Versionsnummer': '1.0.0',
    Steuerungsdaten: { Absendernummer: x.sender, Empfaengernummer: s.insurer, Datum_Erstellung: moment(x.created), Datensatz_ID: s.id, ...(s.cancels ? { Stornierung: { Stornokennzeichen: 'J', Datensatz_ID_Ursprungsmeldung: s.cancels } } : {}) },
    Angaben_AG: { Hauptbetriebsnummer: x.company, Kontaktdaten: reach(s.contact) },
    ...(s.agent ? { Angaben_Dienstleister: { Name: latin1(s.agent.firm.name).slice(0, 50), Anschrift_Dienstleister: address(s.agent.firm.street, s.agent.firm.zip, s.agent.firm.city), Kontaktdaten: reach(s.agent.contact), Vollmacht: s.agent.proof } } : {}),
    ...(s.revoke ? { Widerruf_Abo: 'J' } : { Anforderungsdaten: { Anforderung: s.rhythm, Beginn_Abo: s.rhythm === '1' ? null : s.start, Ausfertigung_Englisch: s.english ? 'J' : null } }),
  },
})
