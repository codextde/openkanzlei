/** The insurer in charge, asked at the GKV-Spitzenverband (§ 28a Abs. 3e SGB IV). Expected values: Grundsätze zum elektronischen Abruf der zuständigen Krankenkasse of 16 March 2023, 1.3, 1.5, 3 and 4, and their Anlagen 1 and 2. */
import { beforeAll, expect, test } from 'bun:test'
import { XMLParser } from 'fast-xml-parser'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { answerSchemas, readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { writeXml } from '../../src/core/payroll/xmlSchema.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { employee } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name, sickNoteFile } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', svNumber: '15070685C108', birthDate: '1985-06-07', start: '2027-01-01', sex: 'w', ...record }, settings: { companyNumber: '12345671' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const clientId = p.client.id
  const call = (proc: string, input = {}) => w.call(`payroll.${proc}`, { clientId, ...input })
  const files = async () => {
    const { groups, waiting } = await call('svFiles', { month: '2027-01' })
    return { group: groups.find((g: { procedure: string }) => g.procedure === 'membership'), waiting: waiting.filter((x: { what: string }) => x.what.includes('Krankenkasse')).map((x: { gaps: string[] }) => x.gaps) }
  }
  const read = (file: string) => importAnswers(w.db, getClient(w.db, clientId), readAnswers(latin1Bytes(file)), 1)
  const answers = () => call('answers')
  return { ...p, clientId, call, files, read, answers, ask: (data: object, start = '2027-01-04') => call('saveRequest', { employeeId: p.employeeId, kind: 'membership', start, end: start, data }) }
}
const answer = (member: '1' | '2', insurer?: string) =>
  writeXml(answerSchemas.membership, {
    '@Versionsnummer': '1.0.0',
    SendungsHeaderSVTOAG: { '@Versionsnummer': '1.0.0', Vorlaufsatz: { Verfahrensmerkmal: 'RZK', Absendernummer: '93121302', Empfaengernummer: '12345671', Datum_Erstellung: '2027-01-05T08:00:00', Dateifolgenummer: '000001' } },
    Sendungs_Body: { Verfahren: { Angabe_Mitgliedschaft_KK: [{
      '@Versionsnummer': '1.0.0', Steuerungsdaten: { Absendernummer: '93121302', Empfaengernummer: '12345671', Datum_Erstellung: '2027-01-05T08:00:00', Datensatz_ID: 'a'.repeat(32), Aktenzeichen_Verursacher: '1' },
      Angaben_AG: { BBNR_VU: '12345671' }, Angaben_Person: { Versicherungsnummer: '15070685C108' }, Mitgliedschaft_Krankenkasse: member, BBNR_KK: insurer ?? null,
    }] } },
  })

test('for a notice only after the person was asked, for a sick note at once', async () => {
  const p = make({ insurer: null })
  const id = await p.ask({ reason: '1', asked: false })
  expect(await p.files()).toEqual({ group: undefined, waiting: [['Der Mitarbeiter wurde gefragt und hat keine oder nur unvollständige Angaben gemacht']] })
  await p.call('saveRequest', { id, employeeId: p.employeeId, kind: 'membership', start: '2027-01-04', end: '2027-01-04', data: { reason: '1', asked: true } })
  const { group } = await p.files()
  expect([group.receiver, group.receiverName, group.findings]).toEqual(['93121302', 'GKV-Spitzenverband', []])
  const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [await p.call('writeSvFile', { month: '2027-01', procedure: 'membership', receiver: '93121302' })])!
  expect(checkXmlFile('membership', text)).toEqual([])
  const { SendungHeaderAGTOSV: head, Sendungs_Body: body } = new XMLParser({ removeNSPrefix: true, parseTagValue: false }).parse(text).AGTOSV
  expect(head.Vorlaufsatz).toMatchObject({ Verfahrensmerkmal: 'AZK', Absendernummer: '12345671', Empfaengernummer: '93121302' })
  expect(body.Abfrage_Mitgliedschaft_KK).toMatchObject({ Steuerungsdaten: { Absendernummer: '12345671', Empfaengernummer: '93121302', Aktenzeichen_Verursacher: '1' }, Angaben_AG: { BBNR_VU: '12345671' }, Angaben_Person: { Versicherungsnummer: '15070685C108' } })
  const other = make()
  await other.ask({ reason: '2' })
  expect((await other.files()).waiting).toEqual([])
})
test('without an insurance number that is asked for first', async () => {
  const p = make({ svNumber: null, birthPlace: 'Ulm', birthCountry: 'DE' })
  await p.ask({ reason: '2' })
  expect((await p.files()).waiting).toEqual([['Versicherungsnummer, sie wird vorher bei der Rentenversicherung abgefragt']])
})
test('the answer names the insurer, from the day it was asked for', async () => {
  const p = make()
  await p.ask({ reason: '1', asked: true })
  expect(p.read(answer('1', '67450665'))).toMatchObject({ added: 1 })
  const [known] = await p.answers()
  expect([known.title, known.hint, known.options]).toEqual(['Zuständige Krankenkasse', 'Das steht schon so im Programm.', []])
  const q = make({ insurer: null })
  await q.ask({ reason: '1', asked: true })
  q.read(answer('1', '67450665'))
  const [a] = await q.answers()
  expect(a.options).toEqual([{ key: 'insurer', label: 'Beim Mitarbeiter eintragen, ab 04.01.2027' }])
  await q.call('decideAnswer', { id: a.id, option: 'insurer' })
  expect([employee(w.db, q.clientId, q.employeeId, '2027-01-03').insurer, employee(w.db, q.clientId, q.employeeId, '2027-01-04').insurer]).toEqual([null, '67450665'])
})
test('nobody found: further enquiries are the duty of the employer', async () => {
  const p = make({ insurer: null })
  await p.ask({ reason: '1', asked: true })
  p.read(answer('2'))
  const [a] = await p.answers()
  expect([a.facts, a.options]).toEqual([[['Ergebnis', 'Keine Mitgliedschaft gefunden']], []])
  expect(a.hint).toContain('beim Mitarbeiter')
})
test('an insurer that is not in charge leads to the query', async () => {
  const p = make()
  p.read(answerFile('KKSAG', [svLine({ name: 'DSKK', values: { ...frame('DEUEV'), vsnr: '15070685C108', bbnrag: '12345671', gd: 4, 'ds-id': 'm1', DBNA: [name('Heide', 'Karla')], DBMB: [{ kennzst: 'N', mgst: 'N', zrbm: '2027-01-01' }] } })]))
  const [a] = await p.answers()
  expect(a.options).toEqual([{ key: 'query', label: 'Zuständige Krankenkasse abfragen' }])
  await p.call('decideAnswer', { id: a.id, option: 'query' })
  // The rule for notices: the person comes first.
  expect((await p.files()).waiting).toHaveLength(1)
  const q = make()
  q.read(sickNoteFile({ id: 's1', reference: 'x', mark: '1', asked: '2027-01-04' }))
  const [s] = await q.answers()
  await q.call('decideAnswer', { id: s.id, option: 'query' })
  expect(await q.files()).toMatchObject({ group: { findings: [] }, waiting: [] })
})

test('a payer of pensions may ask too, under its own number (§ 202 SGB V; 1.4, Anlage 1 no. 12)', async () => {
  const p = make({ kind: 'companyPension', insurer: null, salary: 0, birthDate: '1960-02-11', svNumber: '15070685C108' })
  expect((await p.call('requests')).people).toMatchObject([{ pensioner: true }])
  await p.ask({ reason: '1', asked: true })
  expect((await p.files()).waiting).toEqual([['Zahlstellennummer']])
  saveClientSetting(w.db, p.clientId, 'payroll', { ...payrollSettings(getClient(w.db, p.clientId)), payerNumber: '10700014' })
  expect((await p.files()).group.findings).toEqual([])
  const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [await p.call('writeSvFile', { month: '2027-01', procedure: 'membership', receiver: '93121302' })])!
  expect(new XMLParser({ removeNSPrefix: true, parseTagValue: false }).parse(text).AGTOSV.Sendungs_Body.Abfrage_Mitgliedschaft_KK.Angaben_AG).toEqual({ BBNR_VU: '10700014' })
})
