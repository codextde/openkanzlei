import { beforeAll, expect, test } from 'bun:test'
import { type NoticeTill, noticeGaps, noticeOf, tseId } from '../../src/core/cash/tills.ts'
import type { Client } from '../../src/server/module.ts'
import { testClient, type World, world } from '../helpers.ts'

const serial = 'a1'.repeat(32)
const till = (change: Partial<NoticeTill> = {}): NoticeTill => ({
  kind: 'tablet', serial: 'S1', maker: 'Muster', model: 'T5', software: 'Theke', version: '5.2', tseKind: 'cloud', tseSerial: serial, tseCertificate: '0456-2023', tseStarted: '2026-11-03', place: 'Café am Markt', note: null,
  acquired: '2026-11-02', started: '2026-11-03', retired: null, reason: null, reportedAt: null, retiredReportedAt: null, ...change,
})

test('§ 146a Abs. 4 AO: what the form refuses is named before', () => {
  expect(noticeGaps(till())).toEqual([])
  expect(noticeGaps(till({ tseSerial: 'a1b2' }))).toEqual(['Seriennummer der TSE: 64 Zeichen aus 0 bis 9 und A bis F, hier sind es 4'])
  expect(noticeGaps(till({ tseSerial: `${serial.slice(0, 63)}G` }))).toEqual(['Seriennummer der TSE: 64 Zeichen aus 0 bis 9 und A bis F'])
  expect(noticeGaps(till({ tseCertificate: null, maker: null, model: null, software: null }))).toEqual(['Hersteller', 'Modell', 'Software', 'BSI-Zertifizierungs-ID'])
  // "keine Angabe" is only allowed for a spare till that is not connected to a TSE.
  const none = { tseKind: null, tseSerial: null, tseCertificate: null, tseStarted: null }
  expect(noticeGaps(till(none))).toEqual(['TSE: „keine Angabe“ gilt nur für eine Kasse, die noch nicht in Betrieb ist'])
  expect(noticeGaps(till({ ...none, started: null }))).toEqual([])
  expect(noticeGaps(till({ kind: 'taxi', software: null }))).toEqual(['Kfz-Kennzeichen unter „Bemerkung“'])
})

test('the certificate goes into the form as NNNN-YYYY', () => {
  expect(tseId('BSI-K-TR-0456-2023')).toBe('0456-2023')
  expect(tseId('0456-2023')).toBe('0456-2023')
  expect(tseId('BSI-TR-03153')).toBeNull()
})

test('one notice names all systems of a place: first, changed, out of use', () => {
  const old = till({ reportedAt: '2026-11-10' })
  const fresh = till({ serial: 'S2' })
  expect(noticeOf([fresh])).toMatchObject({ kind: 'first', count: 1, tills: [{ change: 'new' }] })
  expect(noticeOf([old])).toMatchObject({ kind: 'none', count: 1, tills: [{ change: null }] })
  expect(noticeOf([old, fresh])).toMatchObject({ kind: 'change', count: 2, tills: [{ change: null }, { change: 'new' }] })
  const gone = { retired: '2026-12-05', reason: 'Verkauf' }
  expect(noticeOf([{ ...old, ...gone }, till({ serial: 'S3', reportedAt: '2026-11-10' })])).toMatchObject({ kind: 'change', count: 1, tills: [{ change: 'retired' }, { change: null }] })
  expect(noticeOf([{ ...old, ...gone }])).toMatchObject({ kind: 'closed', count: 0 })
  expect(noticeOf([{ ...old, ...gone, retiredReportedAt: '2026-12-08' }])).toMatchObject({ kind: 'none', count: 0 })
})

let w: World
let c: Client
beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Café Muster', street: 'Markt 1', zip: '74523', city: 'Schwäbisch Hall' })
})

test('the register keeps every field of the form, and the sheet can be printed', async () => {
  const save = (t: Partial<NoticeTill>, id?: number) => w.call('cash.saveTill', { clientId: c.id, id, till: till(t) })
  const id = await save({ tseSerial: `  ${serial.slice(0, 32)} ${serial.slice(32)} `, tseCertificate: 'BSI-K-TR-0456-2023' })
  expect((await w.call('cash.tills', { clientId: c.id }))[0]).toMatchObject({ model: 'T5', version: '5.2', started: '2026-11-03', tseStarted: '2026-11-03', tseSerial: serial.toUpperCase(), tseCertificate: '0456-2023', gaps: [], due: '2026-12-02' })
  await expect(save({ started: '2026-11-01' }, id)).rejects.toThrow('Inbetriebnahme')
  await expect(save({ retired: '2026-11-01' }, id)).rejects.toThrow('Abschaffung')
  await save({ retired: '2026-12-20', reason: 'Defekt', reportedAt: '2026-11-10' }, id)
  const pdf = await w.fetch(`cash/${c.id}/tills`)
  expect(pdf.headers.get('content-type')).toBe('application/pdf')
})
