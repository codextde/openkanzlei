import { expect, setDefaultTimeout, test } from 'bun:test'
import { withOlderDays, zDate, zMonth } from '../../src/server/module.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { workInput } from '../../src/server/modules/closing/helpers/frame.ts'
import { loadLoans } from '../../src/server/modules/assets/loans.ts'
import { z } from 'zod'
import { testClient, world } from '../helpers.ts'

setDefaultTimeout(180_000)
const at = '2026-01-01T00:00:00.000Z'

test('only days and months of the calendar go in', () => {
  for (const day of ['2024-02-29', '2026-12-31']) expect(zDate.safeParse(day).success).toBe(true)
  for (const day of ['2026-02-31', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '26-01-01']) expect([day, zDate.safeParse(day).success]).toEqual([day, false])
  expect(['2026-12', '2026-00', '2026-13'].map((m) => zMonth.safeParse(m).success)).toEqual([true, false, false])
})
test('a planned payment on 31 February is refused with a sentence', async () => {
  const w = await world()
  const { id: clientId } = testClient(w.db)
  await expect(w.call('costing.saveCashItem', { clientId, name: 'Miete', amount: -100, kind: 'other', date: '2026-02-31', repeat: 'none', until: null, active: true })).rejects.toThrow('Diesen Tag gibt es nicht.')
})
test('what was stored with such a day before stays readable, and nothing falls back to empty', async () => {
  const w = await world()
  const client = testClient(w.db)
  const terms = { kind: 'annuity', amount: 100_000_00, payout: '2026-01-15', first: '2026-02-28', end: '2030-12-31', rate: 4, instalment: 2_000_00, fixedUntil: '2026-02-31' }
  w.db.insert('loans', { clientId: client.id, name: 'Halle', lender: 'Sparkasse', account: '0630', interestAccount: '2110', terms: JSON.stringify(terms), createdAt: at })
  expect(loadLoans(w.db, client.id)[0]!.terms.fixedUntil).toBe('2026-02-31')
  const fy = fiscalYearAt(w.db, client.id, '2026-06-01')!
  w.db.insert('closingWork', { clientId: client.id, fiscalYearId: fy.id, helper: 'probe', input: JSON.stringify({ day: '2026-02-31', amount: 5 }), updatedAt: at })
  const form = z.object({ day: zDate.nullable().default(null), amount: z.number().default(0) })
  expect(workInput(w.db, fy, 'probe', form)).toEqual({ day: '2026-02-31', amount: 5 })
  // Afterwards the form is as strict as before.
  expect(form.safeParse({ day: '2026-02-31' }).success).toBe(false)
  expect(() => withOlderDays(() => zDate.parse('2026-02-32'))).toThrow()
})
