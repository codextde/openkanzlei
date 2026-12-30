import { describe, expect, test } from 'bun:test'
import { averageProfit, type AverageInput } from '../../src/core/industry/farming/average.ts'
import { classify, limitUnits, unitsOf } from '../../src/core/industry/farming/livestock.ts'
import { averageStock, stockOn, type Move } from '../../src/core/industry/farming/register.ts'
import { compareFlat, declareDrinks, flatPrice } from '../../src/core/industry/farming/vat.ts'
import { planYear, splitProfit } from '../../src/core/industry/farming/year.ts'
import type { Client } from '../../src/server/module.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { getChart } from '../../src/server/modules/ledger/chart.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { testClient, type World, world } from '../helpers.ts'

describe('§ 24 UStG', () => {
  test('auf Getränke bleibt die Differenz aus 19 % und dem Durchschnittssatz des Tages', () => {
    expect(declareDrinks([{ date: '2026-03-01', gross: 119_00 }])).toEqual({ base: 100_00, tax: 11_20 })
    expect(declareDrinks([{ date: '2024-12-05', gross: 119_00 }]).tax).toBe(10_00)
    expect(declareDrinks([{ date: '2024-12-06', gross: 119_00 }]).tax).toBe(10_60)
    expect(declareDrinks([{ date: '2024-12-05', gross: 119_00 }, { date: '2025-01-01', gross: 238_00 }])).toEqual({ base: 300_00, tax: 32_40 })
  })
  test('Rechnung mit dem Satz der Gruppe', () => {
    expect(flatPrice(1_000_00, 'other', '2026-03-01')).toEqual({ rate: 7.8, tax: 78_00, gross: 1_078_00 })
    expect(flatPrice(1_000_00, 'forest', '2026-03-01')).toEqual({ rate: 5.5, tax: 55_00, gross: 1_055_00 })
    expect(flatPrice(1_000_00, 'drinks', '2026-03-01')).toEqual({ rate: 19, tax: 190_00, gross: 1_190_00 })
  })
  test('Vergleich: Unternehmer zahlen das Netto weiter, Verbraucher den gleichen Endpreis', () => {
    const sales = [{ group: 'other' as const, regularRate: 7, date: '2026-05-01', gross: 10_780_00 }]
    expect(compareFlat({ sales, consumers: 0, inputTax: 500_00 })).toMatchObject({ flat: 10_780_00, regular: 10_500_00, advantage: 280_00 })
    // 10.780 / 1,07 = 10.074,77
    expect(compareFlat({ sales, consumers: 100, inputTax: 0 })).toMatchObject({ regular: 10_074_77, advantage: 705_23 })
    const wine = [{ group: 'drinks' as const, regularRate: 19, date: '2026-05-01', gross: 11_900_00 }]
    expect(compareFlat({ sales: wine, consumers: 100, inputTax: 0 })).toMatchObject({ declared: 1_120_00, flat: 10_780_00, regular: 10_000_00 })
  })
})

describe('Vieheinheiten, § 241 BewG', () => {
  test('Höchstzahl nach Fläche', () => {
    expect([14.5, 20, 30, 50, 100, 110].map(limitUnits)).toEqual([145, 200, 270, 390, 540, 555])
  })
  test('zugekaufte Läufer zählen nur mit dem Zuwachs (R 13.2 Abs. 1 EStR)', () => {
    expect(unitsOf({ animal: 'pig', boughtAs: 'runner45', average: 0, produced: 100 })).toBe(10)
    expect(unitsOf({ animal: 'pig', boughtAs: null, average: 0, produced: 100 })).toBe(16)
    expect(unitsOf({ animal: 'cow', boughtAs: null, average: 12.5, produced: 3 })).toBe(12.5)
  })
  test('über der Grenze: erst flächenabhängige Zweige, darin die kleineren; ein Zweig wird nie geteilt', () => {
    const herds = [
      { id: 1, species: 'pigs', use: 'fattening' as const, units: 50 }, { id: 2, species: 'pigs', use: 'breeding' as const, units: 30 },
      { id: 3, species: 'cattle', use: 'breeding' as const, units: 45 }, { id: 4, species: 'cattle', use: 'breeding' as const, units: 15 },
    ]
    const r = classify(herds, 10)
    expect(r).toMatchObject({ units: 140, limit: 100, over: 40 })
    expect(r.branches.map((b) => [b.species, b.use, b.units, b.farm])).toEqual([['cattle', 'breeding', 60, true], ['pigs', 'breeding', 30, true], ['pigs', 'fattening', 50, false]])
    expect(classify(herds, 20).branches.every((b) => b.farm)).toBe(true)
  })
})

describe('Tierregister', () => {
  const move = (date: string, kind: Move['kind'], count: number, herdId = 1, toHerdId: number | null = null): Move => ({ date, kind, count, herdId, toHerdId })
  const moves = [move('2026-01-01', 'opening', 10), move('2026-07-02', 'purchase', 10), move('2026-12-31', 'sale', 4), move('2026-12-31', 'move', 5, 1, 2)]
  test('Bestand an einem Tag, Umstellung in eine andere Gruppe', () => {
    expect([stockOn(moves, 1, '2026-07-01'), stockOn(moves, 1, '2026-07-02'), stockOn(moves, 1, '2026-12-31'), stockOn(moves, 2, '2026-12-31')]).toEqual([10, 20, 11, 5])
  })
  test('Durchschnitt nach Tagen', () => {
    // 182 days with 10, 182 days with 20, the last with 11.
    expect(averageStock(moves, 1, '2026-01-01', '2026-12-31')).toBeCloseTo((1820 + 3640 + 11) / 365, 6)
  })
})

describe('§ 13a EStG', () => {
  const base: AverageInput = { date: '2026-12-31', hectares: 18, units: 30, forest: 0, special: {}, books: false, optedOut: false, wood: 0, standingWood: 0, replanting: 0, services: 0, gains: 0, rent: 0, capital: 0 }
  test('Grundbetrag, Tiere und Sondernutzungen nach Anlage 1a', () => {
    const r = averageProfit({ ...base, special: { asparagus: 0.2, bees: 30 } })
    expect(r.allowed).toBe(true)
    expect(r.lines.map((l) => [l.key, l.amount])).toEqual([['area', 6_300_00], ['units', 1_500_00], ['special', 1_000_00]])
    expect(r.profit).toBe(8_800_00)
    expect(averageProfit({ ...base, hectares: 18.5, units: 25 }).profit).toBe(6_475_00)
  })
  test('Holz mit 55 % und 20 % Ausgaben, Dienste mit 60 %', () => {
    const r = averageProfit({ ...base, hectares: 10, units: 0, forest: 5, wood: 10_000_00, standingWood: 1_000_00, replanting: 300_00, services: 5_000_00, rent: 700_00 })
    expect(r.lines.map((l) => [l.key, l.amount])).toEqual([['area', 3_500_00], ['forest', 5_000_00], ['services', 2_000_00], ['rent', 700_00]])
  })
  test('nicht erlaubt über 20 ha, 50 VE oder der Grenze einer Sondernutzung', () => {
    const failed = (change: Partial<AverageInput>) => averageProfit({ ...base, ...change }).conditions.filter((c) => !c.ok).map((c) => c.key)
    expect(failed({ hectares: 20 })).toEqual([])
    expect(failed({ hectares: 20.01, units: 50.1, forest: 51 })).toEqual(['area', 'units', 'forest'])
    expect(failed({ special: { asparagus: 0.43 } })).toEqual(['special'])
    expect(failed({ books: true, optedOut: true })).toEqual(['books', 'optedOut'])
    expect(failed({ hectares: 0 })).toEqual(['area'])
    expect(failed({ hectares: 0, special: { vine: 0.5 } })).toEqual([])
  })
})

describe('Wirtschaftsjahr, § 4a EStG', () => {
  test('Gewinn nach Zeit auf zwei Kalenderjahre, Veräußerungsgewinn im Jahr der Entstehung', () => {
    const rows = splitProfit([{ start: '2025-07-01', end: '2026-06-30', profit: 80_000_00 }], [{ date: '2026-03-01', amount: 20_000_00 }])
    expect(rows.map((r) => [r.year, r.current, r.gains, r.total])).toEqual([[2025, 30_000_00, 0, 30_000_00], [2026, 30_000_00, 20_000_00, 50_000_00]])
  })
  test('Rumpfjahr und verlängertes Jahr', () => {
    expect(splitProfit([{ start: '2027-01-01', end: '2027-06-30', profit: 6_000_00 }], []).map((r) => [r.year, r.total])).toEqual([[2027, 6_000_00]])
    expect(splitProfit([{ start: '2026-07-01', end: '2027-12-31', profit: 90_000_00 }], []).map((r) => [r.year, r.total])).toEqual([[2026, 30_000_00], [2027, 60_000_00]])
  })
  test('vom Kalenderjahr zum 1. Juli: ein Rumpfwirtschaftsjahr davor', () => {
    const p = planYear([{ id: 1, start: '2026-01-01', end: '2026-12-31' }, { id: 2, start: '2027-01-01', end: '2027-12-31' }], 'july', 2027)
    expect(p.problem).toBeNull()
    expect(p.steps).toEqual([{ start: '2027-01-01', end: '2027-06-30', kind: 'short' }, { start: '2027-07-01', end: '2028-06-30', kind: 'full' }])
    expect(p.replaces).toEqual([2])
  })
  test('zurück zum Kalenderjahr: die Monate davor gehören zum Vorjahr (§ 8c Abs. 2 Satz 2 EStDV)', () => {
    const p = planYear([{ id: 1, start: '2026-07-01', end: '2027-06-30' }], 'calendar', 2028)
    expect(p.steps).toEqual([{ start: '2027-07-01', end: '2027-12-31', kind: 'rest' }, { start: '2028-01-01', end: '2028-12-31', kind: 'full' }])
    expect(planYear([{ id: 1, start: '2026-07-01', end: '2027-06-30' }], 'calendar', 2030).problem).toContain('früher')
    expect(planYear([{ id: 1, start: '2026-01-01', end: '2026-12-31' }], 'calendar', 2026).problem).toContain('schon')
  })
})

/** A farm with the pack switched on, and one year. */
async function farm(overrides: Parameters<typeof testClient>[1] = {}) {
  const w = await world()
  const client = testClient(w.db, { legalForm: 'einzelunternehmen', ...overrides })
  await w.call('industry.activatePack', { clientId: client.id, pack: 'farming' })
  const year = fiscalYears(w.db, client.id)[0]!
  return { w, client, year, call: <T = any>(name: string, input: object = {}) => w.call<T>(`industry.${name}`, { clientId: client.id, ...input }) }
}
const sell = (w: World, client: Client, date: string, account: string, amount: number) => post(w.db, client.id, [{ date, amount, side: 'S', account: '1000', contra: account, text: 'Verkauf' }])

describe('Umsatzsteuer im Buch', () => {
  test('Umsätze zum Durchschnittssatz bleiben brutto, nur Getränke kommen in die Voranmeldung (Kz 76, 80)', async () => {
    const { w, client, year, call } = await farm()
    expect(getChart(w.db, client).get('6113')).toMatchObject({ name: 'Milch (§ 24)', auto: 'LUF', eur: 'ein.104' })
    sell(w, client, '2026-02-10', '6113', 1_078_00)
    sell(w, client, '2026-02-12', '6130', 11_900_00)
    expect(vatOf(w.db, client, '2026-02').payable).toBe(0)

    const before = await call('farmVat', { fiscalYearId: year.id })
    expect(before.periods.find((p: any) => p.period === '2026-02')).toMatchObject({ other: 1_078_00, drinks: 11_900_00, base: 10_000_00, tax: 1_120_00, booked: 0, open: 1_120_00 })
    await call('farmBookVat', { period: '2026-02' })
    expect(vatOf(w.db, client, '2026-02').values).toMatchObject({ '76': 10_000_00, '80': 1_120_00, '83': 1_120_00 })
    await expect(call('farmBookVat', { period: '2026-02' })).rejects.toThrow('schon gebucht')

    sell(w, client, '2026-02-20', '6131', 119_00)
    await call('farmBookVat', { period: '2026-02' })
    expect(vatOf(w.db, client, '2026-02').values).toMatchObject({ '76': 10_100_00, '80': 1_131_20 })
    expect(balances(w.db, client.id, year).get('6130')!.balance).toBe(-(11_900_00 - 1_120_00))
    expect(balances(w.db, client.id, year).get('6131')!.balance).toBe(-(119_00 - 11_20))
  })
  test('Vergleich aus den Büchern: enthaltene Vorsteuer der Kosten gegen den behaltenen Durchschnittssatz', async () => {
    const { w, client, year, call } = await farm()
    sell(w, client, '2026-03-02', '6113', 10_780_00)
    post(w.db, client.id, [{ date: '2026-03-03', amount: 1_190_00, side: 'S', account: '6201', contra: '1200', text: 'Dünger' }, { date: '2026-03-03', amount: 214_00, side: 'S', account: '6210', contra: '1200', text: 'Futter' }])
    await call('farmSaveSettings', { settings: { vat: 'flat', optionYear: null, consumers: 0, inputTax: {}, fieldStock: 'waived', books: false, optedOut: false } })
    // Vorsteuer 190,00 + 14,00; ohne Durchschnittssatz bleiben 10.000 + 204.
    expect((await call('farmVat', { fiscalYearId: year.id })).comparison).toMatchObject({ inputTax: 204_00, flat: 10_780_00, regular: 10_204_00, advantage: 576_00 })
  })
  test('Grenze von 600.000 € nach dem Umsatz des Vorjahres', async () => {
    const { w, client, call } = await farm({ fiscalYearStart: '2025-01-01' })
    await w.call('clients.addYear', { clientId: client.id })
    sell(w, client, '2025-06-01', '6113', 700_000_00)
    const now = fiscalYears(w.db, client.id)[0]!
    // 700.000 / 1,078
    expect((await call('farmVat', { fiscalYearId: now.id })).limit).toMatchObject({ year: 2025, turnover: 649_350_65, limit: 600_000_00, over: true })
    expect((await call('checks', { fiscalYearId: now.id })).map((c: any) => c.id)).toContain('limit')
  })
})

describe('Flächen', () => {
  const parcel = { name: 'Am Deich', municipality: 'Musterhusen', district: 'Musterhusen', field: '3', parcel: '41/2', area: 4.5, use: 'grass', held: 'leased', partner: 'Kirchengemeinde', rent: 400_00, from: '2020-10-01', until: '2026-09-30', notes: null }
  test('Pacht nach Monaten gegen das Konto, Tiergrenze nach Nutzung', async () => {
    const { w, client, year, call } = await farm()
    await call('farmSaveParcel', { parcel })
    await call('farmSaveParcel', { parcel: { ...parcel, parcel: '12', area: 8, use: 'rough', held: 'own', rent: null, partner: null, until: null } })
    post(w.db, client.id, [{ date: '2026-09-30', amount: 1_300_00, side: 'S', account: '6222', contra: '1200', text: 'Pacht' }])
    const land = await call('farmLand', { fiscalYearId: year.id })
    // 4,5 ha zu 400 € für neun Monate; Hutung zählt zu einem Viertel.
    expect(land.lease).toMatchObject({ due: 1_350_00, booked: 1_300_00, difference: 50_00 })
    expect(land.sums).toMatchObject({ own: 8, leased: 4.5, farmed: 12.5, counted: 6.5 })
  })
  test('Flächen eines anderen Mandanten sind nicht erreichbar', async () => {
    const { w, call } = await farm()
    const { id } = await call('farmSaveParcel', { parcel })
    const other = testClient(w.db)
    await expect(w.call('industry.farmLand', { clientId: other.id, fiscalYearId: fiscalYears(w.db, other.id)[0]!.id })).rejects.toThrow('nicht eingeschaltet')
    await w.call('industry.activatePack', { clientId: other.id, pack: 'farming' })
    await expect(w.call('industry.farmSaveParcel', { clientId: other.id, id, parcel })).rejects.toThrow('gibt es nicht')
    await expect(w.call('industry.farmRemoveParcel', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  })
})

describe('Tiere', () => {
  test('Bestand, Durchschnitt und Vieheinheiten, kein Bestand unter null', async () => {
    const { year, call } = await farm({ fiscalYearStart: '2025-01-01' })
    const { id: cows } = await call('farmSaveHerd', { herd: { name: 'Milchkühe', animal: 'cow', boughtAs: null, use: 'other', active: true } })
    const { id: pigs } = await call('farmSaveHerd', { herd: { name: 'Mastschweine', animal: 'pig', boughtAs: 'piglet30', use: 'fattening', active: true } })
    const move = (herdId: number, date: string, kind: string, count: number, toHerdId: number | null = null) => call('farmSaveMove', { move: { herdId, date, kind, count, toHerdId, notes: null } })
    await move(cows, '2025-01-01', 'opening', 40)
    await move(pigs, '2025-02-01', 'purchase', 100)
    await move(pigs, '2025-06-01', 'sale', 98)
    await move(pigs, '2025-06-01', 'loss', 2)
    await expect(move(pigs, '2025-05-01', 'sale', 1)).rejects.toThrow('mehr Tiere')
    const { herds, result } = await call('farmHerds', { fiscalYearId: year.id })
    // 98 verkaufte Schweine zu 0,16 − 0,04
    expect(herds.map((h: any) => [h.name, h.now, h.average, h.produced, h.units])).toEqual([['Milchkühe', 40, 40, 0, 40], ['Mastschweine', 0, expect.any(Number), 98, 11.76]])
    expect(result).toMatchObject({ units: 51.76, limit: 0, over: 51.76 })
    expect((await call('checks', { fiscalYearId: year.id })).map((c: any) => c.id)).toContain('units')
  })
})

describe('Inventur', () => {
  const row = { kind: 'animals', name: 'Mastschweine', quantity: 50, unit: 'Stück', value: 80_00 }
  test('der Unterschied zum Konto wird gebucht, einmal', async () => {
    const { w, client, year, call } = await farm()
    await call('farmSaveStock', { fiscalYearId: year.id, row })
    await call('farmBookStock', { fiscalYearId: year.id, kind: 'animals' })
    expect(balances(w.db, client.id, year).get('6300')!.balance).toBe(4_000_00)
    expect(balances(w.db, client.id, year).get('6320')!.balance).toBe(-4_000_00)
    await expect(call('farmBookStock', { fiscalYearId: year.id, kind: 'animals' })).rejects.toThrow('stimmt schon')
    await call('farmSaveStock', { fiscalYearId: year.id, row: { ...row, name: 'Ferkel', quantity: 10, value: 30_00 } })
    await call('farmBookStock', { fiscalYearId: year.id, kind: 'animals' })
    expect(balances(w.db, client.id, year).get('6300')!.balance).toBe(4_300_00)
  })
  test('Feldinventar nur, wenn nicht darauf verzichtet wird; der Verzicht geht nicht mehr nach einer Bewertung (R 14 Abs. 3 EStR)', async () => {
    const { year, call } = await farm()
    const field = { ...row, kind: 'field', name: 'Winterweizen', quantity: 5, unit: 'ha', value: 600_00 }
    await expect(call('farmSaveStock', { fiscalYearId: year.id, row: field })).rejects.toThrow('verzichtet')
    const { settings } = await call('farmSettings')
    await call('farmSaveSettings', { settings: { ...settings, fieldStock: 'valued' } })
    await call('farmSaveStock', { fiscalYearId: year.id, row: field })
    await call('farmBookStock', { fiscalYearId: year.id, kind: 'field' })
    await expect(call('farmSaveSettings', { settings: { ...settings, fieldStock: 'waived' } })).rejects.toThrow('schon bewertet')
  })
  test('bei der Einnahmenüberschussrechnung wird nichts gebucht', async () => {
    const { year, call } = await farm({ profitMethod: 'euer' })
    await call('farmSaveStock', { fiscalYearId: year.id, row })
    await expect(call('farmBookStock', { fiscalYearId: year.id, kind: 'animals' })).rejects.toThrow('Einnahmenüberschussrechnung')
  })
})

describe('Gewinn und Wirtschaftsjahr', () => {
  test('§ 13a EStG aus Flächen und Tieren, verteilt auf zwei Kalenderjahre', async () => {
    const { year, call } = await farm({ profitMethod: 'euer', fiscalYearStart: '2025-07-01' })
    await call('farmSaveParcel', { parcel: { name: 'Hofacker', municipality: null, district: null, field: null, parcel: '7', area: 12, use: 'arable', held: 'own', partner: null, rent: null, from: '2010-01-01', until: null, notes: null } })
    await call('farmSaveAverage', { fiscalYearId: year.id, method: 'average', manual: { wood: 0, standingWood: 0, replanting: 0, services: 1_000_00, gains: 0, rent: 600_00, capital: 0, fishing: 0, bees: 0, sheep: 0, profit: null } })
    const p = await call('farmProfit', { fiscalYearId: year.id })
    // 12 ha zu 350 €, 40 % der Dienste, volle Miete
    expect(p.average).toMatchObject({ allowed: true, profit: 5_200_00 })
    expect(p.shares.map((s: any) => [s.year, s.total])).toEqual([[2025, 2_600_00], [2026, 2_600_00]])
  })
  test('neben einem Laden zählt für Anlage L nur, was auf den Konten der Landwirtschaft steht', async () => {
    const { w, client, year, call } = await farm({ profitMethod: 'euer' })
    sell(w, client, '2026-04-01', '6113', 5_000_00)
    sell(w, client, '2026-04-01', '8400', 11_900_00)
    post(w.db, client.id, [{ date: '2026-04-02', amount: 1_200_00, side: 'S', account: '6210', contra: '1200', text: 'Futter' }])
    const before = await call('farmProfit', { fiscalYearId: year.id })
    expect(before).toMatchObject({ method: 'books', otherSales: 10_000_00 })
    await call('farmSaveAverage', { fiscalYearId: year.id, method: 'alone', manual: before.manual })
    expect((await call('farmProfit', { fiscalYearId: year.id })).shares).toMatchObject([{ year: 2026, total: 3_800_00 }])
  })
  test('Wechsel auf Juli bis Juni über ein Rumpfwirtschaftsjahr', async () => {
    const { w, client, call } = await farm()
    const input = { target: 'july', startYear: 2026 }
    expect((await call('farmYearPlan', input)).plan.steps).toHaveLength(2)
    await call('farmChangeYear', input)
    expect(fiscalYears(w.db, client.id).map((y) => [y.name, y.start, y.end])).toEqual([['2026/27', '2026-07-01', '2027-06-30'], ['2026', '2026-01-01', '2026-06-30']])
    await expect(call('farmChangeYear', input)).rejects.toThrow('gibt es schon')
  })
  test('mit Buchungen nach dem Wechsel geht es nicht', async () => {
    const { w, client, call } = await farm()
    sell(w, client, '2026-08-01', '6113', 100_00)
    expect((await call('farmYearPlan', { target: 'july', startYear: 2026 })).blocked).toContain('01.08.2026')
    await expect(call('farmChangeYear', { target: 'july', startYear: 2026 })).rejects.toThrow('gebucht')
  })
  test('Auswertungen als PDF und Excel', async () => {
    const { w, client, year } = await farm()
    for (const report of ['umsatzsteuer', 'flaechen', 'tiere', 'inventar', 'gewinn']) {
      const pdf = await w.fetch(`industry/farming/${client.id}/${report}?fy=${year.id}&format=pdf`)
      expect([report, pdf.status, pdf.headers.get('content-type')]).toEqual([report, 200, 'application/pdf'])
      const sheet = await w.fetch(`industry/farming/${client.id}/${report}?fy=${year.id}&format=xlsx`)
      expect(sheet.status).toBe(200)
    }
  })
})
