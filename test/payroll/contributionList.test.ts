/** Beitragsabrechnung (§ 9 BVV): bases and shares behind the statement, by hand. */
import { expect, test } from 'bun:test'
import { contributionDetail } from '../../src/core/payroll/contributionList.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { contributionRows } from '../../src/core/payroll/reports.ts'
import { contributionPdf } from '../../src/server/modules/payroll/contributionPdf.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const lock = async (record: Partial<RecordInput>, entered: Parameters<ReturnType<typeof person>['lock']>[1] = [], month = '2026-07') => {
  const { db } = await world()
  const p = person(db, { record: { parent: true, ...record } })
  const { slip } = p.lock(month, entered)
  return { db, p, slip, rows: contributionRows([{ slip, before: null }]).map((r) => ({ ...r, ...contributionDetail(r) })) }
}

test('the bases differ above the ceilings, one-time pay stands beside, both shares of every branch are named', async () => {
  const { db, p, rows } = await lock({ salary: 6_000_00 }, [{ nr: '2030', quantity: null, amount: 1_000_00, rate: null }])
  const [r] = rows
  expect(r).toMatchObject({ group: '1111', days: 30, health: { all: 5_812_50, once: 0 }, pension: { all: 7_000_00, once: 1_000_00 }, marks: [] })
  // 18.6 and 2.6 percent of 7,000, half each; the levy of 0.15 percent.
  expect(r!.branches).toMatchObject({ rv: { employee: 651_00, employer: 651_00 }, alv: { employee: 91_00, employer: 91_00 }, insolvenzgeld: { employee: 0, employer: 10_50 } })
  expect(Object.values(r!.branches).reduce((n, b) => n + b.employee + b.employer, 0)).toBe(r!.total)
  expect((await contributionPdf(db, p.client, '2026-07')).length).toBeGreaterThan(1000)
})
test('Übergangsbereich: the lower base of the employee is named', async () => {
  const { slip, rows } = await lock({ salary: 1_200_00 })
  const rv = slip.sv.lines.find((l) => l.branch === 'rv')!
  expect(rv.basisArbeitnehmer).toBeLessThan(rv.basis)
  expect(rows[0]!.marks[0]).toStartWith('Übergangsbereich, Mitarbeiter aus')
})
test('people without contributions stand in it with their pay', async () => {
  const { db, p } = await lock({ kind: 'owner', personGroup: '', contributionGroup: '0000', insurer: null })
  expect((await contributionPdf(db, p.client, '2026-07')).length).toBeGreaterThan(1000)
})
