import countries from '../../data/formats/staaten.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import type { EmployeeRecord } from './record.ts'
import { type DataRecord, type FieldValues, latin1 } from './recordFormat.ts'
import { type Firm, homeBlock, nameBlock, type SvFrame, siteOf, splitName } from './svBuild.ts'
import { nameLines, recordVersions, stamp } from './svRecords.ts'
import { moment } from './svXml.ts'
import type { XmlFields } from './xmlSchema.ts'

/** Betriebsnummer of the Bundesagentur in the BEA procedure. */
export const agencyReceiver = '76665732'
export interface AgencySource {
  kind: 'DSAB' | 'DSEU' | 'DSNE'
  id: string
  record: EmployeeRecord
  number: number
  /** Blocks and AVBEG from requestAgency.ts, requestAgencyEu.ts or requestSideIncome.ts. */
  blocks: FieldValues
  contact: { name: string; phone: string; email: string }
  firm: Firm
}
/** Arbeitsbescheinigung, also for the law between states, or Nebeneinkommensbescheinigung. */
export function agencyRecord(x: SvFrame, s: AgencySource): DataRecord {
  const { street, number } = splitStreet(s.firm.street ?? '')
  const [name1ag, name2ag, name3ag] = nameLines(s.firm.name)
  return { name: s.kind, values: {
    vernr: recordVersions[s.kind], vf: 'ALG', absn: x.sender, ed: stamp(x.created), vsnr: s.record.svNumber, bbnrvu: siteOf(x, s.record), azvu: String(s.number), bbnras: x.sender === x.company ? null : x.sender, dsid: s.id, ...s.blocks,
    DBNA: [nameBlock(s.record)], DBAN: [homeBlock(s.record)],
    DBAG: [{ name1ag, name2ag, name3ag, agldkz: 'D', agplz: s.firm.zip, agort: s.firm.city, agstr: street, aghausnr: number, agape: s.contact.name, agtele: s.contact.phone, agemaile: s.contact.email }],
  } }
}

/** With three letters (ISO 3166-1). */
export const isoCountry = (iso: string): string | undefined => (countries.iso3 as Record<string, string>)[iso]
export interface AgencyOtherSource extends Omit<AgencySource, 'kind' | 'blocks'> {
  /** What the certificate says, from requestAgencyOther.ts. */
  part: XmlFields
}
/** Teilarbeitslosengeld or insurance on application (DSTV, schemas 1.0.0). */
export function agencyOtherRecord(x: SvFrame, s: AgencyOtherSource): XmlFields {
  const { record: e, firm, contact } = s
  const [home, place] = [splitStreet(e.street ?? ''), splitStreet(firm.street ?? '')]
  const { name, prefix } = splitName(e.lastName)
  return { Bea_VP_TA: {
    '@Versionsnummer': '1.0.0',
    Steuerungsdaten: { Steuerungsdaten_Bea_VP_TA: { Absendernummer: x.sender, Datum_Erstellung: moment(x.created), Datensatz_ID: s.id, Aktenzeichen_Verursacher: String(s.number) } },
    Bescheinigung_Stammdaten: {
      Arbeitnehmer: {
        Name: { Familienname: latin1(name), Vorname: latin1(e.firstName), Vorsatzwort: prefix, Namenszusatz: e.nameAddition && latin1(e.nameAddition), Titel: e.title && latin1(e.title) },
        Anschrift: { Laenderkennzeichen: isoCountry(e.country), PLZ: e.zip, Wohnort: e.city && latin1(e.city), Strasse: latin1(home.street), Hausnummer: home.number, Adresszusatz: e.addressExtra && latin1(e.addressExtra) }, Versicherungsnummer: e.svNumber,
      },
      Arbeitgeber: {
        Unternehmenname: latin1(firm.name), Laenderkennzeichen: isoCountry('DE'), PLZ: firm.zip, Ort: firm.city && latin1(firm.city), Strasse: latin1(place.street), Hausnummer: place.number,
        Ansprechpartner_Personal: latin1(contact.name), Telefon_Ansprechpartner_Personal: contact.phone, Mail_Ansprechpartner_Personal: contact.email,
      },
      Betriebsnummer_Verursacher: siteOf(x, e), Betriebsnummer_Abrechnungsstelle: x.sender === x.company ? null : x.sender,
    },
    ...s.part,
  } }
}
