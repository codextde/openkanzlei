import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { Db } from '../../src/server/db.ts'
import { getSetting } from '../../src/server/modules/system/settings.ts'
import { keep, restore } from '../../src/server/modules/system/backup.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import type { Client } from '../../src/server/module.ts'
import { seal, unseal } from '../../src/server/secrets.ts'
import { type Actor, person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let anna: Actor
const folder = mkdtempSync(join(tmpdir(), 'ok-backup-'))
const bytes = (text: string) => new TextEncoder().encode(text)
beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH', email: 'anna@alpha.example' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  for (const c of [a, b]) {
    post(w.db, c.id, [{ date: '2026-03-05', amount: 11_900, side: 'S', account: '1200', contra: '8400', text: `Verkauf ${c.name}` }])
    commitBatch(w.db, c.id, w.db.value<number>('SELECT id FROM batches WHERE clientId = ?', [c.id])!)
  }
  saveDocument(w.db, { clientId: a.id, name: 'Rechnung ä.pdf', mime: 'application/pdf', bytes: bytes('Rechnung A'), kind: 'invoice_in', date: '2026-03-05' })
  saveDocument(w.db, { clientId: a.id, name: 'Lohn.pdf', mime: 'application/pdf', bytes: bytes('Lohn A'), kind: 'payroll', date: '2026-03-05' })
  saveDocument(w.db, { clientId: a.id, name: 'gemeinsam.pdf', mime: 'application/pdf', bytes: bytes('gemeinsam'), date: '2026-03-05' })
  saveDocument(w.db, { clientId: b.id, name: 'gemeinsam.pdf', mime: 'application/pdf', bytes: bytes('gemeinsam'), date: '2026-03-05' })
  w.db.update('clients', a.id, { notes: 'zahlt schlecht' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'read', rewe: 'read' } }] })
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('backup', () => {
  let file = ''
  test('snapshot, documents and key in one encrypted file that restores completely', async () => {
    await expect(w.call('system.backupNow')).rejects.toThrow('Ordner und Passwort')
    await expect(w.call('system.saveBackup', { enabled: true, dir: 'relativ', password: 'sicherung-geheim', hour: 2, daily: 7, monthly: 12 })).rejects.toThrow('vollständigen Pfad')
    await w.call('system.saveBackup', { enabled: true, dir: folder, password: 'sicherung-geheim', hour: 2, daily: 7, monthly: 12 })
    const sealed = seal(w.db, 'pin')
    const { id } = await w.call('system.backupNow')
    file = join(folder, readdirSync(folder).find((f) => f.endsWith('.enc'))!)
    expect(readFileSync(file).includes('SQLite')).toBe(false)
    expect(await w.call('system.testBackup', { id })).toMatchObject({ ok: true, documents: 3, problems: [] })
    const target = join(folder, 'neu')
    expect((await restore(file, 'sicherung-geheim', target)).ok).toBe(true)
    const copy = new Db(target)
    expect(copy.value<string>('SELECT name FROM clients WHERE id = ?', [a.id])).toBe('Alpha GmbH')
    expect(unseal(copy, sealed)).toBe('pin')
    // The copy knows where it came from, the running program does not take itself for one.
    const from = (db: Db) => db.value<string>("SELECT value FROM settings WHERE key = 'system.restoredFrom'")
    expect([from(copy), from(w.db)]).toEqual([JSON.stringify(w.db.value('SELECT at FROM backups WHERE id = ?', [id])), null])
    copy.close()
    const download = await w.fetch(`system/backups/${id}`)
    expect(Buffer.from(await download.arrayBuffer()).equals(readFileSync(file))).toBe(true)
  })

  test('wrong password and changed files are found', async () => {
    await expect(restore(file, 'falsch', join(folder, 'x1'))).rejects.toThrow('Passwort')
    const changed = Buffer.from(readFileSync(file))
    changed[changed.length - 200]! ^= 1
    writeFileSync(file, changed)
    const [row] = (await w.call('system.backups')).list
    expect(await w.call('system.testBackup', { id: row.id })).toMatchObject({ ok: false })
  })

  test('retention keeps days and months', () => {
    const days = Array.from({ length: 90 }, (_, i) => ({ id: i, at: new Date(Date.UTC(2026, 0, 1 + i, 2)).toISOString() }))
    const kept = [...keep(days, 7, 12)].map((id) => days[id]!.at.slice(0, 10)).sort()
    expect(kept).toEqual(['2026-01-31', '2026-02-28', '2026-03-25', '2026-03-26', '2026-03-27', '2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31'])
  })
})

describe('Datenauszug (Art. 15, 20 DSGVO)', () => {
  const read = async (who: { fetch(path: string): Promise<Response> }, id: number) => unzipSync(new Uint8Array(await (await who.fetch(`system/export/${id}`)).arrayBuffer()))
  test('the firm gets everything of this client and nothing of another', async () => {
    const files = await read(w, a.id)
    const tables = Object.entries(files).filter(([n]) => n.startsWith('daten/')).map(([n, v]) => [n, strFromU8(v)] as const)
    expect(Object.fromEntries(tables)['daten/entries.csv']).toContain('Verkauf Alpha GmbH')
    expect(tables.map(([n]) => n)).toEqual(expect.arrayContaining(['daten/clients.csv', 'daten/postings.csv', 'daten/documents.csv', 'daten/fiscalYears.csv']))
    expect(tables.map(([, v]) => v).join('')).not.toContain('Beta')
    expect(Object.keys(files).filter((n) => n.startsWith('belege/'))).toHaveLength(3)
    expect(strFromU8(Object.entries(files).find(([n]) => n.endsWith('Rechnung ä.pdf'))![1])).toBe('Rechnung A')
    expect(files['LIESMICH.txt']).toBeDefined()
  })

  test('the client gets the own data within the own rights, without internal notes', async () => {
    const files = await read(anna, a.id)
    const text = Object.entries(files).filter(([n]) => n.endsWith('.csv')).map(([, v]) => strFromU8(v)).join('')
    expect(text).toContain('Verkauf Alpha GmbH')
    expect(text).not.toContain('zahlt schlecht')
    expect(text).not.toContain('Lohn.pdf')
    expect(Object.keys(files).some((n) => n.endsWith('Lohn.pdf'))).toBe(false)
    expect(Object.keys(files)).not.toContain('daten/auditLog.csv')
    expect(strFromU8(files['LIESMICH.txt']!)).toContain('Lohn und Personal')
    expect((await anna.fetch(`system/export/${b.id}`)).status).toBe(403)
    const clerk = await person(w, { email: 'mia@kanzlei.example', kind: 'staff', role: 'staff', allClients: true, perms: { stammdaten: 'read' } })
    expect((await clerk.fetch(`system/export/${a.id}`)).status).toBe(403)
  })
})

describe('Löschen (§ 147 Abs. 3 AO, § 66 StBerG)', () => {
  test('refused while something must be kept, then complete and with proof', async () => {
    const remove = (extra: object = {}) => w.call('system.deleteClient', { clientId: a.id, number: a.number, password: 'sehr-geheim-1', ...extra })
    await expect(remove()).rejects.toThrow('noch nicht beendet')
    w.db.update('clients', a.id, { until: '2026-06-30' })
    await expect(remove()).rejects.toThrow(`31.12.${Number(today().slice(0, 4)) + 10}`)
    // The same client, eleven years older.
    w.db.raw.run('DROP TRIGGER entriesLockedUpdate')
    w.db.run("UPDATE entries SET date = '2015-03-05', createdAt = '2015-03-05' WHERE clientId = ?", [a.id])
    w.db.run("UPDATE fiscalYears SET start = '2015-01-01', \"end\" = '2015-12-31' WHERE clientId = ?", [a.id])
    w.db.run("UPDATE documents SET keepUntil = '2023-12-31' WHERE clientId = ?", [a.id])
    w.db.update('clients', a.id, { until: '2016-06-30' })
    await w.call('system.setHold', { clientId: a.id, hold: 'Klage läuft' })
    await expect(remove()).rejects.toThrow('Klage läuft')
    await w.call('system.setHold', { clientId: a.id, hold: '' })
    await expect(remove({ number: b.number })).rejects.toThrow('Mandantennummer')
    await expect(remove({ password: 'falsch-falsch' })).rejects.toThrow('Passwort')

    const shas = w.db.all<{ sha: string; name: string }>('SELECT sha, name FROM documents WHERE clientId = ?', [a.id])
    const { proof } = await remove()
    const dump = w.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'documentText%'").map((t) => JSON.stringify(w.db.all(`SELECT * FROM "${t.name}"`))).join('')
    expect(dump).not.toContain('Alpha')
    expect(dump).not.toContain('anna@')
    expect(dump).toContain('Beta GmbH')
    expect(w.db.all('PRAGMA foreign_key_check')).toEqual([])
    const path = (sha: string) => join(w.db.dir, 'files', sha.slice(0, 2), sha)
    for (const { sha, name } of shas) expect(existsSync(path(sha))).toBe(name === 'gemeinsam.pdf')
    // The locks of everybody else are back.
    expect(() => w.db.run('DELETE FROM entries WHERE clientId = ?', [b.id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM auditLog')).toThrow('festgeschrieben')
    expect((await w.call('system.deletions'))[0]).toMatchObject({ id: proof, clientNumber: a.number, valid: true })
    expect((await w.fetch(`system/deletions/${proof}`)).headers.get('content-type')).toBe('application/pdf')
  })

  test('a client set up by mistake can go at once', async () => {
    const wrong = testClient(w.db, { name: 'Versehen' })
    await w.call('system.deleteClient', { clientId: wrong.id, number: wrong.number, password: 'sehr-geheim-1' })
    expect(w.db.value('SELECT id FROM clients WHERE id = ?', [wrong.id])).toBeNull()
  })
})

test('secrets in settings are sealed', async () => {
  await w.call('system.saveMail', { mail: { host: 'mail.kanzlei.example', port: 465, user: 'post', password: 'mail-geheim', from: 'post@kanzlei.example' } })
  expect(JSON.stringify(w.db.all('SELECT * FROM settings'))).not.toContain('mail-geheim')
  expect(unseal(w.db, getSetting(w.db, 'mail', { password: '' }).password)).toBe('mail-geheim')
  expect(JSON.stringify(await w.call('system.firmSettings'))).not.toContain('password')
  await w.call('system.saveMail', { mail: { host: 'neu.kanzlei.example', port: 587, user: 'post', from: 'post@kanzlei.example' } })
  expect(unseal(w.db, getSetting(w.db, 'mail', { password: '' }).password)).toBe('mail-geheim')
})
