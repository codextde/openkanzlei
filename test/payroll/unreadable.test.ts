/** What an import brought may be broken: the pages stay, the row is named and its content is left out. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { claims, saveCase, submitClaim } from '../../src/server/modules/payroll/shortTime.ts'
import { type FileProcedure, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const firm = async (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', birthDate: '1985-06-07', sex: 'w', svNumber: '15070685C108', birthPlace: 'Ulm', birthCountry: 'DE', street: 'Weg 1', zip: '89073', city: 'Ulm', activityKey: '333222211', ...record }, settings: { companyNumber: '12345671', payerNumber: '10700001' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
  await w.call('hr.addAbsence', { clientId: client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-01-12', end: '2026-01-16' })
  p.lock('2026-01')
  const items = (month: string, procedure: FileProcedure) => svItems(w.db, client, month, '2026-12-30T10:00:00').filter((i) => i.procedure === procedure)
  const send = (month: string, procedure: FileProcedure) => {
    const item = items(month, procedure)[0]!
    writeSvFile(w.db, client, month, { procedure, receiver: item.receiver }, 1)
    return item
  }
  const refund = (id: string) => importAnswers(w.db, client, readAnswers(latin1Bytes(answerFile('KKSAG', [svLine({ name: 'DSRA', values: { ...frame('AAGER'), bbnrag: '12345671', gd: 1, kennzst: 'N', 'ds-id': id, DBRA: [{ 'ezeit-vom': '2026-01-12', 'ezeit-bis': '2026-01-16', 'beb-u': 600_00, 'feb-u': 0, gab: '15', kennf: 3 }], DBAP: [{ 'anr-ap': 'W', 'name-ap': 'Muster', 'tel-ap': '1', name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], DBNA: [name('Heide', 'Karla')] } })]))), 1)
  const pages = async () => ({
    answers: await w.call('payroll.answers', { clientId: client.id }), levies: await w.call('payroll.levyClaims', { clientId: client.id, year: 2026 }), files: await w.call('payroll.svFiles', { clientId: client.id, month: '2026-01' }), notices: await w.call('payroll.notices', { clientId: client.id }),
  })
  return { ...p, client, items, send, refund, pages }
}
const broken = ['{broken', '{}', '[]', 'null', '7', '[{"id":1}]', '{"kind":"refund"}', '{"kind":"none"}']

describe('rows that cannot be read', () => {
  test('an answer: named, without a proposal, and gone from the open ones by „Erledigt“', async () => {
    const p = await firm()
    const { id } = p.send('2026-01', 'refund')
    p.refund(id)
    expect((await p.pages()).levies[0].decision).toBe('none')
    for (const data of broken) {
      w.db.run('UPDATE payAnswers SET data = ? WHERE clientId = ?', [data, p.client.id])
      const { answers, levies } = await p.pages()
      expect(answers).toMatchObject([{ who: 'Karla Heide', title: 'Rückmeldung nicht lesbar', state: 'open', options: [], hint: 'Der Inhalt ist beschädigt. Bitte die Datei der Annahmestelle noch einmal einlesen.' }])
      expect(levies[0].decision).toBeNull()
    }
    expect(() => decideAnswer(w.db, p.client, answerViews(w.db, p.client)[0]!.id, 'pay', 1)).toThrow('nicht lesbar')
    decideAnswer(w.db, p.client, answerViews(w.db, p.client)[0]!.id, null, 1)
    expect(answerViews(w.db, p.client)[0]).toMatchObject({ title: 'Rückmeldung nicht lesbar', state: 'noted' })
  })
  test('reading the file again brings the answer back', async () => {
    const p = await firm()
    const { id } = p.send('2026-01', 'refund')
    p.refund(id)
    w.db.run("UPDATE payAnswers SET data = '{broken' WHERE clientId = ?", [p.client.id])
    expect(p.refund(id)).toMatchObject({ added: 1, known: 0 })
    expect(p.refund(id)).toMatchObject({ added: 0, known: 1 })
    expect((await p.pages()).answers).toMatchObject([{ title: 'Erstattung nach dem AAG', state: 'open' }])
    w.db.run("UPDATE payAnswers SET data = '{broken', state = 'taken' WHERE clientId = ?", [p.client.id])
    expect(p.refund(id)).toMatchObject({ added: 0, known: 1 })
    expect((await p.pages()).answers).toMatchObject([{ title: 'Erstattung nach dem AAG', state: 'taken' }])
  })
  test('answers to sick notes do not stop the requests', async () => {
    const p = await firm()
    w.db.insert('payAnswers', { clientId: p.client.id, key: 'sickNote:x', kind: 'sickNote', reference: 'x', data: '{broken', createdAt: '2026-12-30T10:00:00Z' })
    const file = { clientId: p.client.id, sender: '12345671', number: 1, createdAt: '2026-12-29T10:00:00', receiver: '64672791' }
    w.db.insert('payFiles', { ...file, procedure: 'sickNote', content: JSON.stringify([{ id: 's', who: 'Karla Heide', title: 'Abruf', about: { what: 'sickNote', number: 1, start: '2026-12-21' } }]), text: '<?xml <broken' })
    w.db.insert('payFiles', { ...file, procedure: 'pensionNotices', content: JSON.stringify([{ id: 'k', who: 'Kasse', title: 'Konto', about: { what: 'account', key: '67450665' } }]), text: 'broken' })
    await w.call('payroll.svFiles', { clientId: p.client.id, month: '2026-12' })
    expect(answerViews(w.db, p.client)).toMatchObject([{ who: p.client.name, title: 'Rückmeldung nicht lesbar', day: '2026-12-30' }])
  })
  test('a file: listed without its records, still to be downloaded', async () => {
    const p = await firm()
    p.send('2026-01', 'refund')
    for (const content of [...broken.filter((b) => b !== '[]'), '[{"id":"a","who":"b","title":"c","about":{"what":"sickNote"}}]']) {
      w.db.run('UPDATE payFiles SET content = ? WHERE clientId = ?', [content, p.client.id])
      expect((await p.pages()).files.stored).toMatchObject([{ title: 'Erstattungsanträge (AAG)', count: null }])
    }
    w.db.run("UPDATE payFiles SET procedure = 'other', text = '<?xml <broken' WHERE clientId = ?", [p.client.id])
    const { stored } = (await p.pages()).files
    expect(stored).toMatchObject([{ title: 'Datei', count: null }])
    expect((await w.fetch(`payroll/${p.client.id}/sv-file/${stored[0].id}`)).status).toBe(200)
  })
  test('the list of a claim for Kurzarbeitergeld: missing, so a correction goes over the agency', () => {
    const p = person(w.db, { record: { salary: 2_500_00, taxClass: 3 } })
    const id = saveCase(w.db, p.client.id, null, { kind: 'normal', department: null, companyNumber: '99000014', kugNumber: 'K12345678', caseNumber: 'AA-1', agency: 'Agentur für Arbeit Musterstadt', council: false, start: '2026-02-01', end: '2026-04-30', note: null }, 1)
    p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
    submitClaim(w.db, p.client, id, '2026-02', '2026-03-10', 1)
    const claim = () => claims(w.db, p.client, '2026-02', '2026-02')[0]!
    expect(claim().list?.entries).toHaveLength(1)
    for (const list of ['{broken', '{}', '{"employed":1,"entries":[null]}']) {
      w.db.run('UPDATE payShortTimeClaims SET list = ? WHERE caseId = ?', [list, id])
      expect(claim()).toMatchObject({ state: 'submitted', list: null })
    }
  })
  test('answers on a claim: asked for again instead of guessed', async () => {
    const p = await firm()
    const note = { workedFirstDay: false, cause: 'workAccident', ban: 'doctor' } as const
    const save = () => w.call('payroll.saveClaimNote', { clientId: p.client.id, employeeId: p.employeeId, month: '2026-01', kind: 'sick', start: '2026-01-12', note })
    await save()
    expect(p.items('2026-01', 'refund')[0]).toMatchObject({ gaps: [], claim: { note } })
    for (const data of ['{broken', '[]', '{"cause":"other"}']) {
      w.db.run('UPDATE payClaimNotes SET data = ? WHERE clientId = ?', [data, p.client.id])
      expect((await p.pages()).files.waiting.filter((i: { claim: unknown }) => i.claim)).toMatchObject([{ gaps: ['Angaben zum Antrag, die gespeicherten sind nicht lesbar'], claim: { kind: 'sick' } }])
    }
    await save()
    expect(p.items('2026-01', 'refund')[0]!.gaps).toEqual([])
  })
})
