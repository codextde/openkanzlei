import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, reverseEntry, verifyChain } from '../../src/server/modules/ledger/service.ts'
import { verifyApprovals } from '../../src/server/modules/portal/approvals.ts'
import { requestApproval } from '../../src/server/modules/portal/service.ts'
import { originsOf } from '../../src/server/modules/system/importOrigin.ts'
import type { Manifest } from '../../src/server/modules/system/transfer.ts'
import { type Actor, person } from './actors.ts'
import { bring, bytes, exportOf, type Files, list, rows, sha, tampered, upload } from './archives.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)

let there: World
let here: World
let alpha: Client
let secret: number
let anna: Actor
let archive: Uint8Array

const tamper = (change: (files: Files, manifest: Manifest) => void, seal = true) => tampered(archive, change, seal)
/** Writes another unpacked size into the directory of a ZIP with one file. */
function announce(zip: Uint8Array, size: number): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length)
  for (let i = 0; i < zip.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, size, true)
  return zip
}
const storedIn = (w: World) => (existsSync(join(w.db.dir, 'files')) ? (readdirSync(join(w.db.dir, 'files'), { recursive: true }) as string[]).filter((n) => n.length > 60).sort() : [])
/** Everything in the installation except the audit log. */
const dump = (w: World) => sha(bytes(w.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('auditLog','sessions') ORDER BY name").map((t) => `${t.name} ${JSON.stringify(w.db.all(`SELECT * FROM "${t.name}"`))}`).join('\n')))
const year = (w: World, clientId: number) => w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start LIMIT 1', [clientId])!
const balances = (w: World, clientId: number) => w.db.all('SELECT account, SUM(debit) AS debit, SUM(credit) AS credit FROM postings WHERE clientId = ? GROUP BY account ORDER BY account', [clientId])

beforeAll(async () => {
  there = await world()
  here = await world()
  const { db } = there
  testClient(db, { name: 'Fremd GmbH' })
  alpha = testClient(db, { name: 'Alpha GmbH', email: 'anna@alpha.example' })
  for (const name of ['Eins GmbH', 'Zwei GmbH', 'Drei GmbH']) {
    const c = testClient(here.db, { name })
    post(here.db, c.id, [{ date: '2026-01-10', amount: 100, side: 'S', account: '1200', contra: '8400', text: name }])
  }
  const clerk = await person(there, { email: 'mia@kanzlei.example', name: 'Mia Klar', kind: 'staff', role: 'staff', allClients: true, perms: { rewe: 'commit', stammdaten: 'write', belege: 'write' } })
  const invoice = saveDocument(db, { clientId: alpha.id, name: 'Rechnung ä.pdf', mime: 'application/pdf', bytes: bytes('Rechnung A'), kind: 'invoice_in', date: '2026-03-05', userId: clerk.id })
  const [first] = post(db, alpha.id, [{ date: '2026-03-05', amount: 11_900, side: 'S', account: '1200', contra: '8400', text: 'Verkauf', documentId: invoice }, { date: '2026-03-06', amount: 5_000, side: 'H', account: '1200', contra: '4930', text: 'Einkauf' }], { userId: clerk.id })
  commitBatch(db, alpha.id, db.value<number>('SELECT id FROM batches WHERE clientId = ?', [alpha.id])!)
  reverseEntry(db, alpha.id, first!, { userId: 1 })
  for (const { id } of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [alpha.id])) commitBatch(db, alpha.id, id)
  post(db, alpha.id, [{ date: '2026-04-01', amount: 700, side: 'S', account: '1200', contra: '8400', text: 'Noch offen' }], { userId: clerk.id })
  secret = saveDocument(db, { clientId: alpha.id, name: 'Geheim.pdf', mime: 'application/pdf', bytes: bytes('nur für Mia'), kind: 'report', date: '2026-03-05' })
  requestApproval(db, { clientId: alpha.id, ref: 'manual:geheim', title: 'Geheime Freigabe', documentId: secret, area: 'stammdaten' })
  db.insert('documentAccess', { documentId: secret, kind: 'user', refId: clerk.id })
  db.update('documents', secret, { limited: 1 })
  db.insert('documentMailboxes', { clientId: alpha.id, host: 'mail.alpha.example', port: 993, user: 'belege', password: 'streng-geheim' })
  anna = await person(there, { email: 'anna@alpha.example', name: 'Anna Alt', clients: [{ clientId: alpha.id, perms: { stammdaten: 'read', belege: 'read', rewe: 'read' }, approve: true }] })
  archive = await exportOf(there, alpha.id)
})
afterAll(() => [there, here].forEach((w) => rmSync(w.db.dir, { recursive: true, force: true })))

describe('one client moves to another installation', () => {
  let came: Client
  test('the preview says what comes and what stays, and changes nothing', async () => {
    const before = [dump(here), storedIn(here)]
    const preview = await here.call('system.importPreview', { id: await upload(here, [archive]) })
    expect(preview).toMatchObject({ name: 'Alpha GmbH', before: alpha.number, firm: 'Testkanzlei', counts: { documents: 1, entries: 4 }, missingParts: [], years: [{ name: '2026', entries: 4, locked: 3, closed: false }] })
    expect(preview.check).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/)
    expect(preview.left.map((l: { reason: string }) => l.reason)).toEqual(expect.arrayContaining(['Personen, Zugänge und Rechte', 'Zugangsdaten zu Banken und Postfächern']))
    expect(preview.hints.join(' ')).toContain('Ein Dokument war auf einzelne Personen beschränkt')
    expect([dump(here), storedIn(here)]).toEqual(before)
    // The firm that made the export can read the same number in its audit log.
    expect(there.db.value("SELECT json_extract(data, '$.check') FROM auditLog WHERE entity = 'clientArchive' ORDER BY id DESC LIMIT 1")).toBe(preview.check)
  })

  test('everything arrives, under a new number and with new ids', async () => {
    const files = storedIn(here).length
    came = await bring(here, [archive], 77_001)
    expect(came).toMatchObject({ number: 77_001, name: 'Alpha GmbH', email: 'anna@alpha.example' })
    expect(came.id).not.toBe(alpha.id)
    expect(balances(here, came.id)).toEqual(balances(there, alpha.id))
    expect(here.db.all('PRAGMA foreign_key_check')).toEqual([])
    const linked = here.db.one<{ sha: string; name: string; clientId: number }>("SELECT d.sha, d.name, d.clientId FROM entries e JOIN documents d ON d.id = e.documentId WHERE e.clientId = ? AND e.text = 'Verkauf'", [came.id])!
    expect(linked).toMatchObject({ name: 'Rechnung ä.pdf', clientId: came.id })
    expect(readFileSync(join(here.db.dir, 'files', linked.sha.slice(0, 2), linked.sha), 'utf8')).toBe('Rechnung A')
    const original = here.db.value<number>("SELECT id FROM entries WHERE clientId = ? AND text = 'Verkauf' AND reversalOf IS NULL", [came.id])
    expect(here.db.value('SELECT reversalOf FROM entries WHERE clientId = ? AND reversalOf IS NOT NULL', [came.id])).toBe(original)
    // Invoice and audit log; the limited one stayed.
    expect(storedIn(here)).toHaveLength(files + 2)
    expect(here.db.value('SELECT COUNT(*) FROM documentMailboxes')).toBe(0)
    expect(here.db.value('SELECT COUNT(*) FROM users')).toBe(1)
    expect(here.db.value('SELECT COUNT(*) FROM entries WHERE clientId = ? AND createdBy IS NOT NULL', [came.id])).toBe(0)
    expect(readdirSync(join(here.db.dir, 'einlesen')).length).toBeLessThanOrEqual(1)
  })

  test('the audit log comes as a file with the names of the people', () => {
    const doc = here.db.one<{ sha: string; internal: number; folder: string }>("SELECT sha, internal, folder FROM documents WHERE clientId = ? AND name LIKE 'Aenderungsprotokoll%'", [came.id])!
    expect(doc).toMatchObject({ internal: 1, folder: 'Übernahme' })
    expect(readFileSync(join(here.db.dir, 'files', doc.sha.slice(0, 2), doc.sha), 'utf8')).toContain('Test Admin')
    expect(here.db.one('SELECT action, entity, userId FROM auditLog WHERE clientId = ? ORDER BY id LIMIT 1', [came.id])).toEqual({ action: 'import', entity: 'client', userId: 1 })
  })

  test('§ 146 Abs. 4 AO: the chain of locked entries holds with the hashes of the old installation, and goes on', () => {
    const fy = year(here, came.id)
    const hashes = (w: World, id: number) => w.db.all('SELECT journalNo, hash FROM entries WHERE clientId = ? AND journalNo IS NOT NULL ORDER BY journalNo', [id])
    expect(hashes(here, came.id)).toEqual(hashes(there, alpha.id))
    expect(verifyChain(here.db, came.id, fy)).toEqual({ checked: 3, brokenAt: null })
    commitBatch(here.db, came.id, here.db.value<number>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [came.id])!, 1)
    expect(verifyChain(here.db, came.id, fy)).toEqual({ checked: 4, brokenAt: null })
  })

  test('a locked entry that is changed after the import is found, by amount and by document', () => {
    const { db } = here
    const fy = year(here, came.id)
    db.run('SAVEPOINT x')
    for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'entries'")) db.run(`DROP TRIGGER "${name}"`)
    const entry = db.value<number>('SELECT id FROM entries WHERE clientId = ? AND journalNo = 2', [came.id])
    db.run('SAVEPOINT y')
    for (const change of ['amount = 1', "text = 'anders'", 'documentId = (SELECT MAX(id) FROM documents)', 'createdBy = 1']) {
      db.run(`UPDATE entries SET ${change} WHERE id = ?`, [entry])
      const { brokenAt } = verifyChain(db, came.id, fy)
      // Whoever recorded an entry is kept beside it; the column itself is empty after a move and proves nothing.
      expect([change, brokenAt]).toEqual([change, change.startsWith('createdBy') ? null : 2])
      db.run('ROLLBACK TO y')
    }
    db.run('ROLLBACK TO x')
    db.run('RELEASE x')
  })

  test('a second time only under another number; the first one stays as it is', async () => {
    const before = balances(here, came.id)
    await expect(bring(here, [archive], 77_001)).rejects.toThrow('schon vergeben')
    const second = await bring(here, [archive], 77_002)
    expect(second.id).not.toBe(came.id)
    expect(balances(here, came.id)).toEqual(before)
    expect(verifyChain(here.db, second.id, year(here, second.id)).brokenAt).toBeNull()
  })

  test('on to a third installation: the chain still holds, over both moves', async () => {
    const third = await world()
    testClient(third.db)
    const again = await bring(third, [await exportOf(here, came.id)], 5)
    expect(originsOf(third.db, again.id)).toHaveLength(2)
    expect(verifyChain(third.db, again.id, year(third, again.id))).toEqual({ checked: 4, brokenAt: null })
    expect(balances(third, again.id)).toEqual(balances(here, came.id))
    rmSync(third.db.dir, { recursive: true, force: true })
  })
})

describe('approvals', () => {
  test('answers and proof come along; what cannot be checked here is said, what was changed is found', async () => {
    const doc = saveDocument(there.db, { clientId: alpha.id, name: 'Abschluss.pdf', mime: 'application/pdf', bytes: bytes('Abschluss'), kind: 'report', date: '2026-03-05' })
    const approval = requestApproval(there.db, { clientId: alpha.id, ref: 'manual:1', title: 'Abschluss 2025', documentId: doc, area: 'stammdaten' })
    await anna.call('portal.answerApproval', { clientId: alpha.id, id: approval, decision: 'approved', password: 'sehr-geheim-1' })
    const mine = await exportOf(there, alpha.id)
    const preview = await here.call('system.importPreview', { id: await upload(here, [mine]) })
    expect(preview.hints.join(' ')).toContain('nur in der bisherigen Installation')
    const c = await bring(here, [mine], 77_010)
    expect(verifyApprovals(here.db, c.id)).toMatchObject({ checked: 1, imported: 1, brokenAt: null })
    expect(here.db.one('SELECT a.ref, a.status, w.name FROM approvals a JOIN approvalAnswers w ON w.approvalId = a.id WHERE a.clientId = ?', [c.id])).toEqual({ ref: 'manual:1', status: 'approved', name: 'Anna Alt' })
    expect(here.db.value("SELECT COUNT(*) FROM documents WHERE clientId = ? AND name LIKE 'Nachweis-Freigabe%'", [c.id])).toBe(1)
    here.db.run('SAVEPOINT x')
    for (const { name } of here.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'approvalAnswers'")) here.db.run(`DROP TRIGGER "${name}"`)
    here.db.run("UPDATE approvalAnswers SET name = 'Jemand' WHERE clientId = ?", [c.id])
    expect(verifyApprovals(here.db, c.id).brokenAt).not.toBeNull()
    here.db.run('ROLLBACK TO x')
    here.db.run('RELEASE x')
  })
})

describe('what is refused, without a trace', () => {
  const attacks: [string, () => Uint8Array, string][] = [
    ['a changed table', () => tamper((f) => rows(f, 'entries', (r) => (r.text = 'anders')), false), 'passt nicht zur Prüfsumme'],
    ['a changed file', () => tamper((f) => (f[Object.keys(f).find((n) => n.startsWith('belege/'))!] = bytes('ausgetauscht'))), 'passt nicht zur Prüfsumme'],
    ['a locked entry changed with fresh checksums', () => tamper((f) => rows(f, 'entries', (r) => r.journalNo === 2 && (r.text = 'anders'))), 'nach dem Festschreiben verändert'],
    ['a changed amount hidden among the kept values', () => tamper((f, m) => {
      m.origins = [{ at: '', firm: '', number: 1, shift: {}, last: {}, locked: {}, kept: { '1:1': { amount: 1 } as never }, approvals: null }]
    }), 'Inhaltsliste'],
    ['uneven postings', () => tamper((f) => rows(f, 'postings', (r, n) => n === 0 && (r.debit = 1))), 'Soll und Haben'],
    ['postings of another day', () => tamper((f) => rows(f, 'postings', (r) => (r.date = '2026-01-01'))), 'Kontenblätter'],
    ['rows of another client', () => tamper((f) => rows(f, 'postings', (r, n) => n === 0 && (r.clientId = 1))), 'eines anderen Mandanten'],
    ['a column that does not exist', () => tamper((f) => (f['einlesen/partners.jsonl'] = strToU8('["id","clientId","name\\") VALUES (1); --"]\n[1,1,"x"]'))), 'unbekannte Spalten'],
    ['text where a number belongs', () => tamper((f) => rows(f, 'entries', (r) => (r.amount = '1; DROP TABLE users'))), 'etwas anderes als erwartet'],
    ['a row missing', () => tamper((f, m) => {
      const lines = strFromU8(f['einlesen/fiscalYears.jsonl']!).split('\n').slice(0, 1)
      f['einlesen/fiscalYears.jsonl'] = strToU8(lines.join('\n'))
      m.tables.fiscalYears!.rows = 0
    }), 'Es wird nichts eingelesen'],
    ['a newer version', () => tamper((_, m) => void (m.levels.ledger!++, (m.program = '99.0.0'))), 'auf 99.0.0 oder neuer'],
    ['an older version', () => tamper((_, m) => void m.levels.ledger!--), 'Bitte die andere Installation auf den Stand dieser hier'],
    ['another format', () => tamper((_, m) => void ((m as { version: number }).version = 2)), 'diese Installation aktualisieren'],
    ['no part for the import', () => zipSync(Object.fromEntries(Object.entries(unzipSync(archive)).filter(([n]) => !n.startsWith('einlesen/')))), 'fehlt der Teil zum Einlesen'],
    ['a missing file', () => tamper((f) => delete f[Object.keys(f).find((n) => n.startsWith('belege/'))!]), 'fehlt'],
    ['no ZIP at all', () => bytes('Hallo Welt, das ist kein Archiv.'.repeat(4)), 'Archiv'],
    ['a bomb', () => announce(zipSync({ [list]: new Uint8Array(1000) }), 210 * 1024 * 1024), 'größer als 200 MB'],
  ]
  for (const [name, make, reason] of attacks) test(name, async () => {
    const before = [dump(here), storedIn(here)]
    const id = await upload(here, [make()])
    await expect(here.call('system.importPreview', { id })).rejects.toThrow(reason)
    await expect(here.call('system.importClient', { id, number: 88_000 })).rejects.toThrow(reason)
    expect([dump(here), storedIn(here)]).toEqual(before)
  })

  test('tables that do not belong to a client are not even looked at', async () => {
    const users = here.db.all('SELECT * FROM users')
    const c = await bring(here, [tamper((f, m) => {
      f['einlesen/users.jsonl'] = strToU8('["id","email","name","kind","role"]\n[99,"boese@x.example","Böse","staff","admin"]')
      m.tables.users = { rows: 1, sha: '' }
      f['einlesen/clientAccess.jsonl'] = strToU8(`["clientId","userId","perms"]\n[${alpha.id},1,"{}"]`)
      m.tables.clientAccess = { rows: 1, sha: '' }
      f['../../../../etc/boese'] = bytes('x')
    })], 88_001)
    expect(here.db.all('SELECT * FROM users')).toEqual(users)
    expect(here.db.value('SELECT COUNT(*) FROM clientAccess WHERE clientId = ?', [c.id])).toBe(0)
  })

  test('the same file twice in one archive, two different exports, a part missing', async () => {
    await expect(here.call('system.importPreview', { id: await upload(here, [archive, archive]) })).rejects.toThrow('doppelt enthalten')
    const divided = tamper((f, m) => {
      const name = Object.keys(f).find((n) => n.startsWith('belege/'))!
      delete f[name]
      m.parts = 2
      m.files.find((x) => x.name === name)!.part = 2
    })
    const id = await upload(here, [divided])
    expect(await here.call('system.importPreview', { id })).toMatchObject({ missingParts: [2] })
    await expect(here.call('system.importClient', { id, number: 88_002 })).rejects.toThrow('fehlt Teil 2')
  })

  test('only the administration, only the own upload, only what was announced', async () => {
    const id = await upload(here, [archive])
    const clerk = await person(here, { email: 'nils@kanzlei.example', kind: 'staff', role: 'staff', allClients: true, perms: { stammdaten: 'write', rewe: 'commit', kanzlei: 'write' } })
    for (const [name, input] of [['importStart', { files: [{ name: 'x', size: 1 }] }], ['importPreview', { id }], ['importClient', { id, number: 1 }], ['importCancel', { id }]] as const) await expect(clerk.call(`system.${name}`, input)).rejects.toThrow('Administration')
    expect((await clerk.fetch(`system/import/${id}/0?at=0`, { method: 'POST', headers: { origin: 'http://localhost' }, body: 'x' })).status).toBe(403)
    const second = await person(here, { email: 'olga@kanzlei.example', kind: 'staff', role: 'admin', allClients: true })
    await expect(second.call('system.importPreview', { id })).rejects.toThrow('jemand anders')
    const post = (path: string, body: string) => here.fetch(`system/import/${path}`, { method: 'POST', headers: { origin: 'http://localhost' }, body })
    expect((await post(`${id}/0?at=0`, 'x')).status).toBe(413)
    expect((await post(`${id}/7?at=0`, 'x')).status).toBe(404)
    expect((await post(`..%2F..%2Ffiles/0?at=0`, 'x')).status).toBe(404)
    const { id: next } = await here.call('system.importStart', { files: [{ name: 'a.zip', size: 10 }] })
    expect((await post(`${next}/0?at=0`, 'abc')).status).toBe(200)
    expect((await post(`${next}/0?at=0`, 'abc')).status).toBe(409)
    await expect(here.call('system.importPreview', { id: next })).rejects.toThrow('nicht vollständig')
    await here.call('system.importCancel', { id: next })
    await expect(here.call('system.importPreview', { id: next })).rejects.toThrow('gibt es nicht mehr')
  })
})

describe('what the export gives away', () => {
  test('nothing of a limited document, and no logins', () => {
    const files = unzipSync(archive)
    const text = Object.entries(files).map(([n, b]) => `${n}\n${strFromU8(b)}`).join('\n')
    for (const word of ['nur für Mia', 'Geheim.pdf', 'streng-geheim']) expect([word, text.includes(word)]).toEqual([word, false])
  })
})
