import { expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { vatAccounts } from '../../src/core/public/vat.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { bring, exportOf } from '../admin/archives.ts'
import { testClient, world } from '../helpers.ts'
import { order, town } from './town.ts'

const { received, refunded, paid, remitted } = vatAccounts.NW!

/** A municipality moves to another firm with its export; what hangs together there still does here. */
test('Umsatzsteuer einer Gemeinde nach dem Umzug: Zahlung zurücknehmen und überwachte Anschaffung', async () => {
  const [there, here] = [await world(), await world()]
  // Other numbers than before, so that nothing fits by accident.
  testClient(here.db, { name: 'Eins GmbH' })
  const other = await town(here, { opening: { '1891': 100_00, '2011': -100_00 } })
  await order(other, { direction: 'in', date: '2026-02-01', amount: 50_00, product: '111', account: '4411' })

  const t = await town(there, { opening: { '1891': 300_000_00, '2011': -300_000_00 } })
  const { clientId, clerk, cashA } = t
  await there.call('public.setUpVat', { clientId, method: 'ist', period: 'month', extension: false, product: '111', received, refunded, paid, remitted })
  await clerk.call('public.saveVatKey', { clientId, product: '541', year: 2026, basis: 'area', share: 40 })
  await order(t, { direction: 'in', date: '2026-05-10', amount: 1_190_00, product: '111', account: '4411', vat: 'UST19' } as never)
  const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
  await cashA.call('public.receive', { clientId, date: '2026-06-03', account: '1891', amount: 1_190_00, reference: claim.reference })
  await order(t, { direction: 'out', date: '2026-02-12', amount: 11_900_00, product: '541', account: '0912', vat: 'VST19' } as never)
  const watched = async (w: typeof there, id: number) => (await w.call('public.townVat', { clientId: id, year: 2026 })).assets
  const [item] = await watched(there, clientId)
  expect(item).toMatchObject({ whole: 1_900_00, deducted: 760_00 })
  await clerk.call('public.watchAsset', { clientId, id: item.id, land: false })
  expect(await watched(there, clientId)).toEqual([])

  const c = await bring(here, [await exportOf(there, clientId)], 4711)
  expect(await watched(here, c.id)).toEqual([])
  const origins = here.db.all<{ origin: string }>("SELECT origin FROM entries WHERE clientId = ? AND origin LIKE '%vatdue%'", [c.id])
  expect(origins).toEqual([{ origin: `public:vatdue:${here.db.value('SELECT id FROM publicSettlements WHERE clientId = ?', [c.id])}` }])
  const due = () => vatOf(here.db, getClient(here.db, c.id), '2026-06').payable
  expect(due()).toBe(190_00)
  await here.call('public.saveOfficer', { clientId: c.id, userId: 1, role: 'cash' })
  const { settlements } = await here.call('public.account', { clientId: c.id, reference: claim.reference })
  await here.call('public.unsettle', { clientId: c.id, settlementId: settlements[0].id, date: '2026-06-05' })
  expect(due()).toBe(0)
}, 60_000)
