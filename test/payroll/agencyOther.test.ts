/**
 * Certificates for Teilarbeitslosengeld (§ 162 SGB III) and for insurance on application (§ 28a SGB III), record DSTV 1.0.0.
 * Expected values: Verfahrensbeschreibung BEA of 01.09.2026, section 4, and the published schema, counted by hand.
 */
import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { below, readXml, textBelow, type XmlRead } from '../../src/core/payroll/xmlSchema.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { firstAnswers } from '../../src/core/payroll/requestKinds.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { agencyPerson } from './bea.ts'

let w: World
beforeAll(async () => {
  setSystemTime(new Date('2026-10-15T09:00:00'))
  w = await world()
})
afterAll(() => void setSystemTime())

const page = async (p: ReturnType<typeof agencyPerson>) => {
  const { groups, waiting } = await w.call('payroll.svFiles', { clientId: p.client.id, month: '2026-10' })
  return { files: groups.filter((g: { procedure: string }) => g.procedure === 'agencyOther'), gaps: waiting.filter((x: { what: string }) => /Teilarbeitslosengeld/.test(x.what)).flatMap((x: { gaps: string[] }) => x.gaps) }
}
const written = async (p: ReturnType<typeof agencyPerson>): Promise<XmlRead> => {
  const { files: [file], gaps } = await page(p)
  expect(gaps).toEqual([])
  expect(file).toMatchObject({ receiver: '76665732', findings: [] })
  const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month: '2026-10', procedure: 'agencyOther', receiver: file.receiver, id: file.id })
  const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
  expect(checkXmlFile('agencyOther', text)).toEqual([])
  return readXml(text)!
}
const leaves = (e: XmlRead): Record<string, string> => Object.fromEntries(e.children.map((c) => [c.name, c.text]))
const list = (e: XmlRead, name: string) => below(e, name).map(leaves)

test('the job goes on: hours, the end that is known, absences of more than a month and the insurance of two years', async () => {
  const p = agencyPerson(w, { start: '2024-01-01', lastName: 'von der Heide', personGroup: '102', title: 'Dr.' })
  const change = (validFrom: string, patch: object) => w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom, patch })
  await change('2024-06-01', { personGroup: '101' })
  await change('2025-01-01', { contributionGroup: '9111', voluntary: { selfPays: false, subsidy: 'pay', reducedFrom: null } })
  await change('2025-03-01', { week: [5, 5, 5, 4.5, 0, 0, 0] })
  const away = (kind: 'parental' | 'unpaid', start: string, end: string) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end })
  away('parental', '2024-08-01', '2024-09-14')
  away('parental', '2025-05-01', '2025-08-31')
  away('unpaid', '2026-03-02', '2026-03-31')
  away('unpaid', '2026-06-01', '2026-07-01')
  away('unpaid', '2026-10-05', '2026-12-31')
  await p.saved('partialBenefit', '2026-10-15', '2026-10-15', { endKnown: '2026-12-31', manager: false, placeCity: 'Bregenz', placeZip: '6900', placeCountry: 'AT' })
  const file = await written(p)
  expect([textBelow(file, 'Verfahrensmerkmal'), textBelow(file, 'Empfaengernummer'), textBelow(file, 'Betriebsnummer_Verursacher')]).toEqual(['AXL', '76665732', '12345671'])
  expect(list(file, 'Name')).toEqual([{ Familienname: 'Heide', Vorname: 'Kim', Vorsatzwort: 'von der', Titel: 'Dr.' }])
  expect(leaves(below(file, 'Arbeitnehmer')[0]!).Versicherungsnummer).toBe('15070685C108')
  expect(list(file, 'Anschrift')).toEqual([{ Laenderkennzeichen: 'DEU', PLZ: '70173', Wohnort: 'Stuttgart', Strasse: 'Hauptstr.', Hausnummer: '12a' }])
  expect(list(file, 'Arbeitgeber')[0]).toMatchObject({ Laenderkennzeichen: 'DEU', PLZ: '70173', Ort: 'Stuttgart', Strasse: 'Lange Str.', Hausnummer: '5', Ansprechpartner_Personal: 'Eva Muster', Telefon_Ansprechpartner_Personal: '0711 123', Mail_Ansprechpartner_Personal: 'lohn@example.de' })
  const own = below(file, 'Teilarbeitslosengeld')[0]!
  expect(textBelow(own, 'Arbeitsverhaeltnis_Beginn')).toBe('2024-01-01')
  // 5 + 5 + 5 + 4.5 hours.
  expect(list(own, 'Fortdauerndes_Beschaeftigungsverhaeltnis')).toEqual([{ Weiterbeschaeftigung: 'true', Woechentliche_Stundenzahl: '19.5', Vorhersehbares_Beschaeftigungsende: 'true', Datum_Vorhersehbares_Beschaeftigungsende: '2026-12-31', Teil_der_Geschaeftsfuehrung: 'false' }])
  expect(list(own, 'Abweichender_Beschaeftigungsort')).toEqual([{ Laenderkennzeichen: 'AUT', PLZ: '6900', Ort: 'Bregenz' }])
  // The first leave ended before 16 October 2024; March 2 to 31 is no month, June 1 to July 1 is one and a day. The last one has not ended yet.
  expect(list(own, 'Fehlzeiten')).toEqual([
    { Beginn_Fehlzeit: '2025-05-01', Art_der_Fehlzeit: '6', Ende_Fehlzeit: '2025-08-31' }, { Beginn_Fehlzeit: '2026-06-01', Art_der_Fehlzeit: '9', Ende_Fehlzeit: '2026-07-01' }, { Beginn_Fehlzeit: '2026-10-05', Art_der_Fehlzeit: '9' },
  ])
  expect(list(own, 'Sozialversicherungsschluessel')).toEqual([{ Beitragsgruppenschluessel: '1111', Personengruppenschluessel: '102' }])
  // The change of June 2024 is older than two years, but it is what held when they began.
  expect(list(own, 'Sozialversicherungsschluessel_Aenderung')).toEqual([
    { Aenderung_Beginn: '2024-06-01', Beitragsgruppenschluessel: '1111', Personengruppenschluessel: '101' }, { Aenderung_Beginn: '2025-01-01', Beitragsgruppenschluessel: '9111', Personengruppenschluessel: '101' },
  ])
})
test('the job is over: a certificate for the insurance on application, thirty months back', async () => {
  const p = agencyPerson(w, { start: '2023-01-01', end: '2026-09-30' })
  setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'parental', start: '2024-02-15', end: '2024-04-14' })
  setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-08-20', end: '2026-10-31' })
  await p.saved('voluntaryInsurance', '2026-09-30', '2026-09-30', {})
  const own = below(await written(p), 'Versicherungspflichtverhaeltnis_auf_Antrag')[0]!
  expect([textBelow(own, 'Arbeitsverhaeltnis_Beginn'), textBelow(own, 'Arbeitsverhaeltnis_Ende')]).toEqual(['2023-01-01', '2026-09-30'])
  // Thirty months before the end begin on 1 April 2024, within the first leave.
  expect(list(own, 'Fehlzeiten')).toEqual([{ Beginn_Fehlzeit: '2024-02-15', Art_der_Fehlzeit: '6', Ende_Fehlzeit: '2024-04-14' }, { Beginn_Fehlzeit: '2026-08-20', Art_der_Fehlzeit: '9', Ende_Fehlzeit: '2026-09-30' }])
  expect(list(own, 'Sozialversicherungsschluessel')).toEqual([{ Beitragsgruppenschluessel: '1111', Personengruppenschluessel: '101' }])
  expect(below(own, 'Sozialversicherungsschluessel_Aenderung')).toEqual([])
})
test('not before the job has ended, and one record in a file', async () => {
  const p = agencyPerson(w, { start: '2026-01-01', end: '2026-10-31' })
  await p.saved('voluntaryInsurance', '2026-10-31', '2026-10-31', {})
  const waits = async () => (await w.call('payroll.requests', { clientId: p.client.id })).rows.find((r: { kind: string }) => r.kind === 'voluntaryInsurance').gaps
  expect(await waits()).toEqual(['Erst nach dem 31.10.2026: Die Beschäftigung muss beendet sein'])
  await p.saved('partialBenefit', '2026-10-15', '2026-10-15', { manager: true })
  await p.saved('partialBenefit', '2026-10-14', '2026-10-14', { manager: true })
  const { files } = await page(p)
  expect(files.map((f: { items: unknown[] }) => f.items.length)).toEqual([1, 1])
  expect(new Set(files.map((f: { id: string }) => f.id)).size).toBe(2)
})
test('a file the office could not read comes back with the reason, by its number', () => {
  const answer = (body: string) => `<?xml version="1.0" encoding="ISO-8859-1"?><SVTOAG xmlns="http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/1.0" Versionsnummer="1.0.0"><SendungsHeaderSVTOAG Versionsnummer="1.0.0"><Vorlaufsatz><Verfahrensmerkmal>AXL</Verfahrensmerkmal><Absendernummer>76665732</Absendernummer><Empfaengernummer>12345671</Empfaengernummer><Datum_Erstellung>2026-10-16T08:00:00</Datum_Erstellung><Dateifolgenummer>000001</Dateifolgenummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verarbeitungsergebnis Versionsnummer="1.0.0"><Response_ID>R-1</Response_ID>${body}</Verarbeitungsergebnis></Sendungs_Body></SVTOAG>`
  const read = (body: string) => readAnswers(new TextEncoder().encode(answer(body)))
  const refused = read('<Fehlermeldungen><Dateifehler><Dateifolgenummer_Original>000007</Dateifolgenummer_Original><Fehlercode><Fehlernummer>AXL0001</Fehlernummer><Fehlertext>Dateifolgenummer falsch</Fehlertext></Fehlercode></Dateifehler></Fehlermeldungen>')
  expect(refused.breaches).toEqual([])
  expect(refused.answers).toMatchObject([{ mark: 'AXL', data: { kind: 'error', record: 'Datei', file: 7, errors: [{ code: 'AXL0001', text: 'Dateifolgenummer falsch' }] } }])
  expect(read('<Weiterleitungsbestaetigung><Dateifolgenummer_Original>000008</Dateifolgenummer_Original></Weiterleitungsbestaetigung>').accepted).toEqual([8])
})
test('what is known about the end stands in the form', () => {
  const known = { payType: '2', activity: null, end: '2026-12-31', manager: true }
  expect(firstAnswers('partialBenefit', known, {})).toEqual({ endKnown: '2026-12-31', manager: true })
  expect(firstAnswers('voluntaryInsurance', known, {})).toEqual({})
})
