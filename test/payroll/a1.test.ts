/**
 * A1 applications of all kinds (§§ 106, 106a SGB IV): who gets them, what they say, cancellation and confirmation.
 * Expected values: Gemeinsame Grundsätze A1 of 15 January 2026, 2.1, 2.2 and 2.4; Verfahrensbeschreibungen to §§ 106 and 106a, 2.1 of 15 January 2026.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { cancelCauses } from '../../src/core/payroll/cancelCauses.ts'
import type { RequestKindName } from '../../src/core/payroll/requestKinds.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { getClient } from '../../src/server/access.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { confirmationOf } from '../../src/server/modules/payroll/requestConfirmation.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { abroadCase } from './abroad.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}) => abroadCase(w, record)
const posting = { country: 'ES', activity: '71402', noFixed: true, earlier: false, leased: false, replaces: false, insuredBefore: true, bound: true, turnover: true, staff: true, legalForm: '1', sector: '14' }

describe('who gets the application', () => {
  const to = async (record: Partial<RecordInput>) => {
    const p = make(record)
    await p.ask('a1', '2027-01-11', '2027-02-28', posting)
    const { groups, waiting } = await p.files()
    return groups.find((g: { procedure: string }) => g.procedure === 'a1')?.receiver ?? waiting.find((x: { what: string }) => /A1/.test(x.what)).gaps
  }
  // 67450665 has its files taken in by 64672791; the pension insurance is 66667777, the offices of the professions 17625773.
  test.each([
    ['compulsory member', {}, '64672791'],
    ['member of a Versorgungswerk with statutory health insurance', { contributionGroup: '1010', pensionFund: 700_00, pensionFundNumber: '12345678' }, '64672791'],
    ['voluntary member who pays the insurer', { contributionGroup: '0110', voluntary: { selfPays: true } }, '64672791'],
    ['working student', { personGroup: '106', contributionGroup: '0100' }, '64672791'],
    ['short-term worker', { personGroup: '110', contributionGroup: '0000', healthCover: 'statutory' }, '64672791'],
    ['Minijob with the own health insurer', { personGroup: '109', contributionGroup: '6500', salary: 500_00 }, '64672791'],
    ['private insurance', { contributionGroup: '0111', privateHealth: 700_00 }, '66667777'],
    ['short-term worker with private insurance', { personGroup: '110', contributionGroup: '0000', healthCover: 'private' }, '66667777'],
    ['Minijob with private insurance', { personGroup: '109', contributionGroup: '0500', salary: 500_00 }, '66667777'],
    ['private insurance and Versorgungswerk', { contributionGroup: '0010', privateHealth: 700_00, pensionFund: 700_00, pensionFundNumber: '12345678' }, '17625773'],
  ] as [string, Partial<RecordInput>, string][])('%s', async (_, record, receiver) => {
    expect(await to(record)).toBe(receiver)
  })
  test('never the Minijob-Zentrale: the insurer of the person is asked for', async () => {
    const mini = { personGroup: '109', contributionGroup: '6500', salary: 500_00 }
    for (const insurer of ['98000006', null]) expect(await to({ ...mini, insurer })).toEqual(['Krankenkasse des Mitarbeiters, die Minijob-Zentrale nimmt den Antrag nicht an'])
  })
  test('an exception agreement goes to the DVKA without a number typed in', async () => {
    const p = make()
    await p.ask('exception', '2027-01-01', '2029-12-31', { country: 'ES', activity: '71402', place: 'Obra Norte S.L.', zip: '28013', city: 'Madrid', turnover: true, staff: true, contract: '1', legalForm: '1', insuredBefore: true, duties: true, replaces: false, earlier: false, total: false, group: true, consent: true, voluntary: false, agent: false })
    expect((await p.written()).receiver).toBe('93121302')
  })
})

/** Every kind reads back from its file as the schema of the insurers wants it. */
describe('posting', () => {
  test('names the Betriebsnummer of the establishment the person works in', async () => {
    const p = make({ site: '11100010' })
    await p.ask('a1', '2027-02-01', '2027-02-28', posting)
    expect(JSON.stringify((await p.written()).record)).toContain('"Bbnr_Vu":"11100010"')
  })
  test('to a ship under the flag of a member state: its name and IMO number instead of an address (5.2.5.1)', async () => {
    const p = make()
    const ship = { ...posting, country: 'NO', noFixed: false, onShip: true, shipName: 'Nordstern', imo: 'imo 9074729' }
    await p.ask('a1', '2027-03-21', '2027-03-28', { ...ship, imo: '9074729' })
    expect((await p.requests())[0].gaps).toEqual(['IMO-Nummer mit sieben Ziffern'])
    const [row] = await p.requests()
    await w.call('payroll.saveRequest', { clientId: p.clientId, employeeId: p.employeeId, id: row.id, kind: 'a1', start: row.start, end: row.end, data: ship })
    expect((await p.written()).record.Angaben_Entsendung.Angaben_Zur_Beschaeftigungsstelle).toEqual({ Schiff: { Name_Schiff: 'Nordstern', Imo_Nummer: 'IMO9074729' } })
    expect((await p.requests())[0].fields.find(([k]: string[]) => k === 'Schiff')[1]).toBe('Nordstern, IMO9074729')
  })
})

describe('all kinds of applications', () => {
  const vienna = { country: 'AT', noFixed: false, place: 'Hofamt', street: 'Ringstr. 3', zip: '1010', city: 'Wien' }
  const lyon = { country: 'FR', noFixed: true }
  const steer = { Absendernummer: '12345671', Aktenzeichen_Verursacher: expect.any(String), Datensatz_Id: expect.any(String) }

  test('civil servant: two states, on leave in the interest of the service', async () => {
    const p = make({ kind: 'official', contributionGroup: '0000', insurer: null, official: { health: 'private' } as never })
    await p.ask('a1Official', '2027-02-01', '2029-01-31', { status: 'official', otherWork: false, places: [vienna, lyon], active: true, leave: '3' })
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver]).toEqual(['A1_Antrag_Beamte', '66667777'])
    expect(a.Steuerungsdaten).toMatchObject({ ...steer, Empfaengernummer: '66667777' })
    expect(a.Steuerungsdaten.Vorgangs_Id).toBe(a.Steuerungsdaten.Datensatz_Id)
    expect(a.Angaben_Auslandseinsatz).toEqual({
      Grunddaten_Auslandseinsatz: { Beginn: '2027-02-01', Ende: '2029-01-31', Weitere_Taetigkeit_Mitgliedstaat: 'N' },
      Angaben_Zur_Taetigkeit_Im_Ausland: [
        { Land: '151', Feste_Einsatzstelle_Ausland: { Bezeichnung_Feste_Einsatzstelle: 'Hofamt', Anschrift_Einsatzstelle: { Strasse: 'Ringstr.', Hausnummer: '3', Postleitzahl: '1010', Ort: 'Wien' } } },
        { Land: '129', Keine_Feste_Einsatzstelle_Ausland: 'J' },
      ],
    })
    expect(a.Angaben_Arbeitsverhaeltnis_Deutschland).toEqual({ Beamte: { Aktives_Beamtenverhaeltnis: 'J', Beurlaubung: '3' } })
    expect(a.Angaben_Arbeitgeber_Dienstherr_Deutschland.Grunddaten).toEqual({ Name: 'Muster GmbH', Anschrift_Arbeitgeber_Dienstherr: { Strasse: 'Lange Str.', Hausnummer: '5', Postleitzahl: '70173', Ort: 'Stuttgart', Land: '000' }, Telefonnummer: '0711 123', Bbnr_Vu: '12345671' })
    expect(a.Erklaerung_Arbeitgeber).toEqual({ Angaben: 'J' })
  })
  test('employee in the public service: to the own insurer', async () => {
    const p = make()
    await p.ask('a1Official', '2027-02-01', '2027-02-05', { status: 'employee', otherWork: true, places: [vienna], active: true, insuredBefore: true })
    const { record: a, receiver } = await p.written()
    expect(receiver).toBe('64672791')
    expect(a.Angaben_Arbeitsverhaeltnis_Deutschland).toEqual({ Beschaeftigte_Person: { Aktives_Beschaeftigungsverhaeltnis_Im_Oeffentlichen_Dienst: 'J', Geltung: 'J', Geringfuegige_Beschaeftigung: 'N' } })
    expect(a.Angaben_Auslandseinsatz.Grunddaten_Auslandseinsatz.Weitere_Taetigkeit_Mitgliedstaat).toBe('J')
  })

  const several = { places: [{ country: 'DE', noFixed: false, place: 'Zentrale', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' }, vienna, lyon], abroadFrom: '2027-02-01', usual: true, share: true, informed: true, legalForm: '1', sector: '3', agent: false }
  test('several states for one employer: DVKA', async () => {
    const p = make({ start: '2024-01-01' })
    await p.ask('a1Several', '2027-02-01', '2029-01-31', { ...several, lastFrom: '2025-02-01', lastTo: '2027-01-31' })
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver, a['@_Versionsnummer']]).toEqual(['Antrag_Gme_Ein_Arbeitgeber', '93121302', '4.0.0'])
    const firm = a.Arbeitgeber_Deutschland
    expect(firm.Grunddaten).toEqual({ Name: 'Muster GmbH', Anschrift_Arbeitgeber: { Strasse: 'Lange Str.', Hausnummer: '5', Postleitzahl: '70173', Ort: 'Stuttgart' }, Telefonnummer: '0711 123', Bbnr_Vu: '12345671', Wirtschaftssektor: '3', Rechtsform: '1', Beginn_Beschaeftigung: '2024-01-01', Geringfuegige_Beschaeftigung: 'N' })
    expect(firm.Allgemeine_Angaben).toEqual({ Antragszeitraum: { Beginn: '2027-02-01', Ende: '2029-01-31' }, Bisherige_A1: { Beginn_A1: '2025-02-01', Ende_A1: '2027-01-31' } })
    expect(firm.Angaben_Auslandseinsatz.Angaben_Taetigkeit_In_Deutschland).toEqual({ Feste_Einsatzstelle_In_Deutschland: { Bezeichnung_Feste_Einsatzstelle: 'Zentrale', Anschrift_Einsatzstelle: { Strasse: 'Lange Str.', Hausnummer: '5', Postleitzahl: '70173', Ort: 'Stuttgart' } } })
    expect(firm.Angaben_Auslandseinsatz.Angaben_Taetigkeit_Im_Ausland.map((x: any) => [x.Bestaetigung_Gewoehnlichkeit, x.Land])).toEqual([['J', '151'], ['J', '129']])
    expect(firm.Angaben_Auslandseinsatz.Umfang_Taetigkeit_Deutschland).toBe('J')
    expect(a.Angaben_Zum_Antragsteller).toEqual({ Antragsteller: '2', Schriftwechsel_Kontakt: { Schriftwechsel: '1', Elektronischer_Kontakt: { Telefonnummer: '0711 123' } }, Bestaetigung_Antragsteller: 'J' })
    expect(a.Angaben_Sv).toEqual({ Gkv: { Bbnr_Kk: '67450665' } })
  })
  test('several states: no work in Germany, private insurance with a Versorgungswerk, letters to an agent', async () => {
    const p = make({ contributionGroup: '0010', privateHealth: 700_00, pensionFund: 700_00, pensionFundNumber: '12345678' })
    await p.ask('a1Several', '2027-02-01', '2027-12-31', { ...several, places: [vienna, lyon], share: false, fundName: 'Architektenkammer', agent: true, agentName: 'Kanzlei Beispiel', agentStreet: 'Domplatz 1', agentZip: '50667', agentCity: 'Köln' })
    const { record: a } = await p.written()
    expect(a.Arbeitgeber_Deutschland.Angaben_Auslandseinsatz.Angaben_Taetigkeit_In_Deutschland).toEqual({ Keine_Taetigkeit_In_Deutschland: 'J' })
    expect(a.Angaben_Sv).toEqual({ Pkv: { Bbnr_Kk: '67450665', Bezeichnung_Versorgungseinrichtung: { Name_Versorgungswerk: 'Architektenkammer', Mitgliedsnummer: '12345678' } } })
    expect(a.Angaben_Zum_Antragsteller.Schriftwechsel_Kontakt).toMatchObject({ Schriftwechsel: '2', Bezeichnung_Bevollmaechtigte_Stelle: 'Kanzlei Beispiel', Postalischer_Kontakt: { Strasse: 'Domplatz', Hausnummer: '1', Postleitzahl: '50667', Ort: 'Köln', Land: '000' } })
  })
  test('several states: not usual or without word to the person nothing goes out', async () => {
    const p = make()
    await p.ask('a1Several', '2027-02-01', '2027-12-31', { ...several, usual: false, informed: false, places: [{ country: 'AT', noFixed: false, place: 'Hofamt' }] })
    const { waiting } = await p.files()
    expect(waiting.find((x: { what: string }) => /A1/.test(x.what)).gaps).toEqual(['Einsatzort 1: Postleitzahl', 'Einsatzort 1: Ort', 'Gewöhnliche Tätigkeit in jedem der Staaten, sonst ist es eine Entsendung', 'Bestätigung, dass der Mitarbeiter den Antrag und die Angaben kennt'])
    const { rows } = await w.call('payroll.requests', { clientId: p.clientId })
    expect(rows[0].warnings).toEqual(['Eine Tätigkeit in nur einem Staat ist kein Fall für diesen Antrag. Bei Einsätzen auf Zeit passt die Entsendung.'])
  })
  test('two employers and an own business', async () => {
    const p = make()
    await p.ask('a1Global', '2027-02-01', '2028-01-31', {
      ...several, status: null, benefit: false,
      employers: [{ country: 'AT', name: 'Donau AG', street: 'Kai 1', zip: '1020', city: 'Wien', phone: '0043 1 555', sector: '11', legalForm: '1', formName: 'AG', from: '2026-05-01', marginal: false, places: [vienna] }],
      own: [{ country: 'DE', name: 'Heide Beratung', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', phone: '0711 999', sector: '14', legalForm: '3', from: '2025-01-01', role: 'Inhaberin' }],
    })
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver, a['@_Versionsnummer']]).toEqual(['Antrag_Gme_Global', '93121302', '2.0.0'])
    expect(a.Angaben_Zur_Person.Antragsteller).toBe('N')
    const about = a.Angaben_Zum_Antragsteller
    expect(about).toMatchObject({ Erklaerung_Antragsteller: 'J', Erklaerung_Antragsteller_Status: 'J', Allgemeine_Angaben: { Antragszeitraum: { Beginn: '2027-02-01', Ende: '2028-01-31' } }, Angaben_Bezug_Geldleistung: { Bezug_Geldleistung: 'N' } })
    const jobs = about.Kein_Beamter.Beschaeftigungen
    expect(jobs.Arbeitgeber_Deutschland).toMatchObject({ Grunddaten: { Name: 'Muster GmbH', Bbnr_Vu: '12345671', Beschaeftigungsbeginn_Arbeitgeber_Deutschland: '2024-01-01', Marginalitaet: 'N' }, Antragsteller: 'J', Angaben_Auslandseinsatz: { Grunddaten: { Beginn: '2027-02-01' } } })
    expect(jobs.Arbeitgeber_Ausland).toMatchObject({ Grunddaten: { Name: 'Donau AG', Anschrift_Arbeitgeber: { Land: '151' }, Rechtsform: '1', Bezeichnung_Rechtsform: 'AG', Beschaeftigungsbeginn: '2026-05-01' }, Antragsteller: 'N', Angaben_Auslandseinsatz: { Angaben_Taetigkeit_In_Deutschland: { Keine_Taetigkeit_In_Deutschland: 'J' }, Angaben_Taetigkeit_Im_Ausland: { Land: '151' } } })
    expect(jobs.Umfang_Der_Taetigkeit).toBe('J')
    expect(jobs.Selbststaendige_Taetigkeit).toMatchObject({ Selbststaendige_Taetigkeit_Deutschland: { Grunddaten: { Name: 'Heide Beratung', Rechtsform: '3', Taetigkeitsbeginn: '2025-01-01', Funktion: 'Inhaberin' } }, Erklaerung_Antragsteller: { Angaben: 'J' } })
  })
  test('public employer here, another employer abroad', async () => {
    const p = make()
    await p.ask('a1Global', '2027-02-01', '2028-01-31', {
      ...several, legalForm: '2', status: 'employee', active: true, insuredBefore: true, benefit: true, benefitKind: '2', own: [],
      employers: [{ country: 'AT', name: 'Donau AG', zip: '1020', city: 'Wien', phone: '0043 1 555', sector: '11', legalForm: '1', formName: 'AG', from: '2026-05-01', marginal: true, places: [vienna] }],
    })
    const { record: a } = await p.written()
    const about = a.Angaben_Zum_Antragsteller
    expect(about.Angaben_Bezug_Geldleistung).toEqual({ Bezug_Geldleistung: 'J', Geldleistung: '2' })
    const office = about.Beamter_Oder_Beschaeftigt_Im_Oeffentlichen_Dienst
    expect(office.Dienstherr_Oeffentlicher_Arbeitgeber.Dienstherr_Oeffentlicher_Arbeitgeber_Deutschland).toMatchObject({ Grunddaten: { Rechtsform_Oeffentlicher_Ag: 'J' }, Antragsteller: 'J', Beschaeftigte_Person: { Aktives_Beschaeftigungsverhaeltnis_Im_Oeffentlichen_Dienst: 'J', Geltung: 'J' } })
    expect(office.Beschaeftigungen).toMatchObject({ Arbeitgeber_Ausland: { Grunddaten: { Name: 'Donau AG', Marginalitaet: 'J' } }, Erklaerung_Antragsteller: { Angaben: 'J' } })
  })
  test('living abroad, working in Germany only', async () => {
    const p = make({ street: 'Rue Haute 2', zip: '67000', city: 'Straßburg', country: 'FR' })
    await p.ask('a1Border', '2027-02-01', '2029-01-31', { worksAbroad: false, noFixed: false, legalForm: '1' })
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver]).toEqual(['A1_Antrag_Grenzgaenger', '64672791'])
    expect(a).toMatchObject({
      Angaben_Zum_Antragssteller: '2', Angaben_Zur_Person: { Anschrift_Wohnstaat: { Postleitzahl: '67000', Land: '129' }, Angaben_Personengruppe: '1', Angabe_Erwerbstaetigkeit_Ausland: 'N' }, Bbnr_Vu: '12345671',
      Beschaeftigungsstelle_Deutschland: { Name: 'Muster GmbH', Anschrift_Beschaeftigungsstelle: { Postleitzahl: '70173', Ort: 'Stuttgart' } }, Antragszeitraum: { Beginn_Datum: '2027-02-01', Ende_Datum: '2029-01-31' }, Erklaerung: { Angaben: 'J' },
    })
    expect(Object.keys(a)).not.toContain('Keine_Feste_Beschaeftigungsstelle')
  })
  test('crews of aircraft: home base in Germany, without a longest time, to the DVKA (Art. 11 Abs. 5 VO (EG) Nr. 883/2004)', async () => {
    const p = make()
    const crew = { iata: 'str', airport: 'Flughafen Stuttgart', city: 'Stuttgart', assignedFrom: '2026-03-01', otherWork: false, legalForm: '1', sector: '8', informed: true }
    await p.ask('a1Crew', '2027-02-01', '2031-12-31', crew)
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver]).toEqual(['Antrag_Flug_Und_Kabinenbesatzungen', '93121302'])
    expect(a).toMatchObject({
      Art_Der_Taetigkeit: '1', Erklaerung_Sozialversicherungsrechtlicher_Status: 'J', Arbeitnehmer: {
        Angaben_Arbeitgeber: { Grunddaten: { Firmenname: 'Muster GmbH', Telefonnummer: '0711 123', Bbnr_Vu: '12345671' }, Angaben_Unternehmen: { Rechtsform: '1', Wirtschaftssektor: '8' } },
        Angaben_Beschaeftigung: { Weitere_Taetigkeit: 'N', Heimatbasis: { Iata: 'STR', Name_Flughafen: 'Flughafen Stuttgart', Ort: 'Stuttgart', Land: '000', Beginn_Zuweisung: '2026-03-01' }, Antragszeitraum: { Beginn: '2027-02-01', Ende: '2031-12-31' } },
      }, Angaben_Zum_Antragsteller: { Antragsteller: '2', Erklaerung_Antragsteller: 'J' }, Angaben_Sv: { Gkv: { Bbnr_Kk: '67450665' } },
    })
    expect((await p.requests())[0]).toMatchObject({ warnings: [], gaps: [] })
    const wrong = make()
    await wrong.ask('a1Crew', '2027-02-01', '2027-12-31', { ...crew, iata: 'Stuttgart', assignedFrom: '2027-03-01', legalForm: '2', informed: false })
    const [row] = await wrong.requests()
    expect(row.gaps).toEqual(['IATA-Code mit drei Buchstaben', 'Bestätigung, dass der Mitarbeiter den Antrag und die Angaben kennt'])
    expect(row.warnings).toHaveLength(2)
    expect(Object.keys(cancelCauses.a1Crew!)).toEqual(['1', '3', '5', '6', '8', '9'])
  })
  test('reasons for a refusal are said first', async () => {
    const said = async (kind: RequestKindName, record: Partial<RecordInput>, data: object, end = '2027-12-31') => {
      const p = make(record)
      await p.ask(kind, '2027-02-01', end, data)
      return (await w.call('payroll.requests', { clientId: p.clientId })).rows[0].warnings.length
    }
    expect(await said('a1Border', {}, { worksAbroad: true, noFixed: true, legalForm: '2' }, '2029-06-30')).toBe(4)
    expect(await said('a1Official', {}, { status: 'official', places: [vienna], active: false, leave: '2' }, '2032-06-30')).toBe(3)
    expect(await said('a1Several', { country: 'FR' }, { ...several, legalForm: '2' })).toBe(2)
  })
})

/** Verfahrensbeschreibung to § 106, 2.1.6 and 5.1: the same data once more, with a new id, the mark J and the id of the first one. */
describe('cancellation', () => {
  test('a posting that does not take place: no reason, the data as they went out', async () => {
    const p = make()
    const id = await p.ask('a1', '2027-01-11', '2027-02-28', posting)
    const { record: first } = await p.written()
    await p.handIn()
    // Moved since: the cancellation names the old address.
    changeEmployee(w.db, p.clientId, p.employeeId, { city: 'Ulm', zip: '89073' }, { validFrom: '2026-12-01', userId: 1 })
    await w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })
    expect((await p.requests()).map((r: any) => [r.title, r.cancels, r.state, r.gaps, r.cancelled])).toEqual([['Stornierung: A1, Entsendung', id, 'open', [], null], ['A1, Entsendung', null, 'submitted', [], 'open']])
    const { record: back } = await p.written()
    const { Datum_Erstellung, Datensatz_Id, Stornierung, ...steer } = back.Steuerungsdaten
    expect(Stornierung).toEqual({ Stornokennzeichen: 'J', Datensatz_Id_Ursprungsmeldung: first.Steuerungsdaten.Datensatz_Id })
    expect(Datensatz_Id).not.toBe(first.Steuerungsdaten.Datensatz_Id)
    expect({ ...back, Steuerungsdaten: steer }).toEqual({ ...first, Steuerungsdaten: { Absendernummer: '12345671', Empfaengernummer: '64672791', Vorgangs_Id: first.Steuerungsdaten.Datensatz_Id, Aktenzeichen_Verursacher: expect.any(String) } })
    // Only once.
    await expect(w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })).rejects.toThrow('schon storniert')
    await p.handIn()
    expect((await p.requests()).find((r: any) => r.id === id).cancelled).toBe('submitted')
  })
  const madrid = { country: 'ES', activity: '71402', place: 'Obra Norte S.L.', zip: '28013', city: 'Madrid', turnover: true, staff: true, contract: '1', legalForm: '1', insuredBefore: true, duties: true, replaces: false, earlier: false, total: false, group: true, consent: true, voluntary: false, agent: false }
  test('exception agreement: with a reason, and a new application in the same case', async () => {
    const p = make()
    const id = await p.ask('exception', '2027-01-01', '2029-12-31', madrid)
    const { record: first } = await p.written()
    await p.handIn()
    await expect(w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })).rejects.toThrow('Grund')
    await expect(w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: '3' })).rejects.toThrow('Grund')
    await w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: '1' })
    const { record: back } = await p.written()
    expect(back.Steuerungsdaten.Stornierung).toEqual({ Stornokennzeichen: 'J', Stornogrund: '1', Datensatz_Id_Ursprungsmeldung: first.Steuerungsdaten.Datensatz_Id })
    await p.handIn()
    await w.call('payroll.saveRequest', { clientId: p.clientId, employeeId: p.employeeId, kind: 'exception', start: '2027-01-01', end: '2028-06-30', data: madrid, follows: id })
    const { record: next } = await p.written()
    expect([next.Steuerungsdaten.Vorgangs_Id, next.Steuerungsdaten.Stornierung]).toEqual([first.Steuerungsdaten.Vorgangs_Id, undefined])
    expect(next.Steuerungsdaten.Datensatz_Id).not.toBe(first.Steuerungsdaten.Datensatz_Id)
  })
  test('several states know other reasons', () => {
    expect([Object.keys(cancelCauses.exception!), Object.keys(cancelCauses.a1Several!), Object.keys(cancelCauses.a1Global!), cancelCauses.a1]).toEqual([['1', '2', '4', '5', '6', '8', '9'], ['1', '3', '5', '6', '7', '8', '9'], ['1', '3', '5', '6', '7', '8', '9'], undefined])
  })
  test('only what went out from here, and nothing that is on its way disappears', async () => {
    const p = make()
    const id = await p.ask('a1', '2027-01-11', '2027-02-28', posting)
    await expect(w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })).rejects.toThrow('noch nicht abgegeben')
    await w.call('payroll.submitRequests', { clientId: p.clientId, ids: [id], date: '2027-01-05', ticket: null })
    await expect(w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })).rejects.toThrow('SV-Meldeportal')
  })
  test('one typed into the SV-Meldeportal is withdrawn there and noted here, without a reason', async () => {
    const p = make()
    const id = await p.ask('exception', '2027-02-01', '2029-01-31', madrid)
    await w.call('payroll.submitRequests', { clientId: p.clientId, ids: [id], date: '2027-01-20', ticket: '' })
    await w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null, elsewhere: true })
    expect((await p.requests()).find((r: { id: number }) => r.id === id)).toMatchObject({ cancelled: 'submitted' })
    expect(await p.ours()).toEqual([])
  })
})

/** What comes back: Anlagen 7, 8 and 10 of the Gemeinsame Grundsätze. The words of a refusal have to be shown as they are (Verfahrensbeschreibung to § 106, 4.1.2). */
describe('answers', () => {
  const pdf = btoa('%PDF-1.4 letter')
  const answer = (id: string, inner: string, tag = 'A1_Ablehnung') =>
    `<?xml version="1.0" encoding="UTF-8"?><SVTOAG><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>A1S</Verfahrensmerkmal><Absendernummer>93121302</Absendernummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren><${tag}><Steuerungsdaten><Datum_Erstellung>2027-01-14T08:00:00</Datum_Erstellung><Datensatz_ID>d-${tag}</Datensatz_ID></Steuerungsdaten><Angaben_Antragsteller><Datensatz_Id_Ursprungsmeldung>${id}</Datensatz_Id_Ursprungsmeldung><Bbnr_Vu>12345671</Bbnr_Vu></Angaben_Antragsteller>${inner}</${tag}></Verfahren></Sendungs_Body></SVTOAG>`
  const sent = async () => {
    const p = make()
    const request = await p.ask('a1Several', '2027-02-01', '2028-01-31', { places: [{ country: 'AT', noFixed: true }, { country: 'FR', noFixed: true }], abroadFrom: '2027-02-01', usual: true, share: true, informed: true, legalForm: '1', sector: '3', agent: false })
    const { record } = await p.written()
    await p.handIn()
    const read = (text: string) => importAnswers(w.db, p.client, readAnswers(new TextEncoder().encode(text)), 1)
    const views = async () => (await w.call('payroll.answers', { clientId: p.clientId }))
    return { ...p, request, id: record.Steuerungsdaten.Datensatz_Id as string, read, views }
  }
  test('a refusal with its letters: the prescribed words, the letters for the documents, a new application in the same case', async () => {
    const p = await sent()
    p.read(answer(p.id, `<Ablehnungsgrund>65</Ablehnungsgrund><Bescheinigung_Pdf>${pdf}</Bescheinigung_Pdf><Bescheinigung_Pdf>${pdf}</Bescheinigung_Pdf>`))
    const [row] = await p.views()
    expect([row.title, row.facts.find((f: string[]) => f[0] === 'Grund')[1]]).toEqual(['A1-Antrag abgelehnt', '65 Sonstiger Ablehnungsgrund (s. Anlage)'])
    expect(row.facts.find((f: string[]) => f[0] === 'Hinweis')[1]).toStartWith('Die Festlegung des anwendbaren Rechts auf der Grundlage von Artikel 13')
    expect(row.options.map((o: { label: string }) => o.label)).toEqual(['Beim Mitarbeiter ablegen', 'Ablegen und neuen Antrag vorbereiten'])
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: row.id, option: 'again' })
    expect(w.db.all<{ name: string }>('SELECT d.name FROM employeeDocuments e JOIN documents d ON d.id = e.documentId WHERE e.employeeId = ? ORDER BY d.id', [p.employeeId]).map((d) => d.name)).toEqual(['A1-Antrag, Ablehnung ab 2027-02-01 1.pdf', 'A1-Antrag, Ablehnung ab 2027-02-01 2.pdf'])
    const [next] = await p.requests()
    expect([next.kind, next.state, next.follows]).toEqual(['a1Several', 'open', p.request])
    expect((await p.written()).record.Steuerungsdaten.Vorgangs_Id).toBe(p.id)
  })
  test('which office of the pension insurance deals with it', async () => {
    const p = await sent()
    const list = (tag: string) => `<?xml version="1.0" encoding="UTF-8"?><w:${tag} xmlns:w="urn:x" Versionsnummer="1.0.0"><w:Metadaten><w:Datentyp>Info_A1</w:Datentyp><w:Datentyp_Version>1.0.0</w:Datentyp_Version><w:Ds_Id>rv-${tag}</w:Ds_Id><w:Datum_Weiterleitung>2027-01-15T09:00:00Z</w:Datum_Weiterleitung><w:Bezugs_Id>${p.id}</w:Bezugs_Id><w:Vsnr>15070685C108</w:Vsnr><w:Bbnrvu>12345671</w:Bbnrvu></w:Metadaten><w:Gruppe name="Weiterleitung"><w:Datensatz><w:Wert name="RV_Traeger">DRV Baden-Württemberg</w:Wert><w:Wert name="Fax"></w:Wert><w:Wert name="Telefon">0721 8250</w:Wert><w:Wert name="Freies_Feld">Bitte warten</w:Wert></w:Datensatz></w:Gruppe></w:${tag}>`
    p.read(list('Werteliste_AG'))
    p.read(list('Werteliste_Ag'))
    const rows = await p.views()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ employeeId: p.employeeId, day: '2027-01-15', title: 'A1-Antrag wird bearbeitet', facts: [['Antrag', expect.stringContaining('A1, mehrere Staaten')], ['RV Traeger', 'DRV Baden-Württemberg'], ['Telefon', '0721 8250'], ['Freies Feld', 'Bitte warten']] })
  })
  test('a certificate that is withdrawn', async () => {
    const p = await sent()
    p.read(answer(p.id, '<Hinweistext>Zurück</Hinweistext>', 'A1_Bewilligung').replace('</Steuerungsdaten>', '<Stornierung><Stornokennzeichen>J</Stornokennzeichen></Stornierung></Steuerungsdaten>'))
    expect((await p.views())[0].title).toBe('A1-Entscheidung zurückgenommen')
  })
})

describe('confirmation (Gemeinsame Grundsätze A1 1.4, Anlage 9)', () => {
  const sheet = (clientId: number, id: number) => w.fetch(`payroll/${clientId}/request-confirmation?id=${id}`)
  /** What the communication server says when it takes a file (§ 96 Abs. 1 Satz 3 SGB IV). */
  const taken = (clientId: number) => w.db.run("UPDATE svSendings SET trackingId = 'T-1', text = 'Angenommen', createdAt = '2027-01-05T09:30:00' WHERE clientId = ?", [clientId])
  test('only once the server has taken the application', async () => {
    const p = make()
    const id = await p.ask('a1', '2027-01-11', '2027-02-28', posting)
    expect([(await p.requests())[0].receipt, (await sheet(p.clientId, id)).status]).toEqual([null, 400])
    await p.handIn()
    // Handed in somewhere else: that way gives its own confirmation.
    expect((await p.requests())[0].receipt).toBeNull()
    taken(p.clientId)
    expect((await p.requests())[0].receipt).toBe('2027-01-05T09:30:00')
    const pdf = await sheet(p.clientId, id)
    expect([pdf.status, pdf.headers.get('content-type'), (await pdf.text()).slice(0, 5)]).toEqual([200, 'application/pdf', '%PDF-'])
    await w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })
    expect((await p.requests()).map((r: any) => r.receipt)).toEqual([null, null])
  })
  test('says who, where, when and which office', async () => {
    const p = make({ lastName: 'von der Heide' })
    const id = await p.ask('a1Several', '2027-01-01', '2028-12-31', { abroadFrom: '2027-01-01', places: [{ country: 'DE', noFixed: true }, { country: 'AT', noFixed: true }, { country: 'CZ', noFixed: true }, { country: 'AT', place: 'Werk Wels', zip: '4600', city: 'Wels' }], usual: true, share: true, legalForm: '1', sector: '14', informed: true })
    await p.handIn()
    taken(p.clientId)
    expect(confirmationOf(w.db, getClient(w.db, p.clientId), id)).toEqual({
      sva: false, name: 'von der Heide, Karla', birthDate: '07.06.1985', firm: 'Muster GmbH', street: 'Lange Str. 5', city: '70173 Stuttgart', states: 'Deutschland / Germany, Österreich / Austria, Tschechien / Czechia', period: '01.01.2027 bis / to 31.12.2028', on: '05.01.2027', office: 'GKV-Spitzenverband, DVKA in Bonn',
    })
  })
})
