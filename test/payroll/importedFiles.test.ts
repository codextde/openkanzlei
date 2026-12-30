/** Files for the insurers that came with a client from another installation: somebody may have edited the export, so they neither count among the files of the firm nor go out under its certificate. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { getClient, loadUser } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { nextNumber } from '../../src/server/modules/payroll/fileNumbers.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { openArchive } from '../../src/server/modules/system/importArchive.ts'
import { readClient } from '../../src/server/modules/system/importRun.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { exported } from '../admin/moving.ts'
import { type World, world } from '../helpers.ts'
import { listen, make, office, ready, server } from './transportWorld.ts'

listen()
let old: World
let w: World
beforeEach(async () => void ([old, w] = [await world(), await world()]))
const firmNumber = '11111110'
type Row = Record<string, unknown>
/** The own export of a client with one file, its rows changed by hand, read into the new installation. */
const move = async (change: (row: Row) => Row = (r) => r, settings: object = {}) => {
  const p = make(old, '12345671')
  await p.write()
  saveClientSetting(old.db, p.clientId, 'payroll', { ...payrollSettings(getClient(old.db, p.clientId)), ...settings })
  const zip = unzipSync(await exported(old.db, loadUser(old.db, 1)!, getClient(old.db, p.clientId)))
  const [table, list] = ['einlesen/payFiles.jsonl', 'einlesen/inhalt.json']
  const [names, ...rows] = strFromU8(zip[table]!).trim().split('\n').map((l) => JSON.parse(l))
  const isList = Array.isArray(names)
  const all: Row[] = isList ? rows.map((r) => Object.fromEntries(names.map((n: string, i: number) => [n, r[i]]))) : [names, ...rows]
  const next = all.map(change)
  zip[table] = strToU8([...(isList ? [names, ...next.map((r) => names.map((n: string) => r[n]))] : next)].map((r) => JSON.stringify(r)).join('\n') + '\n')
  const manifest = JSON.parse(strFromU8(zip[list]!))
  manifest.tables.payFiles.sha = createHash('sha256').update(zip[table]!).digest('hex')
  zip[list] = strToU8(JSON.stringify(manifest))
  return readClient(w.db, openArchive([zipSync(zip)]), { number: 77_777, userId: 1, rehearse: false })
}
const firm = async () => {
  setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
  const a = make(w, '87654322', firmNumber)
  await a.certify()
  await ready(w, a.clientId)
  await a.release()
  return a
}
const forged = (r: Row) => ({ ...r, sender: firmNumber, number: 999_999 })

describe('Eingelesene Dateien', () => {
  test('zählen nicht unter den Dateien der Kanzlei', async () => {
    const a = await firm()
    const { hints } = await move(forged)
    expect(hints.some((h) => h.includes('Dateinummern'))).toBe(true)
    expect(nextNumber(w.db, firmNumber, 'notices', office)).toBe(1)
    const id = await a.write()
    expect(await a.call('sendSvFile', { id })).toMatchObject({ state: 'accepted' })
    expect((await w.call('payroll.svNumbers')).list).toMatchObject([{ sender: firmNumber, number: 1 }])
  })
  test('gehen nicht mit dem Zertifikat der Kanzlei hinaus', async () => {
    await firm()
    const moved = await move((r) => ({ ...r, sender: firmNumber, content: JSON.stringify([{ id: 'x', who: 'Heide, Karla', title: 'Anmeldung', about: { what: 'account', key: '67450665' } }]) }))
    saveClientSetting(w.db, moved.id, 'eubp', { sender: firmNumber, contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, electronic: false, resultMail: '' })
    await w.call('payroll.releaseSvClient', { clientId: moved.id, on: true })
    const id = w.db.value<number>('SELECT id FROM payFiles WHERE clientId = ?', [moved.id])!
    await expect(w.call('payroll.sendSvFile', { clientId: moved.id, id })).rejects.toThrow('aus einer anderen Installation')
    expect(server.received).toEqual([])
  })
  test('auch nicht, wenn der Mandant die Nummer der Kanzlei als seine ausgibt', async () => {
    const a = await firm()
    await move(forged, { companyNumber: firmNumber })
    expect(nextNumber(w.db, firmNumber, 'notices', office)).toBe(1)
    await a.write()
  })
  test('wer selbst sendet, zählt weiter', async () => {
    const { id } = await move((r) => ({ ...r, number: 7 }))
    expect(w.db.one('SELECT sender, number FROM payFiles WHERE clientId = ?', [id])).toEqual({ sender: '12345671', number: 7 })
    expect(nextNumber(w.db, '12345671', 'notices', office)).toBe(8)
  })
})

describe('Die letzte Nummer', () => {
  const row = { sender: '87654322', procedure: 'notices', receiver: office, clientId: null }
  test('verringert ein Administrator nur ausdrücklich, und es steht im Protokoll', async () => {
    const p = make(w, '87654322')
    const first = await p.write()
    w.db.update('payFiles', first, { number: 500 })
    await expect(w.call('payroll.confirmSvNumbers', { list: [{ ...row, number: 41 }] })).rejects.toThrow('Nummer 500 ist hier schon vergeben')
    await w.call('payroll.confirmSvNumbers', { list: [{ ...row, number: 41 }], lower: true })
    expect((await w.call('payroll.svNumbers')).list).toMatchObject([{ number: 41 }])
    expect(w.db.one("SELECT data FROM auditLog WHERE entity = 'svNumbers'")).toMatchObject({ data: expect.stringContaining('"before":500') })
    expect(w.db.value<number>('SELECT number FROM payFiles WHERE id = ?', [await p.write()])).toBe(42)
    expect((await w.call('payroll.svNumbers')).list).toMatchObject([{ number: 42 }])
    // Confirming the list as it is changes nothing.
    await w.call('payroll.confirmSvNumbers', { list: [{ ...row, number: 42 }] })
    expect(nextNumber(w.db, '87654322', 'notices', office)).toBe(43)
  })
  test('hat sechs Stellen: danach sagt das Programm, was zu tun ist', async () => {
    const p = make(w, '87654322')
    w.db.update('payFiles', await p.write(), { number: 999_999 })
    expect((await p.call('svFiles', { month: '2026-02' })).groups.map((g: { procedure: string }) => g.procedure)).toContain('notices')
    await expect(p.write()).rejects.toThrow('Ein Administrator kann sie unter „Senden“ berichtigen')
  })
})
