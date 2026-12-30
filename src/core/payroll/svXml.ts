import data from '../../data/lohn/sv-schemas.json' with { type: 'json' }
import { splitStreet } from '../bank/sepa.ts'
import { latin1, type RecordFinding } from './recordFormat.ts'
import { fundVersion } from './fundRecord.ts'
import { kugVersion } from './shortTimeRecord.ts'
import type { SvFrame } from './svBuild.ts'
import { nameLines, type SvSender } from './svRecords.ts'
import { checkXml, type XmlFields, type XmlSchema, writeXml } from './xmlSchema.ts'

/** Records of the procedures that use XML: A1 applications (§ 106 SGB IV), pay data for the pension insurance (rvBEA), sick notes (§ 109 SGB IV), claims for Kurzarbeitergeld (§ 323 SGB III), data of the firm (§ 18i SGB IV), applications for states with an agreement (§ 106c SGB IV), Unbedenklichkeitsbescheinigung (§ 108b SGB IV), insurer in charge (§ 28a SGB IV), number of children (§ 55a SGB XI), building fund (§ 110 SGB IV), two of the certificates for the Bundesagentur (§ 312 SGB III).
    `mark`: Verfahrensmerkmal (Gemeinsame Grundsätze Technik, Anlage 4). */
export const xmlProcedures = {
  a1: { mark: 'A1A', schema: 'a1', title: 'A1-Anträge' },
  payData: { mark: 'ARV', schema: 'rvbea', title: 'Entgeltdaten auf Anforderung (rvBEA)' },
  sickNote: { mark: 'EAA', schema: 'sickNote', title: 'Krankschreibungen abrufen (eAU)' },
  shortTime: { mark: 'KUG', schema: 'shortTime', title: 'Anträge auf Kurzarbeitergeld (KEA)' },
  firm: { mark: 'XBD', schema: 'firm', title: 'Betriebsdaten für die Betriebsnummer' },
  sva: { mark: 'SVA', schema: 'sva', title: 'Anträge für Staaten mit Abkommen (SVA)' },
  clearance: { mark: 'BUB', schema: 'clearance', title: 'Unbedenklichkeitsbescheinigungen' },
  membership: { mark: 'AZK', schema: 'membership', title: 'Abfragen der zuständigen Krankenkasse' },
  children: { mark: 'APR', schema: 'children', title: 'Kinderzahl für die Pflegeversicherung (DaBPV)' },
  fund: { mark: 'UKV', schema: 'fund', title: 'Meldungen an die Sozialkasse (§ 110 SGB IV)' },
  agencyOther: { mark: 'AXL', schema: 'agencyOther', title: 'Bescheinigungen für Teilarbeitslosengeld und freiwillige Arbeitslosenversicherung' },
} as const
export type XmlProcedure = keyof typeof xmlProcedures
const schemas = data as unknown as Record<(typeof xmlProcedures)[XmlProcedure]['schema'], XmlSchema>
export const xmlSources = data.sources
export const firmReceiver = '76665732'

export interface XmlEnvelope {
  procedure: XmlProcedure
  receiver: string
  number: number
  created: string
  sender: SvSender
}
export const moment = (iso: string) => iso.slice(0, 19)
/** Of the file and of its head. */
const versions = { a1: ['3.0.0', '3.0.0'], payData: ['1.0.0', '1.0.0'], firm: ['1.0.0', '1.0.0'], shortTime: ['1.0.0', '1.0.0'], sva: ['1.0.0', '1.0.0'], clearance: ['1.1.0', '1.0.0'], membership: ['1.0.0', '1.0.0'], children: ['1.0.0', '1.0.0'], agencyOther: ['1.0.0', '1.0.0'] } as const
/** Records of several kinds, each kind together. */
const byName = (records: XmlFields[]): XmlFields => Object.fromEntries([...Map.groupBy(records.flatMap((r) => Object.entries(r)), ([name]) => name)].map(([name, list]) => [name, list.map(([, r]) => r as XmlFields)]))
/** One file. */
export function xmlFile(e: XmlEnvelope, records: XmlFields[]): string {
  const { mark, schema } = xmlProcedures[e.procedure]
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
  if (e.procedure === 'fund') {
    const { EMail_Ansprechpartner: mail, Hausnummer_Betrieb: _number, Strasse_Betrieb: _street, ...who } = people
    const groups = records.map((r) => r.Datengruppe as XmlFields)
    const frame = Object.fromEntries(Object.entries(groups[0]!).filter(([k]) => k.startsWith('@')))
    return writeXml(schemas[schema], {
      SendungHeaderAGTOSV: { '@version': fundVersion, Vorlaufsatz: { Verfahrensmerkmal: mark, Absendernummer: s.companyNumber, Datum_Erstellung: moment(e.created), Dateifolgenummer: e.number, Empfaenger: e.receiver }, Kommunikationsdaten: { ...who, Email_Ansprechpartner: mail } },
      Sendungs_Body: { SOKA_Lieferung: { '@version': fundVersion, Datengruppe: { ...frame, ...byName(groups.map((g) => Object.fromEntries(Object.entries(g).filter(([k]) => !k.startsWith('@'))) as XmlFields)) } } },
    })
  }
  const [whole, head] = versions[e.procedure]
  const name = Object.keys(records[0]!)[0]!
  return writeXml(schemas[schema], {
    '@Versionsnummer': whole,
    SendungHeaderAGTOSV: {
      '@Versionsnummer': head, Vorlaufsatz: { Verfahrensmerkmal: mark, Absendernummer: s.companyNumber, Empfaengernummer: e.receiver, Datum_Erstellung: moment(e.created), Dateifolgenummer: String(e.number).padStart(6, '0') },
      Kommunikationsdaten: people,
    },
    Sendungs_Body: e.procedure === 'shortTime' ? { KugAntraege: { '@KugVersion': kugVersion, Antrag: records.map((r) => r.Antrag as XmlFields) } } : e.procedure === 'children' ? { PuegRequest: byName(records) } : e.procedure === 'payData' ? { Rvbea_AGTORV: byName(records) } : { [name]: records.map((r) => r[name] as XmlFields) },
  })
}
const wrapper = /^\/AGTOSV\/((Sendungs_)?Body\/((KugAntraege|PuegRequest|Rvbea_AGTORV|SOKA_Lieferung\/Datengruppe)\/)?)?/
/** Findings of the schema and of the rules around it. Until a file is sent the numbers of the ITSG are missing and left out; "complete" wants them too. */
export function checkXmlFile(procedure: XmlProcedure, document: string, complete = false): RecordFinding[] {
  const schema = schemas[xmlProcedures[procedure].schema]
  const { findings } = checkXml(schema, document)
  return findings.filter((f) => complete || !/(Prod_I[Dd]|Mod_I[Dd]|Produkt_Identifier|Modifikations_Identifier|@software)$/.test(f.path)).map((f) => {
    const [record = '', ...path] = f.path.replace(wrapper, '').replace(/^\//, '').split('/')
    return { record, line: 0, who: null, field: path.at(-1) ?? record, code: '', text: f.text }
  })
}

export const yes = (v: unknown) => (v === true ? 'J' : 'N')
export const address = (street: string | null, zip: string | null, city: string | null) => {
  const at = splitStreet(street ?? '')
  return { Strasse: latin1(at.street), Hausnummer: at.number, Postleitzahl: zip, Ort: latin1(city ?? '') }
}

/** Answer to a request of the pension insurance (requestPayData.ts): it repeats what names the request. */
export function payDataRecord(x: SvFrame, id: string, number: string | null, { Entgeltbescheinigungen, ...request }: XmlFields): XmlFields {
  return { DXEB: { '@Versionsnummer': '3.0.0', Steuerungsdaten: { Ds_Id: id, Bbnras: x.sender, Bbnrvu: x.company, Azvu: number, ...request }, Entgeltbescheinigungen } }
}
