import { describe, expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { anna, order, town } from './town.ts'

const w = await world()

describe('Anlagen und Sonderposten', () => {
  test('Abschreibung und Auflösung der Zuwendung laufen gleich; der Anlagenspiegel folgt der amtlichen Form', async () => {
    // Building of 960,000 euros over 80 years from 2020, 60 % paid by a grant: at the start of 2026 six years are gone.
    const t = await town(w, { opening: { '0392': 888_000_00, '1891': 100_000_00, '2311': -532_800_00, '2011': -455_200_00 } })
    const { clientId } = t
    const { id } = await t.clerk.call('public.saveAsset', { clientId, name: 'Rathaus', account: '0392', product: '111', lifeKey: null, acquired: '2020-01-01', start: '2020-01-01', cost: 960_000_00, months: 960 })
    await t.clerk.call('public.saveGrant', { clientId, assetId: id, name: 'Städtebauförderung', account: '2311', amount: 576_000_00, start: '2020-01-01' })
    expect((await t.clerk.call('public.assets', { clientId, date: '2026-01-31' })).check).toEqual([])
    expect(await t.clerk.call('public.depreciate', { clientId, month: '2026-06' })).toEqual({ count: 2, wear: 6_000_00, released: 3_600_00 })
    expect((await t.clerk.call('public.depreciate', { clientId, month: '2026-06' })).count).toBe(0)
    await t.clerk.call('public.depreciate', { clientId, month: '2026-12' })

    // A road under construction: 50,000 ordered, finished on 1 October, 50 years.
    const order1 = await order(t, { direction: 'out', date: '2026-04-01', amount: 50_000_00, product: '541', account: '0912', text: 'Ausbau Bachstraße' })
    const { missing } = await t.clerk.call('public.assets', { clientId, date: '2026-12-31' })
    expect(missing.map((m: { id: number }) => m.id)).toEqual([order1])
    const road = await t.clerk.call('public.saveAsset', { clientId, name: 'Bachstraße', account: '0912', product: '541', acquired: '2026-04-01', start: '2026-04-01', cost: 50_000_00, months: null, orderId: order1 })
    // A second bill of 10,000 euros belongs to the same road, but not to the town hall.
    const order2 = await order(t, { direction: 'out', date: '2026-08-20', amount: 10_000_00, product: '541', account: '0912', text: 'Schlussrechnung' })
    await expect(t.clerk.call('public.extend', { clientId, id, date: '2026-08-20', amount: 10_000_00, orderId: order2 })).rejects.toThrow('im Bau')
    await t.clerk.call('public.extend', { clientId, id: road.id, date: '2026-08-20', amount: 10_000_00, orderId: order2 })
    expect((await t.clerk.call('public.assets', { clientId, date: '2026-08-31' })).missing).toEqual([])
    await t.clerk.call('public.finish', { clientId, id: road.id, date: '2026-10-01', account: '0451', lifeKey: null, months: 600 })
    await t.clerk.call('public.depreciate', { clientId, month: '2026-12' })
    const { assets, equity, grants } = await t.clerk.call('public.annexes', { clientId, year: 2026 })
    const row = (rowId: string) => assets.find((r: { id: string }) => r.id === rowId).values
    expect(row('1.2.2.4')).toEqual([960_000_00, 0, 0, 0, 960_000_00, 72_000_00, 12_000_00, 0, 84_000_00, 876_000_00, 888_000_00])
    expect(row('1.2.8')).toEqual([0, 60_000_00, 0, -60_000_00, 0, 0, 0, 0, 0, 0, 0])
    expect(row('1.2.3.5')).toEqual([0, 0, 0, 60_000_00, 60_000_00, 0, 300_00, 0, 300_00, 59_700_00, 0])
    expect(row('1')).toEqual([960_000_00, 60_000_00, 0, 0, 1_020_000_00, 72_000_00, 12_300_00, 0, 84_300_00, 935_700_00, 888_000_00])
    expect(grants).toEqual([{ account: '2311', name: 'Sonderposten aus Zuwendungen', amount: 576_000_00, released: 50_400_00, value: 525_600_00 }])
    expect(equity.at(-1).values[4]).toBe(455_200_00 - 12_300_00 + 7_200_00)
    const { checks } = await t.clerk.call('public.closing', { clientId, year: 2026 })
    expect(checks.filter((c: { state: string }) => c.state === 'error')).toEqual([])
    expect((await t.clerk.fetch(`public/${clientId}/annual/2026`)).headers.get('content-type')).toBe('application/pdf')
  })

  test('eine Dauer außerhalb der Tabelle braucht eine Begründung; andere Tabellen lassen sich einlesen', async () => {
    const t = await town(w)
    const { clientId } = t
    const { lives } = await t.clerk.call('public.lives', { clientId })
    const life = lives.find((l: { name: string }) => /Rathäuser|Verwaltungsgebäude/.test(l.name)) ?? lives[0]
    const asset = { clientId, name: 'Rathaus', account: '0392', product: '111', lifeKey: life.key, acquired: '2026-01-01', start: '2026-01-01', cost: 100_00 }
    await expect(t.clerk.call('public.saveAsset', { ...asset, months: (life.to + 1) * 12 })).rejects.toThrow('Begründung')
    await t.clerk.call('public.saveAsset', { ...asset, months: (life.to + 1) * 12, lifeReason: 'Massivbau nach Gutachten' })
    expect((await t.clerk.call('public.closing', { clientId, year: 2026 })).lives).toEqual([{ name: 'Rathaus', months: (life.to + 1) * 12, reason: 'Massivbau nach Gutachten' }])
    expect(await t.clerk.call('public.importLives', { clientId, source: 'Tabelle eines anderen Landes', text: 'Nummer;Bereich;Bezeichnung;von;bis\n1.1;Gebäude;Schulen;50;80\n' })).toEqual({ count: 1 })
    expect((await t.clerk.call('public.lives', { clientId })).lives[0]).toMatchObject({ key: '1.1', from: 50, to: 80, own: true })
  })
})

describe('Gebührenkalkulation', () => {
  test('Kosten aus den Büchern, Satz in die Gebührentabelle, Überdeckung in den Sonderposten', async () => {
    const t = await town(w, { opening: { '0441': 480_000_00, '1891': 100_000_00, '2321': -240_000_00, '2011': -340_000_00 } })
    const { clientId } = t
    const { id } = await t.clerk.call('public.saveAsset', { clientId, name: 'Kanalnetz', account: '0441', product: '538', acquired: '2026-01-01', start: '2026-01-01', cost: 480_000_00, months: 480 })
    await t.clerk.call('public.saveGrant', { clientId, assetId: id, name: 'Kanalanschlussbeiträge', account: '2321', amount: 240_000_00, start: '2026-01-01' })
    await t.clerk.call('public.depreciate', { clientId, month: '2026-12' })
    await order(t, { direction: 'out', date: '2026-05-01', amount: 20_000_00, product: '538', account: '5242' })
    await t.clerk.call('public.saveTariff', { clientId, key: 'schmutz', name: 'Schmutzwasser', levy: 'abwasser', unit: 'm³', mode: 'use', product: '538' })
    await t.clerk.call('public.saveRate', { clientId, key: 'tarif:schmutz', validFrom: '2026-01-01', value: 400 })
    const object = await t.clerk.call('public.saveObject', { clientId, kind: 'fee', name: 'Am Bach 3', person: anna, start: '2020-01-01', data: { items: [{ tariff: 'schmutz', quantity: 0 }] } })
    await t.clerk.call('public.saveBasis', { clientId, objectId: object.id, kind: 'use', year: 2025, amount: 10_000 })
    const run = await t.clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-10' })
    await t.chief.call('public.releaseLevies', { clientId, id: run.id })

    const base = await t.clerk.call('public.feeBase', { clientId, product: '538', year: 2026 })
    // Wear 12,000. The network was new this year, so half of its value counts: 234,000 capital, 117,000 of it paid by others.
    expect(base).toMatchObject({ depreciation: 12_000_00, capital: 234_000_00, foreignCapital: 117_000_00, income: [], tariffs: [{ key: 'schmutz', quantity: 10_000 }] })
    expect(base.costs.map((x: { amount: number }) => x.amount)).toEqual([20_000_00])
    const data = { ...base, interestRate: 2 }
    // 20,000 + 12,000 + 2 % of 117,000 = 34,340 over 10,000 m³: 3.43 euros.
    const { tariffs, needed } = await t.clerk.call('public.calculateFee', { clientId, data })
    expect([needed, tariffs[0].rate]).toEqual([34_340_00, 343])
    const calc = await t.clerk.call('public.saveFeeCalc', { clientId, name: 'Abwasser 2027', product: '538', from: 2027, to: 2027, data })
    await t.clerk.call('public.applyFeeCalc', { clientId, id: calc.id, law: 'Gebührensatzung vom 1.12.2026' })
    expect((await t.clerk.call('public.rates', { clientId })).tariffs[0].rates[0]).toMatchObject({ validFrom: '2027-01-01', value: 343 })
    // 40,000 charged against 34,340 of costs.
    expect(await t.clerk.call('public.feeResult', { clientId, id: calc.id, year: 2026 })).toMatchObject({ income: 40_000_00, cost: 34_340_00, difference: 5_660_00 })
    expect(await t.clerk.call('public.postFeeReserve', { clientId, id: calc.id, year: 2026 })).toEqual({ amount: 5_660_00 })
    const sheet = await t.clerk.call('public.balanceSheet', { clientId, year: 2026 })
    expect(sheet.liabilities.find((p: { id: string }) => p.id === '2.3').value).toBe(5_660_00)
    await expect(t.clerk.call('public.postFeeReserve', { clientId, id: calc.id, year: 2026 })).rejects.toThrow('schon eingestellt')
  })
})

test('offene Posten des alten Programms kommen ohne Buchung und stimmen mit der Eröffnungsbilanz überein', async () => {
  const t = await town(w, { opening: { '1673': 300_00, '1891': 1_000_00, '3511': -200_00, '2011': -1_100_00 } })
  const { clientId } = t
  const text = 'Kassenzeichen;Name;Text;Betrag;Fällig am;Konto;Produkt\nA1;Anna Beispiel;Grundsteuer 2025;300,00;15.11.2025;4012;611\nB2;Bau Beispiel;Rechnung 17;200,00;31.01.2026;5241;211\n'
  expect(await w.call('public.takeOver', { clientId, year: 2026, text })).toEqual({ count: 2 })
  const { checks } = await w.call('public.closing', { clientId, year: 2026 })
  expect(checks.find((c: { key: string }) => c.key === 'items').state).toBe('ok')
  await t.cashA.call('public.receive', { clientId, date: '2026-01-10', account: '1891', amount: 100_00, reference: 'A1' })
  expect((await t.cashA.call('public.items', { clientId, direction: 'in' }))[0]).toMatchObject({ reference: 'A1', open: 200_00 })
})
