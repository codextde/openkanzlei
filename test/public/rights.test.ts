import { describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { vatAccounts } from '../../src/core/public/vat.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'
import { order, town, type Town } from './town.ts'

/** Rights at a municipality are none at its businesses: each keeps its books as a client of its own. */
const w = await world()
const secret = /GEHEIM|Privatkunde|ATU12345675/
const setup = (({ received, refunded, paid, remitted }) => ({ method: 'soll', period: 'month', extension: false, product: '111', received, refunded, paid, remitted }))(vatAccounts.NW!)
const nothing = { profit: 40_000_00, turnover: null, kept: 0, keptOn: null, invested: 0, paidOut: 0, paidOutOn: null, adoptedOn: null, released: 0, releasedOn: null, hidden: 0, paidIn: 0, equity: null, nominal: 0, opening: null, certified: false, note: null }
let count = 0

async function withPool(): Promise<{ t: Town; id: number; poolId: number }> {
  const t = await town(w, { opening: { '1891': 300_000_00, '2011': -300_000_00 } })
  const { clientId } = t
  w.db.update('clients', clientId, { vatId: 'DE136695976' })
  await w.call('public.saveProduct', { clientId, nr: '424', name: 'Freibad' })
  await order(t, { direction: 'in', date: '2026-03-10', amount: 1_190_00, product: '424', account: '4411' })
  const poolId = testClient(w.db, { name: `GEHEIM Bäderbetrieb ${++count}`, legalForm: 'bga', vatMethod: 'soll', vatPeriod: 'month', street: 'Badweg 1', zip: '59999', city: 'Musterau', fiscalYearStart: '2026-01-01' }).id
  const { id } = await w.call('public.saveActivity', { clientId, name: 'Freibad', products: ['424'], accounts: ['4411'], sovereign: false, assets: false, lease: false, competition: false, vatRule: '' })
  await w.call('public.linkBusiness', { clientId, id, booksId: poolId, settling: '1890', mapping: { '1771': '1410', '4411': '8200' } })
  post(w.db, poolId, [
    { date: '2026-03-31', amount: 1_190_00, side: 'S', account: '1000', contra: '8400', text: 'GEHEIM Vermietung' },
    { date: '2026-03-31', amount: 500_00, side: 'S', account: '10777', contra: '8336', text: 'GEHEIM Beratung', vatId: 'ATU12345675' },
  ])
  w.db.run("UPDATE partners SET name = 'Privatkunde Wien', vatId = 'ATU12345675' WHERE clientId = ? AND account = '10777'", [poolId])
  return { t, id, poolId }
}
const seen = async (who: Actor, clientId: number) => JSON.stringify(await Promise.all([
  who.call('public.townVat', { clientId, year: 2026 }), who.call('public.activities', { clientId, year: 2026 }), who.call('vat.year', { clientId, year: 2026 }), who.call('vat.entries', { clientId, period: '2026-03', kz: '81' }), who.call('vat.annual', { clientId, year: 2026 }),
  who.call('vat.zmYear', { clientId, year: 2026 }), who.call('vat.zm', { clientId, period: '2026-Q1' }),
]))
const state = (poolId: number) => w.db.one<{ entries: number; vatPeriod: string; audit: number }>('SELECT (SELECT COUNT(*) FROM entries WHERE clientId = c.id) AS entries, vatPeriod, (SELECT COUNT(*) FROM auditLog WHERE clientId = c.id) AS audit FROM clients c WHERE id = ?', [poolId])
const all = 'stammdaten belege rewe bank steuern abschluss kanzlei'.split(' ')
/** People with every right at the municipality and none at the business. */
const outsiders: Record<string, (t: Town) => Promise<Actor>> = {
  'Mandant': async (t) => t.clerk,
  'Mitarbeiter eines anderen Standorts': async (t) => {
    const siteId = (await w.call('system.saveSite', { name: `Hall ${count}` })).id
    const staff = await person(w, { email: `staff${count}@test.example`, kind: 'staff', role: 'staff', allClients: true, perms: Object.fromEntries(all.map((x) => [x, 'commit'])) })
    // As it may stand in an older database; the program itself no longer parts them.
    w.db.run('UPDATE clients SET siteId = ? WHERE id = ?', [siteId, t.clientId])
    await w.call('system.assignSite', { siteId, userIds: [staff.id] })
    return staff
  },
}

describe.each(Object.keys(outsiders))('%s mit Rechten nur bei der Gemeinde', (kind) => {
  test('bucht und ändert nichts beim Betrieb', async () => {
    const { t, id, poolId } = await withPool()
    const who = await outsiders[kind]!(t)
    const { clientId } = t
    const before = state(poolId)
    const refused = (name: string, input: object, text = 'Für einen Betrieb der Gemeinde fehlt Ihnen das Recht') => expect(who.call(name, { clientId, ...input })).rejects.toThrow(text)
    await refused('public.setUpVat', setup, 'Für einen Betrieb der Gemeinde fehlt Ihnen das Recht zu buchen.')
    await w.call('public.setUpVat', { clientId, ...setup })
    const now = state(poolId)
    await refused('public.settleVat', { period: '2026-03' }, 'Für einen Betrieb der Gemeinde fehlt Ihnen das Recht zu buchen.')
    await refused('public.takeOverBusiness', { id, year: 2026 })
    await refused('public.linkBusiness', { id, booksId: null, settling: null, mapping: {} })
    await refused('public.saveBusinessKind', { id, kind: 'regie', lasting: null, lossReason: null, lossSelf: false, lossNote: null })
    await refused('public.saveBusinessYield', { id, year: 2025, ...nothing })
    await refused('public.fileBusinessYield', { id, year: 2025, month: '2026-08', date: '2026-08-31' })
    await refused('public.orderBusinessYield', { id, year: 2025, month: '2026-08', product: '111' })
    expect(state(poolId)).toEqual(now)
    expect(now).toMatchObject({ entries: before!.entries, vatPeriod: 'none' })
  })
  test('sieht nur Summen und „ein Betrieb ohne Zugriff“', async () => {
    const { t, id } = await withPool()
    const who = await outsiders[kind]!(t)
    const { clientId } = t
    await w.call('public.setUpVat', { clientId, ...setup })
    const text = await seen(who, clientId)
    expect(text).not.toMatch(secret)
    expect(text).toContain('ein Betrieb ohne Zugriff')
    expect(await seen(w as never, clientId)).toMatch(secret)
    await expect(who.call('public.businessYield', { clientId, id, year: 2026 })).rejects.toThrow('das Recht, Bücher und Steuern zu sehen')
    // The return of the municipality stays whole; what the sum hides shows in no line.
    expect((await who.call('vat.entries', { clientId, period: '2026-03', kz: '81' })).map((e: { amount: number; entryId: number }) => [e.entryId, e.amount])).toEqual([[0, 1_000_00]])
    expect(await who.call('vat.zm', { clientId, period: '2026-Q1' })).toMatchObject({ total: 500_00, rows: [], problems: [], closed: { lines: 1, amount: 500_00 } })
    const csv = await who.fetch(`vat/${clientId}/zm/2026-Q1/csv`)
    expect([csv.status, secret.test(await csv.text())]).toEqual([403, false])
    if (kind !== 'Mandant') await expect(who.call('vat.prepareZm', { clientId, period: '2026-Q1' })).rejects.toThrow('Kunden eines Betriebs')
  })
})

test('mit den Rechten beim Betrieb geht alles, und dort steht, wer es war', async () => {
  const { t, poolId } = await withPool()
  const { clientId, clerk } = t
  w.db.insert('clientAccess', { userId: clerk.id, clientId: poolId, perms: JSON.stringify({ rewe: 'write', steuern: 'read' }) })
  await clerk.call('public.setUpVat', { clientId, ...setup })
  expect((await clerk.call('public.settleVat', { clientId, period: '2026-03' })).count).toBe(2)
  expect((await clerk.call('public.townVat', { clientId, year: 2026 })).businesses).toEqual([getClient(w.db, poolId).name])
  expect(w.db.all('SELECT action, entity, userId FROM auditLog WHERE clientId = ? ORDER BY id', [poolId])).toEqual([{ action: 'link', entity: 'publicActivity', userId: 1 }, { action: 'setup', entity: 'publicVat', userId: clerk.id }, { action: 'settle', entity: 'publicVat', userId: clerk.id }])
})

test('Gemeinde und Betriebe bleiben an einem Standort', async () => {
  const { t: { clientId }, id, poolId } = await withPool()
  const [hall, ulm] = [(await w.call('system.saveSite', { name: 'Hall am Kocher' })).id, (await w.call('system.saveSite', { name: 'Ulm an der Donau' })).id]
  const sites = () => [clientId, poolId].map((x) => w.db.value('SELECT siteId FROM clients WHERE id = ?', [x]))
  await w.call('system.assignSite', { siteId: hall, clientIds: [clientId] })
  expect(sites()).toEqual([hall, hall])
  await expect(w.call('system.assignSite', { siteId: ulm, clientIds: [poolId] })).rejects.toThrow('bleibt am selben Standort')
  expect(sites()).toEqual([hall, hall])
  await w.call('system.assignSite', { siteId: null, clientIds: [poolId, clientId] })
  expect(sites()).toEqual([null, null])
  const stranger = testClient(w.db, { name: 'Bad in Ulm', legalForm: 'bga' }).id
  await w.call('system.assignSite', { siteId: ulm, clientIds: [stranger] })
  await expect(w.call('public.linkBusiness', { clientId, id, booksId: stranger, settling: null, mapping: {} })).rejects.toThrow('anderen Standort')
})
