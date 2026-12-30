import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { bwa, bwaRow, cashflow, hgbStatement, ratios } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const eur = (n: number) => Math.round(n * 100)
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: eur(amount), side: 'S', account, contra, ...extra })
const net = { taxKey: '40' }

test('BWA by hand: month, year so far, last year, shares', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [
    at('2025-03-05', '1200', '8200', 8_000, net),
    at('2025-03-06', '4120', '1200', 3_500),
    at('2026-02-10', '1200', '8400', 11_900),
    at('2026-02-11', '3400', '1200', 4_760),
    at('2026-03-10', '1200', '8400', 23_800),
    at('2026-03-11', '3400', '1200', 7_140),
    at('2026-03-12', '4120', '1200', 5_000),
    at('2026-03-12', '4130', '1200', 1_000),
    at('2026-03-13', '4210', '1200', 2_000),
    at('2026-03-14', '4830', '0410', 500),
    at('2026-03-15', '4600', '1200', 300),
    at('2026-03-16', '4920', '1200', 200),
    at('2026-03-17', '2120', '1200', 400),
    at('2026-03-18', '1200', '2650', 100),
    at('2026-03-19', '2200', '1200', 900),
    at('2026-04-01', '1200', '8200', 50_000, net),
  ])
  const fy = fiscalYearAt(db, c.id, '2026-03-01')!
  const b = bwa(db, c.id, fy, { month: '2026-03' })
  const month = Object.fromEntries(b.rows.map((r) => [r.id, r.month / 100]))
  // 20,000 turnover, 6,000 goods, 14,000 gross profit, 9,000 costs, 5,000 operating result, -300 interest, 4,700 before tax, 3,800 result.
  expect(month).toMatchObject({ umsatz: 20_000, gesamtleistung: 20_000, material: 6_000, rohertrag: 14_000, betr_rohertrag: 14_000, personal: 6_000, raum: 2_000, werbung_reise: 300, abschreibung: 500, sonstige: 200, gesamtkosten: 9_000, betriebsergebnis: 5_000, zinsaufwand: 400, zinsertrag: 100, neutr_ergebnis: -300, ergebnis_vor_steuern: 4_700, steuern_ee: 900, vorl_ergebnis: 3_800 })
  const cum = Object.fromEntries(b.rows.map((r) => [r.id, r.cumulated / 100]))
  expect(cum).toMatchObject({ umsatz: 30_000, material: 10_000, rohertrag: 20_000, gesamtkosten: 9_000, vorl_ergebnis: 9_800 })
  expect(bwaRow(b, 'umsatz')).toMatchObject({ previousMonth: eur(8_000), previousCumulated: eur(8_000), amount: eur(20_000), previous: eur(8_000) })
  expect(bwaRow(b, 'vorl_ergebnis').previousCumulated).toBe(eur(4_500))
  expect(bwaRow(b, 'personal').share.month).toEqual({ output: 30, costs: 66.67, personnel: 100, markup: null })
  expect(bwaRow(b, 'rohertrag').share.month).toMatchObject({ output: 70, costs: null, markup: 233.33 })
  expect(bwaRow(b, 'personal').accounts.map((a) => [a.nr, a.month])).toEqual([['4120', eur(5_000)], ['4130', eur(1_000)]])
  expect(bwaRow(b, 'umsatz').months.slice(0, 4)).toEqual([0, eur(10_000), eur(20_000), eur(50_000)])
  expect(bwaRow(bwa(db, c.id, fy, { month: '2026-03', cumulative: true }), 'umsatz').amount).toBe(eur(30_000))
})

test('the BWA of the last month and the P&L show the same result', () => {
  const c = testClient(db, { chart: 'skr04' })
  post(db, c.id, [
    at('2026-05-05', '1800', '4400', 2_380), at('2026-05-06', '6310', '1800', 700), at('2026-06-06', '7310', '1800', 20), at('2026-12-31', '6220', '0650', 100, { phase: 'close' }), at('2026-12-31', '6895', '0650', 50),
  ])
  const fy = fiscalYearAt(db, c.id, '2026-05-01')!
  const result = bwaRow(bwa(db, c.id, fy, { month: '2026-12' }), 'vorl_ergebnis')
  expect(result.cumulated).toBe(hgbStatement(db, c.id, fy).profit)
  expect(result.cumulated).toBe(eur(2_000 - 700 - 20 - 100 - 50))
  expect(bwaRow(bwa(db, c.id, fy, { month: '2026-12', withoutClosing: true }), 'vorl_ergebnis').cumulated).toBe(eur(1_230))
})

test('BWA of one cost centre', () => {
  const c = testClient(db)
  post(db, c.id, [at('2026-01-05', '1200', '8200', 500, { ...net, cost1: 'A' }), at('2026-01-06', '1200', '8200', 300, { ...net, cost1: 'B' }), at('2026-01-07', '4210', '1200', 100, { cost1: 'A' })])
  const fy = fiscalYearAt(db, c.id, '2026-01-01')!
  expect(bwaRow(bwa(db, c.id, fy, { cost1: 'A' }), 'vorl_ergebnis').month).toBe(eur(400))
  expect(() => bwa(db, c.id, fy, { month: '2025-01' })).toThrow('Wirtschaftsjahr')
})

test('DRS 21: rows add up to the change of cash; sale of an asset shows its proceeds', () => {
  const c = testClient(db)
  post(db, c.id, [{ ...at('2026-01-01', '1200', '9000', 25_000), phase: 'open' }, { ...at('2026-01-01', '9000', '0800', 25_000), phase: 'open' }, { ...at('2026-01-01', '0320', '9000', 10_000), phase: 'open' }, { ...at('2026-01-01', '9000', '0650', 10_000), phase: 'open' }])
  post(db, c.id, [
    at('2026-02-01', '10001', '8200', 9_000, net), at('2026-02-20', '1200', '10001', 6_000),
    at('2026-03-01', '0410', '1200', 4_000), at('2026-03-31', '4832', '0320', 2_000), at('2026-04-01', '2315', '0320', 8_000), at('2026-04-01', '1200', '8820', 11_000, net),
    at('2026-05-01', '0650', '1200', 2_500), at('2026-05-01', '2120', '1200', 100), at('2026-06-01', '1200', '0640', 1_000), at('2026-06-30', '2200', '0957', 700), at('2026-07-01', '0957', '1200', 200), at('2026-08-01', '4120', '0970', 600),
  ])
  const cf = cashflow(db, c.id, fiscalYearAt(db, c.id, '2026-01-01')!)
  const row = Object.fromEntries(cf.rows.map((r) => [r.id, r.amount / 100]))
  // Result: 9,000 + 11,000 - 8,000 - 2,000 - 100 - 700 - 600 = 8,600.
  expect(row).toMatchObject({ result: 8_600, depreciation: 2_000, provisions: 600, assets: -3_000, disposalGain: -3_000, interest: 100, taxExpense: 700, taxPaid: -200, operating: 5_800, disposals: 11_000, investTangible: -4_000, investing: 7_000, loansTaken: 1_000, loansRepaid: -2_500, interestPaid: -100, financing: -1_600, change: 11_200, opening: 25_000, closing: 36_200 })
  expect(cf.uses.reduce((n, u) => n + u.amount, 0)).toBe(cf.sources.reduce((n, u) => n + u.amount, 0))
})

test('key figures by hand', () => {
  const c = testClient(db)
  post(db, c.id, [{ ...at('2026-01-01', '1200', '9000', 20_000), phase: 'open' }, { ...at('2026-01-01', '9000', '0800', 20_000), phase: 'open' }])
  post(db, c.id, [at('2026-01-10', '10001', '8200', 10_000, net), at('2026-01-11', '3200', '70001', 4_000), at('2026-01-20', '4120', '1200', 3_000), at('2026-01-21', '4900', '1200', 1_000)])
  const r = ratios(db, c.id, fiscalYearAt(db, c.id, '2026-01-01')!, { month: '2026-01' })
  const value = (id: string) => r.ratios.find((x) => x.id === id)?.value
  // Balance sheet total 26,000 (bank 16,000, customers 10,000), equity 22,000, suppliers 4,000.
  expect(value('equityRatio')).toBe(84.6)
  expect(value('liquidity1')).toBe(400)
  expect(value('liquidity2')).toBe(650)
  expect(value('dso')).toBe(31)
  expect(value('dpo')).toBe(31)
  expect(value('margin')).toBe(20)
  expect(value('staffShare')).toBe(30)
  // Fixed costs 4,000 at a margin of 60 %.
  expect(value('breakEven')).toBe(eur(6_666.67))
  expect(value('cashflow')).toBe(eur(2_000))
  expect(r.ratios[0]!.trend).toHaveLength(1)
})
