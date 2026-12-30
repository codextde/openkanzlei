import { beforeAll, expect, test } from 'bun:test'
import { classifyLease, leaseObligation, type LeaseTerms, rightOfUse } from '../../src/core/assets/leasing.ts'
import { disagioPlan, loanPlan, type LoanTerms, remainingTerms } from '../../src/core/assets/loan.ts'
import { sum } from '../../src/core/money.ts'
import type { Client } from '../../src/server/module.ts'
import { reconcile } from '../../src/server/modules/assets/capture.ts'
import { reversalInterest } from '../../src/server/modules/assets/deductions.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { assetSchedule, bookDepreciation, depreciationDue, undoRun } from '../../src/server/modules/assets/service.ts'
import type { AssetInput, Plan } from '../../src/server/modules/assets/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { balances, commitBatch, post, updateEntry } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const linear = (months: number): Plan => ({ method: { kind: 'linear', months } })
const yearOf = (c: Client, date = '2026-06-01') => fiscalYearAt(w.db, c.id, date)!
const balance = (c: Client, nr: string, book: 'hgb' | 'tax' | 'calc' = 'hgb', date = '2026-06-01') => balances(w.db, c.id, yearOf(c, date), { book }).get(nr)?.balance ?? 0
const machine: AssetInput = { name: 'Drehbank', account: '0210', acquired: '2026-05-10', cost: 1_200_000, plans: { hgb: linear(60) } }
/** An asset with the posting that bought it. */
async function bought(c: Client, asset: Partial<AssetInput> = {}): Promise<number> {
  const a = { ...machine, ...asset }
  const [entryId] = post(w.db, c.id, [{ date: a.acquired, amount: Math.round(a.cost * 1.19), side: 'H', account: '70001', contra: a.account, taxKey: '9', text: a.name }])
  const { assetIds } = await w.call('assets.capture', { clientId: c.id, entryId, account: a.account, assets: [a] })
  return assetIds[0]
}
const restOf = (c: Client) => sum(reconcile(w.db, c, yearOf(c), yearOf(c).end).map((r) => Math.abs(r.rest)))

test('§ 7 Abs. 1 Satz 4 EStG: the year of purchase gets one twelfth for every month', async () => {
  const c = testClient(w.db)
  await bought(c)
  const items = depreciationDue(w.db, c.id, yearOf(c).id)
  expect(items.map((i) => [i.debit, i.credit, i.book, i.amount])).toEqual([['4830', '0210', 'all', 160_000]]) // 12.000 / 5 x 8/12
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect(balance(c, '4830')).toBe(160_000)
  expect(balance(c, '0210')).toBe(1_040_000)
  expect(depreciationDue(w.db, c.id, yearOf(c).id)).toEqual([])
  expect(w.db.value<string>("SELECT phase FROM entries WHERE clientId = ? AND account = '4830'", [c.id])).toBe('close')
  expect(restOf(c)).toBe(0)
})

test('monthly runs, catching up, taking back, and no way back once locked', async () => {
  const c = testClient(w.db)
  await bought(c)
  const fy = yearOf(c)
  const first = bookDepreciation(w.db, c.id, fy.id, { mode: 'month', to: '2026-07-31', eachMonth: true })
  expect(first.runIds.length).toBe(3)
  expect(w.db.all<{ date: string }>("SELECT date FROM entries WHERE clientId = ? AND account = '4830' ORDER BY date", [c.id]).map((e) => e.date)).toEqual(['2026-05-31', '2026-06-30', '2026-07-31'])
  expect(balance(c, '4830')).toBe(60_000)
  undoRun(w.db, c.id, first.runIds[2]!)
  expect(balance(c, '4830')).toBe(40_000)
  commitBatch(w.db, c.id, w.db.value<number>("SELECT batchId FROM entries WHERE clientId = ? AND account = '4830' ORDER BY date LIMIT 1", [c.id])!)
  expect(() => undoRun(w.db, c.id, first.runIds[0]!)).toThrow('festgeschrieben')
  bookDepreciation(w.db, c.id, fy.id, { mode: 'year' })
  expect(balance(c, '4830')).toBe(160_000)
})

test('preview books nothing and shows the same entries', async () => {
  const c = testClient(w.db)
  await bought(c, { cost1: '100' })
  const before = w.db.value('SELECT COUNT(*) FROM entries')
  const due = await w.call('assets.due', { clientId: c.id, fiscalYearId: yearOf(c).id, mode: 'year' })
  expect(due.entries[0].lines.map((l: any) => [l.account, l.debit, l.credit, l.cost1])).toEqual([['4830', 160_000, 0, '100'], ['0210', 0, 160_000, '100']])
  expect(w.db.value('SELECT COUNT(*) FROM entries')).toBe(before)
})

test('§ 7g Abs. 5 EStG: special depreciation only in the tax books, the difference is booked there', async () => {
  const c = testClient(w.db)
  await bought(c, { plans: { hgb: linear(60), tax: { ...linear(60), special: { kind: 'sme', shares: { 2026: 4000 } } } } })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect(balance(c, '0210', 'hgb')).toBe(1_040_000)
  expect(balance(c, '4851', 'hgb')).toBe(0)
  expect(balance(c, '4851', 'tax')).toBe(480_000) // 40 % of 12.000
  expect(balance(c, '0210', 'tax')).toBe(560_000)
  const tax = assetSchedule(w.db, c.id, yearOf(c).id, 'tax')[0]!
  expect([tax.depreciationYear, tax.special, tax.bookValue]).toEqual([640_000, 480_000, 560_000])
  expect(assetSchedule(w.db, c.id, yearOf(c).id, 'hgb')[0]!.bookValue).toBe(1_040_000)
})

test('§ 253 Abs. 3 HGB: commercial law knows no special depreciation', async () => {
  const c = testClient(w.db)
  expect(() => saveAsset(w.db, c.id, { ...machine, plans: { hgb: { ...linear(60), special: { kind: 'sme', shares: { 2026: 2000 } } } } })).toThrow('nur steuerlich')
})

test('cost accounting: own cost base, contra account, asset account untouched', async () => {
  const c = testClient(w.db)
  await bought(c, { acquired: '2026-01-05', plans: { hgb: linear(60), calc: { method: { kind: 'linear', months: 96 }, cost: 1_920_000 } } })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '4993', 'calc'), balance(c, '2893', 'calc'), balance(c, '4993', 'hgb')]).toEqual([240_000, -240_000, 0])
  expect(balance(c, '0210', 'calc')).toBe(960_000)
})

test.each([['skr03', '0210', '8820', '2315', '8801', '2310', '1776'], ['skr04', '0440', '4845', '4855', '6885', '6895', '3806']] as const)('sale %s: depreciation to the day, profit and loss on their own accounts', async (chart, account, gainSale, gainOut, lossSale, lossOut, vat) => {
  const c = testClient(w.db, { chart })
  const id = await bought(c, { account, acquired: '2026-01-10' })
  // 12.000 - 6 full months x 200 = 10.800
  const loss = await w.call('assets.dispose', { clientId: c.id, id, date: '2026-07-15', kind: 'sale', proceeds: 1_190_000, contra: '10001', preview: true })
  expect([loss.bookValue, loss.gain]).toEqual([1_080_000, -80_000])
  expect(loss.entries.flatMap((e: any) => e.lines.map((l: any) => l.account))).toEqual(expect.arrayContaining([lossSale, lossOut]))
  expect(balance(c, lossOut)).toBe(0)
  const gain = await w.call('assets.dispose', { clientId: c.id, id, date: '2026-07-15', kind: 'sale', proceeds: 1_428_000, contra: '10001' })
  expect(gain.gain).toBe(120_000)
  expect([balance(c, account), balance(c, gainOut), balance(c, gainSale), balance(c, vat), balance(c, '10001')]).toEqual([0, 1_080_000, -1_200_000, -228_000, 1_428_000])
  const row = assetSchedule(w.db, c.id, yearOf(c).id)[0]!
  expect([row.costAdditions, row.costDisposals, row.depreciationYear, row.depreciationDisposals, row.bookValue]).toEqual([1_200_000, 1_200_000, 120_000, 120_000, 0])
  await w.call('assets.undoEvent', { clientId: c.id, eventId: gain.eventId })
  expect(balance(c, account)).toBe(1_200_000)
  expect(balance(c, '10001')).toBe(0)
})

test.each([
  ['skr03', '0510', ['2317', '8838'], ['2312', '8818']], ['skr04', '0820', ['4857', '4851'], ['6897', '6891']],
  ['skr03', '0517', ['2318', '8839'], ['2313', '8819']], ['skr04', '0850', ['4858', '4852'], ['6898', '6892']],
] as const)('§ 4 Nr. 8 UStG %s %s: no VAT on the sale of a holding; shares in corporations have the accounts for § 8b KStG', async (chart, account, gain, loss) => {
  const c = testClient(w.db, { chart })
  const input: AssetInput = { ...machine, name: 'Beteiligung', account, type: 'financial', plans: { hgb: { method: { kind: 'none' } } } }
  const [entryId] = post(w.db, c.id, [{ date: input.acquired, amount: input.cost, side: 'S', account, contra: '10009', taxKey: null, text: 'Anteile' }])
  const { assetIds: [id] } = await w.call('assets.capture', { clientId: c.id, entryId, account, assets: [input] })
  const sale = { clientId: c.id, id, date: '2026-08-03', kind: 'sale', vat: 'vat', contra: '10001' }
  const lost = await w.call('assets.dispose', { ...sale, proceeds: 1_100_000, preview: true })
  expect([lost.gain, ...new Set(lost.entries.flatMap((e: any) => e.lines.map((l: any) => l.account)))].sort()).toEqual([-100_000, account, '10001', ...loss].sort())
  const sold = await w.call('assets.dispose', { ...sale, proceeds: 1_300_000 })
  expect([sold.bookValue, sold.gain]).toEqual([1_200_000, 100_000])
  expect([balance(c, account), balance(c, gain[0]), balance(c, gain[1]), balance(c, '10001')]).toEqual([0, 1_200_000, -1_300_000, 1_300_000])
  expect(balance(c, chart === 'skr03' ? '1776' : '3806')).toBe(0)
})

test.each([['skr03', '0320', '8910', '1880'], ['skr04', '0520', '4620', '2130']] as const)('§ 3 Abs. 1b Nr. 1 UStG %s: taking an asset out is a supply, Kz 178 of the annual return', async (chart, account, free, own) => {
  const c = testClient(w.db, { chart, legalForm: 'einzelunternehmen' })
  const id = await bought(c, { account })
  await w.call('assets.dispose', { clientId: c.id, id, date: '2026-05-31', kind: 'withdrawal', proceeds: 1_190_000, contra: own })
  expect(balance(c, free)).toBe(-1_000_000)
  const { rows } = await w.call('vat.annual', { clientId: c.id, year: 2026 })
  const of = (kz: string) => rows.find((r: any) => r.kz === kz && r.type === 'base')?.value ?? 0
  expect([of('178'), of('179')]).toEqual([1_000_000, 0])
})

test('§ 284 Abs. 3 HGB: purchases without a card stand in the schedule, also next to registered assets', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  await bought(c)
  post(w.db, c.id, [
    { date: '2025-01-01', amount: 50_000, side: 'S', account: '0210', contra: '9000', phase: 'open', text: 'Eröffnung' },
    { date: '2025-03-01', amount: 100_000, side: 'S', account: '0210', contra: '1200', text: 'Bohrer' },
    { date: '2026-11-18', amount: 680_000, side: 'S', account: '0210', contra: '1200', text: 'Hebegerät' },
    { date: '2026-12-31', amount: 30_000, side: 'S', account: '4830', contra: '0210', text: 'AfA von Hand' },
    { date: '2026-12-31', amount: 20_000, side: 'S', account: '0410', contra: '0210', text: 'Umbuchung' },
  ])
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  const rows = assetSchedule(w.db, c.id, yearOf(c).id)
  const of = (nr: string) => rows.find((r) => r.account === nr)!
  expect(of('0210').unregistered).toMatchObject({ costOpening: 150_000, costAdditions: 680_000, costTransfers: -20_000, depreciationYear: 30_000, bookValue: 780_000, previousBookValue: 150_000 })
  const ledger = (nr: string) => w.db.value<number>('SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])!
  expect([of('0210').bookValue, of('0410').bookValue]).toEqual([ledger('0210'), ledger('0410')])
  expect(sum(rows.map((r) => r.costTransfers))).toBe(0)
  const report = await w.call('assets.report', { clientId: c.id, name: 'spiegel', fiscalYearId: yearOf(c).id, book: 'hgb' })
  expect(report.rows.filter((r: any) => r.capture).map((r: any) => [r.cells[0], r.cells[12]])).toEqual([['0210 Maschinen, nicht im Verzeichnis', 780_000], ['0410 Geschäftsausstattung, nicht im Verzeichnis', 20_000]])
  expect(report.rows.at(-1).cells[12]).toBe(ledger('0210') + ledger('0410'))
})

test('§ 284 Abs. 3 HGB: a purchase reversed in the next year still counts for the old one', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const [id] = post(w.db, c.id, [{ date: '2025-12-20', amount: 100_000, side: 'S', account: '0210', contra: '1200', text: 'Bohrer' }])
  commitBatch(w.db, c.id, w.db.value<number>('SELECT batchId FROM entries WHERE id = ?', [id!])!)
  await w.call('ledger.reverse', { clientId: c.id, id, date: '2026-01-10' })
  expect(assetSchedule(w.db, c.id, yearOf(c, '2025-06-01').id)[0]).toMatchObject({ costAdditions: 100_000, bookValue: 100_000 })
  expect(assetSchedule(w.db, c.id, yearOf(c).id)[0]).toMatchObject({ costOpening: 100_000, costDisposals: 100_000, bookValue: 0 })
})

test('partial disposal: both parts add up to the whole to the cent, also what was booked before', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const id = await bought(c, { acquired: '2025-04-01', cost: 1_000_001, plans: { hgb: linear(84), tax: { ...linear(84), special: { kind: 'sme', shares: { 2025: 1000 } } } } })
  bookDepreciation(w.db, c.id, yearOf(c, '2025-06-01').id, { mode: 'year' })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'month', to: '2026-03-31' })
  const before = assetSchedule(w.db, c.id, yearOf(c, '2025-06-01').id, 'tax')[0]!
  const result = await w.call('assets.dispose', { clientId: c.id, id, date: '2026-06-30', kind: 'scrap', part: 333_333, partName: 'Schaltschrank' })
  expect(assetSchedule(w.db, c.id, yearOf(c, '2025-06-01').id, 'tax')[0]).toMatchObject({ depreciationYear: before.depreciationYear, bookValue: before.bookValue })
  const row = assetSchedule(w.db, c.id, yearOf(c).id)[0]!
  expect([row.costOpening, row.costDisposals, row.costClosing]).toEqual([1_000_001, 333_333, 666_668])
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  for (const book of ['hgb', 'tax'] as const) {
    const value = assetSchedule(w.db, c.id, yearOf(c).id, book)[0]!.bookValue
    const ledger = w.db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = '0210' AND book IN ('all', ?)", [c.id, book])
    expect(ledger).toBe(value)
  }
  await expect(w.call('assets.undoEvent', { clientId: c.id, eventId: result.eventId })).rejects.toThrow('Läufe')
  undoRun(w.db, c.id, w.db.value<number>("SELECT MAX(id) FROM assetRuns WHERE clientId = ?", [c.id])!)
  await w.call('assets.undoEvent', { clientId: c.id, eventId: result.eventId })
  expect(assetSchedule(w.db, c.id, yearOf(c).id)[0]!.costClosing).toBe(1_000_001)
  expect(sum(depreciationDue(w.db, c.id, yearOf(c, '2025-06-01').id).map((d) => Math.abs(d.amount)))).toBe(0)
  expect(sum(depreciationDue(w.db, c.id, yearOf(c).id, { to: '2026-03-31' }).map((d) => Math.abs(d.amount)))).toBe(0)
})

test('§ 284 Abs. 3 HGB: assets under construction move with cost to the final account, depreciation starts then', async () => {
  const c = testClient(w.db)
  const id = await bought(c, { name: 'Halle', account: '0120', acquired: '2026-02-01', cost: 5_000_000, plans: { hgb: { method: { kind: 'none' } } } })
  const [second] = post(w.db, c.id, [{ date: '2026-04-20', amount: 7_000_000, side: 'S', account: '0120', contra: '1200', text: 'Dach' }])
  await w.call('assets.attach', { clientId: c.id, entryId: second, account: '0120', assetId: id })
  await w.call('assets.complete', { clientId: c.id, id, date: '2026-07-01', account: '0090', plans: { hgb: { method: { kind: 'building', rate: 300 } } } })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  const rows = assetSchedule(w.db, c.id, yearOf(c).id)
  const of = (nr: string) => rows.find((r) => r.account === nr)!
  expect([of('0120').costAdditions, of('0120').costTransfers, of('0120').bookValue]).toEqual([12_000_000, -12_000_000, 0])
  expect([of('0090').costTransfers, of('0090').depreciationYear, of('0090').bookValue]).toEqual([12_000_000, 180_000, 11_820_000]) // 3 % x 6/12
  expect(sum(rows.map((r) => r.costTransfers))).toBe(0)
  expect([balance(c, '0120'), balance(c, '0090'), balance(c, '4831')]).toEqual([0, 11_820_000, 180_000])
  expect(restOf(c)).toBe(0)
})

test('one invoice, several assets; wrong account is corrected; credit note lowers the cost', async () => {
  const c = testClient(w.db)
  const [entryId] = post(w.db, c.id, [{ date: '2026-03-02', amount: 357_000, side: 'H', account: '70001', contra: '0420', taxKey: '9', text: 'Schreibtisch und Stühle' }])
  const open = await w.call('assets.open', { clientId: c.id })
  expect(open.postings[0]).toMatchObject({ kind: 'addition', amount: 300_000, proposal: { life: { years: 13 } } })
  const plans = { hgb: linear(156) }
  await expect(w.call('assets.capture', { clientId: c.id, entryId, account: '0420', assets: [{ ...machine, account: '0420', cost: 300_001, plans }] })).rejects.toThrow('mehr als die Buchung')
  await w.call('assets.capture', { clientId: c.id, entryId, account: '0420', assets: [{ ...machine, name: 'Schreibtisch', account: '0420', acquired: '2026-03-02', cost: 240_000, plans }, { ...machine, name: 'Stuhl', account: '0480', acquired: '2026-03-02', cost: 60_000, plans: { hgb: { method: { kind: 'immediate' } } } }] })
  expect(balance(c, '0480')).toBe(60_000)
  const list = await w.call('assets.list', { clientId: c.id, fiscalYearId: yearOf(c).id })
  const desk = list.find((a: any) => a.name === 'Schreibtisch')
  const [note] = post(w.db, c.id, [{ date: '2026-03-20', amount: 28_560, side: 'S', account: '70001', contra: '0420', taxKey: '9', text: 'Gutschrift' }])
  await w.call('assets.attach', { clientId: c.id, entryId: note, account: '0420', assetId: desk.id })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  // (2.400 - 240) / 156 x 10 = 138,46; the chair at once (§ 6 Abs. 2 EStG)
  expect([balance(c, '4830'), balance(c, '4855'), balance(c, '0480')]).toEqual([13_846, 60_000, 0])
  expect((await w.call('assets.open', { clientId: c.id })).postings).toEqual([])
  expect(restOf(c)).toBe(0)
})

test('register and ledger: every difference has a reason', async () => {
  const c = testClient(w.db)
  await bought(c)
  post(w.db, c.id, [{ date: '2026-08-01', amount: 100_000, side: 'S', account: '0210', contra: '1200', text: 'Bohrer' }, { date: '2026-01-01', amount: 50_000, side: 'S', account: '0320', contra: '9000', phase: 'open' }])
  saveAsset(w.db, c.id, { ...machine, name: 'Ohne Buchung', cost: 24_000, acquired: '2026-12-01' })
  const rows = reconcile(w.db, c, yearOf(c), '2026-12-31')
  expect(rows.find((r) => r.account === '0210')).toMatchObject({ due: 160_400, uncaptured: 100_000, unposted: 24_000, rest: 0 })
  expect(rows.find((r) => r.account === '0320')).toMatchObject({ opening: 50_000, rest: 0 })
})

test('a lump sum booked by hand counts for the assets of the account', async () => {
  const c = testClient(w.db)
  await bought(c, { acquired: '2026-01-02' })
  await bought(c, { acquired: '2026-01-02', cost: 600_000 })
  const [entryId] = post(w.db, c.id, [{ date: '2026-12-31', amount: 360_000, side: 'S', account: '4830', contra: '0210', text: 'AfA pauschal' }])
  await w.call('assets.adopt', { clientId: c.id, entryId, account: '0210' })
  expect(depreciationDue(w.db, c.id, yearOf(c).id)).toEqual([])
  expect(restOf(c)).toBe(0)
})

test('changing an entry keeps its link to the asset, reversing it opens the amount again', async () => {
  const c = testClient(w.db)
  await bought(c)
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'month', to: '2026-05-31' })
  const run = w.db.one<any>("SELECT * FROM entries WHERE clientId = ? AND account = '4830'", [c.id])
  updateEntry(w.db, c.id, run.id, { ...run, reversal: false, text: 'AfA Mai' })
  const buy = w.db.one<any>("SELECT * FROM entries WHERE clientId = ? AND contra = '0210' AND account = '70001'", [c.id])
  updateEntry(w.db, c.id, buy.id, { ...buy, reversal: false, text: 'Drehbank Rechnung 7' })
  expect(depreciationDue(w.db, c.id, yearOf(c).id, { to: '2026-05-31' })).toEqual([])
  expect((await w.call('assets.open', { clientId: c.id })).postings).toEqual([])
  await w.call('ledger.reverse', { clientId: c.id, id: run.id })
  expect(depreciationDue(w.db, c.id, yearOf(c).id, { to: '2026-05-31' })[0]!.amount).toBe(20_000)
})

test('§ 253 Abs. 3 and 5 HGB: write-down, then write-up only to the continued cost', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const id = await bought(c, { acquired: '2025-01-02', cost: 1_000_000, plans: { hgb: linear(120) } })
  await w.call('assets.revalue', { clientId: c.id, id, date: '2025-12-31', value: 450_000, note: 'Neue Maschinengeneration' })
  bookDepreciation(w.db, c.id, yearOf(c, '2025-06-01').id, { mode: 'year' })
  expect([balance(c, '4830', 'hgb', '2025-06-01'), balance(c, '4840', 'hgb', '2025-06-01')]).toEqual([100_000, 450_000])
  // Without the write-down 8.000 would be left at the end of 2026; carried: 4.500 - 4.500/9 = 4.000
  await w.call('assets.revalue', { clientId: c.id, id, date: '2026-12-31', value: 900_000, note: 'Grund entfallen' })
  expect(assetSchedule(w.db, c.id, yearOf(c).id)[0]).toMatchObject({ depreciationYear: 50_000, writeUps: 400_000, bookValue: 800_000 })
  expect(balance(c, '2710')).toBe(-400_000)
})

test('moving to another account and place: value moves, cost centre counts from then on', async () => {
  const c = testClient(w.db)
  const id = await bought(c, { cost1: '100' })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'month', to: '2026-06-30' })
  const moved = await w.call('assets.transfer', { clientId: c.id, id, date: '2026-07-01', account: '0400', place: { cost1: '200', location: 'Halle 2' } })
  expect(moved.entries[0].lines.map((l: any) => [l.account, l.debit])).toEqual([['0400', 1_160_000], ['0210', 0]])
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '0210'), balance(c, '0400')]).toEqual([0, 1_040_000])
  expect(w.db.value("SELECT SUM(debit) FROM postings WHERE clientId = ? AND account = '4830' AND cost1 = '200'", [c.id])).toBe(120_000)
  expect(restOf(c)).toBe(0)
})

test('a booked year keeps its book value; a new life counts from now on', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const input: AssetInput = { ...machine, acquired: '2025-01-02' }
  const id = await bought(c, input)
  bookDepreciation(w.db, c.id, yearOf(c, '2025-06-01').id, { mode: 'year' })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'month', to: '2026-01-31' })
  await expect(w.call('assets.save', { clientId: c.id, id, asset: { ...input, number: '1001', plans: { hgb: linear(120) } } })).rejects.toThrow('31.12.2025')
  await w.call('assets.newLife', { clientId: c.id, id, date: '2026-02-01', monthsLeft: 96, note: 'Weniger Schichten' })
  // 9.600 left over 8 years
  expect(assetSchedule(w.db, c.id, yearOf(c).id)[0]!.depreciationYear).toBe(120_000)
})

test('taken over from another firm: opening values come from there', () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  saveAsset(w.db, c.id, { ...machine, acquired: '2021-07-01', cost: 4_800_000, takeoverDate: '2025-01-01', plans: { hgb: { ...linear(96), takeover: { value: 2_760_000 } } } })
  const row = assetSchedule(w.db, c.id, yearOf(c, '2025-06-01').id)[0]!
  // 54 of 96 months are left
  expect([row.costOpening, row.depreciationOpening, row.depreciationYear, row.bookValue]).toEqual([4_800_000, 2_040_000, 613_333, 2_146_667])
  expect(() => saveAsset(w.db, c.id, { ...machine, acquired: '2021-07-01', takeoverDate: '2025-02-01', plans: { hgb: { ...linear(96), takeover: { value: 100 } } } })).toThrow('ersten Tag')
})

test('§ 7g EStG: limits, use with lower cost in the tax book, reversal with interest', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const form = { clientId: c.id, fiscalYearId: yearOf(c, '2025-06-01').id, name: 'Fräse', planned: 2_000_000, amount: 1_000_000, profit: 9_000_000 }
  await expect(w.call('assets.saveDeduction', { ...form, profit: 20_000_001 })).rejects.toThrow('200.000')
  await expect(w.call('assets.saveDeduction', { ...form, amount: 1_000_001 })).rejects.toThrow('50 %')
  const { id } = await w.call('assets.saveDeduction', form)
  const assetId = await bought(c, { acquired: '2026-01-15', cost: 1_600_000 })
  await expect(w.call('assets.useDeduction', { clientId: c.id, id, assetId, amount: 800_001, reduction: 0 })).rejects.toThrow('50 %')
  await w.call('assets.useDeduction', { clientId: c.id, id, assetId, amount: 800_000, reduction: 800_000 })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '4830', 'hgb'), balance(c, '4853', 'tax'), balance(c, '0210', 'tax')]).toEqual([320_000, 800_000, 640_000]) // (16.000 - 8.000) x 4/5
  await w.call('assets.dissolveDeduction', { clientId: c.id, id, amount: 200_000 })
  const old = await w.call('assets.deductions', { clientId: c.id, fiscalYearId: yearOf(c, '2025-06-01').id })
  expect(old.off.map((r: any) => r.amount)).toEqual([-1_000_000, 200_000])
  const now = await w.call('assets.deductions', { clientId: c.id, fiscalYearId: yearOf(c).id })
  expect(now.off.map((r: any) => r.amount)).toEqual([800_000])
  // § 233a Abs. 2, § 238 Abs. 1a AO: from 1 April 2027, 0.15 % per full month
  expect(reversalInterest(1_000_000, 2025, 30, '2028-04-01')).toEqual({ tax: 300_000, months: 12, interest: 5_400, from: '2027-04-01' })
})

test('§ 7g Abs. 2 EStG: half of the whole cost counts, also what was added while it was built', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const { id } = await w.call('assets.saveDeduction', { clientId: c.id, fiscalYearId: yearOf(c, '2025-06-01').id, name: 'Kabine', planned: 4_000_000, amount: 2_000_000, profit: 0 })
  const assetId = await bought(c, { account: '0290', acquired: '2026-02-01', cost: 400_000, plans: { hgb: { method: { kind: 'none' } } } })
  await w.call('assets.laterCost', { clientId: c.id, id: assetId, date: '2026-03-10', amount: 800_000, contra: '1200' })
  await w.call('assets.complete', { clientId: c.id, id: assetId, date: '2026-04-01', account: '0210', plans: { hgb: linear(60) } })
  await expect(w.call('assets.useDeduction', { clientId: c.id, id, assetId, amount: 600_001, reduction: 0 })).rejects.toThrow('50 %')
  await w.call('assets.useDeduction', { clientId: c.id, id, assetId, amount: 600_000, reduction: 600_000 })
  expect(restOf(c)).toBe(0)
})

test('grant as special item is dissolved in step with the depreciation (R 6.5 EStR)', async () => {
  const c = testClient(w.db)
  const assetId = await bought(c, { acquired: '2026-01-03' })
  await w.call('assets.saveGrant', { clientId: c.id, assetId, date: '2026-01-20', amount: 300_000, method: 'special', giver: 'Land', contra: '1200' })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '0948'), balance(c, '2743')]).toEqual([-240_000, -60_000])
})

test('grant for an asset that is written off already is income at once', async () => {
  const c = testClient(w.db)
  const assetId = await bought(c, { account: '0480', cost: 70_000, plans: { hgb: { method: { kind: 'immediate' } } } })
  await w.call('assets.saveGrant', { clientId: c.id, assetId, date: '2026-06-20', amount: 10_000, method: 'special', contra: '1200' })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '0948'), balance(c, '2743')]).toEqual([0, -10_000])
})

const loan: LoanTerms = { amount: 10_000_000, payout: '2026-01-01', disagio: 0, kind: 'annuity', rate: 6, rates: [], every: 12, first: '2027-01-01', end: '2030-01-01', repayFrom: null, instalment: null, dayCount: '30/360', fee: 0, extras: [], fixedUntil: null, opening: null }
test('loan: annuity, equal repayment, bullet and remaining terms (§ 268 Abs. 5, § 285 Nr. 1 HGB)', () => {
  // 100.000 at 6 % over four years: annuity factor 0,28859149
  const annuity = loanPlan(loan)
  expect(annuity.map((r) => r.interest + r.repayment)).toEqual([2_885_915, 2_885_915, 2_885_915, 2_885_915].map((x, i) => (i === 3 ? annuity[3]!.interest + annuity[3]!.repayment : x)))
  expect(annuity[0]).toMatchObject({ interest: 600_000, repayment: 2_285_915, rest: 7_714_085 })
  expect(annuity.at(-1)!.rest).toBe(0)
  const linearPlan = loanPlan({ ...loan, kind: 'linear' })
  expect(linearPlan.map((r) => r.interest)).toEqual([600_000, 450_000, 300_000, 150_000])
  expect(remainingTerms(linearPlan, '2026-12-31')).toEqual({ total: 10_000_000, upTo1: 2_500_000, from1To5: 7_500_000, over5: 0 })
  expect(loanPlan({ ...loan, kind: 'bullet', end: '2036-01-01' }).at(-1)).toMatchObject({ interest: 600_000, repayment: 10_000_000 })
  // digits 4+3+2+1 would be for years; by month the sum is n(n+1)/2
  const spread = [...disagioPlan({ ...loan, disagio: 1_176_00 }).values()]
  expect([spread.length, spread[0], spread[47], sum(spread)]).toEqual([48, 4_800, 100, 117_600])
})

test('30/360: every month between two instalments has 30 days, also around the end of February', () => {
  const terms: LoanTerms = { amount: 1_200_000, payout: '2025-12-28', disagio: 0, kind: 'bullet', rate: 6, rates: [], every: 1, first: '2026-01-28', end: '2026-12-28', repayFrom: null, instalment: null, dayCount: '30/360', fee: 0, extras: [], fixedUntil: null, opening: null }
  expect(new Set(loanPlan(terms).map((r) => r.interest))).toEqual(new Set([6_000]))
})

test('loan with extra repayment and new rate: interest by days', () => {
  const rows = loanPlan({ ...loan, kind: 'bullet', every: 6, first: '2026-07-01', end: '2027-01-01', rates: [{ from: '2026-10-01', rate: 3 }], extras: [{ date: '2026-04-01', amount: 4_000_000 }] })
  // 100.000 x 6 % x 90/360 + 60.000 x 6 % x 90/360; then 60.000 x 6 % x 90/360 + 60.000 x 3 % x 90/360
  expect(rows.map((r) => [r.date, r.interest, r.repayment])).toEqual([['2026-04-01', 0, 4_000_000], ['2026-07-01', 240_000, 0], ['2027-01-01', 135_000, 6_000_000]])
})

const terms: LeaseTerms = { object: 'movable', coverage: 'full', usefulLife: 72, objectCost: 3_600_000, specialised: false, buyPrice: null, extensionRent: null, marketRent: null, partial: null, lessorShare: null, residual: null, ownerRisks: false }
const lease = (months: number) => ({ start: '2026-01-01', months, every: 1, payment: 50_000, special: 0 })
test.each([
  ['BMF 19.04.1971: 40 to 90 % without option', 36, {}, 'lessor'],
  ['BMF 19.04.1971: above 90 %', 66, {}, 'lessee'],
  ['BMF 19.04.1971: below 40 %', 24, {}, 'lessee'],
  ['BMF 19.04.1971: option below the book value of 18.000', 36, { buyPrice: 1_799_999 }, 'lessee'],
  ['BMF 19.04.1971: option at the book value', 36, { buyPrice: 1_800_000 }, 'lessor'],
  ['BMF 19.04.1971: rent afterwards below the wear of 6.000 a year', 36, { extensionRent: 599_999 }, 'lessee'],
  ['BMF 22.12.1975: lessor gets 25 % of the surplus', 48, { coverage: 'partial', partial: 'share', lessorShare: 25 }, 'lessor'],
  ['BMF 22.12.1975: lessor gets less', 48, { coverage: 'partial', partial: 'share', lessorShare: 24 }, 'lessee'],
  ['BMF 21.03.1972: building, rent afterwards 75 % of the usual rent', 300, { object: 'building', usefulLife: 480, extensionRent: 750, marketRent: 1000 }, 'lessee'],
  ['Spezialleasing', 36, { specialised: true }, 'lessee'],
] as const)('%s', (_, months, change, owner) => {
  expect(classifyLease(lease(months), { ...terms, ...change } as LeaseTerms).owner).toBe(owner)
})

test('§ 285 Nr. 3a HGB and IFRS 16: obligations and present value', () => {
  expect(leaseObligation(lease(72), '2026-12-31')).toEqual({ total: 3_000_000, upTo1: 600_000, from1To5: 2_400_000, over5: 0 })
  const zero = rightOfUse(lease(24), 0)
  expect([zero.liability, zero.asset, zero.years.map((y) => y.liability)]).toEqual([1_150_000, 1_200_000, [600_000, 0]])
  const paid = rightOfUse(lease(24), 5)
  expect(sum(paid.years.map((y) => y.interest)) + paid.asset).toBeCloseTo(1_200_000, -1)
})

test('special lease payment is spread over the term (§ 250 Abs. 1 HGB)', async () => {
  const c = testClient(w.db)
  await w.call('assets.saveLease', { clientId: c.id, lease: { name: 'Pkw', lessor: 'Leasing GmbH', start: '2026-07-01', months: 36, payment: 30_000, special: 360_000, account: '4570', terms: { partial: 'mileage', usefulLife: 72 } } })
  bookDepreciation(w.db, c.id, yearOf(c).id, { mode: 'year' })
  expect([balance(c, '4570'), balance(c, '0980')]).toEqual([60_000, -60_000])
})

test('finance lease: asset, debt and an instalment plan that ends at zero', async () => {
  const c = testClient(w.db)
  const { id } = await w.call('assets.saveLease', { clientId: c.id, lease: { name: 'Presse', lessor: 'Leasing GmbH', start: '2026-01-01', months: 48, payment: 120_000, account: '4810', terms: { coverage: 'full', usefulLife: 48 } } })
  const result = await w.call('assets.capitaliseLease', { clientId: c.id, id, assetAccount: '0210', cost: 5_000_000, usefulLife: 48 })
  const { rows } = await w.call('assets.loan', { clientId: c.id, id: result.loanId, fiscalYearId: yearOf(c).id })
  expect(Math.abs(sum(rows.map((r: any) => r.interest)) - (48 * 120_000 - 5_000_000))).toBeLessThan(48) // rounding of 47 instalments ends in the last one
  expect(rows.at(-1).rest).toBe(0)
  expect(balance(c, '0210')).toBe(5_000_000)
})

test('stocktaking by scanned label; places go to the register when it is closed', async () => {
  const c = testClient(w.db)
  const id = await bought(c, { number: 'A 7', location: 'Halle 1' })
  const { id: countId } = await w.call('assets.startCount', { clientId: c.id, name: 'Inventur 2026', date: '2026-12-31' })
  await expect(w.call('assets.closeCount', { clientId: c.id, id: countId })).rejects.toThrow('noch nicht geprüft')
  await expect(w.call('assets.confirmAsset', { clientId: c.id, countId, number: '999' })).rejects.toThrow('steht nicht im Verzeichnis')
  await w.call('assets.confirmAsset', { clientId: c.id, countId, number: `https://firm.example/m/${c.id}/anlagen/inventur?nr=A%207`, location: 'Halle 2', condition: 'gut' })
  await w.call('assets.closeCount', { clientId: c.id, id: countId })
  expect(w.db.value<string>('SELECT location FROM assets WHERE id = ?', [id])).toBe('Halle 2')
  const pdf = await w.fetch(`assets/${c.id}/count/${countId}`)
  expect(pdf.headers.get('content-type')).toBe('application/pdf')
})

test('CSV import: errors per line first, then all or nothing', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  const text = 'Inventarnummer;Bezeichnung;Konto;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Buchwert\n5;Transporter;0320;01.07.2023;36.000,00;;27.000,00\n6;Falsch;4711;01.07.2023;1,00;3;\n'
  const { lines } = await w.call('assets.importPreview', { clientId: c.id, text, takeoverDate: '2025-01-01' })
  expect(lines.map((l: any) => [l.plan, l.problem])).toEqual([['linear, 6 Jahre', null], ['', 'Konto 4711 gibt es nicht']])
  await expect(w.call('assets.importAssets', { clientId: c.id, text, takeoverDate: '2025-01-01' })).rejects.toThrow('Zeile 3')
  expect(w.db.value('SELECT COUNT(*) FROM assets WHERE clientId = ?', [c.id])).toBe(0)
  await w.call('assets.importAssets', { clientId: c.id, text: text.split('\n').slice(0, 2).join('\n'), takeoverDate: '2025-01-01' })
  expect(assetSchedule(w.db, c.id, yearOf(c, '2025-06-01').id)[0]).toMatchObject({ costOpening: 3_600_000, previousBookValue: 2_700_000, depreciationYear: 600_000 })
})

test('reports as PDF and Excel; Anlage AVEÜR for a client on a cash basis, costs of the assets there at the start (BMF 29.08.2025)', async () => {
  const c = testClient(w.db, { profitMethod: 'euer', legalForm: 'freiberufler' })
  await bought(c, { account: '0320', name: 'Pkw', acquired: '2026-01-02', cost: 3_600_000, plans: { tax: linear(72) } })
  const fy = yearOf(c).id
  const report = await w.call('assets.report', { clientId: c.id, name: 'aveuer', fiscalYearId: fy, book: 'tax' })
  expect(report.rows[0].cells).toEqual(['Kraftfahrzeuge', 0, 0, 3_600_000, 0, 600_000, 0, 3_000_000])
  for (const name of ['spiegel', 'inventar', 'zugaenge', 'abgaenge', 'vorschau', 'aveuer', 'versicherung', 'verpflichtungen', 'abzug']) {
    const pdf = await w.fetch(`assets/${c.id}/reports/${name}?year=${fy}&book=tax`)
    expect([name, pdf.status, new TextDecoder().decode((await pdf.bytes()).slice(0, 5))]).toEqual([name, 200, '%PDF-'])
    const sheet = await w.fetch(`assets/${c.id}/reports/${name}?year=${fy}&book=tax&format=xlsx`)
    expect(sheet.headers.get('content-type')).toContain('spreadsheetml')
  }
  expect((await w.fetch(`assets/${c.id}/labels`)).status).toBe(200)
})

test('rights: a document of another client cannot be linked to a loan, a lease or an asset', async () => {
  const mine = testClient(w.db)
  const file = (clientId: number, name: string) => saveDocument(w.db, { clientId, name, mime: 'application/pdf', bytes: new TextEncoder().encode(name), kind: 'contract', date: '2026-01-05' })
  const foreign = file(testClient(w.db).id, 'Fremder Vertrag.pdf')
  const own = file(mine.id, 'Eigener Vertrag.pdf')
  const debt = { name: 'Bank', lender: 'Bank', account: '0650', interestAccount: '2120', terms: { ...loan } }
  const lease = { name: 'Transporter', lessor: 'Leasing', start: '2026-01-01', months: 36, payment: 50_000, account: '4570' }
  const save = (documentId: number) => [
    () => w.call('assets.saveLoan', { clientId: mine.id, loan: { ...debt, documentId } }),
    () => w.call('assets.saveLease', { clientId: mine.id, lease: { ...lease, documentId } }),
    () => w.call('assets.save', { clientId: mine.id, asset: { ...machine, documentId } }),
    () => w.call('assets.save', { clientId: mine.id, asset: { ...machine, pictureId: documentId } }),
  ]
  for (const go of save(foreign)) await expect(go()).rejects.toThrow('gibt es nicht')
  for (const go of save(own)) expect((await go()).id).toBeGreaterThan(0)
  for (const table of ['loans', 'leases']) expect(w.db.value(`SELECT COUNT(*) FROM ${table} WHERE clientId = ?`, [mine.id])).toBe(1)
})

test('rights: nobody reaches the assets, loans or counts of another client', async () => {
  const mine = testClient(w.db)
  const other = testClient(w.db)
  const id = await bought(other)
  const loanId = (await w.call('assets.saveLoan', { clientId: other.id, loan: { name: 'Bank', lender: 'Bank', account: '0650', interestAccount: '2120', terms: { ...loan } } })).id
  const { id: countId } = await w.call('assets.startCount', { clientId: other.id, name: 'Inventur', date: '2026-12-31' })
  const fiscalYearId = yearOf(mine).id
  await expect(w.call('assets.asset', { clientId: mine.id, id, fiscalYearId })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.save', { clientId: mine.id, id, asset: machine })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.remove', { clientId: mine.id, id })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.dispose', { clientId: mine.id, id, date: '2026-08-01', kind: 'scrap' })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.bulk', { clientId: mine.id, ids: [id], change: { location: 'X' } })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.loan', { clientId: mine.id, id: loanId, fiscalYearId })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.count', { clientId: mine.id, id: countId })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.due', { clientId: mine.id, fiscalYearId: yearOf(other).id })).rejects.toThrow('gibt es nicht')
  const { invite } = await w.call('system.saveUser', { email: 'reader@test.example', name: 'Leser', kind: 'client', role: 'client', clients: [{ clientId: other.id, perms: { rewe: 'read' } }] })
  const accepted = await w.fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  const as = (name: string, input: unknown) => w.fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
  expect((await as('assets.list', { clientId: other.id, fiscalYearId: yearOf(other).id })).status).toBe(200)
  expect((await as('assets.book', { clientId: other.id, fiscalYearId: yearOf(other).id, mode: 'year' })).status).toBe(403)
  expect((await as('assets.list', { clientId: mine.id, fiscalYearId })).status).toBe(403)
  expect((await w.fetch(`assets/${mine.id}/plan/${id}`)).status).toBe(404)
  expect((await w.fetch(`assets/${other.id}/reports/spiegel?year=${yearOf(other).id}`, { headers: { cookie: '' } })).status).toBe(401)
})
