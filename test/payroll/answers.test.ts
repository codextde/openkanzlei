/** Answers of the insurers go to their record and change nothing until somebody takes them over. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { formatEuro } from '../../src/core/money.ts'
import { newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { type FieldValues, latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { type AnswerView, answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { listPensionNotices, refreshPensionNotices } from '../../src/server/modules/payroll/pensionNotices.ts'
import { changeEmployee, employee } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type SvItem, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name, sickNoteFile } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const firm = (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', birthDate: '1985-06-07', sex: 'w', svNumber: '15070685C108', birthPlace: 'Ulm', birthCountry: 'DE', street: 'Weg 1', zip: '89073', city: 'Ulm', activityKey: '333222211', ...record }, settings: { companyNumber: '12345671', payerNumber: '10700001' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
  const read = (...lines: string[]) => importAnswers(w.db, client, readAnswers(latin1Bytes(answerFile('KKSAG', lines))), 1)
  const only = (): AnswerView => { const list = answerViews(w.db, client).filter((a) => a.state === 'open'); expect(list).toHaveLength(1); return list[0]! }
  const take = (option: string) => decideAnswer(w.db, client, only().id, option, 1)
  /** Writes the file an item goes out in, and gives the item. */
  const send = (month: string, procedure: SvItem['procedure']): SvItem => {
    const item = svItems(w.db, client, month, '2026-12-30T10:00:00').find((i) => i.procedure === procedure && !i.gaps.length)!
    writeSvFile(w.db, client, month, { procedure, receiver: item.receiver }, 1)
    return item
  }
  return { ...p, client, read, only, take, send, me: () => employee(w.db, client.id, p.employeeId, '2026-12-30') }
}
const people = { DBNA: [name('Heide', 'Karla')] }
const dskk = (gd: number, blocks: FieldValues, id = `kk${gd}`) => svLine({ name: 'DSKK', values: { ...frame('DEUEV'), vsnr: '15070685C108', bbnrag: '12345671', gd, 'ds-id': id, ...people, ...blocks } })
const total = (kv: number, month = '2026-11') => dskk(2, { DBBG: [{ kennzst: 'N', gaegkv: kv, gaegrv: 6200_00, gaegalv: 6200_00, egakv: 0, egarv: 0, egalv: 0, zrbg: `${month}-01`, zren: `${month}-30`, svtg: 30, kennzkvl: 'J', kennzrvl: 'N', kennzalvl: 'N' }] }, `kk${kv}`)

describe('reading a file', () => {
  test('over the upload: matched, kept once, and others are only counted', async () => {
    const p = firm()
    const foreign = total(5512_50).replaceAll('12345671', '87654322').replace('kk551250', 'kk551251')
    const send = async () => {
      const form = new FormData()
      form.set('file', new File([new Uint8Array(latin1Bytes(answerFile('KKSAG', [total(5512_50), foreign, dskk(4, { DBMB: [{ kennzst: 'N', mgst: 'J', zrbm: '2024-01-01' }] })])))], 'antwort.txt'))
      return (await w.fetch(`payroll/${p.client.id}/import/answers`, { method: 'POST', body: form })).json()
    }
    expect(await send()).toMatchObject({ added: 2, known: 0, others: 1, breaches: [] })
    expect(await send()).toMatchObject({ added: 0, known: 2 })
    const list = await w.call('payroll.answers', { clientId: p.client.id })
    expect(list.map((a: AnswerView) => [a.who, a.title])).toEqual([['Karla Heide', 'Mitgliedschaft'], ['Karla Heide', 'Beiträge bei mehreren Beschäftigungen']])
    const form = new FormData()
    form.set('file', new File(['Name;Betrag'], 'liste.csv'))
    const wrong = await w.fetch(`payroll/${p.client.id}/import/answers`, { method: 'POST', body: form })
    expect([wrong.status, JSON.stringify(await wrong.json())]).toEqual([400, expect.stringContaining('keine Rückmeldung')])
    form.set('file', new File(['<?xml version="1.0"?><SVTOAG><a></SVTOAG>'], 'antwort.xml'))
    const broken = await w.fetch(`payroll/${p.client.id}/import/answers`, { method: 'POST', body: form })
    expect([broken.status, ((await broken.json()) as { error: string }).error]).toEqual([400, 'Diese XML-Datei ist beschädigt oder unvollständig.'])
  })
  test('nobody fits: the answer waits for a person', async () => {
    const p = firm({ svNumber: null, firstName: 'Kim', lastName: 'Muster' })
    p.read(total(5512_50))
    expect(p.only()).toMatchObject({ employeeId: null, who: 'Karla Heide', options: [] })
    await w.call('payroll.assignAnswer', { clientId: p.client.id, id: p.only().id, employeeId: p.employeeId })
    expect(p.only().options.map((o) => o.label)).toEqual(['Für November 2026 übernehmen'])
  })
})

describe('taking an answer over', () => {
  test('a refused notice is open again, with the errors of the block', async () => {
    const p = firm({ start: '2026-01-01' })
    p.lock('2026-01')
    await w.call('payroll.notices', { clientId: p.client.id })
    const notice = p.send('2026-01', 'notices')
    const own = (await w.call('payroll.notices', { clientId: p.client.id })).find((n: { state: string }) => n.state === 'open')
    await w.call('payroll.submitNotice', { clientId: p.client.id, ids: [own.id], date: '2026-12-30', ticket: null })
    const line = svLine(notice.record as Parameters<typeof svLine>[0])
    p.read(`${line}DBFEDSME050 Staatsangehörigkeit fehlt`)
    const a = p.only()
    expect([a.title, a.facts, a.options]).toEqual([`Abgelehnt: ${notice.title}`, [['DSME050', 'Staatsangehörigkeit fehlt']], [{ key: 'reopen', label: 'Wieder öffnen' }]])
    const state = () => w.db.value<string>('SELECT state FROM payNotices WHERE id = ?', [own.id])
    expect(state()).toBe('submitted')
    p.take('reopen')
    expect([state(), answerViews(w.db, p.client)[0]!.state]).toEqual(['open', 'taken'])
    expect(() => decideAnswer(w.db, p.client, answerViews(w.db, p.client)[0]!.id, 'reopen', 1)).toThrow('erledigt')
  })
  test('insurance number of the Datenstelle', () => {
    const p = firm({ svNumber: null })
    const query = svItems(w.db, p.client, '2026-01', '2026-12-30T10:00:00').find((i) => i.about.what === 'number')!
    p.read(svLine({ name: 'DSVV', values: { ...frame('DEUEV'), kennzrm: 2, vsnr: '15070685C108', bbnrvu: '12345671', 'az-vu': String(query.about.number), 'ds-id': query.id, ...people, DBGB: [{ gbdt: '1985-06-07', ge: 'W', gbot: 'Ulm', gbld: 0 }], DBAN: [{ plz: '89073', ort: 'Ulm' }] } }))
    expect(p.me().svNumber).toBeNull()
    p.take('number')
    expect(p.me().svNumber).toBe('15070685C108')
  })
  test('totals of several jobs replace nothing unseen', () => {
    const p = firm()
    const stored = () => JSON.parse(w.db.value<string>('SELECT data FROM payInsurerAnswers WHERE employeeId = ?', [p.employeeId]) ?? 'null')
    p.read(total(5512_50))
    expect(stored()).toBeNull()
    p.take('pay')
    expect(stored()).toEqual({ totalKv: 5512_50, totalRv: 6200_00, onceKv: null, onceRv: null, otherOnce: 0, days: 30 })
    p.read(total(5000_00))
    expect(p.only().facts).toContainEqual(['Bisher eingetragen', '5.512,50 € und 6.200,00 €'])
    p.take('pay')
    p.read(total(5000_00).replace('kk500000 ', 'kk500001 '))
    expect([stored().totalKv, p.only().hint, p.only().options]).toEqual([5000_00, 'Das steht schon so im Programm.', []])
  })
  test('the insurer asks for the monthly notice', () => {
    const p = firm()
    p.read(dskk(1, { DBMM: [{ kennzst: 'N', zrbg: '2026-10-01', zren: '2026-11-30' }] }))
    p.take('request')
    expect(w.db.all('SELECT kind, start, "end", state FROM payRequests WHERE employeeId = ?', [p.employeeId])).toEqual([{ kind: 'multi', start: '2026-10-01', end: '2026-11-30', state: 'open' }])
  })
  test('refund: the decision with its reason in words', () => {
    const p = firm()
    const line = svLine({ name: 'DSRA', values: { ...frame('AAGER'), vsnr: '15070685C108', bbnrag: '12345671', gd: 1, kennzst: 'N', 'ds-id': 'claim1', DBRA: [{ 'ezeit-vom': '2026-10-01', 'ezeit-bis': '2026-10-10', 'beb-u': 600_00, 'feb-u': 500_00, gab: '08', kennf: 2 }], DBAP: [{ 'anr-ap': 'W', 'name-ap': 'Muster', 'tel-ap': '1', name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], ...people } })
    p.read(line)
    const a = p.only()
    expect(a.facts).toEqual([['Entscheidung', 'Zum Teil erstattet'], ['Beantragt', '600,00 €'], ['Erstattet', '500,00 €'], ['Grund', 'Am ersten Tag der Arbeitsunfähigkeit wurde noch gearbeitet']])
    decideAnswer(w.db, p.client, a.id, null, 1)
    expect(answerViews(w.db, p.client)[0]).toMatchObject({ state: 'noted', options: [] })
  })
  test('the decision stands beside its claim', async () => {
    const p = firm()
    saveClientSetting(w.db, p.client.id, 'payroll', { ...payrollSettings(p.client), insurers: { '67450665': { u1: 80 } } })
    await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-01-12', end: '2026-01-16' })
    p.lock('2026-01')
    const item = p.send('2026-01', 'refund')
    p.read(svLine({ name: 'DSRA', values: { ...frame('AAGER'), bbnrag: '12345671', gd: 1, kennzst: 'N', 'ds-id': item.id, DBRA: [{ 'ezeit-vom': '2026-01-12', 'ezeit-bis': '2026-01-16', 'beb-u': 600_00, 'feb-u': 0, gab: '15', kennf: 3 }], DBAP: [{ 'anr-ap': 'W', 'name-ap': 'Muster', 'tel-ap': '1', name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], ...people } }))
    expect(p.only().facts[0]).toEqual(['Antrag', item.title])
    const decision = async () => (await w.call('payroll.levyClaims', { clientId: p.client.id, year: 2026 })).map((r: { decision: string }) => r.decision)
    expect(await decision()).toEqual(['none'])
  })
  test('a refund with another amount than claimed is no full one, whatever the file calls it', async () => {
    const p = firm()
    saveClientSetting(w.db, p.client.id, 'payroll', { ...payrollSettings(p.client), insurers: { '67450665': { u1: 80 } } })
    await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-01-12', end: '2026-01-16' })
    p.lock('2026-01')
    const claimed = () => w.call('payroll.levyClaims', { clientId: p.client.id, year: 2026 })
    const [{ refund }] = await claimed()
    const item = p.send('2026-01', 'refund')
    const answer = (n: number, amount: number) => p.read(svLine({ name: 'DSRA', values: { ...frame('AAGER'), bbnrag: '12345671', gd: 1, kennzst: 'N', 'ds-id': item.id, DBRA: [{ 'ezeit-vom': '2026-01-12', 'ezeit-bis': '2026-01-16', 'beb-u': amount, 'feb-u': amount, gab: '', kennf: 1 }], DBAP: [{ 'anr-ap': 'W', 'name-ap': 'Muster', 'tel-ap': String(n), name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], ...people } }))
    answer(1, refund - 50_00)
    const { facts, hint } = p.only()
    expect(facts.slice(1)).toEqual([['Entscheidung', 'Zum Teil erstattet'], ['Beantragt', formatEuro(refund)], ['Laut Kasse beantragt', formatEuro(refund - 50_00)], ['Erstattet', formatEuro(refund - 50_00)]])
    expect(hint).toContain('Krankenkasse nachfragen')
    expect((await claimed())[0].decision).toBe('part')
    answer(2, refund)
    expect((await claimed())[0].decision).toBe('full')
  })
  test('sick note: noted, with or without the new end; an insurer that takes it back', async () => {
    const p = firm()
    const { id } = await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-12-07', end: '2026-12-11' })
    const asked = p.send('2026-12', 'sickNote')
    const answer = (text: string) => importAnswers(w.db, p.client, readAnswers(latin1Bytes(text)), 1)
    const absence = () => w.db.one('SELECT "end", certificate FROM hrAbsences WHERE id = ?', [id])
    expect(answer(sickNoteFile({ id: 'e1', reference: asked.id, mark: '7', asked: '2026-12-07' }))).toMatchObject({ added: 1, breaches: [] })
    expect(p.only().hint).toContain('Zwischennachricht')
    decideAnswer(w.db, p.client, p.only().id, null, 1)
    expect(answer(sickNoteFile({ id: 'e2', reference: asked.id, mark: '2', asked: '2026-12-07', from: '2026-12-07', to: '2026-12-16' }))).toMatchObject({ added: 1, breaches: [] })
    expect(absence()).toEqual({ end: '2026-12-11', certificate: 'none' })
    expect(p.only().options.map((o) => o.label)).toEqual(['Vermerken, Ende auf 16.12.2026 ändern', 'Nur den Nachweis vermerken'])
    p.take('end')
    expect(absence()).toEqual({ end: '2026-12-16', certificate: 'received' })
    expect(answer(sickNoteFile({ id: 'e3', withdraws: 'e2' }))).toMatchObject({ added: 1, breaches: [] })
    p.take('asked')
    expect(absence()).toEqual({ end: '2026-12-16', certificate: 'asked' })
  })
  test('earlier illnesses and the amount of the sick pay', async () => {
    const p = firm()
    for (const [start, end] of [['2026-09-01', '2026-09-11'], ['2026-11-02', '2026-11-20']]) await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start, end, certificate: 'received' })
    w.db.insert('payRequests', { clientId: p.client.id, employeeId: p.employeeId, kind: 'prior', start: '2026-11-02', end: '2026-11-02', createdAt: '2026-11-20T08:00:00Z' })
    const item = p.send('2026-11', 'benefit')
    const row = (id: string, abgabegrund: number, blocks: FieldValues) => svLine({ name: 'DSLW', values: { ...frame('LEIST', 'kennung'), geburtsdat: '1985-06-07', 'bbnr-vu': '12345671', 'datensatz-id': id, rueckmeldung: 'J', abgabegrund, ...people, DBID: [{ 'aktenzeichen-verursacher': String(item.about.number), 'referenz-id': item.id }], ...blocks } })
    p.read(row('l1', 61, { DBVO: [{ grundav: 1, 'au-ab-ag': '2026-11-02', 'kz-ak-au': 1, list: [{ 'beginn-au': '2026-09-01', 'ende-au': '2026-09-11', 'kz-nachweis': 1, 'kz-au': 1 }] }] }))
    expect(p.only().facts).toContainEqual(['01.09.2026 bis 11.09.2026', 'anrechenbar'])
    p.take('illness')
    expect(w.db.all('SELECT DISTINCT illness FROM hrAbsences WHERE employeeId = ?', [p.employeeId])).toEqual([{ illness: 'Krankheit seit 01.09.2026' }])
    w.db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr: '6031', rate: 50_00, start: '2026-12-01' })
    p.read(row('l2', 71, { DBHE: [{ 'zahl-beginn': '2026-12-14', 'eel-brutto': 65_33, 'eel-netto': 57_38 }] }))
    p.take('rate')
    // The net amount is for the limit of § 23c SGB IV.
    expect(w.db.all('SELECT nr, rate, start, "end" FROM payRecurring WHERE employeeId = ? ORDER BY nr, start', [p.employeeId])).toEqual([{ nr: '6031', rate: 50_00, start: '2026-12-01', end: '2026-12-13' }, { nr: '6031', rate: 65_33, start: '2026-12-14', end: null }, { nr: '6032', rate: 57_38, start: '2026-12-14', end: null }])
  })
  describe('the amount of the sick pay holds from its day on', () => {
    const lines = (p: ReturnType<typeof firm>) => w.db.all('SELECT rate, start, "end" FROM payRecurring WHERE employeeId = ? ORDER BY start', [p.employeeId])
    const marked = (p: ReturnType<typeof firm>) => w.db.all<{ month: string }>('SELECT month FROM payRecalc WHERE employeeId = ?', [p.employeeId]).map((r) => r.month)
    const setup = (start: string, end: string | null = null) => {
      const p = firm()
      p.lock('2026-08')
      p.lock('2026-09')
      w.db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr: '6031', rate: 80_00, start, end, text: 'laut Bescheid', cost: '10' })
      const answer = (from: string, rate: number) => p.read(svLine({ name: 'DSLW', values: { ...frame('LEIST', 'kennung'), geburtsdat: '1985-06-07', 'bbnr-vu': '12345671', 'datensatz-id': `l${from}${rate}`, rueckmeldung: 'J', abgabegrund: 71, vsnr: '15070685C108', ...people, DBHE: [{ 'zahl-beginn': from, 'eel-brutto': rate, 'eel-netto': 0 }] } }))
      return { ...p, answer }
    }
    test('the line so far ends the day before, and only later months are calculated again', () => {
      const p = setup('2026-03-01')
      p.answer('2026-09-01', 84_00)
      expect(p.only().options.map((o) => o.label)).toEqual(['Beim Zuschuss eintragen, ab 01.09.2026'])
      p.take('rate')
      expect(lines(p)).toEqual([{ rate: 80_00, start: '2026-03-01', end: '2026-08-31' }, { rate: 84_00, start: '2026-09-01', end: null }])
      expect(w.db.all('SELECT DISTINCT text, cost FROM payRecurring WHERE employeeId = ?', [p.employeeId])).toEqual([{ text: 'laut Bescheid', cost: '10' }])
      expect(marked(p)).toEqual(['2026-09'])
      // The insurer corrects itself for the same day, then an older answer comes in.
      p.answer('2026-09-01', 85_00)
      p.take('rate')
      p.answer('2026-06-15', 82_00)
      p.take('rate')
      expect(lines(p)).toEqual([{ rate: 80_00, start: '2026-03-01', end: '2026-06-14' }, { rate: 82_00, start: '2026-06-15', end: '2026-08-31' }, { rate: 85_00, start: '2026-09-01', end: null }])
    })
    test('a line with an end keeps it, one that begins later in the month only changes its rate', () => {
      const p = setup('2026-03-01', '2026-12-31')
      p.answer('2026-09-10', 84_00)
      p.take('rate')
      expect(lines(p)).toEqual([{ rate: 80_00, start: '2026-03-01', end: '2026-09-09' }, { rate: 84_00, start: '2026-09-10', end: '2026-12-31' }])
      const late = setup('2026-09-14')
      late.answer('2026-09-10', 84_00)
      late.take('rate')
      expect(lines(late)).toEqual([{ rate: 84_00, start: '2026-09-14', end: null }])
      late.answer('2026-10-01', 84_00)
      expect([late.only().hint, late.only().options]).toEqual(['Das steht schon so im Programm.', []])
    })
  })
  test('another insurance number holds from the day of the answer; a number changes no pay', () => {
    const read = (p: ReturnType<typeof firm>, nr: string) => p.read(svLine({ name: 'DSVV', values: { ...frame('DEUEV'), kennzrm: 2, vsnr: nr, bbnrvu: '12345671', 'az-vu': '1', 'ds-id': 'n1', ...people, DBGB: [{ gbdt: '1985-06-07', ge: 'W', gbot: 'Ulm', gbld: 0 }], DBAN: [{ plz: '89073', ort: 'Ulm' }] } }))
    const at = (p: ReturnType<typeof firm>, day: string) => employee(w.db, p.client.id, p.employeeId, day).svNumber
    const marks = (p: ReturnType<typeof firm>) => w.db.value<number>('SELECT COUNT(*) FROM payRecalc WHERE employeeId = ?', [p.employeeId])
    const other = firm({ svNumber: '15070685K101' })
    other.lock('2026-08')
    read(other, '15070685C108')
    other.take('number')
    expect([at(other, '2026-08-31'), at(other, '2027-01-03'), at(other, '2027-01-04'), marks(other)]).toEqual(['15070685K101', '15070685K101', '15070685C108', 0])
    const none = firm({ svNumber: null })
    none.lock('2026-08')
    read(none, '15070685C108')
    none.take('number')
    expect([at(none, '2024-01-01'), marks(none)]).toEqual(['15070685C108', 0])
  })
  test('A1: the certificate goes to the documents, the refusal names its reason', () => {
    const p = firm()
    w.db.insert('payRequests', { clientId: p.client.id, employeeId: p.employeeId, kind: 'a1', start: '2027-01-11', end: '2027-02-28', createdAt: '2026-12-20T08:00:00Z', data: '{}' })
    const id = svItems(w.db, p.client, '2026-12', '2026-12-30T10:00:00').find((i) => i.procedure === 'a1')!.id
    const decision = (tag: string, own: string, inner: string) => `<${tag}><Steuerungsdaten><Datum_Erstellung>2027-01-04T08:00:00</Datum_Erstellung><Datensatz_ID>${own}</Datensatz_ID></Steuerungsdaten><Angaben_Person><Versicherungsnummer>15070685C108</Versicherungsnummer></Angaben_Person><Angaben_Antragsteller><Datensatz_Id_Ursprungsmeldung>${id}</Datensatz_Id_Ursprungsmeldung><Bbnr_Vu>12345671</Bbnr_Vu></Angaben_Antragsteller>${inner}</${tag}>`
    const file = `<?xml version="1.0" encoding="UTF-8"?><SVTOAG><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>SVA</Verfahrensmerkmal><Absendernummer>64672791</Absendernummer></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren>${decision('A1_Bewilligung', 'x1', `<Hinweistext>Bitte mitführen</Hinweistext><Bescheinigung_Pdf>${btoa('%PDF-1.4 test')}</Bescheinigung_Pdf>`)}</Verfahren></Sendungs_Body></SVTOAG>`
    importAnswers(w.db, p.client, readAnswers(new TextEncoder().encode(file)), 1)
    p.take('papers')
    expect(w.db.all('SELECT d.name, e.folder, e.visible FROM employeeDocuments e JOIN documents d ON d.id = e.documentId WHERE e.employeeId = ?', [p.employeeId])).toEqual([{ name: expect.stringContaining('A1-Bescheinigung'), folder: 'Bescheinigungen', visible: 0 }])
    expect(w.db.value<string>('SELECT data FROM payAnswers WHERE clientId = ?', [p.client.id])).toContain('"papers":[]')
    importAnswers(w.db, p.client, readAnswers(new TextEncoder().encode(file.replace(/<A1_Bewilligung>.*<\/A1_Bewilligung>/, decision('A1_Ablehnung', 'x2', '<Ablehnungsgrund>51</Ablehnungsgrund>')))), 1)
    expect(p.only().facts).toContainEqual(['Grund', '51 Entsendung über 24 Monate (unter Berücksichtigung vorheriger Beschäftigungszeiten)'])
  })
  test('answers without an id, or with the same one twice, are told apart by what they say', () => {
    const p = firm({ kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }] } })
    const answer = (id: string, vbmax: number) => p.read(svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', azkk: 'KK-9', gd: 2, 'datensatz-id': id, vsnr: '15070685C108', ...people, DBKZ: [{ kennzst: 'N', gd: 2, kennzabf: 2, abfaen: '2026-09-01', kennzmfb: 2, vbmax, kennzaen: 'J', kennzfb: 2 }] } }))
    const count = () => answerViews(w.db, p.client).length
    answer('', 900_00)
    answer('', 1300_00)
    expect(count()).toBe(2)
    // The same file once more, whenever that is.
    answer('', 900_00)
    answer('', 1300_00)
    expect(count()).toBe(2)
    answer('one', 900_00)
    answer('one', 1300_00)
    expect(count()).toBe(4)
  })
  test('pension: what the insurer decided about contributions', () => {
    const p = firm({ kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }] } })
    p.read(svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', azkk: 'KK-9', gd: 2, 'datensatz-id': 'vz1', vsnr: '15070685C108', ...people, DBKZ: [{ kennzst: 'N', gd: 1, kennzabf: 2, abfbg: '2026-01-01', kennzmfb: 2, vbmax: 1500_00, kennzaen: 'J', kennzfb: 3, fb: 97_50 }] } }))
    expect(p.me().pension!.list[0]!.answer).toBeNull()
    p.take('answer')
    expect(p.me().pension!.list[0]!.answer).toEqual({ duty: 'both', max: 1500_00, multiple: 'above', allowance: 'part', allowanceAmount: 97_50, changes: true, ref: 'KK-9', fromFile: true })
  })
  test('pension: the insurer knows of the death, so it gets no notice about the end (§ 202 Abs. 1 SGB V)', () => {
    const p = firm({ kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }] } })
    p.read(svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', gd: 2, 'datensatz-id': 'vz9', vsnr: '15070685C108', ...people, DBKZ: [{ kennzst: 'N', gd: 9, abfen: '2026-11-17', kennzaen: 'J' }] } }))
    p.lock('2026-10')
    p.take('death')
    expect(p.me()).toMatchObject({ end: '2026-11-17', endReason: 'death', pension: { deathReported: true } })
    const titles = () => (refreshPensionNotices(w.db, p.client), listPensionNotices(w.db, p.client).map((n) => n.title))
    expect(titles()).toEqual([])
    changeEmployee(w.db, p.client.id, p.employeeId, { pension: { ...p.me().pension!, deathReported: false } }, { validFrom: '2026-11-17' })
    expect(titles()).toEqual(['Ende des Versorgungsbezugs'])
  })
  test('pension: an answer is compared with its own day, and a later one stays', () => {
    const p = firm({ kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }] } })
    const answer = (id: string, gd: number, day: string, vbmax: number) => p.read(svLine({ name: 'DSVZ', values: { ...frame('ZAHLS'), bbnrvu: '10700001', azvu: 'BR-1', bbnrkk: '67450665', azkk: 'KK-9', gd: 2, 'datensatz-id': id, vsnr: '15070685C108', ...people, DBKZ: [{ kennzst: 'N', gd, kennzabf: 2, [gd === 1 ? 'abfbg' : 'abfaen']: day, kennzmfb: 2, vbmax, kennzaen: 'J', kennzfb: 2 }] } }))
    const max = (day: string) => employee(w.db, p.client.id, p.employeeId, day).pension!.list[0]!.answer?.max ?? null
    for (const m of ['06', '07', '08', '09']) p.lock(`2026-${m}`)
    answer('v2', 2, '2026-09-01', 900_00)
    p.take('answer')
    expect([max('2026-08-31'), max('2026-09-01')]).toEqual([null, 900_00])
    expect(w.db.all('SELECT month FROM payRecalc WHERE employeeId = ?', [p.employeeId])).toEqual([{ month: '2026-09' }])
    // The same figures, but from an earlier day: that is news.
    answer('v1', 1, '2026-07-01', 900_00)
    expect(p.only().options.map((o) => o.label)).toEqual(['Ab 01.07.2026 übernehmen'])
    decideAnswer(w.db, p.client, p.only().id, null, 1)
    answer('v0', 1, '2026-07-01', 700_00)
    p.take('answer')
    expect([max('2026-06-30'), max('2026-07-01'), max('2026-08-31'), max('2026-09-01')]).toEqual([null, 700_00, 700_00, 900_00])
  })
  test('firm data: accepted, so nothing is left to send', () => {
    const p = firm()
    saveClientSetting(w.db, p.client.id, 'svFiles', { firm: { reason: 'A02', date: '2026-12-01', form: '', branch: '' } })
    const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
    const file = (b: string) => `<?xml version="1.0" encoding="UTF-8"?><SVTOAG><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>XBE</Verfahrensmerkmal></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren><DXBE><Abgabegrund>${b}</Abgabegrund><Steuerungsdaten><Datensatz_Id>ba-${b}</Datensatz_Id></Steuerungsdaten><Daten_Adressierung><Betriebsnummer_Beschaeftigungsbetrieb>12345671</Betriebsnummer_Beschaeftigungsbetrieb></Daten_Adressierung></DXBE></Verfahren></Sendungs_Body></SVTOAG>`
    importAnswers(w.db, client, readAnswers(new TextEncoder().encode(file('B01'))), 1)
    const [a] = answerViews(w.db, client)
    expect(a!.options.map((o) => o.key)).toEqual(['done'])
    decideAnswer(w.db, client, a!.id, 'done', 1)
    expect(JSON.parse(w.db.value<string>("SELECT json_extract(settings, '$.svFiles') FROM clients WHERE id = ?", [client.id]) ?? '{}').firm).toBeNull()
  })
})
