/** Number of children from the Bundeszentralamt für Steuern. Expected values: § 55 Abs. 3 and § 55a SGB XI, Gemeinsame Grundsätze DaBPV 01.00.00 (page and paragraph beside the case). */
import { afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { newPensionAnswer, newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { below, readXml, textBelow } from '../../src/core/payroll/xmlSchema.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { saveRequest } from '../../src/server/modules/payroll/requests.ts'
import { changeEmployee, employee } from '../../src/server/modules/payroll/service.ts'
import { type SvItem, svGroups, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { sentElsewhere } from '../../src/server/modules/payroll/transport/send.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
afterEach(() => void setSystemTime())
const taxId = '47036892816'
const firm = (record: Partial<RecordInput> = {}, settings = {}) => {
  const p = person(w.db, { record: { taxIdNumber: taxId, birthDate: '1988-04-02', ...record }, settings: { companyNumber: '87654321', ...settings } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  const open = (created: string) => svItems(w.db, client(), created.slice(0, 7), `${created}T08:00:00`).filter((i) => i.procedure === 'children')
  /** Titles and what they lack. */
  const list = (created: string) => open(created).map((i) => [i.title, i.gaps])
  /** Goes out on another way; back comes the id of each record. */
  const send = (created: string): string[] => {
    setSystemTime(new Date(`${created}T08:00:00`))
    const items = open(created)
    const id = writeSvFile(w.db, client(), created.slice(0, 7), { procedure: 'children', receiver: '66667777', id: items[0]!.id }, 1)
    sentElsewhere(w.db, client(), id, 1)
    return items.map((i) => i.id)
  }
  const answer = (reference: string, body: string, name = 'Antwort') => importAnswers(w.db, client(), readAnswers(new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?><SVTOAG xmlns="http://www.gkv-datenaustausch.de/XMLSchema/SV_Header_SVTOAG/1.0" xmlns:r="http://www.itzbund.de/elstam/pueg/response/v1" xmlns:c="http://www.itzbund.de/elstam/pueg/common/v1" Versionsnummer="1.0.0"><SendungsHeaderSVTOAG Versionsnummer="1.0.0"><Vorlaufsatz><Verfahrensmerkmal>RPA</Verfahrensmerkmal><Absendernummer>66667777</Absendernummer><Empfaengernummer>87654321</Empfaengernummer><Datum_Erstellung>2026-03-05T04:00:00</Datum_Erstellung><Dateifolgenummer>000012</Dateifolgenummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren><r:PuegResponse><r:${name}><r:MessageId>${crypto.randomUUID()}</r:MessageId><r:MessageIdRef>${reference}</r:MessageIdRef><r:DatumAnfrage>2026-03-04T08:00:00.000</r:DatumAnfrage><r:DatumAntwort>2026-03-05T03:00:00.000</r:DatumAntwort><r:Kunde><c:Kundennummer>0321404469</c:Kundennummer><c:Zuordnungsmerkmal>87654321-87654321-87654321</c:Zuordnungsmerkmal><c:Ordnungsbegriff>1</c:Ordnungsbegriff></r:Kunde><r:IdNr>${taxId}</r:IdNr>${body}</r:${name}></r:PuegResponse></Verfahren></Sendungs_Body></SVTOAG>`)), 1)
  const views = () => answerViews(w.db, client())
  return { ...p, clientId: p.client.id, open, list, send, answer, views, now: () => employee(w.db, p.client.id, p.employeeId) }
}
const element = (i: SvItem) => Object.values(i.record as Record<string, Record<string, unknown>>)[0]!
const parents = (from: string, ...counts: [number, string][]) => `<r:ElternEigenschaftAb>${from}</r:ElternEigenschaftAb>${counts.map(([n, day]) => `<r:Kinder><r:Anzahl>${n}</r:Anzahl><r:AbDatum>${day}</r:AbDatum></r:Kinder>`).join('')}`

describe('the subscription (§ 55a Abs. 3 SGB XI)', () => {
  test('everybody insured in care is asked for once, from the first day or from the start of the procedure', () => {
    const f = firm()
    expect(f.list('2026-03-04')).toEqual([['Kinderzahl abfragen, ab 01.07.2025', []]])
    expect(element(f.open('2026-03-04')[0]!)).toMatchObject({ AbDatum: '2025-07-01', BisDatum: null, Abo: 'true', IdNr: taxId, Geburtsdatum: '1988-04-02', DatumAnfrage: '2026-03-04T08:00:00.000' })
    expect(firm({ start: '2026-02-16' }).list('2026-03-04')).toEqual([['Kinderzahl abfragen, ab 16.02.2026', []]])
    // Nothing in advance: the day may not lie in the future (2.5).
    expect(firm({ start: '2026-04-01' }).list('2026-03-04')).toEqual([])
    // No contributions to the care insurance here.
    expect(firm({ personGroup: '109', contributionGroup: '6500', salary: 500_00 }).list('2026-03-04')).toEqual([])
    f.send('2026-03-04')
    expect(f.list('2026-03-05')).toEqual([])
    expect(firm({ taxIdNumber: null }).list('2026-03-04')).toEqual([['Kinderzahl abfragen, ab 01.07.2025', ['Steuer-Identifikationsnummer']]])
  })

  test('who was insured elsewhere for a while is asked for from the day it began again', () => {
    const f = firm({ start: '2025-08-01' })
    changeEmployee(w.db, f.clientId, f.employeeId, { contributionGroup: '0110' }, { validFrom: '2025-10-01' })
    expect(f.list('2025-11-05')).toEqual([])
    changeEmployee(w.db, f.clientId, f.employeeId, { contributionGroup: '1111' }, { validFrom: '2026-01-01' })
    expect(f.list('2026-03-04')).toEqual([['Kinderzahl abfragen, ab 01.01.2026', []]])
  })

  test('it ends with the duty, and with new data one day later begins again (§ 55a Abs. 6 SGB XI, Grundsätze 2.7)', () => {
    const left = firm()
    left.send('2026-03-04')
    changeEmployee(w.db, left.clientId, left.employeeId, { end: '2026-05-31' }, { validFrom: '2026-05-01' })
    expect(left.list('2026-05-31')).toEqual([])
    expect(left.list('2026-06-01')).toEqual([['Abfrage der Kinderzahl beenden', []]])
    expect(element(left.open('2026-06-01')[0]!)).toMatchObject({ IdNr: [taxId], Geburtsdatum: ['1988-04-02'] })
    left.send('2026-06-01')
    expect(left.list('2026-07-01')).toEqual([])

    const wrong = firm()
    wrong.send('2026-03-04')
    changeEmployee(w.db, wrong.clientId, wrong.employeeId, { birthDate: '1988-04-20' }, { validFrom: '2024-01-01' })
    expect(wrong.list('2026-03-10')).toEqual([['Abfrage der Kinderzahl beenden, neue Angaben folgen', []]])
    expect(element(wrong.open('2026-03-10')[0]!)).toMatchObject({ Geburtsdatum: ['1988-04-02'] })
    wrong.send('2026-03-10')
    expect(wrong.list('2026-03-10')).toEqual([])
    expect(wrong.list('2026-03-11')).toEqual([['Kinderzahl abfragen, ab 01.07.2025', []]])
    expect(element(wrong.open('2026-03-11')[0]!)).toMatchObject({ Geburtsdatum: '1988-04-20' })
  })

  test('the office ends it itself: only a new tax number brings another one', () => {
    const f = firm()
    const [id] = f.send('2026-03-04')
    f.answer(id!, '', 'KuendigungsMitteilung')
    expect(f.views()).toMatchObject([{ state: 'open', title: 'Bundeszentralamt beendet die Abfrage der Kinderzahl' }])
    expect(f.list('2026-03-10')).toEqual([])
    changeEmployee(w.db, f.clientId, f.employeeId, { taxIdNumber: '47039488351' }, { validFrom: '2024-01-01' })
    expect(f.list('2026-03-10')).toEqual([['Kinderzahl abfragen, ab 01.07.2025', []]])
  })

  test('refused: open again under another id, because an id counts only once (Fehlerkatalog, 1001 and 3006)', () => {
    const f = firm()
    const [id] = f.send('2026-03-04')
    f.answer(id!, '<r:HinweisCode>PUEG-3006-F</r:HinweisCode>')
    expect(f.views()[0]!.facts).toEqual([['PUEG-3006-F', 'Steuer-Identifikationsnummer und Geburtsdatum passen nicht zusammen. Es zählt das Geburtsdatum aus dem Ausweis.']])
    expect(f.open('2026-03-10').map((i) => [i.title, i.id === id])).toEqual([['Kinderzahl abfragen, ab 01.07.2025', false]])
  })

  test('the payer of a pension asks under its own number when the insurer has told it to pay (§ 202 Abs. 1a SGB V)', () => {
    const pension = (duty: 'both' | 'health') => firm({ kind: 'companyPension', start: '2025-09-01', birthDate: '1960-02-11', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2025-09-01', 'BR-1'), amount: 500_00, firstMonth: 500_00, answer: { ...newPensionAnswer(), duty } }] } }, { payerNumber: '10700001' })
    expect(pension('health').list('2026-03-04')).toEqual([])
    const f = pension('both')
    expect(f.list('2026-03-04')).toEqual([['Kinderzahl abfragen, ab 01.09.2025', []]])
    expect(element(f.open('2026-03-04')[0]!)).toMatchObject({ Kunde: { Zuordnungsmerkmal: '87654321-10700001-10700001' } })
  })

  test('a file takes a hundred (Anlage 1)', () => {
    const f = firm()
    const [one] = f.open('2026-03-04')
    const items = Array.from({ length: 205 }, (_, i) => { const id = crypto.randomUUID(); return { ...one!, id, record: { Anfrage: { ...element(one!), MessageId: id, Kunde: { ...(element(one!).Kunde as object), Ordnungsbegriff: String(i + 1) } } } } }) as SvItem[]
    const groups = (list: SvItem[]) => svGroups(w.db, getClient(w.db, f.clientId), list, '2026-03-04T08:00:00')
    expect(groups(items).map((g) => [g.items.length, g.id, g.findings])).toEqual([[100, items[0]!.id, []], [100, items[100]!.id, []], [5, items[200]!.id, []]])
    // The next one keeps its name when the first is out.
    expect(groups(items.slice(100)).map((g) => g.id)).toEqual([items[100]!.id, items[200]!.id])
  })
})

describe('the answer', () => {
  test('what the program knows already asks nothing', () => {
    const f = firm({ parent: true, children: [{ name: 'Lea', birthDate: '2015-08-15' }] })
    const [id] = f.send('2026-03-04')
    f.answer(id!, parents('2025-07-01', [1, '2025-07-01'], [0, '2040-09-01']))
    expect(f.views()).toMatchObject([{ state: 'noted', title: 'Kinder laut Bundeszentralamt', hint: 'Das steht schon so im Programm.' }])
  })

  test('two children more: taken over it lowers the contribution of closed months with the next run', () => {
    // 4,000 a month in 2026, childless until now: 2.4 per cent for the employee (1.8 and 0.6); with two children 1.8 - 0.25 = 1.55 per cent (§ 55 Abs. 3 SGB XI).
    const f = firm()
    expect(f.lock('2026-02').slip.sv.lines.find((l) => l.branch === 'pv')!.arbeitnehmer).toBe(96_00)
    const [id] = f.send('2026-03-04')
    f.answer(id!, parents('2025-07-01', [1, '2025-07-01'], [2, '2025-11-01'], [1, '2040-09-01'], [0, '2049-03-01']))
    const [view] = f.views()
    expect(view).toMatchObject({ state: 'open', facts: [['Zeitraum', 'ab 01.07.2025'], ['Eltern', 'ja, ab 01.07.2025'], ['Ab 01.07.2025', '1 Kind unter 25'], ['Ab 01.11.2025', '2 Kinder unter 25'], ['Ab 01.09.2040', '1 Kind unter 25'], ['Ab 01.03.2049', 'kein Kind unter 25'], ['Hier ab Juli 2025', 'kinderlos, mit Zuschlag'], ['Danach ab Juli 2025', '1 Kind unter 25']], options: [{ key: 'children', label: 'Übernehmen' }] })
    decideAnswer(w.db, getClient(w.db, f.clientId), view!.id, 'children', 1)
    expect(f.now().childCount).toEqual([{ from: '2025-07-01', to: null, parentFrom: '2025-07-01', counts: [{ from: '2025-07-01', count: 1 }, { from: '2025-11-01', count: 2 }, { from: '2040-09-01', count: 1 }, { from: '2049-03-01', count: 0 }] }])
    // The closed month waits for the next run, nothing changes by itself.
    expect(w.db.all('SELECT month, reason FROM payRecalc WHERE employeeId = ?', [f.employeeId])).toEqual([{ month: '2026-02', reason: 'Kinderzahl vom Bundeszentralamt' }])
    expect(f.lock('2026-03').slip.sv.lines.find((l) => l.branch === 'pv')!.arbeitnehmer).toBe(62_00)
    // The same once more, for example with a change in the far future taken back.
    f.answer(id!, parents('2025-07-01', [1, '2025-07-01'], [2, '2025-11-01'], [1, '2040-09-01'], [0, '2049-03-01']))
    expect(f.views().map((v) => v.state)).toEqual(['noted', 'taken'])
  })

  test('own proofs come first: a stepchild is not known there (Grundsätze 3.2)', () => {
    const f = firm({ parent: true, children: [{ name: 'Tom', birthDate: '2016-01-10' }, { name: 'Ida', birthDate: '2019-05-02' }] })
    const [id] = f.send('2026-03-04')
    f.answer(id!, '')
    expect(f.views()[0]!.hint).toContain('Stiefkinder')
    decideAnswer(w.db, getClient(w.db, f.clientId), f.views()[0]!.id, null, 1)
    expect(f.now().childCount ?? []).toEqual([])
  })
})

test('a past period is asked for under „Bescheinigungen“ and holds for that time only (Grundsätze 2.6)', () => {
  setSystemTime(new Date('2026-03-04T07:00:00'))
  const f = firm({ start: '2024-03-01' })
  const ask = (start: string, end: string) => saveRequest(w.db, getClient(w.db, f.clientId), { employeeId: f.employeeId, kind: 'childHistory', start, end, data: {} }, 1)
  expect(() => ask('2024-02-01', '2024-12-31')).toThrow('fallen hier nicht durchgehend Beiträge')
  expect(() => ask('2024-03-01', '2026-03-05')).toThrow('nicht in der Zukunft')
  ask('2024-03-01', '2024-12-31')
  expect(() => ask('2024-03-01', '2024-12-31')).toThrow('schon abgefragt')
  const past = f.open('2026-03-04').find((i) => i.about.what === 'request')!
  expect([past.title, element(past)]).toMatchObject(['Kinderzahl abfragen, 01.03.2024 bis 31.12.2024', { AbDatum: '2024-03-01', BisDatum: '2024-12-31', Abo: 'false' }])
  const [group] = svGroups(w.db, getClient(w.db, f.clientId), f.open('2026-03-04'), '2026-03-04T08:00:00')
  expect(checkXmlFile('children', group!.text)).toEqual([])
  expect(below(readXml(group!.text)!, 'Anfrage').map((e) => textBelow(e, 'Abo'))).toEqual(['false', 'true'])
  f.send('2026-03-04')
  f.answer(past.id, parents('2024-03-01', [1, '2024-03-01']))
  const view = f.views()[0]!
  expect(view.facts[0]).toEqual(['Zeitraum', '01.03.2024 bis 31.12.2024'])
  decideAnswer(w.db, getClient(w.db, f.clientId), view.id, 'children', 1)
  expect(f.now().childCount).toEqual([{ from: '2024-03-01', to: '2024-12-31', parentFrom: '2024-03-01', counts: [{ from: '2024-03-01', count: 1 }] }])
})
