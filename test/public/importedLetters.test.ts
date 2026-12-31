import { expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { configOf } from '../../src/server/modules/public/base.ts'
import { withoutLocks } from '../../src/server/modules/system/scope.ts'
import { bring, exportOf, rows, tampered } from '../admin/archives.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'
import { order, town } from './town.ts'

/** What somebody writes into the file of an export is text at most: no object of it reaches a letter. */
const cell = { attachment: { src: import.meta.path, name: 'x' }, width: 9, height: 9 }
const readable = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

test('gefälschte Angaben aus einer Exportdatei kommen in kein Schreiben der Gemeinde', async () => {
  const [there, here] = [await world(), await world()]
  testClient(here.db, { name: 'Eins GmbH' })
  const t = await town(there, { opening: { '1891': 300_000_00, '2011': -300_000_00 } })
  const { clientId } = t
  await order(t, { direction: 'in', date: '2026-02-10', amount: 100_00, product: '111', account: '4411' })
  const [item] = await t.cashA.call('public.items', { clientId, direction: 'in' })
  await t.cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount: 100_00, reference: item.reference })
  there.db.run('UPDATE publicItems SET enforcedOn = ? WHERE clientId = ?', ['2026-02-15', clientId])
  const office = { name: 'Amtsgericht', street: '', zip: '', city: 'Hall' }
  const plot = { register: 'Hall', sheet: '1', number: '', parcel: '', amount: 100_00 }
  const mortgage = { clientId, reference: item.reference, partnerId: item.partnerId, date: '2026-02-11', office: JSON.stringify(office), plots: JSON.stringify([plot]), amount: 100_00, claims: JSON.stringify([{ text: 'Miete', due: '2026-02-10', notice: null, amount: 100_00 }]), enteredOn: '2026-02-12', entry: '1', createdBy: 1 }
  for (const nr of [1, 2]) there.db.insert('publicMortgages', { ...mortgage, nr })
  const line = { objectId: 1, levy: 'hundesteuer', kind: 'main', label: 'Hundesteuer', detail: '1 Hund', account: '4031', product: '611', before: 0, amount: 96_00, dues: [{ date: '2026-07-01', amount: 96_00 }], law: null }
  const runId = there.db.insert('publicLevyRuns', { clientId, year: 2026, date: '2026-02-01', kind: 'annual', status: 'released', data: '[]', count: 2, total: 192_00, createdBy: 1, createdAt: '2026-02-01' })
  for (const nr of [1, 2]) there.db.insert('publicNotices', { clientId, runId, nr: `2026/0000${nr}`, kind: 'annual', year: 2026, reference: item.reference, partnerId: item.partnerId, date: '2026-02-01', effective: '2026-02-04', total: 96_00, lines: JSON.stringify({ lines: [line], remedy: 'Widerspruch' }) })

  // Settings that do not fit count as not set, so they are let in.
  const file = tampered(await exportOf(there, clientId, t.cashA), (files) => {
    rows(files, 'clients', (r) => { r.settings = JSON.stringify({ ...JSON.parse(String(r.settings)), public: { ...JSON.parse(String(r.settings)).public, mayor: cell, enforcementRemedy: cell, vat: cell } }) })
  })
  const forge = (r: Record<string, unknown>, table: string) => {
    if (table === 'publicMortgages' && r.nr === 1) Object.assign(r, { plots: JSON.stringify([{ ...plot, register: cell }]), claims: JSON.stringify([{ text: cell, due: '2026-02-10', notice: null, amount: 1 }]), office: JSON.stringify({ ...office, name: cell }) })
    if (table === 'publicNotices' && r.nr === '2026/00001') r.lines = JSON.stringify({ lines: [{ ...line, label: cell }], remedy: cell })
    return r
  }
  const tables = ['publicMortgages', 'publicNotices']
  for (const table of tables) await expect(bring(here, [tampered(file, (files) => rows(files, table, (r) => forge(r, table)))], 4711)).rejects.toThrow(`Die Tabelle „${table}“ im Auszug stimmt nicht`)

  // What an earlier version let in is still there.
  const c = await bring(here, [file], 4711)
  withoutLocks(here.db, tables, 'UPDATE', () => {
    for (const table of tables) for (const { id, ...row } of here.db.all<{ id: number }>(`SELECT * FROM "${table}" WHERE clientId = ?`, [c.id])) here.db.update(table, id, forge(row, table) as Record<string, string>)
  })
  const cash = await person(here, { email: 'kasse@town.example', name: 'Kasse', clients: [{ clientId: c.id, perms: { rewe: 'write', bank: 'write', belege: 'read', steuern: 'write' } }] })
  await here.call('public.saveOfficer', { clientId: c.id, userId: cash.id, role: 'cash' })

  const config = configOf(getClient(here.db, c.id))
  expect(config).toMatchObject({ state: 'NW', mayor: '', enforcementRemedy: '', vat: null })
  const list = async () => (await cash.call('public.mortgages', { clientId: c.id })).sort((x: { nr: number }, y: { nr: number }) => x.nr - y.nr)
  const [forged, real] = await list()
  expect(forged).toMatchObject({ plots: [], claims: [], office: { name: '', city: '' } })
  expect(real).toMatchObject({ plots: [plot], office, claims: [{ text: 'Miete' }] })
  for (const m of [forged, real]) await cash.call('public.clearMortgage', { clientId: c.id, id: m.id, date: '2026-03-01' })
  for (const m of await list()) {
    const response = await cash.fetch(`files/${c.id}/${m.clearedId}`)
    expect(response.status).toBe(200)
    expect(readable(new Uint8Array(await response.arrayBuffer()))).not.toMatch(/EmbeddedFile|Filespec|FileAttachment/)
  }

  const notices = here.db.all<{ id: number; nr: string }>('SELECT id, nr FROM publicNotices WHERE clientId = ? ORDER BY nr', [c.id])
  const print = (id: number) => here.fetch(`public/${c.id}/notice/${id}`)
  expect(notices.length).toBe(2)
  const answers = await Promise.all(notices.map((n) => print(n.id)))
  expect(answers.map((r) => r.status)).toEqual([400, 200])
  expect(await answers[0]!.text()).toContain('beschädigt')
}, 60_000)
