/** Answers of the insurers and offices. Positions and marks: DSKK (Gemeinsame Grundsätze § 28b SGB IV, Anlage 6), DSRA 1.8 (AAG, Anlage 4), DSLW 13 (EEL, Anlage 1), DSVV and DSVZ;
    XML by the schemas of eAU 3.0.0, A1 3.0.0 and DXBE 1.0.0. The files are made here, with made-up people. */
import { describe, expect, test } from 'bun:test'
import { type FieldValues, latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { type AnswerFile, readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import { answerFile, frame, name } from './answerFiles.ts'

const read = (...lines: string[]): AnswerFile => readAnswers(latin1Bytes(answerFile('KKSAG', lines)))
const only = (f: AnswerFile) => { expect(f.answers).toHaveLength(1); return f.answers[0]! }
const block = (code: string, text: string) => `DBFE${code} ${text.padEnd(64)}`

describe('records with fixed positions', () => {
  test('a record that came back wrong names its errors, whatever its length', () => {
    const whole = svLine({ name: 'DSVV', values: { ...frame('DEUEV'), kennzrm: 0, bbnrvu: '12345671', 'az-vu': '7', 'ds-id': 'abc7', vsnr: null, DBNA: [name('Heide', 'Karla')], DBGB: [{ gbdt: '1985-06-07', ge: 'W', gbot: 'Ulm', gbld: 0 }], DBAN: [{ plz: '89073', ort: 'Ulm', str: 'Weg', nr: '1' }] } })
    const file = read(whole.slice(0, -40) + block('DBGB050', 'Geburtsort fehlt') + block('DBAN020', 'Postleitzahl falsch').trimEnd())
    const a = only(file)
    expect(a).toMatchObject({ reference: 'abc7', company: '12345671', person: { number: '7', svNumber: null }, data: { kind: 'error', record: 'DSVV', errors: [{ code: 'DBGB050', text: 'Geburtsort fehlt' }, { code: 'DBAN020', text: 'Postleitzahl falsch' }] } })
    // What is wrong in a refused record is no news.
    expect(file.breaches).toEqual([])
  })
  test('a whole file that was refused', () => {
    const head = answerFile('KKSAG', []).split('\n')[0]!
    const file = readAnswers(latin1Bytes(`${head}${block('VOSZv50', 'Dateifolgenummer falsch')}\n`))
    expect(only(file)).toMatchObject({ reference: null, company: null, data: { kind: 'error', record: 'VOSZ', file: 1, errors: [{ code: 'VOSZv50' }] } })
  })
  test('insurance number: none, one, several; a query of our own is no answer', () => {
    const row = (kennzrm: number, vsnr: string | null) => svLine({ name: 'DSVV', values: { ...frame('DEUEV'), kennzrm, vsnr, bbnrvu: '12345671', 'az-vu': '7', 'ds-id': `abc${kennzrm}`, DBNA: [name('Heide', 'Karla')], DBGB: [{ gbdt: '1985-06-07', ge: 'W', gbot: 'Ulm', gbld: 0 }], DBAN: [{ plz: '89073', ort: 'Ulm' }] } })
    const file = read(row(0, null), row(1, null), row(2, '15070685C108'), row(3, null))
    expect(file.answers.map((a) => [a.data.kind === 'number' && a.data.result, a.person.svNumber])).toEqual([['none', null], ['unique', '15070685C108'], ['several', null]])
    expect([file.other, file.answers[1]!.person.birthDate]).toEqual([1, '1985-06-07'])
  })
  test('health insurer: request for the monthly notice, and the total from several jobs', () => {
    const row = (gd: number, blocks: FieldValues) => svLine({ name: 'DSKK', values: { ...frame('DEUEV'), vsnr: '15070685C108', bbnrag: '12345671', 'az-ag': '7', gd, 'ds-id': `kk${gd}`, dsid_ur: 'our1', DBNA: [name('Heide', 'Karla')], ...blocks } })
    const file = read(
      row(1, { DBMM: [{ kennzst: 'N', zrbg: '2026-01-01', zren: '2026-12-31' }] }),
      row(3, { DBBG: [{ kennzst: 'N', gaegkv: 5512_50, gaegrv: 6200_00, gaegalv: 6200_00, egakv: 0, egarv: 800_00, egalv: 800_00, zrbg: '2026-11-01', zren: '2026-11-30', svtg: 30, kennzkvl: 'J', kennzrvl: 'N', kennzalvl: 'N' }] }),
      row(4, { DBMB: [{ kennzst: 'N', mgst: 'N', zrbm: '2026-03-01' }] }),
    )
    expect(file.answers.map((a) => a.data)).toMatchObject([
      { kind: 'insurer', reason: '01', from: '2026-01-01', to: '2026-12-31', pay: null, member: null },
      { reason: '03', from: '2026-11-01', to: '2026-11-30', pay: { kv: 5512_50, rv: 6200_00, alv: 6200_00, onceKv: 0, onceRv: 800_00, onceAlv: 800_00 } },
      { reason: '04', member: false, from: '2026-03-01' },
    ])
    expect(file.answers[0]).toMatchObject({ key: 'insurer:kk1', reference: 'our1', company: '12345671', person: { number: '7', lastName: 'Heide' } })
  })
  test('refund: by the positions of the description', () => {
    const head = svLine({ name: 'DSRA', values: { ...frame('AAGER'), bbnrag: '12345671', 'az-ag': '7', gd: 1, kennzst: 'N', 'ds-id': 'claim1', DBAP: [{ 'anr-ap': 'W', 'name-ap': 'Muster', 'tel-ap': '1', name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], DBNA: [name('Heide', 'Karla')], DBRA: [] } })
    // 005-012 from, 013-020 to, 021-029 asked, 030-038 granted, 039-040 reason, 041 result, 042-057 right time.
    const part = `DBRA${'20261001'}${'20261010'}${'000060000'}${'000050000'}08${'2'}${'20261002'}${'20261010'}${' '.repeat(83)}`
    const at = 351
    const file = read(`${head.slice(0, 248)}J${head.slice(249, at)}${part}${head.slice(at)}`)
    expect(only(file)).toMatchObject({ reference: 'claim1', data: { kind: 'refund', reason: '01', withdrawn: false, parts: [{ from: '2026-10-01', to: '2026-10-10', asked: 600_00, granted: 500_00, result: 'part', why: '08', rightFrom: '2026-10-02', rightTo: '2026-10-10' }] } })
  })
  test('benefits: earlier illnesses, the end and the amount', () => {
    const row = (abgabegrund: number, blocks: FieldValues) => svLine({ name: 'DSLW', values: { ...frame('LEIST', 'kennung'), geburtsdat: '1985-06-07', vsnr: '15070685C108', 'bbnr-vu': '12345671', 'datensatz-id': `lw${abgabegrund}`, rueckmeldung: 'J', abgabegrund, DBNA: [name('Heide', 'Karla')], DBID: [{ 'aktenzeichen-verursacher': '7', 'referenz-id': 'our9' }], ...blocks } })
    const file = read(
      row(61, { DBVO: [{ grundav: 1, 'au-ab-ag': '2026-11-02', 'kz-ak-au': 1, list: [{ 'beginn-au': '2026-06-01', 'ende-au': '2026-06-12', 'kz-nachweis': 1, 'kz-au': 1 }, { 'beginn-au': '2026-08-03', 'ende-au': '2026-08-07', 'kz-nachweis': 1, 'kz-au': 2 }] }] }),
      row(62, { DBEE: [{ 'eel-abag': '2026-12-14', 'eel-ende': '2027-01-10', 'eel-ende-grund': 3 }] }),
      row(71, { DBHE: [{ 'zahl-beginn': '2026-12-14', 'eel-brutto': 65_33, 'eel-netto': 57_38 }] }),
      row(11, {}),
    )
    expect(file.other).toBe(1)
    expect(file.answers.map((a) => a.data)).toMatchObject([
      { kind: 'benefit', reason: '61', earlier: { current: '1', list: [{ from: '2026-06-01', to: '2026-06-12', counts: '1' }, { from: '2026-08-03', counts: '2' }] } },
      { reason: '62', end: { from: '2026-12-14', to: '2027-01-10', why: '03' } }, { reason: '71', amount: { from: '2026-12-14', gross: 65_33, net: 57_38 } },
    ])
    expect(file.answers[0]).toMatchObject({ reference: 'our9', person: { number: '7', birthDate: '1985-06-07' } })
  })
  test('payer of a pension: what to pay, and an insurer that is not responsible', () => {
    const row = (gd: number, more: FieldValues) => svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', azkk: 'KK-9', gd: 2, 'datensatz-id': `vz${gd}`, vsnr: '15110260M004', DBNA: [name('Rentner', 'Emil')], DBKZ: [{ kennzst: 'N', gd, ...more }] } })
    const file = read(row(1, { kennzabf: 2, abfbg: '2027-01-01', kennzmfb: 2, vbmax: 1500_00, kennzaen: 'J', kennzfb: 3, fb: 97_50 }), row(3, { kennzaen: ' ' }))
    expect(file.answers.map((a) => a.data)).toMatchObject([{ kind: 'pension', reason: '1', pension: 'BR-1', ref: 'KK-9', from: '2027-01-01', duty: '2', multiple: '2', max: 1500_00, allowance: '3', allowanceAmount: 97_50, changes: true }, { reason: '3', duty: null }])
    expect(file.answers[0]!.company).toBe('10700001')
  })
  test('the sign of the insurer for a pension keeps its blanks and goes back the same way (Zahlstellen-Meldeverfahren)', () => {
    const line = (azkk: string) => svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', azkk, gd: 2, 'datensatz-id': 'vz1', vsnr: '15110260M004', DBNA: [name('Rentner', 'Emil')], DBKZ: [{ kennzst: 'N', gd: 1, kennzabf: 2, abfbg: '2027-01-01' }] } })
    const { data } = read(line('  K  9')).answers[0]!
    expect(data).toMatchObject({ kind: 'pension', ref: '  K  9' })
    expect(line((data as { ref: string }).ref)).toBe(line('  K  9'))
    expect(line('  K  9')).toContain('67450665         K  9              ')
  })
})

const xml = (name: 'a1' | 'firm', body: string) => {
  const [mark, space] = name === 'a1' ? ['A1S', 'http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/3.0'] : ['XBE', 'http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/3.0']
  return `<?xml version="1.0" encoding="UTF-8"?><SVTOAG xmlns="${space}"><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>${mark}</Verfahrensmerkmal><Absendernummer>76665732</Absendernummer><Empfaengernummer>12345671</Empfaengernummer><Datum_Erstellung>2027-01-03T23:30:00</Datum_Erstellung><Dateifolgenummer>000004</Dateifolgenummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body>${body}</Sendungs_Body></SVTOAG>`
}
const bytes = (text: string) => new TextEncoder().encode(text)

describe('XML', () => {
  test('Bundesagentur on the data of the firm', () => {
    const f = readAnswers(bytes(xml('firm', `<Verfahren><x:DXBE xmlns:x="a" xmlns:y="b"><x:Abgabegrund>B03</x:Abgabegrund><x:Steuerungsdaten><y:Datum_Erstellung>2027-01-04T08:00:00</y:Datum_Erstellung><y:Datensatz_Id>ba-1</y:Datensatz_Id></x:Steuerungsdaten><x:Daten_Adressierung><y:Betriebsnummer_Beschaeftigungsbetrieb>12345671</y:Betriebsnummer_Beschaeftigungsbetrieb></x:Daten_Adressierung><x:Referenz_Id>our-5</x:Referenz_Id><x:Ba_Fehlermeldung><y:Ba_Fehlernummer>F0200</y:Ba_Fehlernummer><y:Ba_Fehlerhinweis>Straße?</y:Ba_Fehlerhinweis></x:Ba_Fehlermeldung></x:DXBE></Verfahren>`)))
    expect(only(f)).toMatchObject({ key: 'firm:ba-1', reference: 'our-5', company: '12345671', created: '2027-01-04', data: { kind: 'firm', reason: 'B03', errors: [{ code: 'F0200', text: 'Straße?' }] } })
    // It is not as published, and that is said.
    expect(f.breaches.length).toBeGreaterThan(0)
  })
  test('an older edition of the description is no fault, a newer one is said', () => {
    const file = (version: string) => readAnswers(bytes(xml('a1', '<Verarbeitungsergebnis><Response_ID>r1</Response_ID></Verarbeitungsergebnis>').replace('SV_Header_SVTOAG/3.0', `SV_Header_SVTOAG/${version}`))).breaches
    expect(file('2.0')).toEqual([])
    expect(file('4.0')).toEqual(['Die Datei folgt einer neueren Fassung der Beschreibung (4.0) als das Programm. Bitte vergleichen Sie den Inhalt im SV-Meldeportal.'])
    const note = (space: string) => readAnswers(bytes(`<n:SVTOAG xmlns:n="${space}"><n:Rueckmeldung_eAU_KK><n:Datensatz_ID>1</n:Datensatz_ID></n:Rueckmeldung_eAU_KK></n:SVTOAG>`)).breaches
    expect(note('http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG_EAU/2.0')).toEqual([])
  })
  test('confirmed, refused as a file, refused by record', () => {
    const result = (inner: string) => readAnswers(bytes(xml('a1', `<Verarbeitungsergebnis><Response_ID>r1</Response_ID>${inner}</Verarbeitungsergebnis>`)))
    expect(result('<Weiterleitungsbestaetigung><Dateifolgenummer_Original>000003</Dateifolgenummer_Original></Weiterleitungsbestaetigung>').accepted).toEqual([3])
    expect(only(result('<Fehlermeldungen><Dateifehler><Dateifolgenummer_Original>000003</Dateifolgenummer_Original><Fehlercode><Fehlernummer>K001</Fehlernummer><Fehlertext>Nummer doppelt</Fehlertext></Fehlercode></Dateifehler></Fehlermeldungen>'))).toMatchObject({ reference: null, data: { kind: 'error', record: 'Datei', file: 3, errors: [{ code: 'K001' }] } })
    const two = result('<Fehlermeldungen><Datensatzabweisung><Dateifolgenummer_Original>000003</Dateifolgenummer_Original><Kernpruefung><Datensatz_ID>a</Datensatz_ID><Fehlercode><Fehlernummer>K1</Fehlernummer><Fehlertext>x</Fehlertext></Fehlercode><Fehlercode><Fehlernummer>K2</Fehlernummer><Fehlertext>y</Fehlertext></Fehlercode></Kernpruefung><Kernpruefung><Datensatz_ID>b</Datensatz_ID><Fehlercode><Fehlernummer>K3</Fehlernummer><Fehlertext>z</Fehlertext></Fehlercode></Kernpruefung></Datensatzabweisung></Fehlermeldungen>')
    expect(two.answers.map((a) => [a.reference, a.data.kind === 'error' && a.data.errors.map((e) => e.code)])).toEqual([['a', ['K1', 'K2']], ['b', ['K3']]])
  })
  test('A1: granted with the certificate, or refused with a number', () => {
    const decision = (tag: string, inner: string) => `<${tag}><Steuerungsdaten><Datum_Erstellung>2027-01-04T08:00:00</Datum_Erstellung><Datensatz_ID>${tag}</Datensatz_ID></Steuerungsdaten><Angaben_Antragsteller><Datensatz_Id_Ursprungsmeldung>our1</Datensatz_Id_Ursprungsmeldung><Bbnr_Vu>12345671</Bbnr_Vu></Angaben_Antragsteller>${inner}</${tag}>`
    const f = readAnswers(bytes(xml('a1', `<Verfahren>${decision('A1_Bewilligung', '<Hinweistext>Gilt bis Mai</Hinweistext><Bescheinigung_Pdf>JVBERi0x\nLjQ=</Bescheinigung_Pdf>')}${decision('A1_Ablehnung', '<Ablehnungsgrund>12</Ablehnungsgrund>')}</Verfahren>`)))
    expect(f.answers.map((a) => [a.reference, a.data])).toEqual([['our1', { kind: 'a1', granted: true, withdrawn: false, text: 'Gilt bis Mai', papers: ['JVBERi0xLjQ='] }], ['our1', { kind: 'a1', granted: false, withdrawn: false, text: '12', papers: [] }]])
  })
})

describe('what is not read', () => {
  const said = (text: string | Uint8Array) => () => readAnswers(typeof text === 'string' ? bytes(text) : text)
  test('other files, encrypted ones, and XML with instructions', () => {
    expect(said('Name;Betrag\nA;1')).toThrow('keine Rückmeldung')
    expect(said(Uint8Array.from([0x30, 0x82, 1, 2]))).toThrow('verschlüsselt')
    expect(said('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><SVTOAG>&b;</SVTOAG>')).toThrow('Anweisungen')
    expect(said('<?xml version="1.0"?><Rechnung/>')).toThrow('keine Rückmeldung einer Annahmestelle')
    for (const text of ['<SVTOAG><a></SVTOAG>', '<SVTOAG><a>', '<SVTOAG><a', '<SVTOAG a="1></SVTOAG>', '<SVTOAG><![CDATA[x</SVTOAG>', '<SVTOAG><__proto__/></SVTOAG>', `<SVTOAG>${'<a>'.repeat(5_000)}${'</a>'.repeat(5_000)}</SVTOAG>`]) expect(said(`<?xml version="1.0"?>${text}`)).toThrow(/^Diese XML-Datei ist beschädigt oder unvollständig\.$/)
    expect(said(`VOSZ${'\nDSME'.repeat(20_001)}`)).toThrow('20.000')
  })
})
