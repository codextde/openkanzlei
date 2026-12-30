import { expect, test } from 'bun:test'
import { gapReport, median, type PayPerson } from '../../src/core/payroll/payGap.ts'
import { getClient } from '../../src/server/access.ts'
import { payGapYear, payRequest, savePayGapSettings } from '../../src/server/modules/payroll/payGap.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { addMovement, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { testClient, world } from '../helpers.ts'

let id = 0
/** Somebody with 100 paid hours at so many euros. */
const at = (sex: 'm' | 'w' | 'd', euro: number, variable = 0, group = 'A'): PayPerson => ({ id: ++id, sex, group, hours: 100, basic: euro * 100_00, variable: variable * 100_00 })

test('median', () => {
  expect([median([3, 1, 2]), median([4, 1, 3, 2]), median([])]).toEqual([2, 2.5, 0])
})

// Directive (EU) 2023/970, Art. 3 and 9: difference in percent of the men's level; four equal groups from low to high.
// Women 18 19 21 23 25 27: mean 22.1667, median 22. Men 20 22 24 26 28 30: mean 25, median 25. Gaps 2.8333/25 = 11.3 % and 3/25 = 12 %.
test('gaps, quartiles and shares by hand', () => {
  const people = [...[18, 19, 21, 23, 25, 27].map((n) => at('w', n)), ...[20, 22, 24, 26, 28, 30].map((n) => at('m', n)), at('d', 99)]
  const r = gapReport(people)
  expect(r).toMatchObject({ women: 6, men: 6, others: 1, total: { mean: 11.3, median: 12 }, basic: { mean: 11.3, median: 12 }, variable: { mean: null, median: null }, withVariable: { women: 0, men: 0 } })
  // 18w 19w 20m | 21w 22m 23w | 24m 25w 26m | 27w 28m 30m
  expect(r.quartiles).toEqual([{ people: 3, women: 66.7, men: 33.3 }, { people: 3, women: 66.7, men: 33.3 }, { people: 3, women: 33.3, men: 66.7 }, { people: 3, women: 33.3, men: 66.7 }])
  expect(r.groups).toEqual([{ name: 'A', women: 6, men: 6, hidden: false, total: { mean: 11.3, median: 12 }, basic: { mean: 11.3, median: 12 }, variable: { mean: null, median: null } }])
})

test('variable pay is compared between those who get it, and small groups stay hidden', () => {
  // Every woman gets 2, every man 4: half as much, 50 %.
  const r = gapReport([...Array.from({ length: 6 }, () => at('w', 20, 2)), ...Array.from({ length: 8 }, (_, i) => at('m', 20, i < 6 ? 4 : 0))])
  expect(r).toMatchObject({ basic: { mean: 0, median: 0 }, variable: { mean: 50, median: 50 }, withVariable: { women: 100, men: 75 } })
  // Five women: nothing about pay is shown, neither in the group nor for everybody.
  const small = gapReport([...Array.from({ length: 5 }, () => at('w', 20, 1, 'B')), ...Array.from({ length: 9 }, () => at('m', 30, 1, 'B'))])
  expect(small).toMatchObject({ women: 5, total: { mean: null, median: null }, quartiles: null, withVariable: { women: null, men: 100 } })
  expect(small.groups[0]).toMatchObject({ hidden: true, total: { mean: null, median: null } })
})

async function firm(men: number) {
  const w = await world()
  const { id: clientId } = testClient(w.db)
  const add = (sex: 'm' | 'w', salary: number, more = {}) => createEmployee(w.db, clientId, { firstName: 'Kim', lastName: `P${++id}`, birthDate: '1980-05-04', start: '2024-01-01', taxClass: 1, insurer: '67450665', sex, salary, jobTitle: 'Tischler', ...more })
  const half = { week: [4, 4, 4, 4, 4, 0, 0] }
  const women = [add('w', 3_000_00), add('w', 1_500_00, half), ...Array.from({ length: 4 }, () => add('w', 3_000_00, { jobTitle: 'Tischlerin' }))]
  // Full-time pay of the men: 3,000 3,200 3,400 3,600 3,800 4,000; the third works half of the time, the last one starts in the middle of the month.
  const pay = [3_000_00, 3_200_00, 1_700_00, 3_600_00, 3_800_00, 4_000_00].slice(0, men)
  const his = pay.map((salary, i) => add('m', salary, i === 2 ? half : i === 5 ? { start: '2026-07-16' } : {}))
  addMovement(w.db, clientId, { employeeId: his[0]!, month: '2026-07', nr: '1400', amount: 200_00 })
  lockRun(w.db, getClient(w.db, clientId), approveRun(w.db, getClient(w.db, clientId), '2026-07', { userId: 1 }).id, 1, true)
  savePayGapSettings(w.db, clientId, { groups: { Tischler: 'Tischlerei', Tischlerin: 'Tischlerei' }, fullWeek: 40, criteria: 'Ausbildung, Verantwortung' })
  return { ...w, clientId, women, his }
}

test('part-time and half months do not count as less pay', async () => {
  const w = await firm(6)
  const y = payGapYear(w.db, getClient(w.db, w.clientId), 2026)
  // Everything divided by 173.33 hours a month. Basic pay: women all 3,000; men 3,500 on average, middle 3,500: 500 ÷ 3,500 = 14.3 %.
  expect(y.report.basic).toEqual({ mean: 14.3, median: 14.3 })
  // With the commission 3,200 3,200 3,400 3,600 3,800 4,000: mean 3,533.33, middle 3,500.
  expect(y.report.total).toEqual({ mean: 15.1, median: 14.3 })
  expect(y.report.groups.map((g) => [g.name, g.women, g.men])).toEqual([['Tischlerei', 6, 6]])
  expect(y.staff).toEqual({ all: 12, women: { all: 6, fullTime: 5, partTime: 1 }, men: { all: 6, fullTime: 5, partTime: 1 }, others: 0 })
})

// § 11 Abs. 3, § 12 Abs. 3 and § 15 Abs. 3 and 4 EntgTranspG.
test('answer to an individual request', async () => {
  const w = await firm(6)
  const ask = { employeeId: w.women[1]!, year: 2026, received: '2026-11-30', parts: ['1400'] }
  expect(payRequest(w.db, getClient(w.db, w.clientId), ask)).toMatchObject({
    group: 'Tischlerei', other: 'm', people: 6, answer: { gross: 3_500_00, parts: [{ nr: '1400', name: 'Provision, monatlich', amount: 0 }] }, mostlyOther: false, due: '2027-03-01', criteria: 'Ausbildung, Verantwortung',
  })
  const pdf = await w.fetch(`payroll/${w.clientId}/pay-request?year=2026&employee=${ask.employeeId}&received=2026-11-30&parts=1400`)
  expect(new TextDecoder().decode(new Uint8Array(await pdf.arrayBuffer()).slice(0, 4))).toBe('%PDF')
  expect((await w.fetch(`payroll/${w.clientId}/pay-gap?year=2026`)).headers.get('content-type')).toBe('application/pdf')
  expect((await w.fetch(`payroll/${w.clientId}/pay-gap?year=2026&format=xlsx`)).status).toBe(200)
  const other = testClient(w.db)
  expect((await w.fetch(`payroll/${other.id}/pay-request?year=2026&employee=${ask.employeeId}&received=2026-11-30`)).status).toBe(404)
})

test('five men: no figure', async () => {
  const w = await firm(5)
  expect(payRequest(w.db, getClient(w.db, w.clientId), { employeeId: w.women[0]!, year: 2026, received: '2026-11-30', parts: [] })).toMatchObject({ people: 5, answer: null })
})
