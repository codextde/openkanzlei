/** A correction can lower what was kept back for somebody else: what was paid too much is a claim, and the list of payments shows it. */
import { expect, test } from 'bun:test'
import { runs } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

test('a creditor who got too much from a garnishment', async () => {
  const w = await world()
  const p = person(w.db)
  await w.call('payroll.saveClaim', { clientId: p.client.id, row: { employeeId: p.employeeId, kind: 'normal', creditor: 'Gläubiger AG', served: '2026-06-01', total: 5_000_00, iban: 'DE02120300000000202051', start: '2026-06-01' } })
  const paid = p.lock('2026-06').line('8130')!.amount
  expect(paid).toBeGreaterThan(0)
  // The pay was 1,500.00 all the time, which cannot be attached (§ 850c ZPO).
  changeEmployee(w.db, p.client.id, p.employeeId, { salary: 1_500_00 }, { validFrom: '2026-06-01' })
  expect(p.lock('2026-07').on.claims).toBe(0)
  const all = await w.call('payroll.payments', { clientId: p.client.id, runId: runs(w.db, p.client.id)[0]!.id })
  expect(all.filter((x: { group: string }) => x.group === 'claim')).toMatchObject([{ name: 'Gläubiger AG', amount: -paid, problem: null, other: expect.stringContaining('Guthaben') }])
})
