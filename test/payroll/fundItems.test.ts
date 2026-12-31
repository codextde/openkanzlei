/** Files for SOKA-BAU. Expected values: § 110 SGB IV, § 8 BRTV, Grundsätze der ULAK of 17 February 2025 (section beside the case). */
import { afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { type ConstructionSettings, newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import { carryOf, type FundAccount } from '../../src/core/payroll/fundAnswers.ts'
import { fundWants, provisionalNumber } from '../../src/core/payroll/fundRecord.ts'
import { newPartialRetirement } from '../../src/core/payroll/partialRetirementKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { withApproval } from '../../src/core/payroll/transport/procedures.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { fundReport, holidayAccounts, saveHolidayCarry } from '../../src/server/modules/payroll/construction.ts'
import { zConstructionSettings } from '../../src/server/modules/payroll/constructionSettings.ts'
import { refreshNotices, submitNotice } from '../../src/server/modules/payroll/notices.ts'
import { saveRequest } from '../../src/server/modules/payroll/requests.ts'
import { changeEmployee, employee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { sentRecords } from '../../src/server/modules/payroll/svSent.ts'
import { type SvItem, svGroups, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { sentElsewhere } from '../../src/server/modules/payroll/transport/send.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
afterEach(() => void setSystemTime())
const approval = { product: '1234567', modification: '12345678', fund: 'S1234567' }
type Fields = Record<string, unknown>
const group = (i: SvItem) => (i.record as { Datengruppe: Fields }).Datengruppe
const record = (i: SvItem) => { const g = group(i); return (g.ANMEL ?? g.URMEL ?? g.RAMEL) as Fields }

/** A builder with 20.00 an hour. */
const firm = (own: Partial<RecordInput> = {}, fund: Partial<ConstructionSettings> = {}) => {
  const p = person(w.db, {
    year: 2027, settings: { companyNumber: '99000100', construction: { ...noConstruction, fund: 'bau', account: '8100 4711', from: '2027-01', filesFrom: '2027-01', ...fund } },
    record: { payKind: 'hourly', salary: 20_00, start: '2024-01-01', sex: 'm', taxIdNumber: '47036892816', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart', activityKey: '321012111', svNumber: '65020488M014', construction: { ...newConstruction(), number: '0000004711001' }, ...own },
  })
  w.db.update('clients', p.client.id, { street: 'Bauhof 1', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  const all = (created: string) => {
    setSystemTime(new Date(`${created}T08:00:00`))
    refreshNotices(w.db, client())
    return svItems(w.db, client(), created.slice(0, 7), `${created}T08:00:00`)
  }
  const open = (created: string) => all(created).filter((i) => i.procedure === 'fund')
  const notices = (created: string) => all(created).filter((i) => i.procedure === 'fundNotices')
  const list = (created: string) => open(created).map((i) => i.title)
  const groups = (created: string) => svGroups(w.db, client(), [...open(created), ...notices(created)], `${created}T08:00:00`)
  const send = (created: string) => {
    setSystemTime(new Date(`${created}T08:00:00`))
    for (const g of groups(created)) sentElsewhere(w.db, client(), writeSvFile(w.db, client(), created.slice(0, 7), { procedure: g.procedure, receiver: g.receiver, id: g.id }, 1), 1)
  }
  const change = (patch: Parameters<typeof changeEmployee>[3], validFrom: string) => changeEmployee(w.db, p.client.id, p.employeeId, patch, { validFrom })
  return { ...p, client, clientId: p.client.id, all, open, notices, list, groups, send, change }
}

describe('who goes out, and from when', () => {
  test('only SOKA-BAU outside Berlin, and only from the month in the settings', () => {
    const on = (fund: Partial<ConstructionSettings>) => { const f = firm({ start: '2027-02-01' }, fund); return f.list('2027-02-10') }
    expect(on({})).toEqual(['Beschäftigung, ab 01.02.2027'])
    expect([on({ filesFrom: '' }), on({ filesFrom: undefined }), on({ filesFrom: '2027-03' }), on({ region: 'berlinWest' }), on({ fund: 'dach' })]).toEqual([[], [], [], [], []])
    const check = (own: Partial<ConstructionSettings>) => zConstructionSettings.safeParse({ ...noConstruction, fund: 'bau', account: '81004711', filesFrom: '2027-01', ...own }).error?.issues.map((i) => i.path.join())
    expect([check({}), check({ region: 'berlinOst' }), check({ filesFrom: '2026-12' }), check({ account: '4711' })]).toEqual([undefined, ['filesFrom'], ['filesFrom'], ['account']])
  })
  test('who was there before the first file is known to the fund already, except without its number', () => {
    expect(firm().list('2027-01-10')).toEqual([])
    const f = firm({ construction: newConstruction() })
    expect(f.list('2027-01-10')).toEqual(['Beschäftigung, ab 01.01.2024'])
    expect(record(f.open('2027-01-10')[0]!)).toMatchObject({ Arbeitnehmernummer: '8804020000199', Meldeschluessel: '0010', Meldezeitraum_Beginn: '2024-01-01', Meldezeitraum_Ende: null })
  })
  test('the provisional number: birthday, 00, running number, 99 (2.3)', () => {
    expect([provisionalNumber('1980-01-27', 1), provisionalNumber('2001-11-05', 12)]).toEqual(['8001270000199', '0111050001299'])
  })
  test('clerks and trainees, but no clerk in a mini-job; a foreman has a group of his own (Anlage 2)', () => {
    const of = (own: Partial<RecordInput>) => firm({ start: '2027-02-01', ...own }).open('2027-02-10').map((i) => record(i).Arbeitnehmergruppe)
    const clerk = { ...newConstruction(), staff: 'clerk' as const }
    expect([of({}), of({ construction: clerk }), of({ construction: { ...clerk, foreman: true } }), of({ kind: 'trainee' }), of({ kind: 'trainee', construction: clerk })]).toEqual([['0001'], ['0005'], ['0002'], ['1001'], ['1005']])
    expect(of({ kind: 'minijob', construction: clerk, salary: 500_00, payKind: 'salary' })).toEqual([])
    expect(firm({ start: '2027-02-01', construction: null }).open('2027-02-10').map((i) => i.gaps)).toEqual([['Gewerblich oder angestellt']])
    expect(of({ kind: 'owner', salary: 4_000_00, payKind: 'salary' })).toEqual([])
  })
  test('what is missing is said by name', () => {
    expect(firm({ start: '2027-02-01', street: null, activityKey: null }).open('2027-02-10')[0]!.gaps).toEqual(['Anschrift', 'Tätigkeitsschlüssel'])
    expect(firm({ start: '2027-02-01', construction: { ...newConstruction(), number: '4711' } }).open('2027-02-10')[0]!.gaps).toEqual(['Arbeitnehmernummer der Kasse mit 13 Ziffern'])
  })
})

describe('people (4.1, Anlage 1)', () => {
  test('start, another address, end; a corrected start takes the first one back', () => {
    const f = firm({ start: '2027-02-01' })
    f.send('2027-02-10')
    expect(f.list('2027-02-11')).toEqual([])
    f.change({ street: 'Kurze Str. 7' }, '2027-02-15')
    expect(f.open('2027-02-15').map((i) => [i.title, record(i).Meldeschluessel, record(i).Meldezeitraum_Beginn, record(i).Strasse])).toEqual([['Persönliche Angaben', '0015', null, 'Kurze Str. 7']])
    f.send('2027-02-15')
    expect(f.list('2027-02-16')).toEqual([])
    f.change({ end: '2027-02-28' }, '2027-02-16')
    expect(f.list('2027-02-27')).toEqual([])
    expect(f.open('2027-02-28').map((i) => [i.title, record(i).Meldeschluessel, record(i).Meldezeitraum_Beginn, record(i).Meldezeitraum_Ende])).toEqual([['Ende der Beschäftigung, 01.02.2027 bis 28.02.2027', '0010', '2027-02-01', '2027-02-28']])

    const wrong = firm({ start: '2027-02-01' })
    wrong.send('2027-02-10')
    wrong.change({ start: '2027-02-08' }, '2027-02-01')
    expect(wrong.open('2027-02-11').map((i) => [i.title, record(i).Meldeschluessel])).toEqual([['Stornierung: Beschäftigung, ab 01.02.2027', '9010'], ['Beschäftigung, ab 08.02.2027', '0010']])
    wrong.send('2027-02-11')
    expect(wrong.list('2027-02-12')).toEqual([])
  })
  test('parental leave, care leave and a severe disability with begin and end', () => {
    const f = firm()
    setAbsence(w.db, f.clientId, { employeeId: f.employeeId, kind: 'parental', start: '2027-02-01', end: '2027-03-31' })
    f.change({ disability: { degree: 60, equal: false, until: null } }, '2027-02-10')
    expect(f.open('2027-02-15').map((i) => [record(i).Meldeschluessel, record(i).Meldezeitraum_Beginn, record(i).Meldezeitraum_Ende])).toEqual([['0028', '2027-02-01', null], ['0030', '2027-02-10', null]])
    f.send('2027-02-15')
    expect(f.open('2027-03-31').map((i) => [record(i).Meldeschluessel, record(i).Meldezeitraum_Ende])).toEqual([['0028', '2027-03-31']])
  })
  test('who does not belong to the fund after all is taken back', () => {
    const f = firm({ start: '2027-02-01' })
    f.send('2027-02-10')
    f.change({ construction: { ...newConstruction(), staff: 'none' } }, '2027-02-01')
    expect(f.open('2027-02-12').map((i) => record(i).Meldeschluessel)).toEqual(['9010'])
  })
})

describe('months (4.2, Anlage 3)', () => {
  test('pay, hours, days and leave of a worker', () => {
    const f = firm()
    // January 2027: 21 days × 8 h × 20.00.
    f.lock('2027-01')
    const [i] = f.open('2027-02-05')
    expect([i!.title, i!.gaps]).toEqual(['Monatsmeldung Januar 2027', []])
    expect(record(i!)).toMatchObject({ Meldeart: '01', Korrekturnummer: 0, Arbeitnehmernummer: '0000004711001', Abrechnungsmonat: '01', Abrechnungsjahr: '2027', Beschaeftigungstage: 30, Bruttolohn: '3360.00', Stunden_Gezahlt: '168.00', Bruttostundenlohn: '20.00', Urlaubstage_Gewaehrt: 0, Urlaubsverguetung_Gewaehrt: '0.00' })
    expect(group(i!)).toMatchObject({ '@bkn': '81004711', '@bbnr': '99000100' })
    expect(fundReport(w.db, f.client(), '2027-01')!.totals.gross).toBe(3_360_00)
    // Five days out of ten of last year with 1,500.00: half of the money, and 16 days of work.
    const away = firm()
    saveHolidayCarry(w.db, away.client(), away.employeeId, 2027, { lastDays: 10, lastPay: 1_500_00, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 })
    setAbsence(w.db, away.clientId, { employeeId: away.employeeId, kind: 'vacation', start: '2027-01-11', end: '2027-01-15' })
    away.lock('2027-01')
    expect(record(away.open('2027-02-05')[0]!)).toMatchObject({ Bruttolohn: '3310.00', Stunden_Gezahlt: '128.00', Urlaubstage_Gewaehrt: 5, Urlaubsverguetung_Gewaehrt: '750.00' })
  })
  test('hours without pay carry 12.5 per cent of the hourly pay (§ 8 No. 5 BRTV)', () => {
    const f = firm()
    f.lock('2027-01', [{ nr: '6001', quantity: 40 }])
    expect(record(f.open('2027-02-05')[0]!)).toMatchObject({ Bruttolohn: '2560.00', Stunden_Gezahlt: '128.00', Ausfallstunden_SKUG: '40.00', MUV_SKUG: '100.00' })
  })
  test('a recalculated month goes out again with the next number, an unchanged one does not', () => {
    const f = firm()
    f.lock('2027-01')
    f.send('2027-02-05')
    expect(f.list('2027-02-06')).toEqual([])
    f.change({ lastName: 'Neumann' }, '2027-01-15')
    expect(f.list('2027-02-06')).toEqual(['Persönliche Angaben'])
    f.send('2027-02-06')
    f.change({ salary: 21_00 }, '2027-01-01')
    f.lock('2027-02')
    const [january, february] = f.open('2027-03-05')
    expect([january!.title, record(january!).Korrekturnummer, record(january!).Bruttolohn]).toEqual(['Monatsmeldung Januar 2027, 1. Berichtigung', 1, '3528.00']) // 168 × 21.00
    expect([february!.title, record(february!).Korrekturnummer]).toEqual(['Monatsmeldung Februar 2027', 0])
  })
  test('a training: every month, passed or broken off, with the days of leave of the year', () => {
    const kind = { kind: 'trainee' as const, personGroup: '102', payKind: 'salary' as const, salary: 1_122_00 }
    const month = (own: Partial<RecordInput>) => {
      const f = firm({ ...kind, ...own })
      setAbsence(w.db, f.clientId, { employeeId: f.employeeId, kind: 'vacation', start: '2027-01-11', end: '2027-01-13' })
      f.lock('2027-01')
      const r = f.open('2027-02-05').map(record).find((x) => x.Meldeart)!
      return [r.Meldeart, r.Bruttolohn, r.Urlaubstage_Gewaehrt, r.Beschaeftigungstage]
    }
    expect(month({})).toEqual(['50', '1122.00', 0, 0])
    expect(month({ end: '2027-01-31', endReason: 'training' })).toEqual(['52', '1122.00', 3, 0])
    expect(month({ end: '2027-01-31', endReason: 'employee' })).toEqual(['51', '1122.00', 3, 0])
  })
  test('leave paid out before partial retirement is a report of its own beside the month (kind 22)', () => {
    const f = firm({ birthDate: '1968-05-10', partialRetirement: { ...newPartialRetirement('2027-01-01', '2028-01-01', '2028-12-31', 40), security: 'Bürgschaft', shown: '2027-01-01' } })
    saveHolidayCarry(w.db, f.client(), f.employeeId, 2027, { lastDays: 6, lastPay: 1_140_00, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 })
    f.lock('2027-01', [{ nr: '1502', quantity: 4 }])
    const [month, leave] = f.open('2027-02-05')
    expect([month!.title, record(month!).Meldeart, record(month!).Urlaubstage_Gewaehrt, record(month!).Urlaubsverguetung_Gewaehrt]).toEqual(['Monatsmeldung Januar 2027', '01', 0, '0.00'])
    // 4 of 6 days: 760.00 × 12.5 ÷ 14.25.
    expect([leave!.title, leave!.gaps]).toEqual(['Urlaubsabgeltung vor Altersteilzeit Januar 2027', []])
    expect(record(leave!)).toMatchObject({ Meldeart: '22', Korrekturnummer: 0, Abrechnungsmonat: '01', Beschaeftigungstage: 0, Bruttolohn: '0.00', Stunden_Gezahlt: '0.00', Urlaubstage_Gewaehrt: 4, Urlaubsverguetung_Gewaehrt: '666.67' })
    const g = f.groups('2027-02-05').find((x) => x.title === 'Monatsmeldungen der Sozialkasse')!
    expect([g.items.length, checkXmlFile('fund', withApproval(g.text, approval), true)]).toEqual([2, []])
    f.send('2027-02-05')
    expect(f.list('2027-02-06')).toEqual([])
    // Another hourly pay changes the month alone; a corrected account changes the leave alone.
    f.change({ salary: 21_00 }, '2027-01-01')
    saveHolidayCarry(w.db, f.client(), f.employeeId, 2027, { lastDays: 6, lastPay: 1_710_00, days: 0, gross: 0, minimum: 0, takenDays: 0, takenPay: 0 })
    f.lock('2027-02')
    expect(f.open('2027-03-05').map((i) => [i.title, record(i).Korrekturnummer, record(i).Urlaubsverguetung_Gewaehrt])).toEqual([
      ['Monatsmeldung Januar 2027, 1. Berichtigung', 1, '0.00'], ['Urlaubsabgeltung vor Altersteilzeit Januar 2027, 1. Berichtigung', 1, '1000.00'], ['Monatsmeldung Februar 2027', 0, '0.00'],
    ])
  })
  test('clerks have no monthly report', () => {
    const f = firm({ construction: { ...newConstruction(), staff: 'clerk', number: '0000004711002' } })
    f.lock('2027-01')
    expect(f.list('2027-02-05')).toEqual([])
  })
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
/** A file from the fund (procedure UKR, schemas 1.2.1). */
const fromFund = (body: string, day = '2027-03-05T04:00:00') => readAnswers(new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?><SVTOAG xmlns="meldeverfahren.soka-bau.de" xmlns:s="SV-Basis://XMLSchema/1.0" xmlns:f="http://www.soka-bau.de/nmk/validierung/FFI" xmlns:b="http://www.soka-bau.de/nmk/validierung/BPF" xmlns:v="vortragswerte.meldeverfahren.soka-bau.de"><SendungHeaderSVTOAG version="1.2.1"><Vorlaufsatz><Verfahrensmerkmal>UKR</Verfahrensmerkmal><Absender>74876566</Absender><Empfaenger>99000100</Empfaenger><Datum_Erstellung>${day}</Datum_Erstellung><Dateifolgenummer>000007</Dateifolgenummer></Vorlaufsatz></SendungHeaderSVTOAG><Sendungs_Body>${body}</Sendungs_Body></SVTOAG>`))
const reply = ({ ffi = '', bpf = '', vtw = '' }, day?: string) => fromFund(`<Verfahren><tec_rueckmeldungen/><ffi_rueckmeldungen>${ffi}</ffi_rueckmeldungen><bpf_rueckmeldungen>${bpf}</bpf_rueckmeldungen><vtw_rueckmeldungen>${vtw}</vtw_rueckmeldungen></Verfahren>`, day)
const changed = (id: string, ...values: [string, string][]) => `<ergebnisBPF datengruppe_uuid="${uuid(1)}" meldung_uuid="${id}"><b:bestandsAenderung><b:datengruppe berater="81004711" mandant="1"><b:meldung><b:fuerBetrieb>81004711</b:fuerBetrieb><b:personalNr>1</b:personalNr><b:meldesatz>x</b:meldesatz>${values.map(([field, value]) => `<b:aenderung><b:aenderungsFeld>${field}</b:aenderungsFeld><b:neuerWert>${value}</b:neuerWert></b:aenderung>`).join('')}</b:meldung></b:datengruppe></b:bestandsAenderung></ergebnisBPF>`

describe('what the fund sends back (Anlage 4)', () => {
  test('its number for somebody new replaces the provisional one, and nothing is reported again', () => {
    const f = firm({ start: '2027-02-01', construction: newConstruction() })
    const [id] = f.open('2027-02-10').map((i) => i.id)
    f.send('2027-02-10')
    const file = reply({ bpf: changed(id!, ['ARBEITNEHMERNUMMER', '0471100123456']) }, '2027-02-10T12:00:00')
    expect(file.breaches).toEqual([])
    expect(importAnswers(w.db, f.client(), file, 1)).toMatchObject({ added: 1, others: 0 })
    const [view] = answerViews(w.db, f.client())
    expect(view).toMatchObject({ state: 'open', title: 'Arbeitnehmernummer von der Sozialkasse', facts: [['Arbeitnehmernummer', '0471100123456']], options: [{ key: 'number', label: 'Nummer übernehmen' }] })
    decideAnswer(w.db, f.client(), view!.id, 'number', 1)
    expect(employee(w.db, f.clientId, f.employeeId).construction!.number).toBe('0471100123456')
    expect(f.list('2027-02-20')).toEqual([])
  })
  test('other values for a month are shown, nothing is taken over', () => {
    const f = firm()
    f.lock('2027-01')
    const [id] = f.open('2027-02-05').map((i) => i.id)
    f.send('2027-02-05')
    importAnswers(w.db, f.client(), reply({ bpf: changed(id!, ['GEWAEHRTE_URLAUBSTAGE', '2']) }), 1)
    expect(answerViews(w.db, f.client())).toMatchObject([{ title: 'Sozialkasse rechnet mit anderen Werten', facts: [['Gewährte Urlaubstage', '2']], options: [] }])
  })
  test('a record it cannot use is open again; when the whole group has to come again, all of its records are', () => {
    const f = firm({ start: '2027-01-01' })
    f.lock('2027-01')
    f.lock('2027-02')
    const months = f.open('2027-03-04').filter((i) => i.about.month)
    f.send('2027-03-04')
    expect(f.list('2027-03-05')).toEqual([])
    const refused = (id: string, all: boolean) => reply({ ffi: `<f:ergebnisFFI><f:datengruppe status="${all ? 'datengruppeKomplettNeuLiefern' : 'meldesatzNeuLiefern'}" statusCode="${all ? '002' : '001'}" berater="81004711" mandant="1"><f:meldung><f:fuerBetrieb>81004711</f:fuerBetrieb><f:personalNr>1</f:personalNr><f:meldesatz>URMEL id=${id}</f:meldesatz><f:fehler><f:fehlernummer>4711</f:fehlernummer><f:fehlertext>Der Lohn ist unklar</f:fehlertext><f:fehlerFelder><f:feldName>Bruttolohn</f:feldName></f:fehlerFelder></f:fehler></f:meldung></f:datengruppe></f:ergebnisFFI>` })
    const one = refused(months[0]!.id, false)
    expect(one.breaches).toEqual([])
    importAnswers(w.db, f.client(), one, 1)
    expect(answerViews(w.db, f.client())).toMatchObject([{ title: 'Sozialkasse kann eine Meldung nicht verwenden', facts: [['4711', 'Der Lohn ist unklar: Bruttolohn']] }])
    // Under another id, still the first report of that month.
    expect(f.open('2027-03-05').map((i) => [i.title, record(i).Korrekturnummer, i.id === months[0]!.id])).toEqual([['Monatsmeldung Januar 2027', 0, false]])
    f.send('2027-03-05')
    const [again] = sentRecords(w.db, f.clientId, 'fund').filter((r) => r.about?.month === '2027-02').map((r) => r.id)
    importAnswers(w.db, f.client(), refused(again!, true), 1)
    expect(f.open('2027-03-06').filter((i) => i.about.month).map((i) => i.title)).toEqual(['Monatsmeldung Februar 2027'])
  })
  test('the holiday account of the job before becomes the carry forward', () => {
    // Earned 12 days and 2,137.50 (14.25 % of 15,000), taken 5 days for 890.00: open 7 days and 1,247.50.
    const account = `<ergebnisVTW><v:DATENLIEFERUNG ERSTELLUNGSDATUM="20270305"><v:DATENGRUPPE BKN="81004711" FIRMENNAME="Bau"><v:VOMEL DATENSATZ_UUID="${uuid(9)}"><v:ARBEITNEHMER ANNR="0471100123456" FAMILIENNAME="Muster" VORNAME="Kim"/><v:PERSONALNUMMER>1</v:PERSONALNUMMER><v:LETZTERGEMELDETERMONAT MONAT="05" JAHR="2027"/><v:BESCHAEFTIGUNGSTAGE>150</v:BESCHAEFTIGUNGSTAGE><v:BRUTTOLOHN>15000.00</v:BRUTTOLOHN><v:ANSPRUCHURLAUBSTAGEKUMULIERT>12</v:ANSPRUCHURLAUBSTAGEKUMULIERT><v:ANSPRUCHURLAUBSVERGUETUNGKUMULIERT>2137.50</v:ANSPRUCHURLAUBSVERGUETUNGKUMULIERT><v:WAEHRUNGSKENNZEICHEN>EUR</v:WAEHRUNGSKENNZEICHEN>${['KRANK', 'SKUG', 'KUG'].map((k) => `<v:AUSFALLSTUNDEN${k}LJ>0</v:AUSFALLSTUNDEN${k}LJ><v:ANSPRUCHAUSFALL${k === 'KRANK' ? 'STUNDENKRANK' : k}LJ>0</v:ANSPRUCHAUSFALL${k === 'KRANK' ? 'STUNDENKRANK' : k}LJ>`).join('')}<v:GEWAEHRTEURLAUBSTAGELJ>5</v:GEWAEHRTEURLAUBSTAGELJ><v:GEWAEHRTEURLAUBSVERGUETUNGLJ>890.00</v:GEWAEHRTEURLAUBSVERGUETUNGLJ><v:URLAUBSTAGELJ>7</v:URLAUBSTAGELJ><v:URLAUBSVERGUETUNGLJ>1247.50</v:URLAUBSVERGUETUNGLJ><v:URLAUBSTAGEVJ>2</v:URLAUBSTAGEVJ><v:URLAUBSVERGUETUNGVJ>400.00</v:URLAUBSVERGUETUNGVJ><v:ANSPRUCHAUSFALLKRANKVJ>0</v:ANSPRUCHAUSFALLKRANKVJ><v:URLAUBSVERGUETUNGVVJ>0</v:URLAUBSVERGUETUNGVVJ><v:URLAUBSTAGEVVJ>0</v:URLAUBSTAGEVVJ><v:AUSTRITTSDATUM>20270531</v:AUSTRITTSDATUM></v:VOMEL></v:DATENGRUPPE></v:DATENLIEFERUNG></ergebnisVTW>`
    const f = firm({ start: '2027-06-01', construction: newConstruction() })
    const file = reply({ vtw: account })
    expect(file.breaches).toEqual([])
    importAnswers(w.db, f.client(), file, 1)
    const [view] = answerViews(w.db, f.client())
    expect(view).toMatchObject({ title: 'Urlaubskonto bei der Sozialkasse', options: [{ key: 'carry', label: 'Als Vortrag übernehmen' }, { key: 'number' }] })
    decideAnswer(w.db, f.client(), view!.id, 'carry', 1)
    const { account: a } = holidayAccounts(w.db, f.client(), 2027)[0]!
    expect([a.open, a.lastOpen]).toEqual([{ days: 7, pay: 1_247_50 }, { days: 2, pay: 400_00 }])
    // Where the amounts do not add up, nobody guesses which of them is the claim.
    expect(carryOf({ ...fund, open: { days: 7, pay: 1_000_00 } })).toBeNull()
    expect(carryOf(fund)).toEqual({ lastDays: 2, lastPay: 400_00, days: 150, gross: 15_000_00, minimum: 0, takenDays: 5, takenPay: 890_00 })
  })
  test('a record that failed at the Annahmestelle is open again', () => {
    const f = firm({ start: '2027-02-01' })
    const [id] = f.open('2027-02-10').map((i) => i.id)
    f.send('2027-02-10')
    const file = fromFund(`<Verarbeitungsergebnis><Fehlermeldungen><Datensatzabweisung><Dateifolgenummer_Original>000001</Dateifolgenummer_Original><Kernpruefung><Datensatz_ID>${id}</Datensatz_ID><BBNR>99000100</BBNR><Fehler><s:Code>UKV0001</s:Code><s:Text>Das Geburtsdatum fehlt</s:Text></Fehler></Kernpruefung></Datensatzabweisung></Fehlermeldungen></Verarbeitungsergebnis>`, '2027-02-10T10:00:00')
    expect(file.breaches).toEqual([])
    importAnswers(w.db, f.client(), file, 1)
    expect(f.list('2027-02-11')).toEqual(['Beschäftigung, ab 01.02.2027'])
  })
})
const fund: FundAccount = { month: '2027-05', days: 150, gross: 15_000_00, earned: { days: 12, pay: 2_137_50 }, minimum: 0, taken: { days: 5, pay: 890_00 }, open: { days: 7, pay: 1_247_50 }, last: { days: 2, pay: 400_00 }, older: { days: 0, pay: 0 }, left: '2027-05-31' }

describe('the files', () => {
  test('one for people, one for months, both valid with and without the numbers of the program', () => {
    const f = firm({ start: '2027-01-01', construction: newConstruction() })
    f.lock('2027-01')
    const files = f.groups('2027-02-05').filter((g) => g.procedure === 'fund')
    expect(files.map((g) => [g.title, g.receiver, g.items.length, g.findings])).toEqual([['Stammdaten der Sozialkasse', '74876566', 1, []], ['Monatsmeldungen der Sozialkasse', '74876566', 1, []]])
    for (const g of files) {
      expect(checkXmlFile('fund', g.text)).toEqual([])
      const own = withApproval(g.text, approval)
      expect([checkXmlFile('fund', own, true), own.includes('software="S1234567"')]).toEqual([[], true])
    }
  })
  test('the fund gets every notice of its people with both numbers, the insurer without them (§ 110 Abs. 5 SGB IV)', () => {
    const f = firm({ start: '2027-01-01' })
    const copy = f.notices('2027-01-10')
    expect(copy.map((i) => [i.title, i.receiver, i.gaps])).toEqual([[expect.stringContaining('(Sozialkasse)'), '74876566', []]])
    const [g] = svGroups(w.db, f.client(), copy, '2027-01-10T08:00:00')
    expect([g!.findings, checkSvFile(withApproval(g!.text, approval), '2027-01-10').findings]).toEqual([[], []])
    expect(g!.text).toContain('AGTGE')
    expect(g!.text).toContain('DBGE')
    expect(g!.text).toContain('0000004711001')
    const [toInsurer] = svGroups(w.db, f.client(), f.all('2027-01-10').filter((i) => i.procedure === 'notices'), '2027-01-10T08:00:00')
    expect([toInsurer!.text.includes('DBGE'), toInsurer!.findings]).toEqual([false, []])
    f.send('2027-01-10')
    expect(f.notices('2027-01-11')).toEqual([])
    // Another start: what the fund has got is withdrawn there too.
    submitNotice(w.db, f.client(), w.db.value<number>("SELECT id FROM payNotices WHERE clientId = ? AND state = 'open'", [f.clientId])!, { ticket: null, date: '2027-01-11', userId: 1 })
    f.change({ start: '2027-01-04' }, '2027-01-01')
    expect(f.notices('2027-01-12').map((i) => [i.title, i.about.cancels ?? false])).toEqual([['Stornierung, Anmeldung: Beginn der Beschäftigung (Sozialkasse)', true], ['Anmeldung: Beginn der Beschäftigung (Sozialkasse)', false]])
    expect(f.groups('2027-01-12').find((x) => x.procedure === 'fundNotices')!.findings).toEqual([])
    expect((['10', '30', '50', '17', '20', '37', '92'] as const).map(fundWants)).toEqual([true, true, true, false, false, false, false])
  })
  test('the rest of leave goes out on demand (4.2.4)', () => {
    setSystemTime(new Date('2027-02-10T08:00:00'))
    const f = firm()
    saveRequest(w.db, f.client(), { employeeId: f.employeeId, kind: 'fundRest', start: '2027-01-01', end: '2027-01-31', data: { days: 4, pay: 612_40 } }, 1)
    const [i] = f.open('2027-02-10')
    expect(record(i!)).toMatchObject({ Korrekturnummer: 0, Meldezeitraum_Beginn: '2027-01-01', Restanspruchstage: 4, Restanspruchsbetrag: '612.40' })
    const [g] = f.groups('2027-02-10')
    expect([g!.title, checkXmlFile('fund', withApproval(g!.text, approval), true)]).toEqual(['Resturlaub der Sozialkasse', []])
  })
})
