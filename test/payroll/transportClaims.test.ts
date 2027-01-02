/** Claims for Kurzarbeitergeld that go out by themselves (§ 323 SGB III, procedure KEA): when they count as handed in, and when not. */
import { beforeAll, expect, test } from 'bun:test'
import { localDay } from '../../src/core/dates.ts'
import type { CaseInput } from '../../src/server/modules/payroll/shortTime.ts'
import { saveCase } from '../../src/server/modules/payroll/shortTime.ts'
import { addMovement } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { approval, listen, make, ready, server } from './transportWorld.ts'

listen()
const agency = '76665732'
let w: World
beforeAll(async () => void (w = await world()))
const start = async (companyNumber: string, departments: (string | null)[] = [null]) => {
  const p = make(w, companyNumber)
  w.db.update('clients', p.clientId, { iban: 'DE02 1203 0000 0000 2020 51' })
  const own = (department: string | null): CaseInput => ({ kind: 'normal', department, companyNumber, kugNumber: 'K12345678', caseNumber: 'AA-1', agency: null, council: false, start: '2026-02-01', end: '2026-04-30', note: null })
  const cases = departments.map((d) => saveCase(w.db, p.clientId, null, own(d), 1))
  p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
  await p.certify()
  await ready(w, p.clientId)
  const claims = async () => (await p.call('shortTime', { year: 2026 })).claims as { state: string; submittedAt: string | null; ticket: string | null; corrected: number; claimed: number | null; case: { id: number } }[]
  return { ...p, cases, claims, claim: async () => (await claims())[0]!, write: () => p.write('shortTime', agency) }
}
const fresh = () => w.db.run("DELETE FROM settings WHERE key = 'payroll.svAsked'")

test('angenommen: beantragt mit Tag und Nummer, rückgängig wie bisher', async () => {
  const p = await start('12345671')
  const id = await p.write()
  expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted' })
  expect(server.received[0]).toMatchObject({ code: 'KUG', receiver: agency })
  const [{ trackingId, createdAt }] = (await p.call('svTransport')).sendings
  expect(await p.claim()).toMatchObject({ state: 'submitted', submittedAt: localDay(createdAt), ticket: trackingId, corrected: 0, claimed: null })
  await p.call('reopenShortTime', { caseId: p.cases[0], month: '2026-02' })
  expect(await p.claim()).toMatchObject({ state: 'open', ticket: null })
  // It has arrived all the same: once more it goes out only when somebody asks for that.
  await expect(p.write()).rejects.toThrow('nichts zu schreiben')
  const [{ id: sending }] = (await p.call('svTransport')).sendings
  const rows = await p.call('svSentRows', { id: sending })
  await p.call('askSvAgain', { id: sending, records: rows.map((r: { id: number }) => r.id) })
  expect(await p.call('sendSvFile', { id: await p.write() })).toMatchObject({ state: 'accepted' })
})

test('abgelehnt, ungeklärt oder nur ein Test: bleibt offen, bis jemand die Annahme bestätigt', async () => {
  const p = await start('87654322')
  const id = await p.write()
  server.next = { code: 'E104', text: 'Der Empfänger ist unbekannt.' }
  expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'refused' })
  expect((await p.claim()).state).toBe('open')
  await w.call('payroll.saveSvTransport', { ...approval(), test: true })
  expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'accepted', test: true })
  expect((await p.claim()).state).toBe('open')
  await w.call('payroll.saveSvTransport', approval())
  server.next = 'silence'
  expect(await p.call('sendSvFile', { id })).toMatchObject({ state: 'sending' })
  expect((await p.claim()).state).toBe('open')
  await p.call('settleSvSending', { id: (await p.call('svTransport')).sendings[0].id, arrived: true })
  expect(await p.claim()).toMatchObject({ state: 'submitted', ticket: null })
})

test('technischer Fehler danach: der Antrag ist wieder offen, eine Korrektur wieder beim Stand davor', async () => {
  const p = await start('11100004')
  const broken = async () => {
    const [{ trackingId, name }] = (await p.call('svTransport')).sendings
    server.waiting.push({ id: trackingId, code: 'E433', text: 'Dateistruktur nicht erkennbar', name, receiver: agency })
    fresh()
    await p.call('fetchSvAnswers')
  }
  await p.call('sendSvFile', { id: await p.write() })
  await broken()
  expect(await p.claim()).toMatchObject({ state: 'open', ticket: null })

  await p.call('submitShortTime', { caseId: p.cases[0], month: '2026-02', date: '2026-03-05' })
  addMovement(w.db, p.clientId, { employeeId: p.employeeId, month: '2026-02', nr: '6000', quantity: 8 })
  p.lock('2026-03')
  const before = await p.claim()
  expect(before).toMatchObject({ state: 'submitted', submittedAt: '2026-03-05', corrected: 0, claimed: expect.any(Number) })
  await p.call('sendSvFile', { id: await p.write() })
  expect(await p.claim()).toMatchObject({ state: 'submitted', corrected: 1, claimed: null, ticket: expect.any(String) })
  await broken()
  expect(await p.claim()).toEqual(before)
})

test('zwei Abteilungen: nur der Antrag aus der Datei gilt als abgegeben', async () => {
  const p = await start('11100010', ['Lager', null])
  expect(await p.claims()).toHaveLength(1)
  await p.call('sendSvFile', { id: await p.write() })
  expect(w.db.all<{ caseId: number }>('SELECT caseId FROM payShortTimeClaims WHERE clientId = ?', [p.clientId])).toEqual([{ caseId: p.cases[1]! }])
})

test('von Hand vermerkt oder geändert, seit die Datei geschrieben ist: erst neu schreiben', async () => {
  const p = await start('11100021')
  const id = await p.write()
  await p.call('submitShortTime', { caseId: p.cases[0], month: '2026-02', date: '2026-03-05' })
  await expect(p.call('sendSvFile', { id })).rejects.toThrow('inzwischen abgegeben')
  expect(server.received).toEqual([])
})
