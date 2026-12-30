import { beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { today, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { remindDisposal, runDisposals } from '../../src/server/modules/documents/disposal.ts'
import { keepUntil, saveDocument } from '../../src/server/modules/files/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './person.ts'

/** Yearly deletion: a list to check, a second person, a proof. */
let w: World
let a: Client
let b: Client
let anna: ReturnType<typeof person>
let ben: ReturnType<typeof person>
let half: ReturnType<typeof person>
const Y = year(today())
const right = { belege: 'commit', lohn: 'read', steuern: 'read' } as const
const add = (client: Client, name: string, extra: object = {}) => saveDocument(w.db, { clientId: client.id, name, title: name, mime: 'text/plain', bytes: new TextEncoder().encode(name + JSON.stringify(extra)), kind: 'invoice_in', status: 'booked', date: `${Y - 9}-03-10`, ...extra })
const path = (sha: string) => join(w.db.dir, 'files', sha.slice(0, 2), sha)
const shaOf = (id: number) => w.db.value<string>('SELECT sha FROM documents WHERE id = ?', [id])!
const there = (id: number) => w.db.value('SELECT 1 FROM documents WHERE id = ?', [id]) === 1
const reasons = (run: any) => Object.fromEntries(run.skipped.map((s: any) => [s.reason, s.count]))

beforeAll(async () => {
  w = await world()
  a = testClient(w.db)
  b = testClient(w.db)
  anna = person(w, 'staff', [[a.id, right], [b.id, right]])
  ben = person(w, 'staff', [[a.id, right], [b.id, right]])
  half = person(w, 'staff', [[a.id, right]])
})

describe('periods (§ 147 Abs. 3 AO)', () => {
  test('vouchers eight, books and accounts ten, letters six years from the end of the year', () => {
    expect(keepUntil('invoice_in', '2026-01-01')).toBe('2034-12-31')
    expect(keepUntil('bank', '2026-12-31')).toBe('2034-12-31')
    expect(keepUntil('report', '2026-05-05')).toBe('2036-12-31')
    expect(keepUntil('letter', '2026-05-05')).toBe('2032-12-31')
  })
  test('banks and insurers keep vouchers ten years (§ 257 Abs. 4 HGB)', async () => {
    const c = testClient(w.db)
    const before = add(c, 'vorher.txt', { date: '2026-02-02' })
    await w.call('documents.saveLongVouchers', { clientId: c.id, on: true })
    const after = add(c, 'nachher.txt', { date: '2026-02-02' })
    const letter = add(c, 'brief.txt', { date: '2026-02-02', kind: 'letter', status: 'filed' })
    const until = (id: number) => w.db.value<string>('SELECT keepUntil FROM documents WHERE id = ?', [id])
    expect([until(before), until(after), until(letter)]).toEqual(['2036-12-31', '2036-12-31', '2032-12-31'])
    await w.call('documents.saveLongVouchers', { clientId: c.id, on: false })
    expect(until(before)).toBe('2034-12-31')
  })
})

describe('a yearly run', () => {
  let run = 0
  let old = 0, bin = 0, contract = 0, young = 0, held = 0, doubt = 0, sealed = 0, secret = 0, other = 0, notice = 0
  test('lists what is over, leaves out what is held and marks what needs a look', async () => {
    old = add(a, 'alt.txt')
    bin = add(a, 'papierkorb.txt', { status: 'new' })
    w.db.update('documents', bin, { deletedAt: '2020-01-01T00:00:00Z' })
    contract = add(a, 'mietvertrag.txt', { kind: 'contract', status: 'filed' })
    // Last day of the period is today's year: not over yet.
    young = add(a, 'jung.txt', { date: `${Y - 8}-01-01` })
    held = add(a, 'streit.txt')
    await anna.call('documents.setHold', { clientId: a.id, ids: [held], reason: 'Klage gegen den Lieferanten' })
    doubt = add(a, 'einspruch.txt', { date: `${Y - 10}-05-05` })
    w.db.insert('taxAssessments', { clientId: a.id, kind: 'kst', year: Y - 10, date: '2020-01-01', delivered: '2020-01-04', objectionEnd: '2020-02-04', status: 'objection', createdAt: 'x' })
    // Older than the others: the trigger of the database looks at the real clock, also when a run plays another day.
    sealed = add(a, 'fest.txt', { status: 'filed', date: `${Y - 12}-03-03` })
    w.db.update('documents', sealed, { finalAt: '2020-01-01T00:00:00Z' })
    notice = add(a, 'nachweis.txt')
    w.db.insert('approvals', { clientId: a.id, ref: 'manual:1', area: 'belege', title: 'x', documentId: notice, requestedAt: 'x' })
    secret = add(a, 'geheim.txt')
    w.db.update('documents', secret, { limited: 1 })
    other = add(b, 'fremd.txt')
    run = await anna.call('documents.startDisposal', { note: 'Jahreslauf' })
    const seen = await anna.call('documents.disposal', { id: run })
    expect(seen).toMatchObject({ status: 'draft', mine: true, hidden: 0 })
    const state = Object.fromEntries(seen.items.map((i: any) => [i.documentId, i.state]))
    expect(state).toEqual({ [old]: 'listed', [bin]: 'listed', [contract]: 'kept', [doubt]: 'kept', [sealed]: 'listed', [other]: 'listed' })
    expect(seen.items.find((i: any) => i.documentId === contract).reason).toContain('Vertrag')
    expect(seen.items.find((i: any) => i.documentId === doubt).reason).toContain('Steuerbescheid')
    expect(reasons(seen)).toEqual({ 'Löschsperre am Dokument': 1, 'gehört als Nachweis zu einem anderen Vorgang': 1, 'beschränkt, für Sie nicht sichtbar': 1 })
  })
  test('nothing happens without the second person', async () => {
    await expect(ben.call('documents.releaseDisposal', { id: run })).rejects.toThrow('noch nicht')
    await expect(anna.call('documents.submitDisposal', { id: run, checked: false })).rejects.toThrow('bestätigen')
    await anna.call('documents.keepInDisposal', { id: run, ids: [old], reason: 'Grundstück' })
    await anna.call('documents.keepInDisposal', { id: run, ids: [old], reason: null })
    await anna.call('documents.submitDisposal', { id: run, checked: true })
    expect(w.db.value('SELECT COUNT(*) FROM notices WHERE userId = ? AND href LIKE ?', [ben.id, `%lauf=${run}`])).toBe(1)
    await expect(anna.call('documents.releaseDisposal', { id: run })).rejects.toThrow('zweite Person')
    await expect(half.call('documents.releaseDisposal', { id: run })).rejects.toThrow('nicht sehen')
    expect(there(old)).toBe(true)
  })
  test('the second person may take papers off the list, but put none on it', async () => {
    await expect(ben.call('documents.keepInDisposal', { id: run, ids: [contract], reason: null })).rejects.toThrow('zurückgeben')
    await ben.call('documents.keepInDisposal', { id: run, ids: [other], reason: 'Gewährleistung läuft' })
  })
  test('release deletes files, texts and names and leaves a proof', async () => {
    const shas = [old, bin, sealed].map(shaOf)
    // Between list and release somebody blocks one of them.
    await anna.call('documents.setHold', { clientId: a.id, ids: [bin], reason: 'Prüfung angekündigt' })
    await ben.call('documents.releaseDisposal', { id: run })
    await runDisposals(w.db)
    expect([old, bin, contract, young, held, doubt, sealed, secret, other, notice].map(there)).toEqual([false, true, true, true, true, true, false, true, true, true])
    expect(shas.map((s) => existsSync(path(s)))).toEqual([false, true, false])
    const seen = await anna.call('documents.disposal', { id: run })
    expect(seen).toMatchObject({ status: 'done', deleted: 2 })
    expect(seen.hash).toMatch(/^[0-9a-f]{64}$/)
    const gone = seen.items.find((i: any) => i.documentId === old)
    expect(gone).toMatchObject({ state: 'deleted', kind: 'invoice_in', name: '' })
    expect(seen.items.find((i: any) => i.documentId === bin)).toMatchObject({ state: 'kept', reason: 'Löschsperre am Dokument' })
    expect(w.db.value("SELECT COUNT(*) FROM auditLog WHERE action = 'dispose' AND entityId = ?", [String(old)])).toBe(1)
    expect(() => w.db.run('UPDATE documentDisposalItems SET reason = 1 WHERE disposalId = ?', [run])).toThrow('Löschprotokoll')
    expect(() => w.db.run('DELETE FROM documentDisposals WHERE id = ?', [run])).toThrow('Löschprotokoll')
  })
  test('the proof is a file, only for those with the right', async () => {
    const response = await w.fetch(`document-disposals/${run}`, { headers: { cookie: ben.cookie } })
    const text = await response.text()
    expect(text).toContain('gelöscht')
    expect(text).not.toContain('alt.txt')
    const stranger = person(w, 'staff', [[a.id, { belege: 'read' }]])
    expect((await w.fetch(`document-disposals/${run}`, { headers: { cookie: stranger.cookie } })).status).toBe(404)
    expect(await stranger.call('documents.disposals', {})).toMatchObject({ rows: [], can: false })
  })
  test('the number of a deleted document is never given again', () => {
    const last = add(a, 'letzter.txt')
    w.db.run('UPDATE documents SET keepUntil = ? WHERE id = ?', ['2020-12-31', last])
    w.db.remove('documents', last)
    expect(add(a, 'neuer.txt')).toBeGreaterThan(last)
  })
})

describe('single papers', () => {
  test('from the bin, with the same two people; a hold also protects them there', async () => {
    const id = add(b, 'einzeln.txt', { status: 'new' })
    await anna.call('documents.remove', { clientId: b.id, ids: [id] })
    await anna.call('documents.setHold', { clientId: b.id, ids: [id], reason: 'Streit' })
    await expect(anna.call('documents.startDisposal', { ids: [id] })).rejects.toThrow('Löschsperre')
    const writer = person(w, 'staff', [[b.id, { belege: 'write' }]])
    await expect(writer.call('documents.setHold', { clientId: b.id, ids: [id], reason: null })).rejects.toThrow('Recht')
    await anna.call('documents.setHold', { clientId: b.id, ids: [id], reason: null })
    const run = await anna.call('documents.startDisposal', { ids: [id] })
    await anna.call('documents.cancelDisposal', { id: run })
    expect(there(id)).toBe(true)
  })
  test('before the end of the period nothing can be listed', async () => {
    const id = add(b, 'frisch.txt', { date: `${Y}-01-05` })
    await expect(anna.call('documents.startDisposal', { ids: [id] })).rejects.toThrow(`bis 31.12.${Y + 8}`)
  })
  test('a held document does not go to the bin, and a held client stays whole', async () => {
    const id = add(b, 'bleibt.txt', { status: 'new' })
    await anna.call('documents.setHold', { clientId: b.id, ids: [id], reason: 'Streit' })
    await expect(anna.call('documents.remove', { clientId: b.id, ids: [id], reason: 'weg' })).rejects.toThrow('Löschsperre')
    expect(() => w.db.remove('documents', id)).toThrow('Löschsperre')
    saveClientSetting(w.db, b.id, 'privacy', { hold: 'Betriebsprüfung' })
    const free = add(b, 'auch.txt')
    await expect(anna.call('documents.startDisposal', { ids: [free] })).rejects.toThrow('Löschsperre des Mandanten')
    saveClientSetting(w.db, b.id, 'privacy', { hold: '' })
  })
})

test('a firm with one person may release alone, and the proof says so', async () => {
  const solo = await world()
  const c = testClient(solo.db)
  const id = saveDocument(solo.db, { clientId: c.id, name: 'x.txt', mime: 'text/plain', bytes: new Uint8Array([1]), kind: 'letter', status: 'filed', date: '2015-01-01' })
  const run = await solo.call('documents.startDisposal', {})
  expect((await solo.call('documents.disposal', { id: run })).others).toEqual([])
  await solo.call('documents.submitDisposal', { id: run, checked: true })
  await solo.call('documents.releaseDisposal', { id: run })
  await runDisposals(solo.db)
  expect(solo.db.value('SELECT 1 FROM documents WHERE id = ?', [id])).toBe(null)
  expect(await solo.call('documents.disposal', { id: run })).toMatchObject({ status: 'done', alone: 1 })
})

test('in January the heads of the firm hear about it, once', async () => {
  add(a, 'noch-alt.txt')
  const count = () => w.db.value<number>("SELECT COUNT(*) FROM notices WHERE title LIKE '%Aufbewahrungsfrist%'")
  remindDisposal(w.db, `${Y}-01-02`)
  remindDisposal(w.db, `${Y}-01-03`)
  expect(count()).toBe(1)
})
