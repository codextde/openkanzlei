import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { bailiffBill, bailiffCases, expectedItems } from '../../src/core/legal/bailiffCosts.ts'
import { allRefused, type LegalWorld, legalWorld } from './setup.ts'

const bill = (items: [number, number?][], more: Partial<Parameters<typeof bailiffBill>[0]> = {}) => bailiffBill({ items: items.map(([no, count = 1]) => ({ no, count })), hours: 0, distance: 1, double: false, other: 0, ...more })
const amounts = (b: ReturnType<typeof bill>) => b.lines.map((l) => [l.no, l.amount])

// Kostenverzeichnis zum GvKostG, as of 1 June 2025.
test('seizure failed, amicable settlement tried, disclosure of assets on the spot', () => {
  const b = bill([[208], [604], [260]])
  // 9.60 + 18.00 + 39.50; 20 % would be 13.42, Nr. 716 stops at 10.00; up to 10 km 3.25.
  expect(amounts(b)).toEqual([[208, 960], [604, 1_800], [260, 3_950], [716, 1_000], [711, 325]])
  expect([b.fees, b.total]).toEqual([6_710, 8_035])
})
test('lump sum: 20 % of the fees, at least 3.00 and at most 10.00', () => {
  expect(amounts(bill([[205]]))).toEqual([[205, 3_120], [716, 624], [711, 325]])
  // An electronic service costs no travel.
  expect(amounts(bill([[101]]))).toEqual([[101, 800], [716, 300]])
  expect(amounts(bill([[102, 2]]))).toEqual([[102, 720], [716, 300]])
})
test('eviction: every hour begun after the third, money paid to others in full', () => {
  const b = bill([[240]], { hours: 5.5, distance: 3, other: 180_000 })
  // 163.50 + 3 x 24.00 + 10.00 + 9.75 + 1,800.00
  expect(amounts(b)).toEqual([[240, 16_350], [500, 7_200], [716, 1_000], [711, 975], [null, 180_000]])
  expect(b.total).toBe(205_525)
  expect(bill([[241]], { hours: 3 }).total).toBe(10_900 + 1_000 + 325)
  // Nr. 260 knows no surcharge for time.
  expect(bill([[260]], { hours: 5 }).lines.some((l) => l.no === 500)).toBe(false)
})
test('at night or on Saturday, Sunday and holidays the fees are double, the expenses not (§ 11 GvKostG)', () => {
  // 62.40, lump sum 12.48 stops at 10.00, 3.25.
  expect(bill([[205]], { double: true }).total).toBe(7_565)
})
test('nothing done costs nothing', () => {
  expect(bill([])).toMatchObject({ lines: [], total: 0 })
})
test('what an order brings, by what happens on the spot', () => {
  const order = { serve: false, settlement: 'none', seizure: true, disclosure: 'after', notice: false, findAddress: false, askEmployer: false, askBanks: false, askVehicles: false } as const
  const nos = (change: object, failed: boolean) => expectedItems({ ...order, ...change }, failed).map((i) => (i.count > 1 ? [i.no, i.count] : i.no))
  expect(nos({}, false)).toEqual([205])
  expect(nos({}, true)).toEqual([604, 260])
  expect(nos({ settlement: 'rates', serve: true }, true)).toEqual([100, 208, 604, 260])
  // Direct disclosure: the summons is served (Vorbemerkung 1 Abs. 2).
  expect(nos({ seizure: false, disclosure: 'direct', askEmployer: true, askBanks: true }, false)).toEqual([100, 260, [440, 2]])
  expect(nos({ settlement: 'only', seizure: true }, false)).toEqual([207])
  expect(nos({ notice: true, findAddress: true }, false)).toEqual([100, 200, 205, 441])
  expect(Object.keys(bailiffCases)).toEqual(['serve', 'settlement', 'seizure', 'disclosure', 'eviction', 'emptyRooms'])
})

let l: LegalWorld
let claimId: number
let order: number
const day = (n: number) => addDays(today(), n)
const office = { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht Hamburg', street: 'Sievekingplatz 1', city: '20355 Hamburg' }
const costs = async () => (await l.clerk.call('legal.claim', { id: claimId })).entries.filter((e: { costKind: string }) => e.costKind === 'enforcement').map((e: { date: string; amount: number }) => [e.date, e.amount])
const orderRow = async () => (await l.clerk.call('legal.enforcements', { matterId: l.id })).find((e: { id: number }) => e.id === order)
beforeAll(async () => {
  l = await legalWorld()
  const { clerk, id } = l
  await clerk.call('legal.saveMatter', { id, inputTax: 0 })
  const { parties } = await clerk.call('legal.matter', { id })
  claimId = (await clerk.call('legal.addClaim', { matterId: id, title: 'Kaufpreis', debtorId: parties[0].id, limitationFrom: day(-200), entries: [{ kind: 'principal', date: day(-200), text: 'Rechnung 7', amount: 365_000, interest: 'none' }] })).id
  await clerk.call('legal.saveClaim', { id: claimId, titleKind: 'judgment', titleDate: day(-90), titleRef: '3 O 1/26', titleCourt: 'Landgericht Hamburg' })
  const d = await clerk.call('legal.enforcementDraft', { matterId: id, claimIds: [claimId], kind: 'bailiff' })
  order = (await clerk.call('legal.saveEnforcement', { matterId: id, input: { ...d, office, askBanks: true } })).id
})

test('the fee for the disclosure after a failed seizure is booked once, when it arises', async () => {
  const { clerk } = l
  const arise = (more: object = {}) => clerk.call('legal.bookLaterFee', { id: order, step: 'disclosure', date: day(-3), ...more })
  await expect(arise()).rejects.toThrow('noch nicht verschickt')
  await clerk.call('legal.fileEnforcement', { id: order, filedOn: day(-10), bookCosts: false })
  expect((await orderRow()).later).toEqual([{ step: 'disclosure', fee: 7_540 }, { step: 'inquiry', fee: 7_540 }])
  await expect(arise({ date: day(1) })).rejects.toThrow('Zukunft')
  await expect(arise({ date: day(-11) })).rejects.toThrow('vor dem Auftrag')
  // § 25 Abs. 1 Nr. 4 RVG: 2,000 euro at most. 52.80 + 10.56 + 19 %.
  expect(await arise()).toMatchObject({ amount: 7_540 })
  expect(await costs()).toEqual([[day(-3), 7_540]])
  await expect(arise()).rejects.toThrow('schon gebucht')
  const row = await orderRow()
  expect([row.booked.map((b: { step: string; date: string; amount: number }) => [b.step, b.date, b.amount]), row.later.map((x: { step: string }) => x.step)]).toEqual([[['disclosure', day(-3), 7_540]], ['inquiry']])
  // Information from others is a step of its own.
  await clerk.call('legal.bookLaterFee', { id: order, step: 'inquiry', date: day(-2) })
  expect(await costs()).toEqual([[day(-3), 7_540], [day(-2), 7_540]])
  // Deleted by hand: it can be booked again.
  const { entries } = await clerk.call('legal.claim', { id: claimId })
  await clerk.call('legal.removeClaimEntry', { id: entries.find((e: { date: string }) => e.date === day(-2)).id })
  expect((await orderRow()).later.map((x: { step: string }) => x.step)).toEqual(['inquiry'])
})
test('the bill of the bailiff goes onto the claim, and onto the account of the matter when the firm paid it', async () => {
  const { clerk, id } = l
  const bookBill = (more: object = {}) => clerk.call('legal.bookBailiffBill', { claimId, enforcementId: order, date: day(-1), number: 'DR II 123/26', amount: 8_035, paid: false, party: 'Obergerichtsvollzieherin Test', ...more })
  await bookBill()
  expect(await costs()).toEqual([[day(-3), 7_540], [day(-1), 8_035]])
  expect((await orderRow()).booked.at(-1)).toMatchObject({ step: 'bailiff', amount: 8_035, text: 'Gerichtsvollzieher, DR II 123/26' })
  await expect(bookBill()).rejects.toThrow('schon eingetragen')
  await expect(bookBill({ number: 'DR II 124/26', date: day(1) })).rejects.toThrow('Zukunft')
  expect((await clerk.call('legal.account', { matterId: id })).outlayRows).toEqual([])
  // The arrest is an order of its own (§ 3 Abs. 1 GvKostG), paid by the firm.
  await bookBill({ number: 'DR II 130/26', amount: 6_005, paid: true })
  expect((await clerk.call('legal.account', { matterId: id })).outlayRows).toMatchObject([{ direction: 'out', amount: 6_005, party: 'Obergerichtsvollzieherin Test', text: 'Gerichtsvollzieher, DR II 130/26' }])
  // Without an order from this program.
  await bookBill({ enforcementId: null, number: '', amount: 1_500 })
  expect((await costs()).length).toBe(4)
})
test('bills and fees of other clients are closed', async () => {
  const { w, clerk, id, foreign } = l
  const { parties } = await w.call('legal.matter', { id: foreign })
  const c = await w.call('legal.addClaim', { matterId: foreign, title: 'Geheim', debtorId: parties[0].id, limitationFrom: day(-10), entries: [{ kind: 'principal', date: day(-10), text: 'Geheim', amount: 100_000 }] })
  await w.call('legal.saveClaim', { id: c.id, titleKind: 'judgment', titleDate: day(-5), titleRef: 'x', titleCourt: 'Amtsgericht' })
  const d = await w.call('legal.enforcementDraft', { matterId: foreign, claimIds: [c.id], kind: 'bailiff' })
  const e = await w.call('legal.saveEnforcement', { matterId: foreign, input: { ...d, debtor: { ...d.debtor, kind: 'mr' }, office } })
  const billOf = { date: today(), number: 'x', amount: 100, paid: true, party: 'Test' }
  expect(await allRefused(clerk, [
    ['legal.bookLaterFee', { id: e.id, step: 'disclosure', date: today() }], ['legal.bookBailiffBill', { ...billOf, claimId: c.id, enforcementId: null }], ['legal.bookBailiffBill', { ...billOf, claimId, enforcementId: e.id }],
  ])).toEqual([])
  expect((await clerk.call('legal.account', { matterId: id })).outlayRows).toHaveLength(1)
})
