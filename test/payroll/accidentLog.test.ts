/** Lohnnachweise with their state (§ 165 SGB VII, § 103 SGB IV, Verfahrensbeschreibung der DGUV 2.4, chapter 3.3). Sums by hand: 4,000 euros a month. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { accidentPdf } from '../../src/server/modules/payroll/accidentFiles.ts'
import { contentOf, correctProof, listProofs, proofRows, refreshProofs, storeProofData, submitProof } from '../../src/server/modules/payroll/accidentLog.ts'
import { addFirmEvent } from '../../src/server/modules/payroll/firmEvents.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, createEmployee, employees } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const unit = '123456789016001'
const second = '123456789016002'
const office = '15250094'
const months = (from: number, to: number, year = 2026) => Array.from({ length: to - from + 1 }, (_, i) => `${year}-${String(from + i).padStart(2, '0')}`)

function make(o: { record?: Partial<RecordInput>; bg?: Partial<PayrollSettings['bg']>; events?: PayrollSettings['events']; at?: string } = {}) {
  const p = person(w.db, { record: { hazardClass: '100', ...o.record }, settings: { since: '2026-01', companyNumber: '12345671', events: o.events ?? [], bg: { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 1 }, { nr: '200', name: 'Montage', rate: 5 }], ...o.bg } } })
  addFiscalYear(w.db, p.client.id, '2027-01-01')
  saveClientSetting(w.db, p.client.id, 'svFiles', { accident: { office: o.at ?? office, firm: unit, institution: '' }, bank: { iban: '', bic: '', holder: '' } })
  const client = () => getClient(w.db, p.client.id)
  const list = () => {
    refreshProofs(w.db, client())
    return proofRows(w.db, p.client.id).toReversed()
  }
  /** Reason, days, sum and last day to hand it in. */
  const proofs = () => list().filter((r) => r.kind === 'proof').map((r) => { const c = contentOf(r); return `${r.cancels ? 'x' : ''}${c.reason} ${c.from.slice(5)}..${c.to.slice(5)} ${c.rows.reduce((n, x) => n + x.pay, 0) / 100} bis ${r.due}` })
  const views = () => (list(), listProofs(w.db, client(), 2026).toReversed())
  const tick = (id: number) => submitProof(w.db, client(), id, { ticket: 'T1', date: '2027-01-20', userId: 1 })
  const answer = (more: Partial<Parameters<typeof storeProofData>[2]> = {}) => storeProofData(w.db, client(), { process: 'p', year: 2026, office: o.at ?? office, firm: unit, from: null, until: null, ended: false, number: 3, measure: 1, classes: [{ office: o.at ?? office, nr: '100', name: 'Büro', from: null, until: null }], ...more })
  return { ...p, client, list, proofs, views, tick, answer, year: (to = 12) => months(1, to).forEach((m) => p.lock(m)) }
}

describe('when a Lohnnachweis is due', () => {
  test('after December by 16 February, the query before it', () => {
    const c = make()
    c.year()
    expect(c.proofs()).toEqual(['UV01 01-01..12-31 48000 bis 2027-02-16'])
    expect(c.list().map((r) => [r.kind, r.key, r.due])).toEqual([['query', 'query', '2026-12-31'], ['proof', 'proof', '2027-02-16']])
    // Nothing is added by looking again.
    expect(c.list()).toHaveLength(2)
  })
  test('another carrier from July: the old one gets its half at once, the new one the rest', () => {
    const c = make({ bg: { until: '2026-06-30', others: [{ name: 'BG BAU', office: '14066582', firm: second, pin: '54321', from: '2026-07-01', until: null, classes: [{ nr: '100', name: 'Hochbau', rate: 10 }] }] } })
    c.year(6)
    // Six weeks after 30 June.
    expect(c.proofs()).toEqual(['UV03 01-01..06-30 24000 bis 2026-08-11'])
    months(7, 12).forEach((m) => c.lock(m))
    expect(c.proofs()).toEqual(['UV03 01-01..06-30 24000 bis 2026-08-11', 'UV01 07-01..12-31 24000 bis 2027-02-16'])
  })
  test('firm closed, everybody gone, payroll given away: early, with the lowest number', () => {
    const closed = make({ record: { end: '2026-05-31' }, events: [{ kind: 'closed', day: '2026-05-31' }] })
    closed.year(5)
    expect(closed.proofs()).toEqual(['UV05 01-01..05-31 20000 bis 2026-07-13'])
    const gone = make({ record: { end: '2026-05-31' } })
    gone.year(5)
    expect(gone.proofs()).toEqual(['UV07 01-01..05-31 20000 bis 2026-07-13'])
    const program = make({ events: [{ kind: 'program', day: '2026-03-31' }] })
    program.year(3)
    expect(program.proofs()).toEqual(['UV06 01-01..03-31 12000 bis 2026-05-12'])
  })
  test('insolvency: pay up to the day before, then a new number', () => {
    const c = make({ events: [{ kind: 'insolvency', day: '2026-04-16' }] })
    c.year()
    // April has 30 days, 15 of them before.
    expect(c.proofs()).toEqual(['UV08 01-01..04-15 14000 bis 2026-04-30', 'UV01 04-16..12-31 34000 bis 2027-02-16'])
    expect(c.views().filter((v) => v.kind === 'proof').map((v) => v.gaps.includes('Unternehmensnummer'))).toEqual([false, true])
  })
  test('hired again after everybody had left: no reason any more, the user decides', () => {
    const c = make({ record: { end: '2026-05-31' } })
    c.year(5)
    c.tick(c.list().find((r) => r.kind === 'proof')!.id)
    createEmployee(w.db, c.client().id, { firstName: 'Ida', lastName: 'Neu', birthDate: '1990-01-01', start: '2026-09-01', salary: 2_000_00, taxClass: 1, insurer: '67450665', hazardClass: '100' })
    const proof = c.views().find((v) => v.kind === 'proof')!
    expect([proof.state, proof.change]).toEqual(['submitted', { before: 20_000_00, now: null }])
    correctProof(w.db, c.client(), proof.id)
    expect(c.proofs().map((t) => t.split(' ')[0])).toEqual(['UV07', 'xUV07'])
  })
  test('not for the farm insurance and the funds of the fire brigades', () => {
    const c = make({ at: '01627953' })
    c.year()
    expect(c.list()).toEqual([])
  })
})

describe('corrections', () => {
  test('a recalculated month waits for the user, then the old one is taken back and a new one goes out', async () => {
    const c = make()
    c.year()
    const [query, proof] = c.list()
    c.tick(query!.id)
    c.tick(proof!.id)
    expect(() => c.tick(proof!.id)).toThrow('Das ist schon als abgegeben vermerkt.')
    changeEmployee(w.db, c.client().id, c.employeeId, { salary: 4_500_00 }, { validFrom: '2026-12-01' })
    lockRun(w.db, c.client(), approveRun(w.db, c.client(), '2027-01', { userId: 1 }).id, 1, true)
    const [, seen] = c.views()
    expect(seen).toMatchObject({ state: 'submitted', change: { before: 48_000_00, now: 48_500_00 } })
    // Nothing goes out by itself.
    expect(c.proofs()).toHaveLength(1)
    const { waiting } = await w.call('payroll.svFiles', { clientId: c.client().id, month: '2027-01' })
    expect(waiting.find((x: { title: string }) => x.title.startsWith('Lohnnachweis 2026'))?.gaps[0]).toContain('Ihre Entscheidung')

    await w.call('payroll.correctProof', { clientId: c.client().id, id: proof!.id })
    const all = c.list().filter((r) => r.kind === 'proof')
    expect(all.map((r) => [r.state, r.cancels, contentOf(r).rows[0]!.pay])).toEqual([['replaced', null, 48_000_00], ['open', proof!.id, 48_000_00], ['open', null, 48_500_00]])
    expect(new Set(all.map((r) => r.key)).size).toBe(3)
    expect(c.views().some((v) => v.change)).toBe(false)
    expect(() => correctProof(w.db, c.client(), proof!.id)).toThrow('Hier gibt es nichts zu berichtigen.')
    // The Beitragsabrechnung of the old one still says what it said.
    expect((await accidentPdf(w.db, c.client(), all[0]!.id)).length).toBeGreaterThan(1000)
    expect((await accidentPdf(w.db, c.client(), all[2]!.id)).length).toBeGreaterThan(1000)
  })
  test('a program that calculates otherwise does not touch what is out', () => {
    const c = make()
    c.year()
    const proof = c.list()[1]!
    const old = { ...contentOf(proof), rows: contentOf(proof).rows.map((r) => ({ ...r, pay: r.pay / 2 })) }
    w.db.update('payAccidentProofs', proof.id, { data: JSON.stringify(old), state: 'submitted', submittedAt: '2027-01-20' })
    const [, seen] = c.list()
    expect([seen!.state, seen!.data, seen!.change !== null]).toEqual(['submitted', JSON.stringify(old), true])
    expect(c.list()).toHaveLength(2)
  })
  test('in the files the cancellation comes first and names the same process', async () => {
    const c = make()
    saveClientSetting(w.db, c.client().id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
    w.db.update('clients', c.client().id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
    c.year()
    c.list()
    c.answer()
    c.tick(c.list().find((r) => r.kind === 'proof')!.id)
    changeEmployee(w.db, c.client().id, c.employeeId, { salary: 4_500_00 }, { validFrom: '2026-12-01' })
    lockRun(w.db, c.client(), approveRun(w.db, c.client(), '2027-01', { userId: 1 }).id, 1, true)
    correctProof(w.db, c.client(), c.list().find((r) => r.change)!.id)
    const id = await w.call('payroll.writeSvFile', { clientId: c.client().id, month: '2027-01', procedure: 'accidentProof', receiver: '95783331' })
    const lines = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!.split('\n').filter((l) => l.startsWith('DSLN'))
    // Vorgangs-ID at 216 of the query, 236 of the proof; the mark of the cancellation follows it.
    expect(lines.map((l) => l.slice(267, 268))).toEqual(['J', 'N'])
    expect(lines[0]!.slice(235, 267)).toBe(lines[1]!.slice(235, 267))
  })
})

describe('answer of the carrier', () => {
  test('takes over classes and the running number, and says who has a wrong class', () => {
    const c = make({ record: { hazardClass: '200' } })
    c.year()
    expect(c.views()[1]!.gaps).toEqual(['Antwort der Unfallversicherung auf die Stammdatenabfrage 2026'])
    c.answer({ classes: [{ office, nr: '100', name: 'Verwaltung', from: null, until: null }, { office: '14066582', nr: '900', name: 'Fremde Stelle', from: null, until: null }] })
    const proof = c.list()[1]!
    expect(c.views()[1]!.gaps).toEqual(['gültige Gefahrtarifstelle von Kim Muster: 200 nennt die Unfallversicherung für 2026 nicht'])
    expect(contentOf(proof).rows.map((r) => [r.nr, r.people, r.office])).toEqual([['100', 0, office], ['200', 1, undefined], ['900', 0, '14066582']])
    expect(payrollSettings(c.client()).bg.classes.map((x) => x.nr)).toEqual(['100', '200', '900'])
  })
  test('charged by hours: no pay in the proof; by inhabitants: no proof', () => {
    const c = make()
    c.year()
    c.list()
    c.answer({ measure: 2 })
    expect(contentOf(c.list()[1]!).byHeads).toBe(true)
    const none = make()
    none.year()
    none.list()
    none.answer({ measure: 4 })
    expect(none.list().filter((r) => r.kind === 'proof')).toEqual([])
  })
  test('for a number that is not ours', () => {
    expect(() => make().answer({ firm: second })).toThrow('gehört nicht zu diesem Mandanten')
  })
})

test('pay of the program before counts for the limit; in the proof only when that program has not reported it', () => {
  const run = (open: boolean) => {
    const c = make({ record: { salary: 10_000_00 } })
    w.db.run('INSERT INTO payCarry (employeeId, clientId, year, data) VALUES (?, ?, 2026, ?)', [c.employeeId, c.client().id, JSON.stringify({ svDays: 180, taxRegular: 0, taxOnce: 0, counted: { kv: 0, pv: 0, rvAlv: 0 }, lines: {}, accident: { pay: 80_000_00, hours: 900, open } })])
    months(7, 12).forEach((m) => c.lock(m))
    return c.proofs()
  }
  // VBG 2026: 120,000 a year. 80,000 are gone, 40,000 of 60,000 are left.
  expect(run(false)).toEqual(['UV01 07-01..12-31 40000 bis 2027-02-16'])
  expect(run(true)).toEqual(['UV01 01-01..12-31 120000 bis 2027-02-16'])
})

test('transfer of the business: everybody leaves the day before, without a dismissal (§ 613a BGB)', () => {
  const c = make()
  createEmployee(w.db, c.client().id, { firstName: 'Ida', lastName: 'Weg', birthDate: '1990-01-01', start: '2024-01-01', end: '2026-02-28', salary: 2_000_00, taxClass: 1, insurer: '67450665', hazardClass: '100' })
  expect(addFirmEvent(w.db, c.client(), { kind: 'transfer', day: '2026-07-01' }, 1)).toEqual(['Muster, Kim'])
  expect(employees(w.db, c.client().id, { who: 'all' }).map((e) => [e.end, e.endReason])).toEqual([['2026-06-30', 'transfer'], ['2026-02-28', null]])
  expect(() => addFirmEvent(w.db, c.client(), { kind: 'transfer', day: '2026-08-01' }, 1)).toThrow('schon eingetragen')
  c.year(6)
  expect(c.proofs()).toEqual(['UV05 01-01..06-30 28000 bis 2026-08-11'])
})
