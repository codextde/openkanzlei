import { describe, expect, test } from 'bun:test'
import { figures, tradeCheck } from '../../src/core/industry/hotel/figures.ts'
import { ownUse, staffMeals } from '../../src/core/industry/hotel/meals.ts'
import { findWrongRates, taxDifference } from '../../src/core/industry/hotel/rateCheck.ts'
import { split } from '../../src/core/industry/hotel/split.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, entryPostings, getEntry, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const lines = (r: ReturnType<typeof split>) => r.map((l) => [l.role, l.gross, l.rate])

describe('Einnahmen aufteilen', () => {
  test('§ 12 Abs. 2 Nr. 15 UStG: Speisen bis 31.12.2025 mit 19 %, ab 1.1.2026 mit 7 %, Getränke immer 19 %', () => {
    const input = { kind: 'takings' as const, food: 107_00, away: 21_40, drinks: 119_00 }
    expect(lines(split({ ...input, date: '2025-12-31' }))).toEqual([['food19', 107_00, 19], ['away', 21_40, 7], ['drinks', 119_00, 19]])
    const now = split({ ...input, date: '2026-01-01' })
    expect(lines(now)).toEqual([['food7', 107_00, 7], ['away', 21_40, 7], ['drinks', 119_00, 19]])
    expect(now.map((l) => [l.net, l.tax])).toEqual([[100_00, 7_00], [20_00, 1_40], [100_00, 19_00]])
  })
  test('BMF 22.12.2025, Rn. 3: Silvesternacht darf bei 19 % bleiben', () => {
    expect(lines(split({ kind: 'takings', date: '2026-01-01', food: 100_00, away: 0, drinks: 0, newYearsEve: true }))).toEqual([['food19', 100_00, 19]])
    expect(() => split({ kind: 'takings', date: '2026-01-02', food: 100_00, away: 0, drinks: 0, newYearsEve: true })).toThrow('Silvesternacht')
  })
  test('Abschnitt 10.1 Abs. 12 UStAE: 30 % des Pauschalpreises für Buffet oder Frühstück sind Getränke', () => {
    expect(lines(split({ kind: 'inclusive', date: '2026-05-01', gross: 100_00 }))).toEqual([['food7', 70_00, 7], ['drinks', 30_00, 19]])
    expect(lines(split({ kind: 'breakfast', date: '2026-05-01', gross: 15_01 }))).toEqual([['breakfast7', 10_51, 7], ['breakfast19', 4_50, 19]])
    expect(lines(split({ kind: 'inclusive', date: '2026-05-01', gross: 100_00, share: 20 }))).toEqual([['food7', 80_00, 7], ['drinks', 20_00, 19]])
  })
  test('vor 2026 ist beim Frühstück und Buffet nichts zu teilen: alles 19 %', () => {
    expect(lines(split({ kind: 'breakfast', date: '2025-11-03', gross: 15_00 }))).toEqual([['breakfast19', 15_00, 19]])
    expect(lines(split({ kind: 'inclusive', date: '2025-11-03', gross: 50_00 }))).toEqual([['food19', 50_00, 19]])
  })
  test('Abschnitt 12.16 Abs. 12 UStAE: Übernachtungspaket mit 15 % ab 2026, vorher 20 %; Abendessen geht mit seinem Preis vorweg', () => {
    expect(lines(split({ kind: 'package', date: '2026-03-10', gross: 120_00, meals: 0 }))).toEqual([['lodging', 102_00, 7], ['service', 18_00, 19]])
    expect(lines(split({ kind: 'package', date: '2025-03-10', gross: 120_00, meals: 0 }))).toEqual([['lodging', 96_00, 7], ['service', 24_00, 19]])
    expect(lines(split({ kind: 'package', date: '2026-03-10', gross: 160_00, meals: 40_00 }))).toEqual([['lodging', 102_00, 7], ['service', 18_00, 19], ['food7', 28_00, 7], ['drinks', 12_00, 19]])
    expect(() => split({ kind: 'package', date: '2026-03-10', gross: 30_00, meals: 40_00 })).toThrow('höher')
  })
})

describe('Steuersätze prüfen', () => {
  const at = (date: string, role: 'food7' | 'food19' | 'drinks' | null, rate: number, text = '') => ({ entryId: 1, date, account: '1', role, rate, gross: 119_00, text })
  test('findet Speisen mit altem Satz, zu frühen neuen Satz und Getränke mit 7 %', () => {
    const found = findWrongRates([
      at('2026-02-01', 'food19', 19), at('2025-12-30', 'food19', 19), at('2025-12-30', 'food7', 7), at('2026-02-01', 'food7', 7), at('2026-02-01', 'drinks', 7), at('2026-02-01', 'drinks', 19),
      at('2026-02-01', null, 7, 'Getränke Terrasse'), at('2026-02-01', null, 19, 'Speisen und Getränke'), at('2026-02-01', null, 19, 'Speisen Terrasse'), at('2025-12-30', 'food7', 7, 'Speisen zum Mitnehmen'),
    ])
    expect(found.map((f) => [f.date, f.role, f.rate, f.should, f.reason])).toEqual([
      ['2026-02-01', 'food19', 19, 7, 'food'], ['2025-12-30', 'food7', 7, 19, 'early'], ['2026-02-01', 'drinks', 7, 19, 'drinks'], ['2026-02-01', null, 7, 19, 'drinks'], ['2026-02-01', null, 19, 7, 'food'],
    ])
  })
  test('ein eindeutiger Text geht vor dem Konto, „bar“ bezahlt ist kein Getränk', () => {
    const found = findWrongRates([at('2026-02-01', 'food7', 7, 'Getränke Weihnachtsfeier'), at('2026-02-01', 'drinks', 19, 'Speisen Verein'), at('2026-02-01', 'food7', 7, 'Tageseinnahmen bar'), at('2026-02-01', 'food7', 7, 'Speisen und Getränke')])
    expect(found.map((f) => [f.text, f.should, f.reason])).toEqual([['Getränke Weihnachtsfeier', 19, 'drinks'], ['Speisen Verein', 7, 'food']])
  })
  test('die Neujahrsnacht mit 19 % ist kein Fehler', () => expect(findWrongRates([at('2026-01-01', 'food19', 19)])).toEqual([]))
  test('der Preis bleibt, nur die Steuer darin ändert sich', () => {
    // 119,00 € enthalten 19,00 € zu 19 % und 7,79 € zu 7 %.
    expect(taxDifference(119_00, 19, 7)).toBe(-11_21)
  })
})

describe('Kennzahlen', () => {
  test('Belegung, Zimmerpreis und Erlös je verfügbarem Zimmer', () => {
    // 20 Zimmer, 30 Tage, 420 verkaufte Nächte, 42.000 € netto
    expect(figures({ rooms: 20, days: 30, sold: 420, guests: 630, lodging: 42_000_00, food: 0, covers: 0, seats: 0 })).toMatchObject({ available: 600, occupancy: 70, rate: 100_00, perRoom: 70_00, guestsPerRoom: 1.5 })
  })
  test('Restaurant: Umsatz je Gast und je Platz', () => {
    expect(figures({ rooms: 0, days: 26, sold: 0, guests: 0, lodging: 0, food: 30_000_00, covers: 1500, seats: 60 })).toMatchObject({ occupancy: null, rate: null, perCover: 20_00, turns: 0.96 })
  })
  test('Richtsatzsammlung: Rohgewinnaufschlag auf den Wareneinsatz', () => {
    // Cafés über 250.000 €: 223 bis 426 %, mittlerer Satz 300 %
    const ok = tradeCheck('Cafés', 300_000_00, 75_000_00, 1)!
    expect([ok.markup, ok.range, ok.state]).toEqual([300, [223, 426, 300], 'inside'])
    expect(tradeCheck('Cafés', 300_000_00, 150_000_00, 1)!.state).toBe('low')
    // Ein halbes Jahr mit 100.000 € zählt für die Umsatzklasse als 200.000 €
    expect(tradeCheck('Cafés', 100_000_00, 25_000_00, 0.5)!.range).toEqual([186, 525, 285])
  })
})

describe('Mahlzeiten', () => {
  test('§ 2 SvEV: 2026 zählt ein Frühstück 2,37 € und ein Mittagessen 4,57 €, Zuzahlungen mindern den Vorteil', () => {
    // 20 × 2,37 + 40 × 4,57 = 47,40 + 182,80 = 230,20
    expect(staffMeals({ month: '2026-04', breakfast: 20, main: 40, paid: 30_20 })).toEqual({ value: 230_20, paid: 30_20, benefit: 200_00, rate: 7 })
    expect(staffMeals({ month: '2025-04', breakfast: 20, main: 40, paid: 0 })).toEqual({ value: 222_00, paid: 0, benefit: 222_00, rate: 19 })
    expect(staffMeals({ month: '2026-04', breakfast: 1, main: 0, paid: 5_00 }).benefit).toBe(0)
  })
  test('Pauschbeträge 2026, Café: 1.610 € und 598 € im Jahr, Kinder bis 12 halb, bis 2 nichts', () => {
    // zwei Erwachsene, ein Kind: 2,5 × 1.610 / 12 = 335,42; 2,5 × 598 / 12 = 124,58
    expect(ownUse({ month: '2026-04', trade: 'cafe', adults: 2, children: 1 })).toEqual({ net7: 335_42, tax7: 23_48, net19: 124_58, tax19: 23_67 })
  })
})

const w = await world()
const { db, call } = w
async function inn() {
  const c = testClient(db, { name: 'Gasthof Test', legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist', fiscalYearStart: '2025-01-01' })
  await call('clients.addYear', { clientId: c.id })
  await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })
  return { c, clientId: c.id, fy: fiscalYearAt(db, c.id, '2026-03-01')! }
}

describe('im Betrieb', () => {
  test('Tageseinnahmen landen aufgeteilt auf den Erlöskonten und lassen sich zurücknehmen', async () => {
    const { clientId, fy } = await inn()
    const input = { kind: 'takings', date: '2026-03-04', food: 107_00, away: 0, drinks: 119_00 }
    expect((await call('industry.hotelSplitPreview', { clientId, input })).lines.map((l: any) => [l.account, l.gross])).toEqual([['5901', 107_00], ['5904', 119_00]])
    const { id } = await call('industry.hotelSplitBook', { clientId, input, money: '1000', text: 'Tageseinnahmen', doc1: 'Z 12' })
    const b = balances(db, clientId, fy)
    expect([b.get('1000')!.balance, b.get('5901')!.balance, b.get('5904')!.balance]).toEqual([226_00, -100_00, -100_00])
    expect(await call('industry.hotelSplits', { clientId, fiscalYearId: fy.id })).toHaveLength(1)
    await call('industry.hotelSplitUndo', { clientId, id })
    expect(balances(db, clientId, fy).get('1000')?.balance ?? 0).toBe(0)
  })
  test('ein anderer Mandant sieht und ändert nichts', async () => {
    const a = await inn()
    const b = await inn()
    const { id } = await call('industry.hotelSplitBook', { clientId: a.clientId, input: { kind: 'inclusive', date: '2026-03-04', gross: 50_00 }, money: '1000', text: 'Buffet' })
    await expect(call('industry.hotelSplitUndo', { clientId: b.clientId, id })).rejects.toThrow('gibt es nicht')
    const [entry] = post(db, a.clientId, [{ date: '2026-02-02', amount: 119_00, side: 'S', account: '1000', contra: '5902', text: 'Speisen' }])
    await expect(call('industry.hotelFixRates', { clientId: b.clientId, entryIds: [entry] })).rejects.toThrow('gibt es nicht')
  })
  test('falscher Satz: offene Buchung wird umgestellt, festgeschriebene storniert und neu gebucht', async () => {
    const { clientId, fy } = await inn()
    const wrong = () => post(db, clientId, [{ date: '2026-02-02', amount: 107_00, side: 'S', account: '1000', contra: '5902', text: 'Speisen Saal' }])[0]!
    const open = wrong()
    const found = await call('industry.hotelRates', { clientId, fiscalYearId: fy.id })
    expect(found.rows.map((r: any) => [r.entryId, r.should, r.target])).toEqual([[open, 7, '5901']])
    await call('industry.hotelFixRates', { clientId, entryIds: [open] })
    expect(getEntry(db, clientId, open).contra).toBe('5901')
    const locked = wrong()
    commitBatch(db, clientId, getEntry(db, clientId, locked).batchId)
    await call('industry.hotelFixRates', { clientId, entryIds: [locked] })
    expect(balances(db, clientId, fy).get('5902')!.balance).toBe(0)
    expect(balances(db, clientId, fy).get('5901')!.balance).toBe(-200_00)
    expect((await call('industry.hotelRates', { clientId, fiscalYearId: fy.id })).rows).toEqual([])
  })
  test('Kurtaxe des Gastes ist ein durchlaufender Posten und kommt mit ihrer Steuer aus den Erlösen', async () => {
    const { clientId, fy } = await inn()
    await call('industry.hotelSaveSettings', { clientId, settings: { scope: 'hotel', rooms: 10, seats: 0, trade: null, own: 'warm', cityTax: { mode: 'guest', name: 'Kurtaxe', perNight: 2_00 }, accounts: null, goods: null } })
    post(db, clientId, [{ date: '2026-03-10', amount: 1_070_00, side: 'S', account: '1000', contra: '5900', text: 'Zimmer' }])
    await call('industry.hotelSaveMonth', { clientId, month: '2026-03', rooms: 10, days: 31, sold: 20, guests: 40, covers: null, taxedNights: 35 })
    const month = (await call('industry.hotelMonths', { clientId, fiscalYearId: fy.id })).rows.find((r: any) => r.month === '2026-03')
    expect([month.cityTax, month.occupancy, month.rate]).toEqual([70_00, 6.5, 50_00])
    const { entryId } = await call('industry.hotelBookCityTax', { clientId, month: '2026-03', from: 'revenue' })
    expect(entryPostings(db, entryId).map((p) => [p.account, p.debit, p.credit])).toEqual([['5900', 65_42, 0], ['1771', 4_58, 0], ['5970', 0, 70_00]])
    await expect(call('industry.hotelBookCityTax', { clientId, month: '2026-03', from: 'revenue' })).rejects.toThrow('schon gebucht')
  })
  test('Mahlzeiten und Eigenverbrauch eines Monats werden einmal gebucht', async () => {
    const { clientId, fy } = await inn()
    await call('industry.hotelSaveMeals', { clientId, month: '2026-04', breakfast: 20, main: 40, paid: 0, adults: 1, children: 0 })
    await call('industry.hotelBookMeals', { clientId, month: '2026-04' })
    await call('industry.hotelBookMeals', { clientId, month: '2026-04' })
    const b = balances(db, clientId, fy)
    // 230,20 € enthalten 7 % Umsatzsteuer: 215,14 € netto
    expect([b.get('4152')!.balance, b.get('8591')!.balance]).toEqual([230_20, -215_14])
    // Gaststätte warm: 3.173 / 12 = 264,42 und 828 / 12 = 69,00
    expect([b.get('8915')!.balance, b.get('8910')!.balance]).toEqual([-264_42, -69_00])
    await expect(call('industry.hotelSaveMeals', { clientId, month: '2026-04', breakfast: 1, main: 0, paid: 0, adults: 1, children: 0 })).rejects.toThrow('gebucht')
  })
})
