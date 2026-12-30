import { describe, expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { order, productIn, town, type Town } from './town.ts'

const w = await world()
const start = { opening: { '1891': 100_000_00, '2011': -100_000_00 } }
const court = { name: 'Amtsgericht Musterau, Grundbuchamt', street: 'Gerichtsweg 1', zip: '59999', city: 'Musterau' }
/** Claim that was not paid, reminded and handed over on 10 April. */
async function handed(t: Town, amount: number, account = '4311', state = 'NW', partnerId?: number) {
  const { clientId, cashA } = t
  const id = await order(t, { direction: 'in', date: '2026-02-01', amount, product: productIn(state, '111'), account, text: 'Baugenehmigung', partnerId })
  const { reference } = (await cashA.call('public.items', { clientId, direction: 'in', scope: 'all' })).find((i: { orderId: number }) => i.orderId === id)
  await cashA.call('public.remind', { clientId, references: [reference], date: '2026-03-02' })
  await cashA.call('public.enforce', { clientId, references: [reference], date: '2026-04-10' })
  return reference as string
}
const files = async (t: Town, ...ids: number[]) => Promise.all(ids.map(async (id) => (await w.fetch(`files/${t.clientId}/${id}`)).status))
const open = async (t: Town, reference: string) => (await t.cashA.call('public.enforcementCases', { clientId: t.clientId, date: '2026-12-01' })).find((c: { reference: string }) => c.reference === reference)?.sums.total ?? 0
const gap = async (t: Town) => (await t.cashA.call('public.balanceSheet', { clientId: t.clientId, year: 2026 })).gap
const settings = { fundsCheck: 'warn', remedy: '', office: '', enforcement: '', mayor: '', treasurer: '' }

describe('Vermögensauskunft', () => {
  test('NRW: Ladung, Termin nach einem Monat, Auskunft, Hinterlegung, Eintragung nach Zustellung (§ 5a VwVG NRW, § 284 AO)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 2_000_00)
    const ask = { clientId, reference, date: '2026-04-14', checkedOn: '2026-04-14', day: '2026-05-20', time: '10:00', place: 'Rathaus, Zimmer 12', fee: 36_30 }
    expect(await cashA.call('public.disclosureTerms', { clientId, reference, date: '2026-04-14' })).toMatchObject({ fee: 36_30, first: '2026-05-19', given: null, feeLaw: '§ 16 VO VwVG NRW' })
    await expect(t.chief.call('public.summon', ask)).rejects.toThrow('Gemeindekasse')
    await expect(cashA.call('public.summon', { ...ask, checkedOn: null })).rejects.toThrow('zentralen Vollstreckungsgericht')
    await expect(cashA.call('public.summon', { ...ask, day: '2026-05-10' })).rejects.toThrow('frühestens am 15.05.2026')
    const { id } = await cashA.call('public.summon', ask)
    await expect(cashA.call('public.summon', ask)).rejects.toThrow('läuft schon')
    const before = await open(t, reference)
    const given = { clientId, id, result: 'given', date: '2026-05-20', assets: 'Girokonto bei der Sparkasse Musterau mit 120 €, Lohn der Muster Bau GmbH 1.900 € netto', fee: 36_30 }
    await expect(cashA.call('public.finishDisclosure', given)).rejects.toThrow('zugestellt')
    expect(await cashA.call('public.serveSummons', { clientId, id, servedOn: '2026-04-17' })).toEqual({ payBy: '2026-05-01', first: '2026-05-18' })
    expect(await open(t, reference)).toBe(before + 36_30)
    await expect(cashA.call('public.finishDisclosure', { ...given, assets: '' })).rejects.toThrow('angegeben')
    await cashA.call('public.finishDisclosure', given)
    await cashA.call('public.depositDisclosure', { clientId, id, date: '2026-05-21' })
    const at = async (day: string) => (await cashA.call('public.disclosures', { clientId, reference, day }))[0]
    expect((await at('2026-05-21')).reasons).toEqual(['hopeless'])
    expect(await at('2026-06-21')).toMatchObject({ reasons: ['hopeless', 'unpaid'], payBy: '2026-06-20', depositedOn: '2026-05-21' })
    const enter = { clientId, id, reason: 'unpaid', date: '2026-06-22' }
    await expect(cashA.call('public.orderEntry', { ...enter, date: '2026-06-10' })).rejects.toThrow('Bis zum 20.06.2026')
    await expect(cashA.call('public.orderEntry', { ...enter, reason: 'absent' })).rejects.toThrow('passt nicht')
    await cashA.call('public.orderEntry', enter)
    const step = (name: string, date: string) => cashA.call('public.followEntry', { clientId, id, step: name, date })
    await expect(step('sent', '2026-07-20')).rejects.toThrow('zugestellt')
    await step('served', '2026-06-24')
    await expect(step('sent', '2026-07-24')).rejects.toThrow('ab dem 25.07.2026 (§ 5a Abs. 6 VwVG NRW')
    await step('sent', '2026-07-25')
    const d = await at('2026-07-26')
    expect(await files(t, d.documentId, d.recordId, d.entryId)).toEqual([200, 200, 200])
    // Two years of rest, for other claims against the same person as well.
    const second = await handed(t, 300_00, '4311', 'NW', d.partnerId)
    const again = { ...ask, reference: second, date: '2026-08-03', checkedOn: '2026-08-03', day: '2026-09-10' }
    await expect(cashA.call('public.summon', again)).rejects.toThrow('Vor dem 21.05.2028')
    expect((await cashA.call('public.summon', { ...again, again: 'Hat geerbt, laut Nachlassgericht vom Juli 2026' })).nr).toBe(2)
    expect(await gap(t)).toBe(0)
  })
  test('vorher gezahlt: die Gebühr lässt sich senken, eine Eintragung gibt es nicht', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 500_00)
    const { id } = await cashA.call('public.summon', { clientId, reference, date: '2026-04-14', checkedOn: '2026-04-13', day: '2026-05-20', time: '10:00', place: 'Rathaus', fee: 36_30 })
    await cashA.call('public.serveSummons', { clientId, id, servedOn: '2026-04-16' })
    await cashA.call('public.finishDisclosure', { clientId, id, result: 'paid', date: '2026-04-28', fee: 0 })
    await cashA.call('public.receive', { clientId, date: '2026-04-28', account: '1891', amount: 525_00, reference })
    expect(await open(t, reference)).toBe(0)
    await expect(cashA.call('public.orderEntry', { clientId, id, reason: 'absent', date: '2026-05-02' })).rejects.toThrow('gezahlt')
    expect(await gap(t)).toBe(0)
  })
  test('Bayern: kleine Gemeinden beauftragen den Gerichtsvollzieher (Art. 26 Abs. 2 VwZVG)', async () => {
    const t = await town(w, { state: 'BY' })
    const { clientId, cashA } = t
    const reference = await handed(t, 400_00, '4311', 'BY')
    expect(await cashA.call('public.disclosureTerms', { clientId, reference, date: '2026-04-14' })).toMatchObject({ officer: true, limited: expect.stringContaining('Große Kreisstädte') })
    const { id } = await cashA.call('public.summon', { clientId, reference, date: '2026-04-14', checkedOn: '2026-04-14', office: { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht', city: 'Musterau' } })
    await expect(cashA.call('public.serveSummons', { clientId, id, servedOn: '2026-04-16' })).rejects.toThrow('Gerichtsvollzieher')
    const before = await open(t, reference)
    await cashA.call('public.finishDisclosure', { clientId, id, result: 'absent', date: '2026-06-01', fee: 41_50 })
    expect(await open(t, reference)).toBe(before + 41_50)
    const [d] = await cashA.call('public.disclosures', { clientId, day: '2026-06-02' })
    expect([d.reasons, await files(t, d.documentId)]).toEqual([[], [200]])
  })
})

describe('Gepfändete Sachen', () => {
  const things = [{ name: 'Rasentraktor', value: 1_200_00, taken: false }, { name: 'Goldkette', value: 300_00, metal: 250_00, taken: true }]
  async function seized(t: Town, amount: number, state = 'NW', account = '4311') {
    const { clientId, cashA } = t
    const reference = await handed(t, amount, account, state)
    const { ids: [errand] } = await cashA.call('public.sendErrands', { clientId, references: [reference], officer: 'Olaf Beispiel', date: '2026-04-15' })
    await cashA.call('public.finishErrand', { clientId, id: errand, result: 'seized', date: '2026-05-04', time: '10:30', present: 'Anna Beispiel', things, fee: 30_00 })
    return { reference, goods: (await cashA.call('public.goods', { clientId, reference })).sort((a: { id: number }, b: { id: number }) => a.id - b.id) as { id: number; from: string; least: number; status: string; endReason: string | null; price: number | null }[] }
  }
  test('NRW: Versteigerung nach einer Woche, Gebühr, Überschuss an den Schuldner, Rest frei (§§ 30 bis 33 VwVG NRW, § 12 VO VwVG NRW)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const { reference, goods } = await seized(t, 500_00)
    expect(goods.map((g) => [g.from, g.least])).toEqual([['2026-05-12', 0], ['2026-05-12', 250_00]])
    const plan = { clientId, ids: goods.map((g) => g.id), kind: 'onSite', date: '2026-05-05', day: '2026-05-08', time: '14:00', place: 'Bauhof, Feldweg 2', officer: 'Olaf Beispiel' }
    await expect(cashA.call('public.planSale', plan)).rejects.toThrow('ab dem 12.05.2026')
    await expect(cashA.call('public.planSale', { ...plan, day: '2026-05-12', time: null })).rejects.toThrow('Uhrzeit')
    const { id } = await cashA.call('public.planSale', { ...plan, day: '2026-05-12' })
    await expect(cashA.call('public.releaseGoods', { clientId, ids: [goods[0]!.id], date: '2026-05-06', reason: 'Versehen' })).rejects.toThrow('schon zur Verwertung')
    const [tractor, chain] = goods.map((g) => g.id)
    const numbers = await cashA.call('public.saleNumbers', { clientId, id, date: '2026-05-12', prices: [900_00, 0] })
    const owed = await open(t, reference)
    expect(numbers).toMatchObject({ owed, hours: true })
    // 25 € and 2 % of what is owed, both cut to full euros.
    expect(numbers.fee).toBe(Math.floor(25 + (Math.floor(owed / 100) * 2) / 100) * 100)
    const finish = { clientId, id, date: '2026-05-12', account: '1899', fee: numbers.fee, expense: 12_00, prices: [{ id: tractor, price: 900_00, buyer: 'Carl Käufer' }, { id: chain, price: 240_00, buyer: 'Carl Käufer' }] }
    await expect(cashA.call('public.finishSale', finish)).rejects.toThrow('nicht unter 250,00')
    const left = 900_00 - owed - numbers.fee - 12_00
    expect(await cashA.call('public.finishSale', { ...finish, prices: [finish.prices[0], { id: chain, price: null }] })).toEqual({ proceeds: 900_00, surplus: left })
    expect(await open(t, reference)).toBe(0)
    const [a, b] = (await cashA.call('public.goods', { clientId, reference })).sort((x: { id: number }, y: { id: number }) => x.id - y.id)
    expect([a.status, a.price, b.status, b.endReason]).toEqual(['sold', 900_00, 'released', 'Forderung gedeckt'])
    const debts = await cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-05-31' })
    expect(debts.map((i: { name: string; open: number }) => [i.name, i.open])).toEqual([['Anna Beispiel', left]])
    const [s] = await cashA.call('public.sales', { clientId })
    expect(await files(t, s.documentId, s.noticeId, s.statementId)).toEqual([200, 200, 200])
    expect(await gap(t)).toBe(0)
  })
  test('vor der Versteigerung gezahlt: halbe Gebühr, die Sachen werden freigegeben (§ 12 Abs. 3 VO VwVG NRW)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const { reference, goods } = await seized(t, 500_00)
    const ids = goods.map((g) => g.id)
    const { id } = await cashA.call('public.planSale', { clientId, ids, kind: 'online', date: '2026-05-05', day: '2026-05-12', place: 'www.zoll-auktion.de', officer: 'Olaf Beispiel' })
    const { averted } = await cashA.call('public.saleNumbers', { clientId, id, date: '2026-05-10', prices: [] })
    expect(averted).toBeGreaterThan(20_00)
    await cashA.call('public.cancelSale', { clientId, id, date: '2026-05-10', reason: 'Vorher gezahlt', fee: averted })
    await cashA.call('public.receive', { clientId, date: '2026-05-10', account: '1891', amount: await open(t, reference), reference })
    const { documentId } = await cashA.call('public.releaseGoods', { clientId, ids, date: '2026-05-10', reason: 'Forderung gezahlt' })
    expect(await files(t, documentId)).toEqual([200])
    expect((await cashA.call('public.goods', { clientId })).map((g: { status: string }) => g.status)).toEqual(['released', 'released'])
  })
  test('Brandenburg: kein Zuschlag unter der Hälfte des gewöhnlichen Werts (§ 300 AO), danach freihändig', async () => {
    const t = await town(w, { state: 'BB' })
    const { clientId, cashA } = t
    const { reference, goods } = await seized(t, 2_000_00, 'BB')
    const [tractor] = goods.map((g) => g.id)
    const plan = { clientId, ids: [tractor], kind: 'onSite', date: '2026-05-05', day: '2026-05-12', time: '14:00', place: 'Bauhof', officer: 'Olaf Beispiel' }
    const { id } = await cashA.call('public.planSale', plan)
    const finish = { clientId, id, date: '2026-05-12', account: '1899', fee: 40_00, prices: [{ id: tractor, price: 500_00, buyer: 'Carl Käufer' }] }
    await expect(cashA.call('public.finishSale', { ...finish, account: '1891' })).rejects.toThrow('nicht unter 600,00')
    const accounts = await cashA.call('public.info', { clientId })
    await cashA.call('public.finishSale', { ...finish, account: accounts.cash, prices: [{ id: tractor, price: null }] })
    const free = { ...plan, kind: 'free', date: '2026-05-13', day: '2026-05-15', time: null }
    await expect(cashA.call('public.planSale', free)).rejects.toThrow('aus freier Hand')
    const next = await cashA.call('public.planSale', { ...free, reason: 'In der Versteigerung kam kein Gebot.' })
    const before = await open(t, reference)
    await cashA.call('public.finishSale', { ...finish, id: next.id, date: '2026-05-15', account: accounts.cash, fee: 0 })
    expect(await open(t, reference)).toBe(before - 500_00)
  })
})

describe('Sicherungshypothek', () => {
  const plot = { register: 'Musterau', sheet: '1234', number: '1', parcel: 'Flur 3, Flurstück 17/2' }
  test('NRW: Ersuchen, Gebühr, Eintragung, Löschung erst nach Zahlung (§ 51 VwVG NRW, §§ 866 und 867 ZPO)', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const reference = await handed(t, 2_000_00)
    const { open: total, fee } = await cashA.call('public.mortgageTerms', { clientId, reference, date: '2026-04-14' })
    // Three months of penalties and the reminder fee; the fee is 30 € and 2 % of the main claim (§§ 12 and 17 VO VwVG NRW).
    expect([total, fee]).toEqual([2_085_00, 70_00])
    const ask = { clientId, reference, date: '2026-04-14', office: court, plots: [{ ...plot, amount: total }], burden: true, confirmed: true, fee }
    await expect(cashA.call('public.requestMortgage', { ...ask, confirmed: false })).rejects.toThrow('vollstreckbar')
    await expect(cashA.call('public.requestMortgage', { ...ask, plots: [{ ...plot, amount: 1_000_00 }] })).rejects.toThrow('zusammen')
    await expect(cashA.call('public.requestMortgage', { ...ask, plots: [{ ...plot, amount: 1_335_00 }, { ...plot, number: '2', amount: 750_00 }] })).rejects.toThrow('über 750 €')
    const { id } = await cashA.call('public.requestMortgage', ask)
    await expect(cashA.call('public.requestMortgage', ask)).rejects.toThrow('schon')
    expect(await open(t, reference)).toBe(total + fee)
    await expect(cashA.call('public.clearMortgage', { clientId, id, date: '2026-05-01' })).rejects.toThrow('eingetragenen')
    await cashA.call('public.answerMortgage', { clientId, id, date: '2026-05-01', entered: true, entry: 'Nr. 3' })
    await expect(cashA.call('public.clearMortgage', { clientId, id, date: '2026-05-04' })).rejects.toThrow('noch 2.155,00')
    await cashA.call('public.receive', { clientId, date: '2026-06-01', account: '1891', amount: total + fee, reference })
    await cashA.call('public.clearMortgage', { clientId, id, date: '2026-06-02' })
    const [m] = await cashA.call('public.mortgages', { clientId, reference })
    expect(m).toMatchObject({ entry: 'Nr. 3', clearedOn: '2026-06-02', open: 0 })
    expect(await files(t, m.documentId, m.copyId, m.clearedId)).toEqual([200, 200, 200])
  })
  test('750 € reichen nicht; nach einer Ablehnung geht ein neues Ersuchen', async () => {
    const t = await town(w, start)
    const { clientId, cashA } = t
    const small = await handed(t, 700_00)
    const sum = async (reference: string) => (await cashA.call('public.mortgageTerms', { clientId, reference, date: '2026-04-14' })).open
    const ask = async (reference: string) => ({ clientId, reference, date: '2026-04-14', office: court, plots: [{ ...plot, amount: await sum(reference) }], confirmed: true })
    await expect(cashA.call('public.requestMortgage', await ask(small))).rejects.toThrow('mehr als 750 €')
    const reference = await handed(t, 1_000_00)
    const { id } = await cashA.call('public.requestMortgage', await ask(reference))
    await cashA.call('public.answerMortgage', { clientId, id, date: '2026-04-28', entered: false, entry: 'Grundstück gehört einer anderen Person' })
    expect((await cashA.call('public.requestMortgage', await ask(reference))).nr).toBe(2)
  })
})

test('Hessen: ohne hinterlegtes Recht nennt die Gemeinde jede Rechtsgrundlage selbst', async () => {
  const t = await town(w, { state: 'HE' })
  const { clientId, cashA } = t
  const reference = await handed(t, 1_000_00, '5100', 'HE')
  const summons = { clientId, reference, date: '2026-04-14', checkedOn: '2026-04-14', day: '2026-05-20', time: '10:00', place: 'Rathaus', fee: 25_00 }
  await w.call('public.saveSettings', { clientId, ...settings, enforcementLaw: 'HessVwVG' })
  await expect(cashA.call('public.summon', summons)).rejects.toThrow('nicht im Programm')
  await w.call('public.saveSettings', { clientId, ...settings, enforcementLaw: 'HessVwVG', disclosureLaw: '§ 27 HessVwVG', saleLaw: '§§ 38 ff. HessVwVG', landLaw: '§ 58 HessVwVG', disclosureFee: 25_00 })
  expect(await cashA.call('public.disclosureTerms', { clientId, reference, date: '2026-04-14' })).toMatchObject({ fee: 25_00, feeLaw: '' })
  expect((await cashA.call('public.summon', summons)).nr).toBe(1)
  const { open: amount, fee } = await cashA.call('public.mortgageTerms', { clientId, reference, date: '2026-04-14' })
  expect(fee).toBeNull()
  expect((await cashA.call('public.requestMortgage', { clientId, reference, date: '2026-04-14', office: court, plots: [{ register: 'Musterau', sheet: '7', amount }], confirmed: true })).nr).toBe(1)
})
