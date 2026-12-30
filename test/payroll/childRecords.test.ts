import { describe, expect, test } from 'bun:test'
import { childCancellation, childQuery } from '../../src/core/payroll/childRecord.ts'
import type { SvFrame } from '../../src/core/payroll/svBuild.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkXmlFile, xmlFile } from '../../src/core/payroll/svXml.ts'
import { wayOf } from '../../src/core/payroll/transport/procedures.ts'
import { below, fieldsOf, readXml, textBelow } from '../../src/core/payroll/xmlSchema.ts'

const x: SvFrame = { sender: '24680246', company: '87654321', created: '2026-03-14T09:26:53' }
const sender = { companyNumber: '24680246', name: 'Steuerbüro Beispiel', zip: '74523', city: 'Schwäbisch Hall', street: 'Marktplatz', houseNumber: '1', contact: { sex: 'W' as const, name: 'Anna Muster', phone: '0791 1234', email: 'lohn@beispiel.de', fax: '' } }
const person = { id: '3f2504e0-4f89-51d3-9a0c-0305e82c3301', number: 7, taxId: '47036892816', birthDate: '1985-04-12', payer: null }
const file = (records: Parameters<typeof xmlFile>[1]) => xmlFile({ procedure: 'children', receiver: '66667777', number: 3, created: x.created, sender }, records)
const pairs = (e: ReturnType<typeof below>[number]) => fieldsOf(e)

describe('records of the DaBPV (Verfahrensbeschreibung 01.00.00, Anlage 1 and 3)', () => {
  test('a subscription has no end, a question about the past has one', () => {
    const text = file([childQuery(x, { ...person, from: '2025-07-01', to: null }), childQuery(x, { ...person, id: '3f2504e0-4f89-51d3-9a0c-0305e82c3302', from: '2024-01-01', to: '2024-12-31' })])
    expect(checkXmlFile('children', text)).toEqual([])
    const [running, past] = below(readXml(text)!, 'Anfrage')
    expect(pairs(running!)).toEqual({
      MessageId: [person.id], DatumAnfrage: ['2026-03-14T09:26:53.000'], Kunde: [{ Kundennummer: ['0321404469'], Zuordnungsmerkmal: ['24680246-24680246-87654321'], Ordnungsbegriff: ['7'] }],
      IdNr: ['47036892816'], Geburtsdatum: ['1985-04-12'], AbDatum: ['2025-07-01'], Abo: ['true'],
    })
    expect([textBelow(past!, 'AbDatum'), textBelow(past!, 'BisDatum'), textBelow(past!, 'Abo')]).toEqual(['2024-01-01', '2024-12-31', 'false'])
    expect(textBelow(readXml(text)!, 'Verfahrensmerkmal')).toBe('APR')
    expect(wayOf('children', '66667777')).toEqual({ code: 'APR', server: 'dsrv' })
  })

  test('the firm that sends for itself, and the payer of a pension by its own number', () => {
    const mark = (at: SvFrame, payer: string | null) => textBelow(readXml(file([childQuery(at, { ...person, payer, from: '2025-07-01', to: null })]))!, 'Zuordnungsmerkmal')
    expect(mark({ ...x, sender: x.company }, null)).toBe('87654321-87654321-87654321')
    expect(mark(x, '55667788')).toBe('24680246-24680246-55667788')
    expect(mark({ ...x, sender: x.company }, '55667788')).toBe('87654321-55667788-55667788')
  })

  test('a subscription ends with the very data it was made with, beside new ones in one file', () => {
    const sent = below(readXml(file([childQuery(x, { ...person, from: '2025-07-01', to: null })]))!, 'Anfrage')[0]!
    const later = { ...x, created: '2026-04-02T08:00:00', company: '11223346' }
    const text = file([childQuery(x, { ...person, id: '3f2504e0-4f89-51d3-9a0c-0305e82c3303', number: 8, from: '2026-04-01', to: null }), childCancellation(later, '3f2504e0-4f89-51d3-9a0c-0305e82c3304', sent)])
    expect(checkXmlFile('children', text)).toEqual([])
    const [end] = below(readXml(text)!, 'AboKuendigung')
    expect(pairs(end!)).toEqual({ MessageId: ['3f2504e0-4f89-51d3-9a0c-0305e82c3304'], DatumAnfrage: ['2026-04-02T08:00:00.000'], Kunde: [{ Kundennummer: ['0321404469'], Zuordnungsmerkmal: ['24680246-24680246-87654321'], Ordnungsbegriff: ['7'] }], IdNr: ['47036892816'], Geburtsdatum: ['1985-04-12'] })
  })

  test('a file holds no more than a hundred, and nothing before July 2023', () => {
    const many = Array.from({ length: 101 }, (_, i) => childQuery(x, { ...person, id: `3f2504e0-4f89-51d3-9a0c-${String(i).padStart(12, '0')}`, from: '2025-07-01', to: null }))
    expect(checkXmlFile('children', file(many.slice(1)))).toEqual([])
    expect(checkXmlFile('children', file(many))).not.toEqual([])
    expect(checkXmlFile('children', file([childQuery(x, { ...person, taxId: '4703689281', from: '2025-07-01', to: null })])).map((f) => f.field)).toEqual(['IdNr'])
  })
})

const answer = (body: string, mark = 'RPA') => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<SVTOAG xmlns="http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/1.0" xmlns:r="http://www.itzbund.de/elstam/pueg/response/v1" xmlns:c="http://www.itzbund.de/elstam/pueg/common/v1" Versionsnummer="1.0.0">
<SendungsHeaderSVTOAG Versionsnummer="1.0.0"><Vorlaufsatz><Verfahrensmerkmal>${mark}</Verfahrensmerkmal><Absendernummer>66667777</Absendernummer><Empfaengernummer>24680246</Empfaengernummer><Datum_Erstellung>2025-10-07T04:00:00</Datum_Erstellung><Dateifolgenummer>000012</Dateifolgenummer></Vorlaufsatz></SendungsHeaderSVTOAG>
<Sendungs_Body>${body}</Sendungs_Body></SVTOAG>`)
const record = (name: string, more: string, id = '3f2504e0-4f89-51d3-9a0c-0305e82c33aa') => `<Verfahren><r:PuegResponse><r:${name}><r:MessageId>${id}</r:MessageId><r:MessageIdRef>${person.id}</r:MessageIdRef><r:DatumAnfrage>2025-05-28T02:01:45.012</r:DatumAnfrage><r:DatumAntwort>2025-10-06T23:40:05.234</r:DatumAntwort><r:Kunde><c:Kundennummer>0321404469</c:Kundennummer><c:Zuordnungsmerkmal>24680246-24680246-87654321</c:Zuordnungsmerkmal><c:Ordnungsbegriff>7</c:Ordnungsbegriff></r:Kunde><r:IdNr>47036892816</r:IdNr>${more}</r:${name}></r:PuegResponse></Verfahren>`
const children = (count: number, from: string) => `<r:Kinder><r:Anzahl>${count}</r:Anzahl><r:AbDatum>${from}</r:AbDatum></r:Kinder>`

describe('answers of the Bundeszentralamt', () => {
  test('the whole period with every change (Verfahrensbeschreibung 5.2)', () => {
    const read = readAnswers(answer(record('Antwort', `<r:ElternEigenschaftAb>2025-05-28</r:ElternEigenschaftAb>${children(1, '2025-05-28')}${children(2, '2025-07-01')}${children(1, '2040-09-01')}${children(0, '2049-03-01')}`)))
    expect(read.breaches).toEqual([])
    expect(read.answers).toEqual([{
      key: 'children:3f2504e0-4f89-51d3-9a0c-0305e82c33aa', place: 'Antwort:0', reference: person.id, mark: null, company: '87654321', sender: '66667777', created: '2025-10-06', person: { number: '7', svNumber: null, firstName: null, lastName: null, birthDate: null },
      data: { kind: 'children', ended: false, codes: [], asked: '2025-05-28', parentFrom: '2025-05-28', counts: [{ from: '2025-05-28', count: 1 }, { from: '2025-07-01', count: 2 }, { from: '2040-09-01', count: 1 }, { from: '2049-03-01', count: 0 }] },
    }])
  })
  test('no child known (5.6), and the end of a subscription', () => {
    expect(readAnswers(answer(record('Antwort', ''))).answers[0]!.data).toEqual({ kind: 'children', ended: false, codes: [], asked: '2025-05-28', parentFrom: null, counts: [] })
    expect(readAnswers(answer(record('KuendigungsMitteilung', ''))).answers[0]!.data).toMatchObject({ kind: 'children', ended: true })
  })
  test('a wrong tax number opens the query again, a subscription that is there already does not (Fehlerkatalog V04)', () => {
    const refused = readAnswers(answer(record('Antwort', '<r:HinweisCode>PUEG-3006-F</r:HinweisCode>'))).answers[0]!
    expect(refused).toMatchObject({ reference: person.id, data: { kind: 'error', errors: [{ code: 'PUEG-3006-F', text: 'Steuer-Identifikationsnummer und Geburtsdatum passen nicht zusammen. Es zählt das Geburtsdatum aus dem Ausweis.' }] } })
    expect(readAnswers(answer(record('Antwort', '<r:HinweisCode>PUEG-1008-F</r:HinweisCode>'))).answers[0]!.data).toMatchObject({ kind: 'children', codes: ['PUEG-1008-F'] })
  })
  test('a file with a fault of its own comes back under the mark of ours', () => {
    const read = readAnswers(answer('<Verarbeitungsergebnis Versionsnummer="1.0.0"><Response_ID>795876678</Response_ID><Fehlermeldungen><Dateifehler><Dateifolgenummer_Original>000003</Dateifolgenummer_Original><Fehlercode><Fehlernummer>DXPUv02</Fehlernummer><Fehlertext>Aufbau falsch</Fehlertext></Fehlercode></Dateifehler></Fehlermeldungen></Verarbeitungsergebnis>', 'APR'))
    expect(read.breaches).toEqual([])
    expect(read.answers).toMatchObject([{ reference: null, mark: 'APR', data: { kind: 'error', file: 3, errors: [{ code: 'DXPUv02' }] } }])
  })
})
