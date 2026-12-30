import { describe, expect, test } from 'bun:test'
import { computePlan } from '../../src/core/costing/plan.ts'
import { addMonths, endOfMonth } from '../../src/core/dates.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { liquidityPreview } from '../../src/server/modules/costing/liquidity.ts'
import { planFor } from '../../src/server/modules/costing/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const paid = (date: string, account: string, amount: number): EntryInput => ({ date, amount, side: 'S', account, contra: '1200', text: account })
const sold = (date: string, amount: number): EntryInput => ({ date, amount, side: 'S', account: '1200', contra: '8400', text: 'Verkauf' })

/** 2025: capital 25.000, every month turnover 10.000 net, wages 3.000 and rent 1.000, all paid at once. */
function company() {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [{ date: '2025-01-01', amount: 2_500_000, side: 'S', account: '1200', contra: '0800' }])
  for (let m = '2025-01-01'; m < '2026-01-01'; m = addMonths(m, 1)) post(db, c.id, [sold(m, 1_190_000), paid(endOfMonth(m), '4120', 300_000), paid(endOfMonth(m), '4210', 100_000)])
  return { c, clientId: c.id, fy: fiscalYearAt(db, c.id, '2026-01-01')! }
}
/** Turnover 10 % up, no taxes on the result, so that the figures can be followed by hand. */
async function plan(clientId: number, fiscalYearId: number, name = 'Plan') {
  const { id } = await call('costing.createPlan', { clientId, fiscalYearId, name, years: 1, basis: 'actual' })
  const created = await call('costing.plan', { clientId, id })
  const data = created.data
  data.rows.umsatz = { method: 'percent', percent: 10 }
  Object.assign(data.params, { taxRate: 0, taxPrepayment: 0 })
  const { updatedAt } = await call('costing.savePlanData', { clientId, id, name, scenario: 'base', note: null, data, updatedAt: created.updatedAt })
  return { id, data, updatedAt, created }
}

describe('Planung', () => {
  test('aus dem Vorjahr wird ein Plan, dessen Bilanz aufgeht', async () => {
    const { clientId, fy } = company()
    const { data } = await plan(clientId, fy.id)
    // Bank 25.000 + 142.800 − 48.000, VAT 22.800, equity 25.000 + 72.000.
    expect(data.opening).toMatchObject({ cash: 11_980_000, vat: 2_280_000, equity: 9_700_000, receivables: 0, loans: 0 })
    const rows = planFor(db, clientId, fy.id)
    expect([rows.umsatz!['2026-03'], rows.personal!['2026-03'], rows.gesamtkosten!['2026-03'], rows.vorl_ergebnis!['2026-03']]).toEqual([1_100_000, 300_000, 400_000, 700_000])
    expect(Object.keys(rows.umsatz!).length).toBe(12)

    const result = computePlan(data, fy.start, 12, 'base')
    const side = (keys: string[], i: number) => keys.reduce((n, k) => n + result.balance[k as 'cash'][i]!, 0)
    for (let i = 0; i <= 12; i++) expect(side(['fixed', 'stock', 'receivables', 'otherAssets', 'cash'], i)).toBe(side(['equity', 'provisions', 'loans', 'overdraft', 'payables', 'vat', 'otherLiabilities'], i))
    // 119.800 + 12 × 13.090 − 48.000 − 22.800 old VAT − 11 × 2.090 new VAT; December's VAT is still owed.
    expect(result.liquidity.at(-1)).toBe(18_309_000)
    expect([result.balance.equity.at(-1), result.balance.vat.at(-1)]).toEqual([18_100_000, 209_000])
  })

  test('nur der aktive Plan gilt, und zwei Leute überschreiben sich nicht', async () => {
    const { clientId, fy } = company()
    const first = await plan(clientId, fy.id, 'Erster')
    const { id } = await call('costing.createPlan', { clientId, fiscalYearId: fy.id, name: 'Zweiter', years: 1, basis: 'actual', copyFrom: first.id })
    const second = await call('costing.plan', { clientId, id })
    second.data.rows.umsatz = { method: 'year', year: 24_000_000, spread: 'even' }
    await call('costing.savePlanData', { clientId, id, name: 'Zweiter', scenario: 'base', note: null, data: second.data, updatedAt: second.updatedAt })
    expect(planFor(db, clientId, fy.id).umsatz!['2026-01']).toBe(1_100_000)
    await call('costing.activatePlan', { clientId, id })
    expect(planFor(db, clientId, fy.id).umsatz!['2026-01']).toBe(2_000_000)
    await expect(call('costing.savePlanData', { clientId, id: first.id, name: 'Erster', scenario: 'base', note: null, data: first.data, updatedAt: first.created.updatedAt })).rejects.toThrow('jemand anderem')
    const broken = { ...first.data, opening: { ...first.data.opening, cash: 1 } }
    await expect(call('costing.savePlanData', { clientId, id: first.id, name: 'Erster', scenario: 'base', note: null, data: broken, updatedAt: first.updatedAt })).rejects.toThrow('Anfangsbilanz')
  })

  test('jedes Speichern ergibt eine neue Fassung, auch in derselben Millisekunde', async () => {
    const { clientId, fy } = company()
    const { id, data, updatedAt } = await plan(clientId, fy.id)
    const versions = [updatedAt]
    for (let i = 0; i < 50; i++) versions.push((await call('costing.savePlanData', { clientId, id, name: 'Plan', scenario: 'base', note: null, data, updatedAt: versions.at(-1) })).updatedAt)
    expect(new Set(versions).size).toBe(51)
    await expect(call('costing.savePlanData', { clientId, id, name: 'Plan', scenario: 'base', note: null, data, updatedAt: versions.at(-2) })).rejects.toThrow('jemand anderem')
  })

  test('Plan und Ist mit beiden Arten der Hochrechnung', async () => {
    const { clientId, fy } = company()
    const { id } = await plan(clientId, fy.id)
    post(db, clientId, [sold('2026-01-05', 1_428_000), paid('2026-01-31', '4120', 300_000), paid('2026-01-31', '4210', 100_000)])
    const result = async (method: string) => (await call('costing.comparePlan', { clientId, id, month: '2026-01', method })).rows.find((r: any) => r.id === 'vorl_ergebnis')
    // January 8.000 instead of 7.000. The rest as planned: 8.000 + 11 × 7.000. Going on like this: turnover 12 × 12.000, costs 12 × 4.000.
    expect(await result('plan')).toMatchObject({ actual: 800_000, plan: 700_000, planYear: 8_400_000, forecast: 8_500_000, beforeYear: 7_200_000 })
    expect((await result('trend')).forecast).toBe(9_600_000)
  })

  test('Pläne anderer Mandanten sind nicht erreichbar', async () => {
    const a = company()
    const b = company()
    const { id } = await plan(b.clientId, b.fy.id)
    for (const name of ['plan', 'activatePlan', 'removePlan', 'freshBase']) await expect(call(`costing.${name}`, { clientId: a.clientId, id })).rejects.toThrow()
    expect((await w.fetch(`costing/${a.clientId}/planung?id=${id}&format=pdf`)).status).toBeGreaterThanOrEqual(400)
    // Advice is work of the firm: a person of the client never gets it, whatever the rights say.
    const outside = await person(w, { email: 'mandant@test.example', clients: [{ clientId: b.clientId, perms: { beratung: 'write' } }] })
    await expect(outside.call('costing.plans', { clientId: b.clientId })).rejects.toThrow('Recht')
    const reader = await person(w, { email: 'plan@test.example', kind: 'staff', role: 'staff', perms: { beratung: 'read' }, clients: [{ clientId: b.clientId, perms: {} }] })
    expect((await reader.call('costing.plans', { clientId: b.clientId })).length).toBe(1)
    await expect(reader.call('costing.activatePlan', { clientId: b.clientId, id })).rejects.toThrow('Recht')
  })
})

test('Liquidität: offene Rechnung, Umsatzsteuer, eigene Zahlung, verschieben und ausblenden', async () => {
  const c = testClient(db)
  const clientId = c.id
  savePartner(db, c, { kind: 'customer', account: '10001', name: 'Kunde Nord' })
  post(db, clientId, [{ date: '2026-02-02', amount: 1_000_000, side: 'S', account: '1200', contra: '0800' }, { date: '2026-03-02', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'R1' }])
  await call('costing.saveCashItem', { clientId, name: 'Beitrag', amount: -10_000, kind: 'other', date: '2026-03-16', repeat: 'month', until: null, active: true })
  const view = () => liquidityPreview(db, c, '2026-03-02')
  const start = view()
  expect([start.opening, start.weeks.length, start.weeks[0]!.from, start.weeks.at(-1)!.to]).toEqual([1_000_000, 13, '2026-03-02', '2026-05-31'])
  const invoice = start.items.find((i) => i.source !== 'own' && i.amount === 119_000)!
  // VAT of March is due on 10 April, a Friday (§ 18 Abs. 1 UStG); the fee on 16 March, April and May.
  expect(start.items.filter((i) => i.kind === 'vat').map((i) => [i.date, i.amount])).toEqual([['2026-04-10', -19_000]])
  expect(start.items.filter((i) => i.source === 'own').map((i) => i.date)).toEqual(['2026-03-16', '2026-04-16', '2026-05-16'])
  expect(start.weeks.at(-1)!.closing).toBe(1_000_000 + 119_000 - 19_000 - 30_000)
  for (const [i, week] of start.weeks.entries()) if (i) expect(week.opening).toBe(start.weeks[i - 1]!.closing)

  await call('costing.moveCashItem', { clientId, ref: invoice.ref, date: '2026-05-27', hidden: false })
  expect(view().weeks[12]!.closing - view().weeks[12]!.opening).toBe(119_000)
  await call('costing.moveCashItem', { clientId, ref: invoice.ref, date: null, hidden: true })
  expect(view().weeks.at(-1)!.closing).toBe(1_000_000 - 19_000 - 30_000)
  const other = testClient(db)
  await expect(call('costing.saveCashItem', { clientId: other.id, id: start.own[0]!.id, name: 'X', amount: 1, kind: 'other', date: '2026-03-16', repeat: 'none', until: null, active: true })).rejects.toThrow()
})
