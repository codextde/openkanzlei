import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { el } from '../../src/core/xml.ts'
import type { Client } from '../../src/server/module.ts'
import { prepareFiling, type FilingType } from '../../src/server/modules/elster/service.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let owner: Actor
let vat: Actor
let payroll: Actor
let looker: Actor
let ids: Record<'vat' | 'wage' | 'other', number>

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  owner = await person(w, { email: 'chef@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', steuern: 'commit' } }] })
  const staff = (email: string, perms: Record<string, string>) => person(w, { email, kind: 'staff', role: 'staff', perms: { stammdaten: 'read', ...perms }, clients: [{ clientId: a.id, perms: { stammdaten: 'read', ...perms } }] })
  vat = await staff('ust@kanzlei.example', { steuern: 'commit' })
  payroll = await staff('lohn@kanzlei.example', { lohn: 'commit' })
  looker = await staff('blick@kanzlei.example', { steuern: 'read' })
  for (const c of [a, b]) post(w.db, c.id, [{ date: '2026-03-10', amount: 11_900, side: 'S', account: '10001', contra: '8400' }])
  const make = (clientId: number, type: FilingType) => prepareFiling(w.db, { clientId, type, period: '2026-03', version: '2026', title: `${type} März`, payload: el('Test'), summary: [] })
  ids = { vat: make(a.id, 'UStVA'), wage: make(a.id, 'LStA'), other: make(b.id, 'UStVA') }
})

test("another client's filings are invisible and out of reach", async () => {
  await expect(vat.call('elster.get', { clientId: b.id, id: ids.other })).rejects.toThrow('gibt es nicht')
  // The id of a foreign filing below one's own client does not help either.
  await expect(vat.call('elster.get', { clientId: a.id, id: ids.other })).rejects.toThrow('gibt es nicht')
  await expect(vat.call('elster.remove', { clientId: a.id, id: ids.other })).rejects.toThrow('gibt es nicht')
  await expect(vat.call('vat.year', { clientId: b.id, year: 2026 })).rejects.toThrow()
  await expect(vat.call('vat.prepare', { clientId: b.id, period: '2026-03' })).rejects.toThrow()
  expect((await vat.call('elster.outbox')).map((r: { id: number }) => r.id)).toEqual([ids.vat])
  expect((await vat.call('vat.firmMonth', { month: '2026-03' })).map((r: { clientId: number }) => r.clientId)).toEqual([a.id])
  expect(await vat.call('vat.prepareMany', { items: [{ clientId: b.id, kind: 'ustva', period: '2026-03' }] })).toMatchObject([{ filingId: null, error: 'Dafür fehlt das Recht.' }])
  for (const path of [`elster/${b.id}/${ids.other}/xml`, `elster/${a.id}/${ids.other}/pdf`, `vat/${b.id}/annual/2026/pdf`]) expect((await vat.fetch(path)).status).toBeGreaterThanOrEqual(403)
})

test('payroll tax belongs to payroll, VAT to taxes', async () => {
  expect((await payroll.call('elster.list', { clientId: a.id })).map((r: { type: string }) => r.type)).toEqual(['LStA'])
  expect((await vat.call('elster.list', { clientId: a.id })).map((r: { type: string }) => r.type)).toEqual(['UStVA'])
  await expect(payroll.call('elster.get', { clientId: a.id, id: ids.vat })).rejects.toThrow('gibt es nicht')
  await expect(vat.call('elster.check', { clientId: a.id, id: ids.wage })).rejects.toThrow('gibt es nicht')
})

test('reading is not writing', async () => {
  expect((await looker.call('vat.period', { clientId: a.id, period: '2026-03' })).figures.payable).toBe(1_900)
  await expect(looker.call('vat.prepare', { clientId: a.id, period: '2026-03' })).rejects.toThrow()
  await expect(looker.call('elster.check', { clientId: a.id, id: ids.vat })).rejects.toThrow('Recht')
  await expect(looker.call('elster.approve', { clientId: a.id, id: ids.vat, note: 'Telefonat' })).rejects.toThrow('Recht')
  // Without the right to see the books the lines stay closed.
  expect(await looker.call('vat.entries', { clientId: a.id, period: '2026-03', kz: '81' })).toEqual([])
})

test('the client sees its returns, but filing is the work of the firm', async () => {
  expect(await owner.call('elster.get', { clientId: a.id, id: ids.vat })).toMatchObject({ title: 'UStVA März' })
  for (const [name, input] of [['vat.prepare', { clientId: a.id, period: '2026-03' }], ['elster.send', { clientId: a.id, id: ids.vat }], ['elster.remove', { clientId: a.id, id: ids.vat }], ['elster.saveOptions', { clientId: a.id, approval: false }], ['elster.outbox', {}], ['vat.firmOpen', {}]] as const) {
    await expect(owner.call(name, input)).rejects.toThrow()
  }
  const form = new FormData()
  form.append('date', '2026-04-10')
  expect((await owner.fetch(`elster/${a.id}/${ids.vat}/manual`, { method: 'POST', body: form })).status).toBe(403)
  expect((await owner.fetch('vat-zm/2026-03/xml?account=1234567890')).status).toBe(403)
})

test('ELSTER is set up by the administration only, and paths stay hidden from others', async () => {
  for (const [name, input] of [['elster.saveSetup', { manufacturerId: '12345' }], ['elster.testLibrary', {}], ['elster.certificatePath', { path: '/etc/hosts', pin: '', keepPin: false }], ['elster.acceptPrivacy', {}]] as const) await expect(vat.call(name, input)).rejects.toThrow()
  const form = new FormData()
  form.append('file', new File(['x'], 'a.pfx'))
  expect((await vat.fetch('elster/certificate', { method: 'POST', body: form })).status).toBe(403)
  await w.call('elster.saveSetup', { path: '/opt/geheim' })
  expect((await vat.call('elster.setup')).library.path).toBeNull()
})

test('the client releases a return in the portal, and a new figure takes the release away (§ 87d Abs. 3 AO)', async () => {
  const { filingId } = await vat.call('vat.prepare', { clientId: a.id, period: '2026-03' })
  const status = () => w.db.value<string>('SELECT status FROM filings WHERE id = ?', [filingId])
  const { approvalId } = await vat.call('elster.askApproval', { clientId: a.id, id: filingId })
  await owner.call('portal.answerApproval', { clientId: a.id, id: approvalId, decision: 'rejected', comment: 'Da fehlt eine Rechnung', password: 'sehr-geheim-1' })
  expect(w.db.one('SELECT status, error FROM filings WHERE id = ?', [filingId])).toEqual({ status: 'draft', error: 'chef hat nicht freigegeben: Da fehlt eine Rechnung' })
  const second = await vat.call('elster.askApproval', { clientId: a.id, id: filingId })
  await owner.call('portal.answerApproval', { clientId: a.id, id: second.approvalId, decision: 'approved', password: 'sehr-geheim-1' })
  expect(status()).toBe('approved')
  // The same figures prepared again keep the release, others do not.
  await vat.call('vat.prepare', { clientId: a.id, period: '2026-03' })
  expect(status()).toBe('approved')
  post(w.db, a.id, [{ date: '2026-03-20', amount: 11_900, side: 'S', account: '10001', contra: '8400' }])
  await vat.call('vat.prepare', { clientId: a.id, period: '2026-03' })
  expect(status()).toBe('draft')
})
