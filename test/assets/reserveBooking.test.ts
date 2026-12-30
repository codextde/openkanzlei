import { beforeAll, expect, test } from 'bun:test'
import { sum } from '../../src/core/money.ts'
import type { Client } from '../../src/server/module.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { bookDepreciation, depreciationDue } from '../../src/server/modules/assets/service.ts'
import type { AssetInput } from '../../src/server/modules/assets/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const none = { method: { kind: 'none' } } as const
const yearOf = (c: Client, y: number) => fiscalYearAt(w.db, c.id, `${y}-06-01`)!.id
/** Balance over all years; without `book` commercial and tax entries together. */
const ledger = (c: Client, account: string, books = ['all', 'tax'], until = '9999') =>
  w.db.value<number>(`SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ? AND date <= ? AND book IN (${books.map((b) => `'${b}'`).join(',')})`, [c.id, account, until])!
const card = async (c: Client, id: number, y: number) => (await w.call('assets.asset', { clientId: c.id, id, fiscalYearId: yearOf(c, y) })).books
const tax = async (c: Client, id: number, y: number) => (await card(c, id, y)).find((b: any) => b.book === 'tax')

/** A client from 2026 on that sells land of 2018 with a gain of 400,000. */
async function landSale(overrides: Parameters<typeof testClient>[1] = {}, acquired = '2018-01-10') {
  const c = testClient(w.db, overrides)
  const main = c.profitMethod === 'bilanz' ? 'hgb' : 'tax'
  post(w.db, c.id, [{ date: '2026-01-01', amount: 10_000_000, side: 'S', account: '0065', contra: '9000', phase: 'open', text: 'Eröffnung' }])
  const id = saveAsset(w.db, c.id, { name: 'Lagerplatz', account: '0065', type: 'land', acquired, cost: 10_000_000, takeoverDate: '2026-01-01', plans: { [main]: { ...none, takeover: { value: 10_000_000 } } } })
  await w.call('assets.dispose', { clientId: c.id, id, date: '2026-02-01', kind: 'sale', proceeds: 50_000_000, vat: 'free', contra: '1200' })
  return { c, id, main }
}
const reserve = { kind: 'gain', sold: 'land', name: 'Lagerplatz', date: '2026-02-01', price: 50_000_000, bookValue: 10_000_000, amount: 40_000_000 }
function purchase(c: Client, asset: Partial<AssetInput> & Pick<AssetInput, 'acquired' | 'cost'>): number {
  const main = c.profitMethod === 'bilanz' ? 'hgb' : 'tax'
  const input: AssetInput = { name: 'Werkhalle', account: '0100', type: 'building', plans: { [main]: { method: { kind: 'building', rate: 300 } } }, ...asset }
  post(w.db, c.id, [{ date: input.acquired, amount: input.cost, side: 'S', account: input.account, contra: '1200', taxKey: null, text: input.name, origin: 'asset:test' }])
  return saveAsset(w.db, c.id, input)
}

test('§ 6b Abs. 3, 7 EStG, H 6b.2 EStH: 400,000 in the reserve, 300,000 onto a building, 100,000 released with 18,000 surcharge', async () => {
  const { c, id: assetId } = await landSale()
  for (const y of [2027, 2028, 2029]) addFiscalYear(w.db, c.id, `${y}-01-01`)
  const seen = await w.call('assets.reserves', { clientId: c.id, fiscalYearId: yearOf(c, 2026) })
  expect(seen.candidates).toMatchObject([{ assetId, sold: 'land', kinds: ['gain', 'replacement'], gain: 40_000_000, problem: null }])
  const { id, entries } = await w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve })
  expect(entries).toMatchObject([{ date: '2026-12-31', book: 'tax', lines: [{ account: '2342', debit: 40_000_000 }, { account: '0931', credit: 40_000_000 }] }])

  const hall = purchase(c, { acquired: '2029-10-01', cost: 30_000_000 })
  const { targets, end } = await w.call('assets.reserve', { clientId: c.id, id })
  expect(end).toBe('2030-12-31')
  expect(targets).toMatchObject([{ assetId: hall, most: 30_000_000 }])
  await w.call('assets.transferReserve', { clientId: c.id, id, assetId: hall, amount: 30_000_000 })
  const rest = await w.call('assets.releaseReserve', { clientId: c.id, id, amount: 10_000_000, fiscalYearId: yearOf(c, 2029) })
  expect([rest.years, rest.surcharge]).toEqual([3, 1_800_000])

  expect([ledger(c, '2342'), ledger(c, '2727'), ledger(c, '4859'), ledger(c, '0931')]).toEqual([40_000_000, -40_000_000, 30_000_000, 0])
  expect([ledger(c, '9891'), ledger(c, '9890')]).toEqual([1_800_000, -1_800_000])
  expect(['2342', '0931', '2727', '4859'].map((nr) => ledger(c, nr, ['all', 'hgb']))).toEqual([0, 0, 0, 0])
  // Nothing left to depreciate in the tax books; commercial law goes on with the full cost
  const [hgb, own] = await card(c, hall, 2029)
  expect([hgb.value, own.value, ledger(c, '0100')]).toEqual([30_000_000 - 225_000, 0, 0])
  const { off } = await w.call('assets.deductions', { clientId: c.id, fiscalYearId: yearOf(c, 2029) })
  expect(off).toEqual([{ law: '§ 6b Abs. 7 EStG', label: 'Gewinnzuschlag Lagerplatz', amount: 1_800_000 }])
})

test('§ 6b Abs. 1, 5, 6 EStG: onto a building of the year before the book value counts, then 3 % of the lower cost', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  const land = saveAsset(w.db, c.id, { name: 'Lagerplatz', account: '0065', type: 'land', acquired: '2018-01-10', cost: 10_000_000, takeoverDate: '2025-01-01', plans: { hgb: { ...none, takeover: { value: 10_000_000 } } } })
  const hall = purchase(c, { acquired: '2025-07-01', cost: 60_000_000 })
  bookDepreciation(w.db, c.id, yearOf(c, 2025))
  await w.call('assets.dispose', { clientId: c.id, id: land, date: '2026-02-01', kind: 'sale', proceeds: 50_000_000, vat: 'free', contra: '1200' })
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, assetId: land, ...reserve })
  await w.call('assets.transferReserve', { clientId: c.id, id, assetId: hall, amount: 40_000_000 })
  // Never came to be a reserve: the deduction stands against the gain of the year
  expect([ledger(c, '2342'), ledger(c, '0931'), ledger(c, '4859'), ledger(c, '2727')]).toEqual([0, 0, 40_000_000, 0])
  const { years } = await tax(c, hall, 2026)
  expect(years.slice(0, 2).map((y: any) => [y.plan, y.closing])).toEqual([[900_000, 59_100_000], [600_000, 18_500_000]]) // 600,000 x 3 % x 6/12; (600,000 - 400,000) x 3 %
  bookDepreciation(w.db, c.id, yearOf(c, 2026))
  expect([ledger(c, '0100'), ledger(c, '0100', ['all', 'hgb'])]).toEqual([18_500_000, 57_300_000])
  expect(depreciationDue(w.db, c.id, yearOf(c, 2026))).toEqual([])
})

test('H 6.6 Abs. 3 EStH, Mehrentschädigung: 16,000 of 20,000 go over, the new machine stands at 24,000, no surcharge', async () => {
  const c = testClient(w.db)
  addFiscalYear(w.db, c.id, '2027-01-01')
  post(w.db, c.id, [{ date: '2026-01-01', amount: 3_000_000, side: 'S', account: '0210', contra: '9000', phase: 'open', text: 'Eröffnung' }])
  const old = saveAsset(w.db, c.id, { name: 'Fräse', account: '0210', acquired: '2023-01-10', cost: 6_000_000, takeoverDate: '2026-01-01', plans: { hgb: { method: { kind: 'linear', months: 72 }, takeover: { value: 3_000_000 } } } })
  await w.call('assets.dispose', { clientId: c.id, id: old, date: '2026-01-15', kind: 'loss', proceeds: 5_000_000, contra: '1200' })
  const lost = { clientId: c.id, assetId: old, kind: 'replacement', sold: 'movable', name: 'Fräse', date: '2026-01-15', price: 5_000_000, bookValue: 3_000_000, amount: 2_000_000 }
  await expect(w.call('assets.saveReserve', lost)).rejects.toThrow('Grund')
  await expect(w.call('assets.saveReserve', { ...lost, kind: 'gain', sold: 'building', reason: 'Brand' })).rejects.toThrow('Veräußerung')
  const { id } = await w.call('assets.saveReserve', { ...lost, reason: 'Brand' })
  const next = purchase(c, { name: 'Fräse neu', account: '0210', type: 'movable', acquired: '2027-01-05', cost: 4_000_000, plans: { hgb: { method: { kind: 'linear', months: 72 } } } })
  const detail = await w.call('assets.reserve', { clientId: c.id, id })
  expect(detail.end).toBe('2027-12-31')
  expect(detail.targets).toMatchObject([{ assetId: next, most: 1_600_000 }])
  await expect(w.call('assets.transferReserve', { clientId: c.id, id, assetId: next, amount: 2_000_000 })).rejects.toThrow('16.000,00')
  await w.call('assets.transferReserve', { clientId: c.id, id, assetId: next, amount: 1_600_000 })
  const rest = await w.call('assets.releaseReserve', { clientId: c.id, id, amount: 400_000, fiscalYearId: yearOf(c, 2027) })
  expect(rest.surcharge).toBe(0)
  expect((await tax(c, next, 2027)).years[0]).toMatchObject({ additions: 2_400_000, plan: 400_000, closing: 2_000_000 })
  expect([ledger(c, '0932'), ledger(c, '2344'), ledger(c, '2729'), ledger(c, '4859')]).toEqual([0, 2_000_000, -400_000, 0])
})

test('§ 6b Abs. 10 EStG: shares only for persons; onto a building 60 %, the exempt part is corrected outside the books', async () => {
  const sale = { kind: 'shares', sold: 'shares', name: 'Anteile Holz GmbH', date: '2026-03-02', price: 12_000_000, bookValue: 2_000_000, amount: 10_000_000 }
  await expect(w.call('assets.saveReserve', { clientId: testClient(w.db).id, ...sale })).rejects.toThrow('§ 8b KStG')
  const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
  addFiscalYear(w.db, c.id, '2027-01-01')
  await expect(w.call('assets.saveReserve', { clientId: c.id, ...sale, price: 90_000_000, amount: 60_000_000 })).rejects.toThrow('500.000,00')
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, ...sale })
  const off = async (y: number) => (await w.call('assets.deductions', { clientId: c.id, fiscalYearId: yearOf(c, y) })).off.map((o: any) => o.amount)
  expect(await off(2026)).toEqual([4_000_000])
  const hall = purchase(c, { acquired: '2027-01-10', cost: 3_000_000 })
  await w.call('assets.transferReserve', { clientId: c.id, id, assetId: hall, amount: 5_000_000 })
  expect((await tax(c, hall, 2027)).value).toBe(0) // 60 % of 50,000 is the whole cost of 30,000
  await w.call('assets.releaseReserve', { clientId: c.id, id, amount: 5_000_000, fiscalYearId: yearOf(c, 2027) })
  expect(await off(2027)).toEqual([180_000, -4_000_000]) // 6 % of the taxable 30,000 for one year; 40 % of 100,000
  expect([ledger(c, '2343'), ledger(c, '2728'), ledger(c, '4859')]).toEqual([10_000_000, -10_000_000, 3_000_000])
})

test('§ 6c EStG: on a cash basis the reserve is an expense and later income, in the books that count', async () => {
  const { c, id: assetId } = await landSale({ profitMethod: 'euer', legalForm: 'einzelunternehmen' })
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve })
  expect(ledger(c, '2342', ['all'])).toBe(40_000_000)
  expect((await w.call('assets.reserves', { clientId: c.id, fiscalYearId: yearOf(c, 2026) })).list[0]).toMatchObject({ id, law: '§ 6c EStG', open: 40_000_000 })
})

test('§ 6b Abs. 4 Satz 1 Nr. 2 EStG: less than six years needs a reason', async () => {
  const { c, id: assetId } = await landSale({}, '2021-06-01')
  await expect(w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve })).rejects.toThrow('sechs Jahre')
  await w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve, reason: 'Vorbesitzzeit nach § 6 Abs. 3 EStG' })
})

test('a reserve from the opening balance is not booked again and may still move', async () => {
  const c = testClient(w.db)
  const { id, entries } = await w.call('assets.saveReserve', { clientId: c.id, kind: 'gain', sold: 'building', name: 'Altes Büro', date: '2023-08-01', amount: 20_000_000, carried: true })
  expect(entries).toEqual([])
  purchase(c, { name: 'Bauplatz', account: '0065', type: 'land', acquired: '2026-03-01', cost: 5_000_000, plans: { hgb: none } })
  const hall = purchase(c, { acquired: '2026-04-01', cost: 50_000_000 })
  const { targets, end } = await w.call('assets.reserve', { clientId: c.id, id })
  expect(end).toBe('2027-12-31')
  expect(targets.map((t: any) => t.assetId)).toEqual([hall]) // a building does not go onto land
  await w.call('assets.extendReserve', { clientId: c.id, id, building: true, extended: false, reason: 'Bauantrag vom 12.11.2026' })
  expect((await w.call('assets.reserve', { clientId: c.id, id })).end).toBe('2029-12-31')
})

test('preview keeps nothing, undo brings everything back, other clients are refused', async () => {
  const { c, id: assetId } = await landSale()
  const other = testClient(w.db)
  const count = () => w.db.value('SELECT COUNT(*) FROM entries')
  const before = count()
  expect((await w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve, preview: true })).entries.length).toBe(1)
  expect(count()).toBe(before)
  await expect(w.call('assets.saveReserve', { clientId: other.id, assetId, ...reserve })).rejects.toThrow('gibt es nicht')
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, assetId, ...reserve })
  const disposal = w.db.value<number>("SELECT id FROM assetEvents WHERE assetId = ? AND type = 'disposal'", [assetId])
  await expect(w.call('assets.undoEvent', { clientId: c.id, eventId: disposal })).rejects.toThrow('Rücklage')
  const hall = purchase(c, { acquired: '2026-04-01', cost: 50_000_000 })
  await w.call('assets.transferReserve', { clientId: c.id, id, assetId: hall, amount: 40_000_000 })
  await expect(w.call('assets.remove', { clientId: c.id, id: hall })).rejects.toThrow()
  await expect(w.call('assets.removeReserve', { clientId: c.id, id })).rejects.toThrow('verwendet')
  const { uses } = await w.call('assets.reserve', { clientId: c.id, id })
  await expect(w.call('assets.undoReserveUse', { clientId: other.id, id: uses[0].id })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.reserve', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  await w.call('assets.undoReserveUse', { clientId: c.id, id: uses[0].id })
  await w.call('assets.removeReserve', { clientId: c.id, id })
  expect(sum(['2342', '0931', '4859'].map((nr) => Math.abs(ledger(c, nr))))).toBe(0)
  expect((await tax(c, hall, 2026)).years[0].additions).toBe(50_000_000)
  await w.call('assets.undoEvent', { clientId: c.id, eventId: disposal })
})

test('R 6.6 Abs. 1 EStR: a stolen machine is offered for a reserve, one that was simply sold is not', async () => {
  const c = testClient(w.db)
  const [stolen, sold] = ['Bagger', 'Radlader'].map((name) => purchase(c, { name, account: '0210', type: 'movable', acquired: '2026-01-05', cost: 1_200_000, plans: { hgb: { method: { kind: 'linear', months: 120 } } } }))
  await w.call('assets.dispose', { clientId: c.id, id: stolen, date: '2026-06-10', kind: 'loss', proceeds: 1_500_000, contra: '1200' })
  await w.call('assets.dispose', { clientId: c.id, id: sold, date: '2026-06-10', kind: 'sale', vat: 'free', proceeds: 1_500_000, contra: '1200' })
  const { candidates } = await w.call('assets.reserves', { clientId: c.id, fiscalYearId: yearOf(c, 2026) })
  expect(candidates).toMatchObject([{ assetId: stolen, kinds: ['replacement'] }])
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, assetId: stolen, kind: 'replacement', sold: 'movable', name: 'Bagger', date: '2026-06-10', price: 1_500_000, bookValue: candidates[0].bookValue, amount: candidates[0].gain, reason: 'Diebstahl' })
  expect((await w.call('assets.reserve', { clientId: c.id, id })).mayExtend).toEqual({ building: false, delay: true })
  await expect(w.call('assets.extendReserve', { clientId: c.id, id, building: true, extended: false, reason: 'Neubau' })).rejects.toThrow('neue Gebäude')
})
