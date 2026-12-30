import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { costChart, moneyChart, planChart, turnoverChart } from '../../src/server/modules/reports/figures.ts'
import { printReport } from '../../src/server/modules/reports/print.ts'
import { bwa } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
const net = { taxKey: '40' }
const c = testClient(db, { fiscalYearStart: '2025-01-01' })
addFiscalYear(db, c.id, '2026-01-01')
post(db, c.id, [
  at('2025-01-01', '1200', '9000', 1_000, { phase: 'open' }), at('2025-02-05', '1200', '8200', 500, net), at('2025-02-06', '4210', '1200', 200),
  at('2026-01-05', '1200', '8200', 800, net), at('2026-01-06', '4120', '1200', 300), at('2026-02-06', '4210', '1200', 100), at('2026-03-06', '1200', '8200', 50, net),
])
const fy = fiscalYearAt(db, c.id, '2026-01-01')!
const b = bwa(db, c.id, fy, { month: '2026-02' })
const values = (chart: ReturnType<typeof turnoverChart>) => chart.series.map((s) => [s.label, ...s.values.slice(0, 4).map((v) => (v === null ? null : v / 100))])

test('charts show the months up to the one in view, last year whole', () => {
  expect(values(turnoverChart(b))).toEqual([['2026', 800, 0, null, null], ['2025', 0, 500, 0, 0]])
})

test('money at the end of a month: opening balance plus everything that moved, carried into the next year', () => {
  // 2025: 1,000 + 500 - 200 = 1,300 from February on; 2026: 1,300 + 800 - 300 = 1,800, then 1,700.
  expect(values(moneyChart(db, c, fy, b))).toEqual([['2026', 1_800, 1_700, null, null], ['2025', 1_000, 1_300, 1_300, 1_300]])
})

test('costs are ranked and the small ones folded, no cent gets lost', () => {
  const chart = costChart(b)
  expect(chart.labels).toEqual(['Personalkosten', 'Raumkosten'])
  expect(chart.series.map((s) => s.values)).toEqual([[30_000, 10_000], [0, 20_000]])
  const folded = costChart(b, 1)
  expect(folded.labels).toEqual(['Übrige Kosten'])
  expect(folded.series[0]!.values).toEqual([40_000])
})

test('plan beside the result', () => {
  expect(planChart(b, { vorl_ergebnis: { '2026-01': 45_000 } }).series.map((s) => s.values.slice(0, 2))).toEqual([[50_000, -10_000], [45_000, 0]])
})

test('the printed BWA has its charts, the one of a cost centre and the package page do not repeat them', () => {
  const count = (options: object) => printReport(db, c, fy, 'bwa', { month: '2026-02', ...options }).sections[0]!.charts?.length ?? 0
  expect([count({}), count({ charts: false }), count({ cost1: '10' })]).toEqual([2, 0, 0])
})
