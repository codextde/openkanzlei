import { describe, expect, test } from 'bun:test'
import { advantages, declarationDue, electricBus, energyRelief, type Firm, type Period, type Quantity, type ReliefId } from '../../src/core/tax/reliefs/energy.ts'

const euro = (n: number) => Math.round(n * 100)
const q = (energy: Quantity['energy'], use: string, quantity: number, month: number | null = null): Quantity => ({ energy, use, quantity, month })
const parts = (id: ReliefId, period: Period, firm: Firm, ...quantities: Quantity[]) => energyRelief({ year: 2026, firm, quantities, periods: { [id]: period } }).filter((r) => r.id === id)

describe('Entlastungsabschnitt', () => {
  test('§ 17b Abs. 2 StromStV: nach Quartalen, die 250 € gehen vom Anfang des Jahres ab', () => {
    // 60 MWh × 20 € = 1.200 €, 40 MWh × 20 € = 800 €
    const r = parts('9b', 'quarter', 'production', q('strom', 'betrieb', 25_000, 1), q('strom', 'betrieb', 35_000, 3), q('strom', 'betrieb', 40_000, 5))
    expect(r.map((x) => [x.part, x.span, x.gross, x.deducted, x.amount])).toEqual([
      [1, '1. Quartal', euro(1_200), euro(250), euro(950)],
      [2, '2. Quartal', euro(800), 0, euro(800)],
    ])
    expect(r.map((x) => x.end)).toEqual(['2026-03-31', '2026-06-30'])
  })
  test('nur wenn der erste Abschnitt ohne den Selbstbehalt 1.000 € erreicht', () => {
    const low = parts('9b', 'month', 'production', q('strom', 'betrieb', 49_999, 1), q('strom', 'betrieb', 90_000, 2))
    expect(low.map((x) => x.amount)).toEqual([0, 0])
    expect(low[0]!.reason).toContain('1.000 €')
    expect(parts('9b', 'month', 'production', q('strom', 'betrieb', 50_000, 1), q('strom', 'betrieb', 90_000, 2)).map((x) => x.amount)).toEqual([euro(750), euro(1_800)])
  })
  test('§ 100 Abs. 2 EnergieStV: der erste Abschnitt muss über 250 € liegen', () => {
    // 200 MWh × 1,38 € = 276 €; 181 MWh × 1,38 € = 249,78 €
    expect(parts('54', 'half', 'production', q('erdgas', 'heizen', 200_000, 2), q('erdgas', 'heizen', 100_000, 11)).map((x) => [x.span, x.amount])).toEqual([['1. Halbjahr', euro(26)], ['2. Halbjahr', euro(138)]])
    expect(parts('54', 'half', 'production', q('erdgas', 'heizen', 181_000, 2), q('erdgas', 'heizen', 100_000, 11)).map((x) => x.amount)).toEqual([0, 0])
  })
  test('§§ 99, 99a EnergieStV: mindestens 10.000 € im ersten Abschnitt', () => {
    // 5,50 € je MWh: 1.819 MWh = 10.004,50 €
    expect(parts('53', 'quarter', 'other', q('erdgas', 'stromerzeugung', 1_819_000, 1))[0]!.amount).toBe(euro(10_004.5))
    expect(parts('53', 'quarter', 'other', q('erdgas', 'stromerzeugung', 1_818_000, 1))[0]).toMatchObject({ amount: 0, reason: expect.stringContaining('10.000 €') })
    expect(parts('53a', 'month', 'other', q('erdgas', 'kwk', 2_000_000, 1))[0]).toMatchObject({ amount: 0, span: 'Januar' })
  })
  test('ohne Monat lässt sich keine Menge zuordnen', () => {
    expect(() => parts('9b', 'quarter', 'production', q('strom', 'betrieb', 90_000))).toThrow('Monat')
  })
  test('die Selbsterklärung gehört zum ersten Antrag des Jahres', () => {
    const r = parts('9b', 'half', 'production', q('strom', 'betrieb', 300_000, 1), q('strom', 'betrieb', 300_000, 8))
    expect(r.map((x) => x.selfDeclaration)).toEqual([true, false])
  })
})

describe('§ 9c StromStG, Elektrobusse im Nahverkehr', () => {
  test('9,08 € je MWh, für jede Branche, ab 50 € im Kalenderjahr', () => {
    expect(parts('9c', 'year', 'other', q('strom', 'oepnv', 100_000))[0]).toMatchObject({ amount: euro(908), deducted: 0 })
    // 5.506 kWh = 49,99 €, 5.507 kWh = 50,00 €
    expect(parts('9c', 'year', 'other', q('strom', 'oepnv', 5_506))[0]!.amount).toBe(0)
    expect(parts('9c', 'year', 'other', q('strom', 'oepnv', 5_507))[0]!.amount).toBe(euro(50))
  })
  test('nach Quartalen zählt die Schwelle für das ganze Jahr', () => {
    expect(parts('9c', 'quarter', 'other', q('strom', 'oepnv', 3_000, 2), q('strom', 'oepnv', 3_000, 4)).map((x) => x.amount)).toEqual([euro(27.24), euro(27.24)])
  })
  test('§ 102b Abs. 3 Nr. 1 EnergieStV: Verbrauch der begünstigten Fahrten aus dem Durchschnitt des Fahrzeugs', () => {
    // 57.843,2 kWh aufgerundet 57.844; × 100 ÷ 48.200 km = 120,0083 → 120,008; × 41.350 km ÷ 100 = 49.623,3 → 49.623
    expect(electricBus({ km: 48_200, lineKm: 41_350, total: 57_843.2 })).toEqual({ total: 57_844, average: 120.008, quantity: 49_623 })
    // 100 kWh auf 32.000 km = 0,3125 → 0,313 (Teile ab 0,0005 zählen als Tausendstel); × 32.000 ÷ 100 = 100,16 → 100
    expect(electricBus({ km: 32_000, lineKm: 32_000, total: 100 })).toEqual({ total: 100, average: 0.313, quantity: 100 })
  })
})

describe('EnSTransV', () => {
  test('§ 3 Abs. 1, 3: mehr als 100.000 €, bei Urerzeugung mehr als 10.000 €, bis zum 30. Juni des Folgejahres', () => {
    expect(declarationDue({ year: 2026, primary: false, amount: euro(100_000) })).toBeNull()
    expect(declarationDue({ year: 2026, primary: false, amount: euro(100_000.01) })).toBe('2027-06-30')
    expect(declarationDue({ year: 2026, primary: true, amount: euro(10_000.01) })).toBe('2027-06-30')
  })
  test('§ 4 Abs. 5: der Vorteil ist die Differenz der Steuersätze mal Menge', () => {
    // Erdgas 2026: 27,33 − 5,50 = 21,83 € je MWh; 2027: 31,80 − 5,50 = 26,30 €
    expect(advantages(2026, [q('erdgas', 'anlage', 5_000_000)])).toMatchObject([{ id: 'anlage', law: '§ 3 EnergieStG', amount: euro(109_150) }])
    expect(advantages(2027, [q('erdgas', 'anlage', 1_000_000)])[0]!.amount).toBe(euro(26_300))
    // Strom: 20,50 − 11,42 = 9,08 € je MWh; steuerfrei 20,50 €
    expect(advantages(2026, [q('strom', 'fahrstrom', 1_000_000), q('strom', 'eigenstrom', 1_000_000), q('strom', 'betrieb', 1_000_000)]).map((a) => a.amount)).toEqual([euro(20_500), euro(9_080)])
  })
})
