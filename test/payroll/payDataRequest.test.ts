/**
 * Requests of the pension insurance for pay data (rvBEA) and for the notice 57 (GML57): read, matched, answered.
 * Expected values: Grundsätze rvBEA nach § 108 Abs. 2 SGB IV and BEEG nach § 108a SGB IV, valid from 1 January 2026; Datenfeld- und Fehlerbeschreibung rvBEA 5.0.0 of 19 November 2026 (DXEBv09, v40, v45, v99); Grundsätze GML57.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { XMLParser } from 'fast-xml-parser'
import { payDataDue } from '../../src/core/payroll/payDataRequest.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { wayOf } from '../../src/core/payroll/transport/procedures.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const ns = 'xmlns="http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/1.0" xmlns:anf="http://www.rvbea.de/XMLSchema/RVBEA_Anforderung" xmlns:rvb="http://www.rvbea.de/XMLSchema/RVBEA_Basis" xmlns:rvbea="http://www.rvbea.de/XMLSchema/Steuerungssatz_RVBEA" xmlns:wlag="http://www.rvbea.de/XMLSchema/Werteliste_AG"'
const envelope = (body: string) => `<?xml version="1.0" encoding="ISO-8859-1"?><SVTOAG Versionsnummer="1.0.0" ${ns}><SendungsHeaderSVTOAG Versionsnummer="1.0.0"><Vorlaufsatz><Verfahrensmerkmal>RVA</Verfahrensmerkmal><Absendernummer>66667777</Absendernummer><Empfaengernummer>12345671</Empfaengernummer><Datum_Erstellung>2026-05-11T09:30:27</Datum_Erstellung><Dateifolgenummer>000001</Dateifolgenummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body>${body}</Sendungs_Body></SVTOAG>`
const dxar = (o: { id: string; use: string; version?: string; nr?: string; values?: string[]; months: string[] }) => envelope(`<Verfahren><rvbea:Rvbea_RVTOAG><anf:DXAR Versionsnummer="3.0.0"><anf:Steuerungsdaten><rvb:Ds_Id>${o.id}</rvb:Ds_Id><rvb:Bbnras>12345671</rvb:Bbnras><rvb:Bbnrvu>12345671</rvb:Bbnrvu><rvb:Vsnr>${o.nr ?? '15070685C108'}</rvb:Vsnr><rvb:Anfgr>${o.use}</rvb:Anfgr><rvb:Anfgr_Vers>${o.version ?? '2.0.0'}</rvb:Anfgr_Vers></anf:Steuerungsdaten>${o.values ? `<anf:Ebdaten_Anforderung>${o.values.map((v) => `<anf:Eb_Wert>${v}</anf:Eb_Wert>`).join('')}</anf:Ebdaten_Anforderung>` : ''}${o.months.map((m) => `<anf:Ebdaten_Kalendermonat><anf:Eb_Jahr>${m.slice(0, 4)}</anf:Eb_Jahr><anf:Eb_Monat>${m.slice(5)}</anf:Eb_Monat></anf:Ebdaten_Kalendermonat>`).join('')}</anf:DXAR></rvbea:Rvbea_RVTOAG></Verfahren>`)
const make = (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', svNumber: '15070685C108', birthDate: '1985-06-07', street: 'Hauptstr. 12', zip: '70173', city: 'Stuttgart', ...record }, settings: { companyNumber: '12345671', since: '2026-01' } })
  w.db.update('clients', p.client.id, { name: 'Muster GmbH', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const clientId = p.client.id
  const read = (text: string) => importAnswers(w.db, p.client, readAnswers(new TextEncoder().encode(text)), 1)
  const files = () => w.call('payroll.svFiles', { clientId, month: '2026-05' })
  const requests = async () => (await w.call('payroll.requests', { clientId })).rows
  const answers = () => w.call('payroll.answers', { clientId })
  const ours = async () => (await files()).groups.filter((g: { procedure: string }) => g.procedure === 'payData')
  /** The answers of the only file that is ready; `out`: it goes out over another way. */
  const written = async (out = false) => {
    const [g, ...more] = await ours()
    expect([more, g.findings]).toEqual([[], []])
    const id = await w.call('payroll.writeSvFile', { clientId, month: '2026-05', procedure: 'payData', receiver: g.receiver, id: g.id })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(checkXmlFile('payData', text)).toEqual([])
    if (out) await w.call('payroll.sentSvElsewhere', { clientId, id })
    const root = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false }).parse(text).AGTOSV
    return { text, head: root.SendungHeaderAGTOSV, list: [root.Sendungs_Body.Rvbea_AGTORV.DXEB].flat() as any[], receiver: g.receiver as string }
  }
  return { ...p, clientId, read, files, requests, answers, ours, written }
}
const beeg = ['Eb_Bbegtag', 'Eb_Bendtag', 'Persgr', 'Bygr', 'Kennzmidi', 'Stkl', 'Fkt', 'Kinfrb', 'Kzkist', 'Svtg', 'Ebv_Brutto', 'Ebv_Stbrlf', 'Ebv_Stbrso', 'Pst37b', 'Pst40_1', 'Pst40_2', 'Pst40a', 'Pst40b', 'Pst_Sonst']
const zero = { Pst37b: '0.00', Pst40_1: '0.00', Pst40_2: '0.00', Pst40a: '0.00', Pst40b: '0.00', Pst_Sonst: '0.00' }

describe('an answer without typing', () => {
  test('Elterngeld: found by the insurance number, all values of all months, only once', async () => {
    const p = make({ start: '2026-02-16', salary: 3_000_00 })
    p.lock('2026-03')
    p.lock('2026-04', [{ nr: '2000', amount: 500_00 }])
    const text = dxar({ id: '1182514', use: 'BEEG', values: beeg, months: ['2026-01', '2026-02', '2026-03', '2026-04'] })
    expect(p.read(text)).toMatchObject({ added: 1, others: 0, breaches: [] })
    expect(p.read(text)).toMatchObject({ added: 0, known: 1 })
    const [row, ...more] = await p.requests()
    expect([more, row.kind, row.start, row.end, row.gaps]).toEqual([[], 'parental', '2026-01-01', '2026-04-30', []])
    const { head, list: [e], receiver } = await p.written(true)
    expect(receiver).toBe('66667777')
    expect(wayOf('payData', receiver)).toEqual({ code: 'ARV', server: 'dsrv' })
    expect(head.Vorlaufsatz).toMatchObject({ Verfahrensmerkmal: 'ARV', Absendernummer: '12345671', Empfaengernummer: '66667777' })
    expect(e['@_Versionsnummer']).toBe('3.0.0')
    expect(e.Steuerungsdaten).toEqual({ Ds_Id: expect.any(String), Bbnras: '12345671', Bbnrvu: '12345671', Bezugs_Id: '1182514', Vsnr: '15070685C108', Azvu: expect.any(String), Anfgr: 'BEEG', Anfgr_Vers: '2.0.0' })
    const months = e.Entgeltbescheinigungen.Ebdaten_Kalendermonat
    // Before the job, and February was settled with another program.
    expect(months.slice(0, 2)).toEqual([{ Eb_Jahr: '2026', Eb_Monat: '01', Hinderungsgrund: '11' }, { Eb_Jahr: '2026', Eb_Monat: '02', Hinderungsgrund: '18' }])
    expect(months[3].Eb_Werte).toEqual({ Eb_Bbegtag: '2026-02-16', Eb_Bendtag: { '@_nil': 'true' }, Persgr: '101', Bygr: '1111', Kennzmidi: 'N', Stkl: '1', Fkt: '0.000', Kinfrb: '0.0', Kzkist: 'N', Svtg: '30', Ebv_Brutto: '3500.00', Ebv_Stbrlf: '3000.00', Ebv_Stbrso: '500.00', ...zero })
    // Handed in: the request is done, and a second answer would be turned away.
    expect([(await p.requests())[0].state, (await p.answers())[0].state, (await p.ours()).length]).toEqual(['submitted', 'noted', 0])
  })
  test('the end of the job: its day in that month, afterwards no job', async () => {
    const p = make({ start: '2024-01-01', end: '2026-03-31', endReason: 'employee' })
    p.lock('2026-02')
    p.lock('2026-03')
    p.read(dxar({ id: 'a2', use: 'LAKRV', values: ['Eb_Bbegtag', 'Eb_Bendtag', 'Ebv_Netto'], months: ['2026-02', '2026-03', '2026-04'] }))
    const [row] = await p.requests()
    expect([row.kind, row.fields.find((f: string[]) => f[0] === 'Gebraucht für')[1]]).toEqual(['payData', 'Rente der Landwirtschaftlichen Alterskasse'])
    const { list: [e] } = await p.written()
    expect(e.Entgeltbescheinigungen.Ebdaten_Kalendermonat.map((m: any) => m.Hinderungsgrund ?? m.Eb_Werte.Eb_Bendtag)).toEqual([{ '@_nil': 'true' }, '2026-03-31', '11'])
  })
  test('only the months and values of the request, whatever the use', async () => {
    const p = make({ salary: 4_000_00 })
    const slips = Object.fromEntries(['2026-01', '2026-02', '2026-03'].map((m) => [m, p.lock(m).slip]))
    p.read(dxar({ id: 'a3', use: 'NEUES', version: '1.0.0', values: ['Kennzrk', 'Stfbja', 'Av_Bruttolf', 'Av_Bruttoe', 'Pv_Bruttolf', 'Pv_Bruttoe', 'Sonett', 'Austrag', 'Meldbru', 'Ebv_Kipv', 'Nbbnrkk', 'Sttg'], months: ['2026-01', '2026-03'] }))
    const { list: [e] } = await p.written()
    expect([e.Steuerungsdaten.Anfgr, e.Steuerungsdaten.Anfgr_Vers]).toEqual(['NEUES', '1.0.0'])
    const months = e.Entgeltbescheinigungen.Ebdaten_Kalendermonat
    expect(months.map((m: any) => m.Eb_Monat)).toEqual(['01', '03'])
    expect(months[1].Eb_Werte).toEqual({ Ebv_Kipv: 'J', Nbbnrkk: '67450665', Kennzrk: 'W', Stfbja: '0.00', Sttg: '30', Av_Bruttolf: '4000.00', Av_Bruttoe: '0.00', Pv_Bruttolf: '4000.00', Pv_Bruttoe: '0.00', Sonett: '0.00', Austrag: (slips['2026-03']!.payout / 100).toFixed(2), Meldbru: '4000.00' })
  })
  test('a month without pay and one that is not settled yet', async () => {
    const p = make({ salary: 3_000_00 })
    setAbsence(w.db, p.clientId, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-02-01', end: '2026-02-28' })
    p.lock('2026-02')
    p.read(dxar({ id: 'a4', use: 'ZUZA', version: '1.0.0', values: ['Svtg', 'Ebv_Svbrlf'], months: ['2026-02', '2026-03'] }))
    expect((await p.requests())[0].gaps).toEqual(['Abrechnung März 2026 oder ein Grund, warum es sie nicht gibt'])
    p.lock('2026-03')
    const { list: [e] } = await p.written()
    expect(e.Entgeltbescheinigungen.Ebdaten_Kalendermonat).toEqual([{ Eb_Jahr: '2026', Eb_Monat: '02', Hinderungsgrund: '15' }, { Eb_Jahr: '2026', Eb_Monat: '03', Eb_Werte: { Svtg: '30', Ebv_Svbrlf: '3000.00' } }])
  })
})

describe('nothing to report', () => {
  test('a reason for a month, or for the whole request', async () => {
    const p = make()
    p.lock('2026-03')
    p.read(dxar({ id: 'b1', use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-03', '2026-04'] }))
    const [row] = await p.requests()
    const save = (data: object) => w.call('payroll.saveRequest', { clientId: p.clientId, id: row.id, employeeId: p.employeeId, kind: 'copay', start: row.start, end: row.end, data: { ...row.data, ...data } })
    await save({ reasons: [{ month: '2026-04-01', reason: '99' }] })
    expect((await p.written()).list[0].Entgeltbescheinigungen.Ebdaten_Kalendermonat).toEqual([{ Eb_Jahr: '2026', Eb_Monat: '03', Eb_Werte: { Svtg: '30' } }, { Eb_Jahr: '2026', Eb_Monat: '04', Hinderungsgrund: '99' }])
    await save({ reasons: null, refuse: '17' })
    expect((await p.written()).list[0].Entgeltbescheinigungen).toEqual({ Hinderungsgrund: '17' })
  })
  test('nobody has this number: the user decides, the answer has only a reason', async () => {
    const p = make()
    p.lock('2026-03')
    p.read(dxar({ id: 'b2', use: 'ZUZA', version: '1.0.0', nr: '04160154G694', values: ['Svtg'], months: ['2026-03'] }))
    expect([await p.requests(), await p.ours()]).toEqual([[], []])
    const [row] = await p.answers()
    expect([row.title, row.employeeId, row.state, row.options.map((o: { label: string }) => o.label)]).toEqual(['Entgeltdaten angefordert: Zuzahlung zur Reha', null, 'open', ['Kein Beschäftigungsverhältnis', 'Betrieb wird hier nicht abgerechnet', 'Sonstiger Grund']])
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: row.id, option: 'refuse-11' })
    const { list: [e] } = await p.written(true)
    expect([e.Steuerungsdaten.Bezugs_Id, e.Steuerungsdaten.Vsnr, e.Entgeltbescheinigungen]).toEqual(['b2', '04160154G694', { Hinderungsgrund: '11' }])
    expect(await p.ours()).toEqual([])
    // The Elterngeldstelle does not take 52.
    p.read(dxar({ id: 'b3', use: 'BEEG', nr: '04160154G694', values: ['Svtg'], months: ['2026-03'] }))
    expect((await p.answers()).find((r: any) => r.state === 'open').options.map((o: { key: string }) => o.key)).toEqual(['refuse-11', 'refuse-99'])
  })
  test('somebody else after all: picked by hand, the certificate is there', async () => {
    const p = make({ svNumber: null })
    p.lock('2026-03')
    p.read(dxar({ id: 'b4', use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-03'] }))
    const [row] = await p.answers()
    await w.call('payroll.assignAnswer', { clientId: p.clientId, id: row.id, employeeId: p.employeeId })
    // The number of the request goes back, the office compares it.
    expect((await p.written()).list[0].Steuerungsdaten).toMatchObject({ Bezugs_Id: 'b4', Vsnr: '15070685C108' })
  })
  test('two requests under one id: each gets its own answer', async () => {
    const p = make()
    for (const m of ['2026-02', '2026-03']) p.lock(m)
    p.read(dxar({ id: 'j1', use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-02'] }))
    p.read(dxar({ id: 'j1', use: 'LAKRV', values: ['Svtg', 'Persgr'], months: ['2026-03'] }))
    expect((await p.written(true)).list.map((e) => [e.Steuerungsdaten.Bezugs_Id, e.Steuerungsdaten.Anfgr, e.Entgeltbescheinigungen.Ebdaten_Kalendermonat.Eb_Monat])).toEqual([['j1', 'ZUZA', '02'], ['j1', 'LAKRV', '03']])
    expect((await p.answers()).map((r: { state: string }) => r.state)).toEqual(['noted', 'noted'])
  })
  test('several answers in one file', async () => {
    const p = make()
    p.lock('2026-03')
    for (const id of ['c1', 'c2']) p.read(dxar({ id, use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-03'] }))
    expect((await p.written()).list.map((e) => e.Steuerungsdaten.Bezugs_Id)).toEqual(['c1', 'c2'])
  })
})

describe('time to answer', () => {
  test('one working day; closed after 30 days, for the Elterngeld after 42', () => {
    // 13 May 2026 is a Wednesday, the 14th Ascension Day.
    expect(payDataDue('ZUZA', '2026-05-13', 'BW')).toEqual({ due: '2026-05-15', until: '2026-06-12' })
    expect(payDataDue('BEEG', '2026-05-15', 'BW')).toEqual({ due: '2026-05-18', until: '2026-06-26' })
  })
  test('nothing goes out when the time is over', async () => {
    const p = make()
    p.lock('2026-03')
    p.read(dxar({ id: 'd1', use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-03'] }))
    expect((await p.requests())[0].gaps).toEqual([])
    w.db.run("UPDATE payAnswers SET createdAt = '2026-01-02T08:00:00Z' WHERE clientId = ?", [p.clientId])
    expect((await p.requests())[0].gaps).toEqual(['Zu spät: Seit dem 01.02.2026 nimmt die Rentenversicherung dazu nichts mehr elektronisch an'])
    expect(await p.ours()).toEqual([])
  })
})

describe('notice 57 on request (GML57)', () => {
  const asked = (id: string, month: string, nr?: string) => dxar({ id, use: 'GML57', version: '1.0.0', months: [month], ...(nr ? { nr } : {}) })
  test('somebody who works here: the notice waits with the others', async () => {
    const p = make()
    p.lock('2026-01')
    p.lock('2026-02')
    p.read(asked('e1', '2026-02'))
    p.read(asked('e1', '2026-02'))
    expect(w.db.all('SELECT kind, "end" FROM payRequests WHERE clientId = ?', [p.clientId])).toEqual([{ kind: 'pension', end: '2026-02-28' }])
    refreshNotices(w.db, p.client)
    expect(listNotices(w.db, p.client).filter((n) => n.reason === '57').map((n) => n.fields.find(([k]) => k === 'Zeitraum')![1])).toEqual(['01.01.2026 bis 28.02.2026'])
    const [row] = await p.answers()
    expect([row.title, row.options.map((o: { key: string }) => o.key)]).toEqual(['Gesonderte Meldung angefordert', ['refuse-13', 'refuse-15', 'refuse-16', 'refuse-18', 'refuse-99']])
  })
  test('nobody is known: the user names the reason', async () => {
    const p = make()
    p.read(asked('e3', '2026-01', '04160154G694'))
    const [row] = await p.answers()
    expect(row.options[0].key).toBe('refuse-11')
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: row.id, option: 'refuse-11' })
    const { list: [e] } = await p.written()
    expect([e.Steuerungsdaten.Anfgr, e.Steuerungsdaten.Bezugs_Id, e.Entgeltbescheinigungen]).toEqual(['GML57', 'e3', { Hinderungsgrund: '11' }])
  })
  /** The only answer that is ready, and what the request says about it. */
  const alone = async (p: ReturnType<typeof make>) => {
    const answer = (await p.answers())[0]
    return { reason: (await p.written()).list.map((e) => e.Entgeltbescheinigungen.Hinderungsgrund).join(), said: answer.facts.find(([k]: string[]) => k === 'Antwort')?.[1], asked: w.db.value('SELECT count(*) FROM payRequests WHERE clientId = ?', [p.clientId]), answer }
  }
  test('the job was over before: said without anybody deciding (14)', async () => {
    const p = make({ end: '2026-01-31', endReason: 'employee' })
    p.lock('2026-01')
    p.read(asked('e2', '2026-02'))
    expect(await alone(p)).toMatchObject({ reason: '14', said: 'Beschäftigung vorher beendet, alles ist gemeldet', asked: 0 })
    await p.written(true)
    expect([await p.ours(), (await p.answers())[0].state]).toEqual([[], 'taken'])
  })
  test('a month of unpaid leave (15), unless somebody wants the notice', async () => {
    const p = make()
    p.lock('2026-01')
    setAbsence(w.db, p.clientId, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-02-01', end: '2026-02-28' })
    p.lock('2026-02')
    p.read(asked('h1', '2026-02'))
    const { answer, ...rest } = await alone(p)
    expect(rest).toMatchObject({ reason: '15', asked: 0 })
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: answer.id, option: 'prepare' })
    expect(await p.ours()).toEqual([])
    expect(listNotices(w.db, p.client).filter((n) => n.reason === '57').length).toBe(1)
  })
  test('reported already: after an earlier request (13), or anyhow (16)', async () => {
    const p = make({ activityKey: '714022112' })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    p.read(asked('i1', '2026-02'))
    const [n] = listNotices(w.db, p.client).filter((x) => x.reason === '57')
    await w.call('payroll.submitNotice', { clientId: p.clientId, ids: [n!.id], date: '2026-05-02', ticket: null })
    // The first request came before its notice, the second one after it.
    w.db.run("UPDATE payAnswers SET createdAt = '2026-01-01T08:00:00Z' WHERE clientId = ?", [p.clientId])
    w.db.run("UPDATE payNotices SET submittedAt = '2026-01-02' WHERE id = ?", [n!.id])
    p.read(asked('i2', '2026-01'))
    expect(await alone(p)).toMatchObject({ reason: '13', said: 'Meldung nach einer früheren Anforderung schon abgegeben' })
    w.db.run("UPDATE payNotices SET reason = '50' WHERE id = ?", [n!.id])
    expect((await alone(p)).reason).toBe('16')
  })
})

describe('what else comes back', () => {
  test('the office that asked, with free fields', async () => {
    const p = make()
    p.read(envelope('<Verfahren><rvbea:Rvbea_RVTOAG><wlag:Werteliste_AG Versionsnummer="1.0.0"><wlag:Metadaten><wlag:Datentyp>Info_rvBEA</wlag:Datentyp><wlag:Datentyp_Version>1.0.0</wlag:Datentyp_Version><wlag:Ds_Id>w1</wlag:Ds_Id><wlag:Datum_Weiterleitung>2026-05-12T07:04:47</wlag:Datum_Weiterleitung><wlag:Bezugs_Id>f1</wlag:Bezugs_Id><wlag:Datum_Erstellung_Ursprungsmeldung>2026-05-11T09:30:27</wlag:Datum_Erstellung_Ursprungsmeldung><wlag:Vsnr>15070685C108</wlag:Vsnr><wlag:Bbnrvu>12345671</wlag:Bbnrvu></wlag:Metadaten><wlag:Gruppe name="Dienststelle"><wlag:Datensatz><wlag:Wert name="RV_Traeger">DRV Musterland</wlag:Wert><wlag:Wert name="Hausnummer"></wlag:Wert><wlag:Wert name="Telefon">0123 456</wlag:Wert></wlag:Datensatz></wlag:Gruppe></wlag:Werteliste_AG></rvbea:Rvbea_RVTOAG></Verfahren>'))
    const [row] = await p.answers()
    expect([row.employeeId, row.title, row.facts]).toEqual([p.employeeId, 'Wer die Entgeltdaten angefordert hat', [['RV Traeger', 'DRV Musterland'], ['Telefon', '0123 456']]])
  })
  test('an answer the office turns away opens again and goes out with a new id', async () => {
    const p = make()
    p.lock('2026-03')
    p.read(dxar({ id: 'g1', use: 'ZUZA', version: '1.0.0', values: ['Svtg'], months: ['2026-03'] }))
    const { list: [first] } = await p.written(true)
    p.read(envelope(`<Verarbeitungsergebnis Versionsnummer="1.0.0"><Response_ID>R-1</Response_ID><Fehlermeldungen><Datensatzabweisung><Dateifolgenummer_Original>000001</Dateifolgenummer_Original><Kernpruefung><Datensatz_ID>${first.Steuerungsdaten.Ds_Id}</Datensatz_ID><Fehlercode><Fehlernummer>DXEBv45</Fehlernummer><Fehlertext>Nicht alle geforderten EB_Werte enthalten.</Fehlertext></Fehlercode></Kernpruefung></Datensatzabweisung></Fehlermeldungen></Verarbeitungsergebnis>`))
    const row = (await p.answers()).find((r: any) => r.title.startsWith('Abgelehnt'))
    await w.call('payroll.decideAnswer', { clientId: p.clientId, id: row.id, option: 'reopen' })
    const { list: [again] } = await p.written()
    expect(again.Steuerungsdaten.Bezugs_Id).toBe('g1')
    expect(again.Steuerungsdaten.Ds_Id).not.toBe(first.Steuerungsdaten.Ds_Id)
  })
})
