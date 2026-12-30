/**
 * Applications for work in a state with an agreement on social security (§ 106c SGB IV): USA, China, Türkei and the others.
 * Expected values: Gemeinsame Grundsätze SVA of 15 January 2026, 2.1 to 2.6; Verfahrensbeschreibung to § 106c, 5.2 and 5.4 of 24 July 2026; Staatenschlüssel of the Statistisches Bundesamt.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { cancelCauses } from '../../src/core/payroll/cancelCauses.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { type Answers, askedOf, type Question, requestKind } from '../../src/core/payroll/requestKinds.ts'
import { treaties } from '../../src/core/payroll/svaKinds.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { getClient } from '../../src/server/access.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { confirmationOf } from '../../src/server/modules/payroll/requestConfirmation.ts'
import { type World, world } from '../helpers.ts'
import { abroadCase } from './abroad.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}) => abroadCase(w, record)

const usual: Answers = {
  included: true, claim: '1', insuredBefore: true, noReturn: false, limit: '1', before: false, before12: '1', group: true, value: true, charged: false, local: false, recent: false,
  place: 'Partner Ltd.', street: 'Main Road 7', zip: '10001', city: 'Harbour', leased: false, legalForm: '1', agent: false, service: '4', transport: '4', carrier: false, noFixed: false, onShip: false, consent: true,
}
const said: Record<string, Answers[string]> = { activity: '71402', imo: 'IMO 9074729', telework: '20', email: 'lohn@example.de', ownerZip: '200000', homeZip: '20000', actualFrom: '2026-01-01', actualTo: '2026-12-31', from: '2025-05-01', to: '2025-06-30' }
/** Answers what the form asks for: what is given, else what is usual; `all` what is optional, too. */
function filled(questions: Question[], given: Answers, all = false): Answers {
  const a: Answers = { ...given }
  for (let q; (q = askedOf(questions, a).find((q) => !(q.key in a) && (all || !q.optional))); ) {
    a[q.key] = q.key === 'foreignNumber' ? (a.country === 'US' ? '123-45-6789' : '1234567890') : q.type === 'list' ? [filled(q.questions!, {}, all)] : q.key in said ? said[q.key]! : q.key in usual && (q.type !== 'choice' || String(usual[q.key]) in q.options!) ? usual[q.key]! : q.type === 'yes' ? true : q.type === 'choice' ? Object.keys(q.options!)[0]! : 'Angabe'
  }
  return a
}
const answers = (kind: 'sva' | 'svaException', given: Answers, all = false) => filled(requestKind(kind).questions, given, all)
/** Third-country nationals only: for citizens of the EU the regulation holds in Switzerland, too. */
const nationalFor = (country: string): Partial<RecordInput> => ({ birthPlace: 'Halle', ...(country === 'CH' ? { nationality: 'US' } : {}) })

describe('posting', () => {
  const work = { Geringfuegige_Beschaeftigung: 'N', Organisatorische_Eingliederung: 'J', Entgeltanspruch: '1', Vorherige_Geltung_Rechtsvorschriften: 'J', Rueckkehr_Deutschland: 'N' }
  test('USA: a project at a subsidiary, a stay there before', async () => {
    const p = make()
    await p.ask('sva', '2027-02-01', '2029-01-31', answers('sva', { country: 'US', carrier: false, service: '4', limit: '2', before: true, earlier: [{ from: '2025-03-01', to: '2025-09-30', place: 'Muster Inc.', city: 'Boston' }], place: 'Muster Inc.', street: 'Main Street 12', zip: '02110', city: 'Boston', foreignNumber: '123-45-6789' }))
    const { name, record: a, receiver } = await p.written()
    expect([name, receiver, a['@_Versionsnummer']]).toEqual(['Sva_Antrag_Entsendung', '64672791', '1.0.0'])
    expect(a.Steuerungsdaten).toMatchObject({ Absendernummer: '12345671', Empfaengernummer: '64672791' })
    expect(a.Steuerungsdaten.Vorgangs_Id).toBe(a.Steuerungsdaten.Datensatz_Id)
    expect(a.Angaben_Zur_Person).toEqual({
      Name: { Grundangaben_Name: { Geschlecht: 'W', Vorname: 'Karla', Familienname: 'Heide' }, Namensergaenzungen: { Geburtsdatum: '1985-06-07', Versicherungsnummer: '15070685C108', Staatsangehoerigkeit: '000' } },
      Anschrift_Wohnstaat: { Strasse: 'Hauptstr.', Hausnummer: '12a', Postleitzahl: '70173', Ort: 'Stuttgart', Land: '000' }, Angaben_Sv: { Bbnr_Kk: '67450665' },
    })
    expect(a.Angaben_Arbeitgeber).toEqual({
      Grunddaten: { Name: 'Muster GmbH', Anschrift_Arbeitgeber: { Strasse: 'Lange Str.', Hausnummer: '5', Postleitzahl: '70173', Ort: 'Stuttgart', Land: '000' }, Telefonnummer: '0711 123', Rechtsform: '1', Bbnr_Vu: '12345671' },
      Arbeitnehmerueberlassung: 'N', Schriftwechsel_Kontakt: { Schriftwechsel: '1', Elektronischer_Kontakt: { Telefonnummer: '0711 123' } },
    })
    expect(a.Entsendung_In_Abkommensstaat).toEqual({
      Land_Entsendung: '368', Beginn: '2027-02-01', Ende: '2029-01-31', Angaben_Beschaeftigung_Deutschland: work,
      Sva_Usa: { Vereinfachte_Antragstellung: 'N', Erweiterte_Antragstellung: { Beschaeftigungsverhaeltnis: '4', Weitere_Angaben: {
        Art_Der_Befristung_Voruebergehende_Taetigkeit: '2', Verbundenes_Unternehmen: 'J', Angaben_Verbundenes_Unternehmen: { Wirtschaftlicher_Wert: 'J', Weiterbelastung_Lohnkosten: 'N' }, Arbeitsvertrag_Ausland: 'N',
        Vorherige_Beschaeftigung_Ausland: 'J', Angaben_Vorherige_Beschaeftigung: { Beginn: '2025-03-01', Ende: '2025-09-30', Name: 'Muster Inc.', Ort: 'Boston' }, Einstellungszweck: { Mindestbeschaeftigungszeitraum: 'J' },
      } }, Sozialversicherungsnummer_Usa: '123-45-6789' },
    })
    expect(a.Beschaeftigungsstelle_Ausland).toEqual({ Feste_Beschaeftigungsstelle: { Name: 'Muster Inc.', Anschrift_Beschaeftigungsstelle: { Strasse: 'Main Street', Hausnummer: '12', Postleitzahl: '02110', Ort: 'Boston' } } })
    expect(a.Erklaerung_Antragsteller).toEqual({ Angaben: 'J' })
  })
  test('China: hired a few weeks ago, second contract for the visa, no firm place', async () => {
    const p = make({ start: '2026-12-15' })
    await p.ask('sva', '2027-01-11', '2027-12-31', answers('sva', { country: 'CN', seaShip: false, group: false, local: true, localPay: false, visaOnly: true, recent: true, work: '1', goesOn: true, noFixed: true, homeStreet: 'Nanjing Road 1', homeZip: '200000', homeCity: 'Shanghai' }))
    const { record: a } = await p.written()
    expect(a.Entsendung_In_Abkommensstaat).toEqual({
      Land_Entsendung: '479', Beginn: '2027-01-11', Ende: '2027-12-31', Angaben_Beschaeftigung_Deutschland: work,
      Sva_China: {
        Art_Der_Befristung_Voruebergehende_Taetigkeit: '1', Verbundenes_Unternehmen: 'N', Arbeitsvertrag_Ausland: 'J', Entgeltanspruch_Ausland: 'N', Arbeitsvisum: 'J', Vorherige_Beschaeftigung_Ausland: 'N',
        Einstellungszweck: { Mindestbeschaeftigungszeitraum: 'N', Mindestbeschaeftigungszeitraum_Unterschritten: { Beschaeftigt_Seit: '2026-12-15', Taetigkeit_Vor_Entsendung: '1', Weiterbeschaeftigung: 'J' } },
        Entsendung_Seeschiff: 'N', Anschrift_Person_Im_Abkommensstaat: { Strasse: 'Nanjing Road', Hausnummer: '1', Postleitzahl: '200000', Ort: 'Shanghai', Land: '479' },
      },
    })
    expect(a.Beschaeftigungsstelle_Ausland).toEqual({ Keine_Feste_Beschaeftigungsstelle: 'J' })
  })
  test('Türkei: carriers and crews answer little, a German in the public service, too', async () => {
    const turkey = async (given: Answers) => {
      const p = make()
      await p.ask('sva', '2027-02-01', '2027-07-31', answers('sva', { country: 'TR', ...given }))
      const { record } = await p.written()
      return record.Entsendung_In_Abkommensstaat.Sva_Tuerkei
    }
    expect(await turkey({ transport: '1' })).toEqual({ Vereinfachte_Antragstellung_Tuerkei: '1' })
    expect(await turkey({ transport: '3', harbour: false, shipHome: true, shipOwner: false, onShip: true, noFixed: false })).toEqual({ Vereinfachte_Antragstellung_Tuerkei: '3', Einsatz_Hafen: 'N', Aufenthalt_Seeschiff: 'J', Seeschiff_Eigentuemer: 'N' })
    expect(await turkey({ transport: '3', harbour: true })).toEqual({ Vereinfachte_Antragstellung_Tuerkei: '3', Einsatz_Hafen: 'J' })
    expect(await turkey({ transport: '4', service: '2', german: true })).toEqual({ Vereinfachte_Antragstellung_Tuerkei: '4', Erweiterte_Antragstellung: { Beschaeftigungsverhaeltnis: '2', Persoenlicher_Geltungsbereich: 'J' } })
    expect((await turkey({ transport: '4', service: '2', german: false })).Erweiterte_Antragstellung).toMatchObject({ Persoenlicher_Geltungsbereich: 'N', Weitere_Angaben: { Verbundenes_Unternehmen: 'J' } })
  })
  test('a ship: name and IMO number', async () => {
    const p = make()
    await p.ask('sva', '2027-02-01', '2027-07-31', answers('sva', { country: 'CN', seaShip: true, shipHome: true, onShip: true, noFixed: false, shipName: 'MS Heide', imo: 'imo 9074729', owner: 'Reederei Ost', ownerStreet: 'Quay 1', ownerZip: '200080', ownerCity: 'Shanghai' }))
    const { record: a } = await p.written()
    expect(a.Beschaeftigungsstelle_Ausland).toEqual({ Schiff: { Name_Schiff: 'MS Heide', Imo_Nummer: 'IMO9074729' } })
    expect(a.Entsendung_In_Abkommensstaat.Sva_China).toMatchObject({ Entsendung_Seeschiff: 'J', Aufenthalt_Seeschiff: 'J', Angaben_Reederei: { Name_Reederei: 'Reederei Ost', Anschrift_Reederei: { Postleitzahl: '200080', Land: '479' } } })
  })

  /** Every state asks something of its own: whatever is answered, the file fits the schema. */
  const variants: [string, Partial<RecordInput>, Answers][] = [
    ['plain', {}, {}],
    ['new in the firm, stays before, second contract', { start: '2026-12-15' }, { recent: true, before: true, before12: '2', local: true, replaces: true }],
    ['posted by somebody else before, a group, an agent, leased', {}, { before12: '3', group: true, agent: true, leased: true }],
    ['carrier or ship', {}, { carrier: true, transport: '2', seaShip: true, shipHome: true, onShip: true, noFixed: false }],
    ['German in service', {}, { service: '3', mission: true, german: true }],
    ['somebody else in service', {}, { service: '2', mission: true, german: false }],
  ]
  test.each([...Object.keys(treaties).map((c) => [c, {}] as [string, Answers]), ['CA', { quebec: true }] as [string, Answers]])('%s: fits the schema in every case %j', async (country, more) => {
    for (const [, record, given] of variants) {
      const p = make({ ...nationalFor(country), ...record })
      await p.ask('sva', '2027-01-11', '2027-06-30', answers('sva', { country, ...(country === 'CA' ? { quebec: false } : {}), ...more, ...given }, true))
      expect((await p.written()).name).toBe('Sva_Antrag_Entsendung')
    }
  }, 60000)
})

describe('who gets it', () => {
  const to = async (record: Partial<RecordInput>, country = 'US') => {
    const p = make({ ...nationalFor(country), ...record })
    await p.ask('sva', '2027-02-01', '2027-12-31', answers('sva', { country }))
    const { groups, waiting } = await p.files()
    return groups.find((g: { procedure: string }) => g.procedure === 'sva')?.receiver ?? waiting.find((x: { what: string }) => /SVA/.test(x.what)).gaps
  }
  const fund = { contributionGroup: '1010', pensionFund: 700_00, pensionFundNumber: '12345678' }
  const mini = { personGroup: '109', contributionGroup: '6500', salary: 500_00 }
  test('the insurer that gets the pension contributions, else the DVKA', async () => {
    expect(await to({})).toBe('64672791')
    expect(await to({ contributionGroup: '0110', voluntary: { selfPays: true } as never })).toBe('64672791')
    // Pension contributions go to the insurer for people with private health insurance, too.
    expect(await to({ contributionGroup: '0110', privateHealth: 700_00 })).toBe('64672791')
    expect(await to(fund)).toBe('93121302')
    // Never the Minijob-Zentrale.
    expect(await to(mini)).toBe('93121302')
  })
  test('some states: without pension contributions only on paper', async () => {
    const paper = ['Ohne Rentenbeiträge an eine Krankenkasse geht dieser Antrag nur auf Papier an die Deutsche Rentenversicherung Bund']
    for (const country of ['CN', 'JP', 'IN']) expect(await to(fund, country)).toEqual(paper)
    expect(await to({}, 'CN')).toBe('64672791')
  })
  test('the farmers’ insurer takes paper only', async () => {
    expect(await to({ insurer: '13199426' })).toEqual(['Die landwirtschaftliche Krankenkasse nimmt den Antrag nur auf Papier an'])
  })
  test('the exception agreement always to the DVKA', async () => {
    const p = make()
    await p.ask('svaException', '2027-02-01', '2030-01-31', answers('svaException', { country: 'US' }))
    expect((await p.written()).receiver).toBe('93121302')
  })
})

describe('exception agreement', () => {
  test('USA', async () => {
    const p = make()
    await p.ask('svaException', '2027-02-01', '2033-01-31', answers('svaException', {
      country: 'US', activity: '71402', contract: '3', reports: true, pension: true, counts: true, group: true, value: false, charging: '1', duties: true, insured2: true, total: true, over5: 'Leitung des Aufbaus', reason: 'Familie bleibt hier',
      turnover: true, staff: false, office: false, stays: [{ from: '2024-01-01', to: '2024-12-31', place: 'Muster Inc.', city: 'Boston', germanLaw: true }], voluntaryPension: true, place: 'Muster Inc.', zip: '02110', city: 'Boston', street: null, telework: '20', foreignNumber: null,
    }))
    const { name, record: a } = await p.written()
    expect([name, a['@_Versionsnummer']]).toEqual(['Sva_Antrag_Av', '2.0.0'])
    expect(a.Angaben_Auslandseinsatz).toEqual({ Land_Einsatz: '368', Sva_Weitere_Staaten: {
      Angaben_Geschaeftstaetigkeit: { Umsatzanteil: 'J', Personal: 'N', Verwaltungspersonal: 'N' },
      Angaben_Beschaeftigung_Deutschland_Av: { Taetigkeit: '71402', Mindestbeschaeftigungszeitraum: 'J', Erfuellung_Melde_Und_Beitragspflichten: 'J', Geltung_Deutscher_Rechtsvorschriften_Mindestzeitraum: 'J', Arbeitsvertrag: '3', Unternehmensverbund: 'J', Wirtschaftlicher_Wert: 'N', Weiterbelastung_Lohnkosten_Av: '1', Organisatorische_Eingliederung: 'J', Berichtspflicht: 'J', Altersvorsorge: 'J', Einsatzzeiten: 'J' },
      Angaben_Beschaeftigung_Ausland: { Grundangaben_Zur_Auslandsbeschaeftigung: { Beginn: '2027-02-01', Ende: '2033-01-31', Taetigkeit: '71402' }, Gesamtdauer: 'J', Begruendung_Ueber_5_Jahre: 'Leitung des Aufbaus', Begruendung_Besondere_Umstaende: 'Familie bleibt hier', Arbeitnehmer_Erklaerung: 'J' },
      Sva_Usa: { Angaben_Vorherige_Auslandsbeschaeftigung: { Beginn: '2024-01-01', Ende: '2024-12-31', Name: 'Muster Inc.', Ort: 'Boston', Geltung_Deutscher_Rechtsvorschriften: 'J', Land: '368' }, Antragspflichtversicherung_Rv: 'J' },
    } })
    expect(a.Beschaeftigungsstelle_Ausland.Feste_Beschaeftigungsstelle).toMatchObject({ Name: 'Muster Inc.', Telearbeit_Anteil: '20' })
  })
  test('nothing without the word of the employee', async () => {
    const p = make()
    await p.ask('svaException', '2027-02-01', '2029-01-31', answers('svaException', { country: 'US', consent: false }))
    expect((await p.files()).waiting.find((x: { what: string }) => /SVA/.test(x.what)).gaps).toEqual(['Bestätigung des Mitarbeiters'])
  })
  const cases = [...Object.keys(treaties).map((c) => [c, {}] as [string, Answers]), ['CA', { quebec: true }] as [string, Answers]]
  test.each(cases)('%s: fits the schema, as an extension, too %j', async (country, more) => {
    for (const [record, given] of [[{}, {}], [{ start: '2026-12-15' }, { recent: true, contract: '5', contractEnd: '2027-01-31', total: true, replaces: true, noFixed: true }], [{}, { extension: true, before: true }], [{ start: '2026-12-15' }, { extension: true, recent: true, total: true, onShip: true, noFixed: false }]] as [Partial<RecordInput>, Answers][]) {
      if (given.extension && !treaties[country]!.extends) continue
      const p = make({ ...nationalFor(country), ...record })
      await p.ask('svaException', '2027-02-01', '2029-01-31', answers('svaException', { country, ...(country === 'CA' ? { quebec: false } : {}), ...more, ...given }, true))
      expect((await p.written()).name).toBe('Sva_Antrag_Av')
    }
  }, 60000)
})

describe('what is said before it goes out', () => {
  const row = async (given: Answers, { record = {}, start = '2027-02-01', end = '2027-07-31' }: { record?: Partial<RecordInput>; start?: string; end?: string } = {}) => {
    const p = make({ ...nationalFor(String(given.country)), ...record })
    await p.ask('sva', start, end, answers('sva', given))
    return (await p.requests())[0]
  }
  test('Switzerland: with a passport of the EU it is an A1', async () => {
    expect((await row({ country: 'CH' }, { record: { nationality: 'DE' } })).gaps).toEqual(['Ein anderer Antrag: Für diese Staatsangehörigkeit gilt in der Schweiz das EU-Recht, also „A1“'])
    expect((await row({ country: 'CH' })).gaps).toEqual([])
  })
  test('what the records say about the time in the firm', async () => {
    expect((await row({ country: 'US', recent: true })).gaps).toEqual(['Kein Haken bei „noch keine zwei Monate im Betrieb“, die Beschäftigung begann am 01.01.2024'])
    expect((await row({ country: 'US' }, { record: { start: '2027-01-01' } })).gaps).toEqual(['Der Haken bei „noch keine zwei Monate im Betrieb“, die Beschäftigung begann am 01.01.2027'])
  })
  test('numbers of ships and of the American insurance', async () => {
    expect((await row({ country: 'US', carrier: true, onShip: true, noFixed: false, imo: '12345', foreignNumber: '123456789' })).gaps).toEqual(['IMO-Nummer mit sieben Ziffern', 'US-Sozialversicherungsnummer in der Form 123-45-6789'])
  })
  // Article 7 of the agreement with the USA: 60 months; article 7 with Türkei knows no limit but the posting itself.
  test('reasons for a refusal', async () => {
    const count = async (...a: Parameters<typeof row>) => (await row(...a)).warnings.length
    expect(await count({ country: 'US' }, { end: '2032-01-31' })).toBe(0)
    expect((await row({ country: 'US' }, { end: '2032-02-01' })).warnings[0]).toStartWith('Die Stelle lehnt das wahrscheinlich ab: ')
    expect(await count({ country: 'US', limit: '3' })).toBe(1)
    expect(await count({ country: 'US', noReturn: true })).toBe(1)
    expect(await count({ country: 'US', claim: '3' })).toBe(1)
    expect(await count({ country: 'US', included: false })).toBe(1)
    expect(await count({ country: 'US', leased: true, leasing: true, permit: false })).toBe(1)
    expect(await count({ country: 'US', insuredBefore: false })).toBe(1)
    // Up to two months at a partner company do no harm, except in India.
    expect(await count({ country: 'US', charged: true })).toBe(1)
    expect(await count({ country: 'US', charged: true }, { end: '2027-03-31' })).toBe(0)
    expect(await count({ country: 'IN', charged: true }, { end: '2027-03-31' })).toBe(1)
    expect(await count({ country: 'CH', carrier: true })).toBe(1)
  })
})

describe('afterwards', () => {
  test('cancellation: a posting without a reason, the agreement with one', async () => {
    const p = make()
    const id = await p.ask('sva', '2027-02-01', '2027-12-31', answers('sva', { country: 'US' }))
    const { record: first } = await p.written()
    await p.handIn()
    await w.call('payroll.cancelRequest', { clientId: p.clientId, id, cause: null })
    const { record: back, receiver } = await p.written()
    expect(receiver).toBe('64672791')
    expect(back.Steuerungsdaten.Stornierung).toEqual({ Stornokennzeichen: 'J', Datensatz_Id_Ursprungsmeldung: first.Steuerungsdaten.Datensatz_Id })
    expect(back.Entsendung_In_Abkommensstaat).toEqual(first.Entsendung_In_Abkommensstaat)
    expect([Object.keys(cancelCauses.svaException!), cancelCauses.sva]).toEqual([['1', '2', '5', '6', '8', '9'], undefined])
    const q = make()
    const other = await q.ask('svaException', '2027-02-01', '2029-01-31', answers('svaException', { country: 'US' }))
    await q.handIn()
    await expect(w.call('payroll.cancelRequest', { clientId: q.clientId, id: other, cause: '4' })).rejects.toThrow('Grund')
    await w.call('payroll.cancelRequest', { clientId: q.clientId, id: other, cause: '2' })
    expect((await q.written()).record.Steuerungsdaten.Stornierung.Stornogrund).toBe('2')
  })
  test('the declaration of the employer goes with the file', async () => {
    const p = make()
    await p.ask('sva', '2027-02-01', '2027-12-31', answers('sva', { country: 'US' }))
    const [group] = await p.ours()
    expect([group.title, group.declarations.length]).toEqual(['SVA, Entsendung', 3])
    expect(group.declarations[2]).toContain('Melde- und Beitragspflichten')
  })
  test('a certificate, a refusal in the prescribed words', async () => {
    const p = make()
    const id = await p.ask('sva', '2027-02-01', '2027-12-31', answers('sva', { country: 'US' }))
    const { record } = await p.written()
    await p.handIn()
    const pdf = btoa('%PDF-1.4 letter')
    const answer = (tag: string, inner: string) => `<?xml version="1.0" encoding="UTF-8"?><SVTOAG><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>SVS</Verfahrensmerkmal><Absendernummer>67450665</Absendernummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren><${tag}><Steuerungsdaten><Datum_Erstellung>2027-01-14T08:00:00</Datum_Erstellung><Datensatz_ID>d-${tag}</Datensatz_ID></Steuerungsdaten><Angaben_Antragsteller><Datensatz_Id_Ursprungsmeldung>${record.Steuerungsdaten.Datensatz_Id}</Datensatz_Id_Ursprungsmeldung></Angaben_Antragsteller>${inner}</${tag}></Verfahren></Sendungs_Body></SVTOAG>`
    importAnswers(w.db, p.client, readAnswers(new TextEncoder().encode(answer('Ablehnung_Sva', `<Ablehnungsgrund>200</Ablehnungsgrund><Bescheinigung_Pdf>${pdf}</Bescheinigung_Pdf>`))), 1)
    const [row] = await w.call('payroll.answers', { clientId: p.clientId })
    expect(row.employeeId).toBe(p.employeeId)
    expect(row.title).toBe('SVA-Antrag abgelehnt')
    expect(row.facts.find((f: string[]) => f[0] === 'Grund')[1]).toStartWith('200 ')
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: row.id, option: 'again' })
    const [next] = await p.requests()
    expect([next.kind, next.follows]).toEqual(['sva', id])
  })
  test('confirmation (Gemeinsame Grundsätze SVA, Anlage 7)', async () => {
    const p = make()
    const id = await p.ask('sva', '2027-02-01', '2027-12-31', answers('sva', { country: 'US' }))
    await p.handIn()
    w.db.run("UPDATE svSendings SET trackingId = 'T-1', text = 'Angenommen', createdAt = '2027-01-05T09:30:00' WHERE clientId = ?", [p.clientId])
    expect(confirmationOf(w.db, getClient(w.db, p.clientId), id)).toMatchObject({ sva: true, name: 'Heide, Karla', states: 'Vereinigte Staaten / United States', period: '01.02.2027 bis / to 31.12.2027', on: '05.01.2027' })
    const pdf = await w.fetch(`payroll/${p.clientId}/request-confirmation?id=${id}`)
    expect([pdf.status, (await pdf.text()).slice(0, 5)]).toEqual([200, '%PDF-'])
  })
})
