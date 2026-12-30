import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let mine: Client
let other: Client
let clerk: Actor
let owner: Actor
beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Krisen GmbH', contact: 'Eva Kurz', email: 'info@krise.example' })
  other = testClient(w.db, { name: 'Fremde AG' })
  clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', clients: [{ clientId: mine.id, perms: {} }], perms: { kanzlei: 'write', beratung: 'write' } })
  owner = await person(w, { email: 'chefin@test.example', clients: [{ clientId: mine.id, perms: { beratung: 'write' } }] })
})

test('the check starts from the books: cash, overdue suppliers, equity', async () => {
  const supplier = savePartner(w.db, mine, { kind: 'supplier', name: 'Holz AG' })
  const account = w.db.value<string>('SELECT account FROM partners WHERE id = ?', [supplier])!
  post(w.db, mine.id, [
    { date: '2026-01-02', amount: 2_500_000, side: 'S', account: '1200', contra: '0800', text: 'Stammkapital' },
    { date: '2026-01-05', amount: 2_000_000, side: 'S', account: '4980', contra: '1200', text: 'Verlust' },
    { date: addDays(today(), -60), amount: 3_000_000, side: 'S', account: '4980', contra: account, doc1: 'R1', dueDate: addDays(today(), -30), text: 'Rechnung' },
  ])
  const { id } = await clerk.call('advisory.addCase', { clientId: mine.id, kind: 'crisis' })
  const { input } = await clerk.call('advisory.case', { clientId: mine.id, id })
  expect(input).toMatchObject({ limited: true, funds: [{ amount: 500_000 }], due: [{ label: 'Holz AG', amount: 3_000_000 }], capital: 2_500_000, equity: -2_500_000, goingConcern: 'open' })
  expect((await clerk.fetch(`advisory/${mine.id}/cases/${id}/pdf`)).headers.get('content-type')).toBe('application/pdf')

  const draft = await clerk.call('advisory.noticeDraft', { clientId: mine.id, caseId: id })
  expect(draft.body).toContain('§ 102 StaRUG')
  const { postId } = await clerk.call('advisory.sendNotice', { clientId: mine.id, caseId: id, ...draft })
  expect(w.db.one('SELECT subject, status, clientId FROM postItems WHERE id = ?', [postId])).toEqual({ subject: draft.subject, status: 'draft', clientId: mine.id })
  const [notice] = await clerk.call('advisory.notices', { clientId: mine.id })
  expect(notice.state).toBe('draft')
  expect(notice.findings.join()).toContain('§ 17 InsO')
  await clerk.call('advisory.confirmNotice', { clientId: mine.id, id: notice.id, confirmedOn: today(), note: 'am Telefon' })
  // The log outlives the check.
  await clerk.call('advisory.removeCase', { clientId: mine.id, id })
  expect((await clerk.call('advisory.notices', { clientId: mine.id }))[0]).toMatchObject({ caseId: null, confirmedOn: today() })
  expect(() => w.db.run('DELETE FROM advisoryNotices')).toThrow('bleiben erhalten')
})
test('the client neither sees the log nor writes notices; other clients are closed', async () => {
  const { id } = await w.call('advisory.addCase', { clientId: mine.id, kind: 'crisis' })
  const foreign = (await w.call('advisory.addCase', { clientId: other.id, kind: 'crisis' })).id
  for (const [name, input] of [['notices', {}], ['noticeDraft', { caseId: id }]] as const) await expect(owner.call(`advisory.${name}`, { clientId: mine.id, ...input })).rejects.toThrow('Recht')
  const letter = { subject: 'Hinweis', body: 'x'.repeat(60) }
  await expect(clerk.call('advisory.sendNotice', { clientId: mine.id, caseId: foreign, ...letter })).rejects.toThrow('gibt es nicht')
  for (const [name, input] of [['crisisFigures', {}], ['notices', {}], ['sendNotice', { caseId: foreign, ...letter }]] as const) await expect(clerk.call(`advisory.${name}`, { clientId: other.id, ...input })).rejects.toThrow()
})
