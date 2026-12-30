import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { groupRuleOf, minorTest, type SizedBody, type SizeFigures, sizeTest } from '../../src/core/public/groupDuty.ts'
import { shipped } from '../../src/core/public/state.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'
import { town } from './town.ts'

/** Millions of euro. */
const m = (n: number) => Math.round(n * 100_000_000)
const size = (assets: number, income: number, more: Partial<Record<keyof SizeFigures, number>> = {}): SizeFigures => ({ assets: m(assets), income: m(income), expenses: m(more.expenses ?? income), provisions: m(more.provisions ?? 0), debts: m(more.debts ?? 0), loans: m(more.loans ?? 0) })
const body = (name: string, share: number, figures: SizeFigures | null, full = share > 50): SizedBody => ({ name, share, full, figures })
const both = (state: string, now: [SizeFigures, SizedBody[]], before = now) => sizeTest(groupRuleOf(state), [{ end: '2026-12-31', town: now[0], bodies: now[1] }, { end: '2025-12-31', town: before[0], bodies: before[1] }])

describe('Befreiung vom Gesamtabschluss nach der Größe', () => {
  // § 116a Abs. 1 GO NRW: two of three on both dates; 1,500 million in all, income and balance sheets below half of those of the town, by its share.
  test('Nordrhein-Westfalen', () => {
    const small: [SizeFigures, SizedBody[]] = [size(800, 100), [body('Stadtwerke', 80, size(400, 60))]]
    // 1,200 million; 48 of 100; 320 of 800.
    expect(both('NW', small)).toMatchObject({ exempt: true, years: [{ held: 3 }, { held: 3 }] })
    // 70 of 100 income and 1,300 million: only two hold with 499.9 against 800, one with 500 against 800.
    const income = (assets: number): [SizeFigures, SizedBody[]] => [size(1_100, 100), [body('Klinik', 100, size(assets, 70))]]
    expect(both('NW', income(400))?.years[0]!.held).toBe(2)
    expect(both('NW', income(550))?.years[0]!.held).toBe(0)
    expect(both('NW', small, income(550))).toMatchObject({ exempt: false })
    // Bodies at equity count for the sum only.
    expect(both('NW', [size(1_100, 100), [body('Verkehr', 30, size(300, 70), false)]])?.years[0]!.held).toBe(3)
    expect(both('NW', [size(800, 100), [body('Bad', 100, null)]])).toMatchObject({ exempt: null, text: 'Für den 31.12.2026 und den 31.12.2025 fehlen Zahlen: Bad.' })
  })
  // § 95a Abs. 2 GemO: up to 35 % of the balance sheet, or up to 50 % while the loans stay below a quarter of all balance sheets.
  test('Baden-Württemberg', () => {
    const of = (assets: number, loans: number): [SizeFigures, SizedBody[]] => [size(100, 50, { loans: 10 }), [body('Werke', 60, size(assets, 10, { loans }))]]
    expect(both('BW', of(35, 30))?.exempt).toBe(true)
    // 10 + 26 of 145 is 24.8 %, 10 + 27 is 25.5 %.
    expect([both('BW', of(45, 26))?.exempt, both('BW', of(45, 27))?.exempt, both('BW', of(51, 0))?.exempt]).toEqual([true, false, false])
    // Holdings up to half do not count.
    expect(both('BW', [size(100, 50), [body('Verkehr', 50, size(90, 10), false)]])?.exempt).toBe(true)
  })
  // § 109 Abs. 9 GemO: a fifth of the balance sheet, or debts and provisions of the bodies up to a fifth of the debts of the town.
  test('Rheinland-Pfalz und Sachsen-Anhalt', () => {
    const of = (assets: number, debts: number, provisions: number): [SizeFigures, SizedBody[]] => [size(100, 50, { debts: 40, provisions: 20 }), [body('Werke', 100, size(assets, 10, { debts, provisions }))]]
    expect([both('RP', of(20, 30, 0))?.exempt, both('RP', of(21, 6, 2))?.exempt, both('RP', of(21, 6, 3))?.exempt]).toEqual([true, true, false])
    // § 119 Abs. 2 KVG LSA measures against debts and provisions of the town: 12 of 60.
    expect([both('ST', of(21, 9, 3))?.exempt, both('ST', of(21, 10, 3))?.exempt]).toEqual([true, false])
  })
  test('ohne feste Grenze entscheidet die Kommune, ohne Regel gibt es keine Prüfung', () => {
    expect(both('NI', [size(100, 50), [body('Werke', 100, size(20, 10))]])).toMatchObject({ exempt: null, years: [{ held: 0 }, { held: 0 }] })
    expect(['BY', 'HE', 'SN', 'MV', 'BB', 'XX'].map((s) => sizeTest(groupRuleOf(s), []))).toEqual(Array(6).fill(null))
  })
  test('einzelne Aufgabenträger von untergeordneter Bedeutung', () => {
    // § 95a Abs. 1 GemO: below 5 % of all in balance sheet, income and expenses. 5 of 105 is 4.8 %, 6 of 106 is 5.7 %.
    const bw = groupRuleOf('BW')
    const test = (assets: number) => { const f = size(assets, 2); return minorTest(bw, f, size(100, 60), [f])!.ok }
    expect([test(5), test(6)]).toEqual([true, false])
    // § 109 Abs. 6 GemO: never above one million, and below 3 % of the town.
    const rp = groupRuleOf('RP')
    expect([minorTest(rp, size(0.9, 1), size(100, 60), []), minorTest(rp, size(1.1, 1), size(100, 60), []), minorTest(rp, size(0.9, 1), size(25, 60), [])].map((r) => r!.ok)).toEqual([true, false, false])
  })
  test('jedes Land nennt Rechtsgrundlage, Quelle und Beteiligungsbericht', () => {
    for (const s of shipped) {
      const rule = groupRuleOf(s)
      expect([rule.law, rule.holdings.law, rule.source].every((t) => t.length > 5)).toBe(true)
    }
  })
})

test('mittelbare Beteiligung: Anteil und Kaufpreis nach der Kette, die anderen Gesellschafter der Zwischengesellschaft tragen ihren Teil', async () => {
  const w = await world()
  const { clientId } = await town(w, { start: '2025-01-01', opening: { '1011': 75_000_00, '1891': 125_000_00, '2011': -200_000_00 } })
  addFiscalYear(w.db, clientId, '2026-01-01')
  const company = (name: string) => { const { id } = testClient(w.db, { name, vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: '2025-01-01', state: 'NW' }); addFiscalYear(w.db, id, '2026-01-01'); return id }
  const [holding, works] = [company('Holding GmbH'), company('Werke GmbH')]
  const book = (id: number, list: [date: string, debit: string, credit: string, amount: number][], more: Partial<EntryInput> = {}) => post(w.db, id, list.map(([date, account, contra, amount]): EntryInput => ({ date, account, contra, side: 'S', amount: amount * 1000_00, text: 'Test', ...more })), { userId: null })
  book(holding, [['2025-01-01', '0500', '9000', 80], ['2025-01-01', '1200', '9000', 20], ['2025-01-01', '9000', '0800', 100]], { phase: 'open' })
  book(works, [['2025-01-01', '1200', '9000', 100], ['2025-01-01', '9000', '0800', 100]], { phase: 'open' })
  // The holding earns 20 on its own, the works 10 in each year; in 2026 they pay out 5, four of them to the holding.
  book(holding, [['2025-06-30', '1200', '8200', 20], ['2026-06-30', '1200', '2600', 4]])
  book(works, [['2025-06-30', '1200', '8200', 10], ['2026-06-30', '1200', '8200', 10], ['2026-06-30', '0860', '1200', 5]])
  const save = (input: object) => w.call('public.saveBody', { clientId, kind: 'company', influence: 'control', texts: {}, ...input })
  const { id } = await save({ bodyId: holding, name: 'Holding GmbH', share: 75, price: 75_000_00, member: { acquired: '2025-01-01', equity: 100_000_00 } })
  await save({ bodyId: works, name: 'Werke GmbH', via: id, share: 80, price: 80_000_00, member: { acquired: '2025-01-01', equity: 100_000_00 } })
  const figures = async (year: number) => {
    const r = await w.call('public.groupAccounts', { clientId, year })
    expect(r.checks.filter((c: { ok: boolean }) => !c.ok)).toEqual([])
    return ['a:2.4', 'a:1.3.1', 'a:x.goodwill', 'p:x.minority', 'r:26', 'r:x.minority', 'r:x.town'].map((key) => (r.rows.find((x: { key: string }) => x.key === key)?.group ?? 0) / 1000_00)
  }
  // Others: a quarter of 100 + 20 + 80 % of 10, and a fifth of 110. Result 30, for others a quarter of 28 and a fifth of 10.
  expect(await figures(2025)).toEqual([275, 0, 0, 54, 30, 9, 21])
  await w.call('public.carryForward', { clientId, year: 2025 })
  // Result 10, for others a quarter of 8 and a fifth of 10; one is paid to them.
  expect(await figures(2026)).toEqual([284, 0, 0, 57, 10, 4, 6])
  await expect(save({ id, bodyId: holding, name: 'Holding GmbH', via: (await w.call('public.groupBodies', { clientId, year: 2025 })).bodies[1].id, share: 75, price: 0, member: { acquired: '2025-01-01', equity: 0 } })).rejects.toThrow('im Kreis')
})
