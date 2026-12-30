/** A wrong certificate is withdrawn and given anew: Verfahrensbeschreibung EEL 13.4, 2.2.2.7, 3.1.18 and 3.20 (§ 107 SGB IV). Answers of the insurers and what they lead to. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { type FieldValues, latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkSvFile, svLine } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { addMovement, changeEmployee, recalcFrom, removeAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name } from './answerFiles.ts'
import { eelPerson, only } from './eel.ts'

let w: World
beforeAll(async () => {
  setSystemTime(new Date('2026-07-01T09:00:00Z'))
  w = await world()
})
afterAll(() => void setSystemTime())
const fixed = { workedFirstDay: false, payType: '2' }

/** Ill from 13 April, with a certificate that has gone out. */
async function out(kind: 'sick' | 'childSick' = 'sick', data: Record<string, string | number | boolean | null> = fixed) {
  const p = eelPerson(w, { parent: true })
  for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
  const id = kind === 'sick' ? p.absence('sick', '2026-04-13', '2026-08-31') : p.absence('childSick', '2026-03-02', '2026-03-04')
  const s = kind === 'sick' ? await p.sheet('sick', '2026-04-13', '2026-08-31', data) : await p.sheet('childSick', '2026-03-02', '2026-03-04', { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0 })
  const client = getClient(w.db, p.client.id)
  /** Writes what waits, sends it and gives the records. */
  const send = async (): Promise<FieldValues[]> => {
    const { findings } = (await p.group('2026-06'))!
    expect(findings).toEqual([])
    const fileId = await w.call('payroll.writeSvFile', { clientId: client.id, month: '2026-06', procedure: 'benefit', receiver: '64672791' })
    await w.call('payroll.sentSvElsewhere', { clientId: client.id, id: fileId })
    // Nothing of what follows is entered in the same moment.
    setSystemTime(new Date(Date.now() + 60_000))
    return checkSvFile(w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [fileId])!, '2030-01-01').records.filter((r) => r.name === 'DSLW').map((r) => r.values)
  }
  const [first] = await send()
  const answer = (key: string, reason: number, blocks: FieldValues = {}, more: FieldValues = {}) => {
    const line = svLine({ name: 'DSLW', values: { ...frame('LEIST', 'kennung'), geburtsdat: '1985-06-07', 'bbnr-vu': '12345671', 'datensatz-id': key, rueckmeldung: 'N', abgabegrund: reason, ...more, DBNA: [name('Muster', 'Kim')], DBAN: [{ plz: '70173', ort: 'Stuttgart', str: 'Hauptstr.', nr: '12a' }], DBAP: [{ 'name-ap': 'Muster', 'tel-ap': '1', name1: 'Kasse', plz: '70173', ort: 'Stuttgart' }], DBID: [{ 'aktenzeichen-verursacher': '1', 'referenz-id': String(first!['datensatz-id']) }], ...blocks } })
    importAnswers(w.db, client, readAnswers(latin1Bytes(answerFile('KKSLW', [line]))), 1)
    return answerViews(w.db, client).find((a) => a.state === 'open')!
  }
  const take = (a: { id: number }, option: string | null) => decideAnswer(w.db, client, a.id, option, 1)
  const rows = async () => (await p.page()).rows as { id: number; title: string; kind: string; state: string; cancels: number | null; cancelled: string | null; follows: number | null; start: string; gaps: string[]; sent: boolean; changed: { facts: string[]; gone: boolean } | null }[]
  return { ...p, client, absenceId: id, id: s.id, first: first!, send, answer, take, rows }
}

describe('cancellation (reason 88)', () => {
  test('names the first record and its file number, with head and name as they were and no other block (Anlage 2, DSLW214)', async () => {
    const p = await out()
    await w.call('payroll.cancelRequest', { clientId: p.client.id, id: p.id, cause: null })
    expect((await p.group('2026-06'))!.findings).toEqual([])
    const [back] = await p.send()
    const same = ['vsnr', 'geburtsdat', 'bbnr-vu', 'bbnr-kk', 'empfaengernummer', 'absendernummer'] as const
    expect(same.map((k) => back![k])).toEqual(same.map((k) => p.first[k]))
    expect([back!.abgabegrund, back!.rueckmeldung]).toEqual(['88', 'N'])
    expect(back!['datensatz-id']).not.toBe(p.first['datensatz-id'])
    expect(only(back!, 'DBSD')).toMatchObject({ 'datensatz-id-ursprungsmeldung': p.first['datensatz-id'], vona: 'Kim', fmna: 'Muster', 'aktenzeichen-verursacher': only(p.first, 'DBID')['aktenzeichen-verursacher'] })
    for (const block of ['DBNA', 'DBAL', 'DBAE', 'DBAN', 'DBAP', 'DBID']) expect(back![block]).toEqual([])
    expect((await p.rows()).find((r) => r.id === p.id)).toMatchObject({ cancelled: 'submitted' })
    await expect(w.call('payroll.cancelRequest', { clientId: p.client.id, id: p.id, cause: null })).rejects.toThrow('schon storniert')
  })
  test('one typed into the SV-Meldeportal is withdrawn there and noted here', async () => {
    const p = eelPerson(w)
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    p.absence('sick', '2026-04-13', '2026-08-31')
    const { id } = await p.sheet('sick', '2026-04-13', '2026-08-31', fixed)
    const clientId = p.client.id
    await w.call('payroll.submitRequests', { clientId, ids: [id], date: '2026-06-01', ticket: 'T1' })
    await expect(w.call('payroll.cancelRequest', { clientId, id, cause: null })).rejects.toThrow('SV-Meldeportal')
    await w.call('payroll.cancelRequest', { clientId, id, cause: null, elsewhere: true })
    expect((await p.row(id)).cancelled).toBe('submitted')
    expect(await p.group('2026-06')).toBeUndefined()
  })
  test('not after the answer that another insurer is in charge (67)', async () => {
    const p = await out()
    p.take(p.answer('a67', 67), null)
    await expect(w.call('payroll.cancelRequest', { clientId: p.client.id, id: p.id, cause: null })).rejects.toThrow('nicht zuständig')
  })
})

describe('changed since it went out (2.2.2.7)', () => {
  test('corrected pay: both are prepared, nothing goes out by itself', async () => {
    const p = await out()
    expect((await p.rows())[0]!.changed).toBeNull()
    // A raise for March that comes to light in April.
    addMovement(w.db, p.client.id, { employeeId: p.employeeId, month: '2026-03', nr: '1100', amount: 200_00 })
    recalcFrom(w.db, p.client.id, p.employeeId, '2026-03-01', 'Nachzahlung')
    p.lock('2026-04')
    const { changed } = (await p.rows())[0]!
    expect(changed!.facts).toContain('Laufendes SV-Brutto, Zeitraum 1: 3.200,00 € statt 3.000,00 €')
    expect(await p.group('2026-06')).toBeUndefined()
    const next = await w.call('payroll.correctRequest', { clientId: p.client.id, id: p.id })
    expect((await p.rows()).map((r) => [r.kind, r.state, r.cancels, r.follows]).sort()).toEqual([['sick', 'open', null, p.id], ['sick', 'open', p.id, null], ['sick', 'submitted', null, null]])
    const [back, anew] = await p.send()
    expect([back!.abgabegrund, anew!.abgabegrund, Number(only(anew!, 'DBAE')['brutto-1'])]).toEqual(['88', '01', 3_200_00])
    expect(new Set([p.first, back!, anew!].map((v) => v['datensatz-id'])).size).toBe(3)
    expect((await p.rows()).filter((r) => r.changed)).toEqual([])
    expect((await p.row(next)).state).toBe('submitted')
  })
  test('left as it is: the same change is not shown again, another one is', async () => {
    const p = await out()
    w.db.run("UPDATE payAbsences SET paidUntil = '2026-05-31' WHERE id = ?", [p.absenceId])
    expect((await p.rows())[0]!.changed!.facts).toEqual(['Entgelt fortgezahlt bis: 31.05.2026 statt 24.05.2026'])
    await w.call('payroll.keepRequest', { clientId: p.client.id, id: p.id })
    expect((await p.rows())[0]!.changed).toBeNull()
    w.db.run("UPDATE payAbsences SET paidUntil = '2026-06-07' WHERE id = ?", [p.absenceId])
    expect((await p.rows())[0]!.changed!.facts).toEqual(['Entgelt fortgezahlt bis: 07.06.2026 statt 24.05.2026'])
  })
  test('a notice given later changes nothing (3.4.4), an absence that is gone does', async () => {
    const p = await out()
    changeEmployee(w.db, p.client.id, p.employeeId, { end: '2026-09-30', endReason: 'employer', endGiven: '2026-06-15' }, { validFrom: '2026-06-15' })
    expect((await p.rows())[0]!.changed).toBeNull()
    removeAbsence(w.db, p.client.id, { id: p.absenceId })
    expect((await p.rows())[0]!.changed).toMatchObject({ gone: true, facts: ['Die Fehlzeit dazu gibt es nicht mehr.'] })
  })
})

describe('answers', () => {
  test('66, wrong reason: cancellation and the certificate with the right one', async () => {
    const p = await out()
    const a = p.answer('a66', 66, {}, { 'korr-abgabegrund': 21 })
    expect(a.options.map((o) => o.label)).toEqual(['Stornieren und mit Grund 21 neu ausstellen'])
    p.take(a, 'right')
    const list = (await p.rows()).filter((r) => r.state === 'open')
    expect(list.map((r) => [r.title, r.cancels, r.follows]).sort()).toEqual([['Stornierung: Krankengeld', p.id, null], ['Verletztengeld', null, p.id]])
    // The other reason asks for more; the answers so far stay.
    expect(list.find((r) => r.kind === 'injury')!.gaps).toEqual(['Unfalltag oder Beginn der Berufskrankheit', 'Unfallversicherungsträger'])
  })
  test('72, days off wanted: answered with 73 for the same time', async () => {
    const p = await out('childSick')
    p.take(p.answer('a72-0001', 72), 'days')
    const [v] = await p.send()
    expect([v!.abgabegrund, only(v!, 'DBFR').tage, only(v!, 'DBFR')['freist-vom'], only(v!, 'DBID')['referenz-id']]).toEqual(['73', '03', '20260302', 'a72-0001'])
  })
  test('62, the end: the absence has to follow, and "no benefit" is said in so many words', async () => {
    const none = await out()
    const a = none.answer('a62a', 62, { DBEE: [{ 'eel-abag': '2026-05-25', 'eel-ende-grund': 1 }] })
    expect([a.title, a.hint]).toEqual(['Keine Entgeltersatzleistung', expect.stringContaining('zahlt für diese Zeit nichts')])
    const p = await out()
    const id = w.db.insert('hrAbsences', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-04-13', end: '2026-08-31', days: 1, status: 'approved', createdAt: '2026-04-13T08:00:00Z' })
    w.db.run('UPDATE payAbsences SET ref = ? WHERE id = ?', [`leave:${id}`, p.absenceId!])
    const end = p.answer('a62b', 62, { DBEE: [{ 'eel-abag': '2026-05-25', 'eel-ende': '2026-06-28', 'eel-ende-grund': 3 }] })
    expect(end.hint).toContain('Der Lohn richtet sich nach ihr')
    p.take(end, 'end')
    expect(w.db.value<string>('SELECT "end" FROM payAbsences WHERE employeeId = ?', [p.employeeId])).toBe('2026-06-28')
  })
  test('62 with the longest duration reached: the insurance goes on for a month (§ 7 Abs. 3 SGB IV)', async () => {
    const p = await out()
    const { id } = w.db.run("INSERT INTO hrAbsences (clientId, employeeId, kind, start, \"end\", days, status, createdAt) VALUES (?, ?, 'sick', '2026-04-13', '2026-08-31', 1, 'approved', '2026-04-13T08:00:00Z')", [p.client.id, p.employeeId])
    w.db.run('UPDATE payAbsences SET ref = ? WHERE id = ?', [`leave:${id}`, p.absenceId!])
    p.take(p.answer('a62c', 62, { DBEE: [{ 'eel-abag': '2026-05-25', 'eel-ende': '2026-06-28', 'eel-ende-grund': 5 }] }), 'ended')
    expect(w.db.all('SELECT kind, start, "end" FROM payAbsences WHERE employeeId = ? ORDER BY start', [p.employeeId])).toEqual([{ kind: 'sick', start: '2026-04-13', end: '2026-06-28' }, { kind: 'sickEnded', start: '2026-06-29', end: '2026-08-31' }])
  })
  test('71, the amount: noted for the limit of § 23c SGB IV, and 51 tells what the contributions take', async () => {
    const p = await out('sick', { ...fixed, during: 300_00 })
    const a = p.answer('a71', 71, { DBHE: [{ 'zahl-beginn': '2026-05-25', 'eel-brutto': 70_00, 'eel-netto': 61_00 }] })
    expect(a.options.map((o) => o.label)).toEqual(['Eintragen und Meldung 51 anlegen'])
    p.take(a, 'report')
    expect(w.db.all("SELECT nr, rate, start FROM payRecurring WHERE employeeId = ?", [p.employeeId])).toEqual([{ nr: '6032', rate: 61_00, start: '2026-05-25' }])
    expect((await p.rows()).find((r) => r.kind === 'contributable')).toMatchObject({ start: '2026-05-25', state: 'open' })
    const plain = await out()
    expect(plain.answer('a71b', 71, { DBHE: [{ 'zahl-beginn': '2026-05-25', 'eel-brutto': 70_00, 'eel-netto': 61_00 }] }).options.map((o) => o.label)).toEqual(['Krankengeld am Tag eintragen, ab 25.05.2026'])
  })
})
