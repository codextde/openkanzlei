/** A sick child: who pays, for which child, and an accident at school (§ 45 SGB V, § 616 BGB, § 45 Abs. 4 SGB VII). */
import { beforeAll, expect, test } from 'bun:test'
import { type World, world } from '../helpers.ts'
import { person } from '../payroll/locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

test('days the firm pays stay paid in payroll; the same child has the same number', async () => {
  const p = person(w.db, { record: { start: '2026-01-01' } })
  const clientId = p.client.id
  const add = (start: string, end: string, data: object) => w.call('hr.addAbsence', { clientId, employeeId: p.employeeId, kind: 'childSick', start, end, data })
  const rows = () => w.db.all<{ ref: string; sameRef: string | null; paidUntil: string | null; cause: string | null }>('SELECT ref, sameRef, paidUntil, cause FROM payAbsences WHERE employeeId = ? ORDER BY start', [p.employeeId])
  await expect(add('2026-01-12', '2026-01-13', { child: 'Mia', pay: 'until' })).rejects.toThrow('letzten Tag mit Lohn')
  await expect(add('2026-01-12', '2026-01-13', { child: 'Mia', pay: 'until', paidUntil: '2026-01-14' })).rejects.toThrow('außerhalb dieser Zeit')
  await add('2026-01-12', '2026-01-13', { child: 'Mia', pay: 'until', paidUntil: '2026-01-13' })
  expect(p.lock('2026-01').slip.sv.regular).toBe(4_000_00)
  await add('2026-02-09', '2026-02-09', { child: 'Ben', cause: 'accident' })
  await add('2026-03-02', '2026-03-03', { child: ' mia ' })
  const [first, second, third] = rows()
  expect([first!.sameRef, second!.sameRef, third!.sameRef]).toEqual([first!.ref, second!.ref, first!.ref])
  expect([first!.paidUntil, second!.cause, third!.paidUntil]).toEqual(['2026-01-13', 'accident', null])
  // January is closed; a name for the child does not open it again.
  expect(w.db.all('SELECT month FROM payRecalc WHERE employeeId = ?', [p.employeeId])).toEqual([])
})
