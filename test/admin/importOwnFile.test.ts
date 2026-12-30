import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync } from 'fflate'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, verifyChain } from '../../src/server/modules/ledger/service.ts'
import type { Manifest } from '../../src/server/modules/system/transfer.ts'
import { testClient, type World, world } from '../helpers.ts'
import { type Actor, person } from './actors.ts'
import { bring, bytes, exportOf, type Files, rows, tampered, upload } from './archives.ts'

/** The export a client loads in the portal, and what somebody could do to it on the way to the next firm. */
setDefaultTimeout(60_000)
const areas = ['stammdaten', 'belege', 'rewe', 'bank', 'auftrag', 'lohn', 'steuern', 'abschluss']
let there: World
let here: World
let alpha: Client
let anna: Actor
let ben: Actor
let archive: Uint8Array
let shown: string
const tamper = (change: (files: Files, manifest: Manifest) => void, seal = true) => tampered(archive, change, seal)
const preview = async (file: Uint8Array) => here.call('system.importPreview', { id: await upload(here, [file]) })
/** Adds a table or a column to the part for the import, as somebody would who knows the format. */
const smuggle = (table: string, content: string) => tamper((f, m) => {
  f[`einlesen/${table}.jsonl`] = strToU8(content)
  m.tables[table] = { rows: 0, sha: '' }
})

beforeAll(async () => {
  there = await world()
  here = await world()
  const { db } = there
  testClient(here.db, { name: 'Eins GmbH' })
  alpha = testClient(db, { name: 'Alpha GmbH' })
  db.run("UPDATE clients SET notes = 'Zahlt spät' WHERE id = ?", [alpha.id])
  saveClientSetting(db, alpha.id, 'practice.crm', { tags: ['C-Mandant'] })
  saveClientSetting(db, alpha.id, 'payroll', { companyNumber: '99000014', bg: { name: 'BG Holz', member: '7', pin: '48151', classes: [] } })
  const file = (name: string, extra: object) => saveDocument(db, { clientId: alpha.id, name, mime: 'application/pdf', bytes: bytes(name), ...extra })
  const documentId = file('Rechnung.pdf', { kind: 'invoice_in' })
  post(db, alpha.id, [{ date: '2026-03-05', amount: 11_900, side: 'S', account: '1200', contra: '8400', text: 'Verkauf', documentId }, { date: '2026-03-06', amount: 5_000, side: 'H', account: '1200', contra: '4930', text: 'Einkauf' }], { userId: 1 })
  commitBatch(db, alpha.id, db.value<number>('SELECT id FROM batches WHERE clientId = ?', [alpha.id])!)
  db.insert('partners', { clientId: alpha.id, kind: 'customer', account: '10001', name: 'Möbel Winkler', notes: 'Nur gegen Vorkasse', createdAt: '2026-01-01' })
  const assessment = file('Bescheid.pdf', { kind: 'assessment', source: 'post' })
  file('Entwurf.pdf', { kind: 'report', source: 'closing' })
  db.update('documents', file('Vermerk zum Bescheid.pdf', { kind: 'assessment' }), { internal: 1 })
  db.insert('taxAssessments', { clientId: alpha.id, kind: 'kst', year: 2025, date: today(), delivered: today(), objectionEnd: addDays(today(), 30), documentId: assessment, note: 'Einspruch lohnt nicht', createdAt: '2026-01-01' })
  db.insert('bankPayments', { clientId: alpha.id, kind: 'transfer', purpose: 'supplier', status: 'approved', name: 'Holz AG', iban: 'DE02120300000000202051', amount: 900, text: 'R 1', date: today(), approvedAt: '2026-01-01', approvedHash: 'x', createdAt: '2026-01-01' })
  anna = await person(there, { email: 'anna@alpha.example', name: 'Anna Alt', clients: [{ clientId: alpha.id, perms: Object.fromEntries(areas.map((a) => [a, 'read'])) }] })
  ben = await person(there, { email: 'ben@alpha.example', name: 'Ben Alt', clients: [{ clientId: alpha.id, perms: { stammdaten: 'read', rewe: 'read' } }] })
  archive = await exportOf(there, alpha.id, anna)
  shown = (await anna.call('system.exportInfo', { clientId: alpha.id })).checks[0].check
})
afterAll(() => [there, here].forEach((w) => rmSync(w.db.dir, { recursive: true, force: true })))

describe('a client brings its own export', () => {
  test('the preview says who made it, what stays behind and which periods run on', async () => {
    const p = await preview(archive)
    expect(p).toMatchObject({ name: 'Alpha GmbH', by: 'client', firm: 'Testkanzlei', check: shown, years: [{ name: '2026', entries: 2, locked: 2 }] })
    expect(p.left.every((l: { rows: number | null }) => l.rows === null)).toBe(true)
    expect(p.left.map((l: { reason: string }) => l.reason).join(' ')).toMatch(/Notizen.*Identitätsprüfungen.*Arbeitspapiere.*Arbeitszeiten.*Änderungsprotokoll/)
    expect(p.hints.join(' ')).toContain(`Körperschaftsteuer 2025 bis ${addDays(today(), 30).split('-').reverse().join('.')}`)
    expect(p.hints.join(' ')).not.toContain('durfte im Portal nicht alles lesen')
  })

  test('books, papers and settings arrive; nothing of the old firm does', async () => {
    const came = await bring(here, [archive], 77_001)
    const { db } = here
    expect(verifyChain(db, came.id, db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [came.id])!)).toEqual({ checked: 2, brokenAt: null })
    expect(db.all('SELECT name FROM documents WHERE clientId = ? ORDER BY id', [came.id]).map((d) => d.name)).toEqual(['Rechnung.pdf', 'Bescheid.pdf'])
    expect(db.one('SELECT name, notes FROM partners WHERE clientId = ?', [came.id])).toEqual({ name: 'Möbel Winkler', notes: null })
    expect(db.one('SELECT status, approvedAt, approvedHash FROM bankPayments WHERE clientId = ?', [came.id])).toEqual({ status: 'open', approvedAt: null, approvedHash: null })
    expect(JSON.parse(came.settings)).toEqual({ payroll: { companyNumber: '99000014', bg: { name: 'BG Holz', member: '7', pin: '', classes: [] } } })
    const text = Object.entries(unzipSync(archive)).map(([n, b]) => `${n}\n${strFromU8(b)}`).join('\n')
    for (const word of ['Zahlt spät', 'C-Mandant', '48151', 'Vorkasse', 'lohnt nicht', 'Entwurf', 'Vermerk']) expect([word, text.includes(word)]).toEqual([word, false])
  })

  test('without some rights the rest still arrives, and the preview names what is missing', async () => {
    const p = await preview(await exportOf(there, alpha.id, ben))
    expect(p.hints[0]).toMatch(/durfte im Portal nicht alles lesen. Es fehlt: .*Lohn/)
    expect(p.counts).toMatchObject({ entries: 2, partners: 1 })
    expect(p.counts.documents).toBeUndefined()
    expect(p.counts.bankPayments).toBeUndefined()
  })
})

describe('a changed file is refused or shown as changed', () => {
  const attacks: [string, () => Uint8Array, string][] = [
    ['a changed table', () => tamper((f) => rows(f, 'partners', (r) => (r.name = 'Anders')), false), 'passt nicht zur Prüfsumme'],
    ['a changed document', () => tamper((f) => (f[Object.keys(f).find((n) => n.startsWith('belege/'))!] = bytes('ausgetauscht'))), 'passt nicht zur Prüfsumme'],
    ['a locked entry changed with fresh checksums', () => tamper((f) => rows(f, 'entries', (r) => r.journalNo === 2 && (r.text = 'anders'))), 'nach dem Festschreiben verändert'],
    ['a table only a firm can fill', () => smuggle('amlChecks', '["id","clientId"]'), 'die ein Mandant nicht mitnehmen kann'],
    ['a field only a firm can fill', () => smuggle('partners', '["id","clientId","notes"]'), 'unbekannte Spalten'],
    ['settings nobody can read', () => tamper((f) => rows(f, 'clients', (r) => (r.settings = '{kaputt'))), 'unlesbar'],
  ]
  for (const [name, make, reason] of attacks) test(name, async () => {
    const id = await upload(here, [make()])
    await expect(here.call('system.importPreview', { id })).rejects.toThrow(reason)
    await expect(here.call('system.importClient', { id, number: 88_000 })).rejects.toThrow(reason)
  })

  test('with fresh checksums the number no longer is the one the portal shows', async () => {
    for (const file of [tamper((f) => rows(f, 'partners', (r) => (r.name = 'Anders'))), tamper((_, m) => void (m.by = 'firm')), tamper((_, m) => void (m.without = ['lohn']))]) expect((await preview(file)).check).not.toBe(shown)
  })

  test('settings of the firm are not read from it', async () => {
    const c = await bring(here, [tamper((f) => rows(f, 'clients', (r) => (r.settings = '{"practice.fees":{"hourlyRate":1},"portal":{"approvers":[1]},"vat":{"pay":"mandate"}}')))], 77_002)
    expect(JSON.parse(c.settings)).toEqual({ vat: { pay: 'mandate' } })
  })
})

test('the number is shown to the person who made the export, and to nobody else of the client', async () => {
  expect(shown).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/)
  expect((await anna.call('system.exportInfo', { clientId: alpha.id })).checks).toHaveLength(1)
  const other = await person(there, { email: 'cora@alpha.example', clients: [{ clientId: alpha.id, perms: { stammdaten: 'read' } }] })
  expect((await other.call('system.exportInfo', { clientId: alpha.id })).checks).toEqual([])
})
