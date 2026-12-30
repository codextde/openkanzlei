/**
 * XML records: A1 applications (schemas 3.0.0 and 3.1.0, valid from 2027), rvBEA (DXEB 3.0.0) and the data of the firm (DXBD 1.0.0).
 * Expected values: Verfahrensbeschreibung A1 5.7, Grundsätze rvBEA with annex BEEG, Verfahrensanforderung DXBD 1.6.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { XMLParser } from 'fast-xml-parser'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { requestKinds } from '../../src/core/payroll/requestKinds.ts'
import { firmForms, firmGaps } from '../../src/core/payroll/firmNotice.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { withApproval } from '../../src/core/payroll/transport/procedures.ts'
import { checkXml, writeXml, type XmlSchema } from '../../src/core/payroll/xmlSchema.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const small: XmlSchema = {
  root: { name: 'Brief', space: 0, type: 'brief' }, spaces: ['urn:a', 'urn:b'],
  types: {
    brief: { group: { all: [{ name: 'Datum', space: 0, type: 'day' }, { name: 'Zeile', space: 1, type: 'short', max: 2 }, { one: [{ name: 'Ja', space: 0 }, { name: 'Grund', space: 0, type: 'code' }] }, { name: 'Ort', space: 0, min: 0 }] }, attrs: [{ name: 'Version', fixed: '1.0' }] },
    day: { text: { is: 'date' } }, short: { text: { length: [1, 5] } }, code: { text: { values: ['01', '02'] } },
  },
}
describe('schema', () => {
  test('elements come in the order of the schema, with their namespaces', () => {
    const text = writeXml(small, { Grund: '01', Zeile: ['a & b', 'c'], Datum: '2026-02-28' })
    expect(text.replace(/\n\s*/g, '')).toBe('<?xml version="1.0" encoding="ISO-8859-1"?><Brief xmlns="urn:a" xmlns:n1="urn:b" Version="1.0"><Datum>2026-02-28</Datum><n1:Zeile>a &amp; b</n1:Zeile><n1:Zeile>c</n1:Zeile><Grund>01</Grund></Brief>')
    expect(checkXml(small, text).findings).toEqual([])
    expect(() => writeXml(small, { Strasse: 'x' })).toThrow('no element Strasse')
  })
  test('every breach is named', () => {
    const words = (inner: string, head = '<Brief xmlns="urn:a" xmlns:b="urn:b" Version="1.0">') => checkXml(small, `${head}${inner}</Brief>`).findings.map((f) => `${f.path} ${f.text}`)
    const [day, line, why] = ['<Datum>2026-02-28</Datum>', '<b:Zeile>c</b:Zeile>', '<Grund>01</Grund>']
    expect(words(`${day}${line}${why}`)).toEqual([])
    expect(words(`<Datum>2026-02-30</Datum>${line}${why}`)).toEqual(['/Brief/Datum ist kein Datum'])
    expect(words(`${day}${why}`)).toEqual(['/Brief/Zeile fehlt'])
    expect(words(`${day}${line}${line}${line}${why}`)).toEqual(['/Brief braucht Ja oder Grund', '/Brief/Zeile steht an der falschen Stelle oder ist nicht vorgesehen'])
    expect(words(`${day}<b:Zeile>sechs!</b:Zeile><Grund>03</Grund>`)).toEqual(['/Brief/Zeile hat mehr als 5 Zeichen', '/Brief/Grund hat den unzulässigen Wert „03“'])
    expect(words(`${day}<Zeile>c</Zeile>${why}`)).toContain('/Brief/Zeile fehlt')
    expect(words(`${day}${line}${why}`, '<Brief xmlns="urn:a" xmlns:b="urn:b">')).toEqual(['/Brief@Version muss „1.0“ sein'])
  })
})

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}, settings = {}) => {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', birthPlace: 'Halle', birthCountry: 'DE', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', ...record }, settings: { companyNumber: '12345671', since: '2026-01' } })
  w.db.update('clients', p.client.id, { name: 'Muster GmbH', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  saveClientSetting(w.db, p.client.id, 'svFiles', { accident: { office: '15250094', firm: '123456789016001', institution: '' }, bank: { iban: '', bic: '', holder: '' }, firm: null, ...settings })
  const written = async (month: string, procedure: 'a1' | 'payData' | 'firm') => {
    const { groups, waiting } = await w.call('payroll.svFiles', { clientId: p.client.id, month })
    expect(waiting.filter((x: { what: string }) => (procedure === 'firm' ? /Betriebsdaten/ : /A1|rvBEA/).test(x.what))).toEqual([])
    const list = groups.filter((g: { procedure: string }) => g.procedure === procedure)
    expect(list[0].findings).toEqual([])
    const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month, procedure, receiver: list[0].receiver, id: list[0].id })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(checkXmlFile(procedure, text)).toEqual([])
    // With the numbers of the ITSG nothing is missing any more.
    expect(checkXmlFile(procedure, withApproval(text, { product: '7654321', modification: '12345678' }), true)).toEqual([])
    return { root: new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false }).parse(text), receiver: list[0].receiver, count: list.length }
  }
  const ask = (kind: keyof typeof requestKinds, start: string, end: string, data: Record<string, string | number | boolean | null>) => w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind, start, end, data })
  return { ...p, written, ask }
}
const spain = { country: 'ES', activity: '71402', place: 'Obra Norte S.L.', street: 'Calle Mayor 7', zip: '28013', city: 'Madrid', turnover: true, staff: true }

describe('A1', () => {
  test('posting: goes to the health insurer', async () => {
    const p = make()
    await p.ask('a1', '2026-09-01', '2027-02-28', { ...spain, noFixed: false, earlier: false, leased: false, replaces: false, insuredBefore: true, bound: true, legalForm: '1', sector: '14' })
    const { root, receiver } = await p.written('2026-09', 'a1')
    expect(receiver).toBe('64672791')
    expect(root.AGTOSV.SendungHeaderAGTOSV.Vorlaufsatz).toMatchObject({ Verfahrensmerkmal: 'A1A', Dateifolgenummer: '000001' })
    const a = root.AGTOSV.Sendungs_Body.A1_Antrag_Entsendung
    // Keys of the countries: 000 for Germany, 161 for Spain.
    expect(a.Angaben_Zur_Person_A1.Name.Namensergaenzungen).toMatchObject({ Geburtsort: 'Halle', Geburtsland: '000', Versicherungsnummer: '15070685C108', Staatsangehoerigkeit: '000' })
    expect(a.Angaben_Entsendung.Grunddaten_Entsendung).toEqual({ Mitgliedsstaat_Flaggenstaat: '161', Beginn: '2026-09-01', Ende: '2027-02-28', Taetigkeit: '71402' })
    expect(a.Angaben_Entsendung.Angaben_Zur_Beschaeftigungsstelle.Beschaeftigungsstelle.Anschrift_Beschaeftigungsstelle).toEqual({ Strasse: 'Calle Mayor', Hausnummer: '7', Postleitzahl: '28013', Ort: 'Madrid' })
    // Fields the schema takes over from its common part. Without them the official check program refuses the record.
    expect(a.Angaben_Arbeitgeber_Deutschland.Grunddaten).toMatchObject({ Telefonnummer: '0711 123', Rechtsform: '1', Bbnr_Vu: '12345671' })
    expect(a.Angaben_Beschaeftigung_Deutschland.Angaben_Arbeitsverhaeltnis).toEqual({ Taetigkeit: '71402', Geringfuegige_Beschaeftigung: 'N', Geltung: 'J', Eg_Anspruch: 'J' })
    expect(a.Angaben_Beschaeftigung_Deutschland.Verantwortlichkeit_Ag).toEqual({ Anwerbung: 'J', Arbeitsvertrag: 'J', Entlassung: 'J', Aufgaben: 'J' })
  })
  test('exception agreement for three years: goes to the DVKA, with the reports of a contract abroad', async () => {
    const p = make()
    await p.ask('exception', '2027-01-01', '2029-12-31', { ...spain, contract: '3', legalForm: '1', insuredBefore: true, duties: true, reports: true, pension: true, counts: false, replaces: false, earlier: true, earlierFrom: '2026-03-01', earlierTo: '2026-12-31', earlierGerman: true, total: false, group: true, consent: true, voluntary: false, agent: false, homeShare: null, telework: null })
    const { rows } = await w.call('payroll.requests', { clientId: p.client.id })
    expect([rows[0].gaps, rows[0].warnings]).toEqual([[], []])
    const { root, receiver } = await p.written('2027-01', 'a1')
    expect(receiver).toBe('93121302')
    const a = root.AGTOSV.Sendungs_Body.A1_Ausnahmevereinbarung_Arbeitgeber
    expect(a['@_Versionsnummer']).toBe('3.1.0')
    expect(a.Angaben_Arbeitgeber_Av.Grunddaten).toMatchObject({ Telefonnummer: '0711 123', Rechtsform: '1', Bbnr_Vu: '12345671' })
    expect(a.Angaben_Arbeitgeber_Av.Angaben_Arbeitsverhaeltnis).toEqual({ Taetigkeit: '71402', Geltung: 'J', Arbeitsvertrag: '3', Erfuellung_Melde_Und_Beitragspflichten: 'J', Berichtspflicht: 'J', Altersvorsorge: 'J', Einsatzzeiten: 'N' })
    // J: the work is done in the named states only.
    expect(a.Angaben_Zur_Beschaeftigung_Im_Ausland.Grundangaben_Zur_Auslandsbeschaeftigung).toMatchObject({ Beginn: '2027-01-01', Ende: '2029-12-31', Mehrere_Staaten: 'J', Gesamtdauer: 'N', Arbeitnehmer_Erklaerung: 'J' })
    expect(a.Angaben_Zur_Beschaeftigung_Im_Ausland.Angaben_Zur_Auslandsbeschaeftigung).toMatchObject({ Beginn: '2026-03-01', Geltung_Rechtsvorschriften: 'J', Ort: 'Madrid', Land: '161' })
    expect(a.Bbnr_Kk).toBe('67450665')
  })
  test('what usually leads to a refusal is said first', async () => {
    const p = make({ nationality: 'US' })
    await p.ask('exception', '2027-01-01', '2032-12-31', { ...spain, country: 'CH', contract: '5', turnover: false, staff: false, insuredBefore: false, consent: false, total: false })
    const { rows } = await w.call('payroll.requests', { clientId: p.client.id })
    expect(rows[0].warnings.map((x: string) => x.split(' ').slice(0, 3).join(' '))).toEqual(['Ohne Arbeitsvertrag mit', 'Die DVKA unterstützt', 'Vor dem Einsatz', 'Es fehlt die', 'Der Zeitraum ist', 'Mit dieser Staatsangehörigkeit'])
  })
})

describe('pay data on request', () => {
  test('co-payment of a rehabilitation: only what ZUZA asks for', async () => {
    const p = make({ salary: 3_000_00, parent: true })
    const { slip } = p.lock('2026-03')
    await p.ask('copay', '2026-02-01', '2026-03-31', { reference: 'DSRV-1' })
    const { root } = await p.written('2026-03', 'payData')
    const { DXEB } = root.AGTOSV.Sendungs_Body.Rvbea_AGTORV
    expect(DXEB.Steuerungsdaten).toMatchObject({ Bbnrvu: '12345671', Bezugs_Id: 'DSRV-1', Vsnr: '15070685C108', Anfgr: 'ZUZA', Anfgr_Vers: '1.0.0' })
    const [first, second] = DXEB.Entgeltbescheinigungen.Ebdaten_Kalendermonat
    // February was settled with another program: reason 18.
    expect(first).toEqual({ Eb_Jahr: '2026', Eb_Monat: '02', Hinderungsgrund: '18' })
    // 3,000 with 9.3 and 1.3 percent for pension and unemployment, 1.8 for care with a child.
    expect(second.Eb_Werte).toMatchObject({ Eb_Bbegtag: '2024-01-01', Svtg: '30', Ebv_Svbrlf: '3000.00', Lstlf: (slip.tax.regular.wage / 100).toFixed(2), Rvlf: '279.00', Avlf: '39.00', Pvlf: '54.00', Agzbv: '0.00' })
    expect(Object.keys(second.Eb_Werte)).not.toContain('Ebv_Brutto')
  })
  test('Elterngeld: the values of the annex BEEG, voluntary members beside it', async () => {
    const p = make({ salary: 7_000_00, contributionGroup: '9111' })
    p.lock('2026-04', [{ nr: '2000', amount: 500_00 }])
    await p.ask('parental', '2026-04-01', '2026-04-30', { reference: null })
    await p.ask('copay', '2026-04-01', '2026-04-30', {})
    const { root, count } = await p.written('2026-04', 'payData')
    expect(count).toBe(1)
    const [DXEB] = root.AGTOSV.Sendungs_Body.Rvbea_AGTORV.DXEB
    expect(DXEB.Steuerungsdaten.Anfgr_Vers).toBe('2.0.0')
    expect(DXEB.Entgeltbescheinigungen.Ebdaten_Kalendermonat.Eb_Werte).toEqual({ Eb_Bbegtag: '2024-01-01', Eb_Bendtag: { '@_nil': 'true' }, Persgr: '101', Bygr: '9111', Kennzmidi: 'N', Stkl: '1', Fkt: '0.000', Kinfrb: '0.0', Kzkist: 'N', Svtg: '30', Ebv_Brutto: '7500.00', Ebv_Stbrlf: '7000.00', Ebv_Stbrso: '500.00', Pst37b: '0.00', Pst40_1: '0.00', Pst40_2: '0.00', Pst40a: '0.00', Pst40b: '0.00', Pst_Sonst: '0.00' })
  })
})

describe('data of the firm', () => {
  const notice = { reason: 'A02', date: '2026-10-01', form: '35001', branch: '47811' } as const
  test('change of the address', async () => {
    const p = make({}, { firm: notice })
    const { root, receiver } = await p.written('2026-10', 'firm')
    expect(receiver).toBe('76665732')
    expect(root.AGTOSV.SendungHeaderAGTOSV.Vorlaufsatz.Verfahrensmerkmal).toBe('XBD')
    expect(root.AGTOSV.Sendungs_Body.DXBD).toMatchObject({ Abgabegrund: 'A02', Ereignisdatum: '2026-10-01', Daten_Beschaeftigungsbetrieb: { Unternehmensnummer: '123456789016001', Wirtschaftsunterklasse: '47811', Rechtsformschluessel: '35001', Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_1: 'Muster GmbH', Strasse_Beschaeftigungsbetrieb: 'Lange Str.', Hausnummer_Beschaeftigungsbetrieb: '5', Kennzeichen_Zur_Loeschung_Der_Abweichenden_Postanschrift: 'J' } })
  })
  test('the name has to show the legal form', () => {
    expect(firmForms.length).toBe(73)
    const facts = { firm: { name: 'Muster Bau', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' }, accident: '123456789016001', contact: { phone: '0711 1234', email: '' }, post: null }
    expect(firmGaps(notice, facts, '2026-10-05T08:00:00')).toEqual(['Rechtsform im Namen, zum Beispiel GmbH'])
    expect(firmGaps({ ...notice, reason: 'A09' }, { ...facts, accident: '' }, '2026-10-05T08:00:00')).toEqual([])
    // Error numbers DXBD304 and DXBD602 of the Bundesagentur.
    expect(firmGaps(notice, { ...facts, firm: { ...facts.firm, name: 'Muster GmbH' }, contact: { phone: '7111234', email: '' } }, '2026-09-30T08:00:00')).toEqual(['Tag der Änderung, er liegt noch in der Zukunft', 'Telefon des Ansprechpartners mit Vorwahl'])
  })
})
