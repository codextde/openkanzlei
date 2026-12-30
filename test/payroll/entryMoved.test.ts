import { beforeAll, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { approveRun, lockRun, storedRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, changes, recordAt } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let w: Awaited<ReturnType<typeof world>>
beforeAll(async () => void (w = await world()))

test('the first day of a job moved to an earlier one: the whole record holds from then on, the correction pays the days', async () => {
  const p = person(w.db, { record: { start: '2026-01-12', salary: 3_100_00 }, settings: { partial: 'calendar' } })
  // 20 of 31 days.
  expect(p.lock('2026-01').slip.gross).toBe(2_000_00)
  changeEmployee(w.db, p.client.id, p.employeeId, { start: '2026-01-15' }, { validFrom: '2026-01-15' })
  changeEmployee(w.db, p.client.id, p.employeeId, { start: '2026-01-01' }, { validFrom: '2026-01-01', note: 'Eintritt war der 1. Januar' })
  const list = changes(w.db, p.employeeId)
  for (const day of ['2026-01-01', '2026-01-13', '2026-12-31']) expect(recordAt(list, day)).toMatchObject({ start: '2026-01-01', salary: 3_100_00, lastName: 'Muster' })
  expect((await w.call('payroll.person', { clientId: p.client.id, id: p.employeeId, date: '2026-01-05' })).record.salary).toBe(3_100_00)
  const client = getClient(w.db, p.client.id)
  const run = lockRun(w.db, client, approveRun(w.db, client, '2026-02', { userId: 1 }).id, 1, true)
  expect(storedRun(w.db, run).map((s) => [s.month, s.slip.gross, s.slip.days.sv])).toEqual([['2026-01', 3_100_00, 30], ['2026-02', 3_100_00, 30]])
})
