import { describe, expect, test } from 'bun:test'
import { deferralChange, remainder } from '../../src/core/closing/accruals.ts'
import { boardLimit, deferredRate, distributable, legalReserve } from '../../src/core/closing/appropriation.ts'
import { distanceAllowance, privateCar } from '../../src/core/closing/privateUse.ts'
import { discountRate, presentValue, provisionYear } from '../../src/core/closing/provisions.ts'
import { sizeClassOf } from '../../src/core/closing/size.ts'

const f = (total: number, revenue: number, employees: number) => ({ total: total * 100, revenue: revenue * 100, employees })
const legal = (...figures: ReturnType<typeof f>[]) => sizeClassOf(figures.map((figures, i) => ({ start: `${2024 + i}-01-01`, figures }))).map((r) => r.legal)

describe('Größenklassen, §§ 267, 267a HGB', () => {
  test('zwei von drei Merkmalen entscheiden, Grenzwert selbst ist noch eingehalten', () => {
    expect(legal(f(450_000, 900_000, 11))).toEqual(['kleinst'])
    expect(legal(f(450_001, 900_001, 3))).toEqual(['klein'])
    expect(legal(f(7_500_001, 15_000_001, 40))).toEqual(['mittel'])
    expect(legal(f(25_000_001, 50_000_000, 251))).toEqual(['gross'])
  })
  test('Rechtsfolge erst nach zwei Stichtagen in Folge, § 267 Abs. 4 Satz 1', () => {
    expect(legal(f(100_000, 500_000, 5), f(600_000, 1_000_000, 5), f(100_000, 500_000, 5))).toEqual(['kleinst', 'kleinst', 'kleinst'])
    expect(legal(f(100_000, 500_000, 5), f(600_000, 1_000_000, 5), f(600_000, 1_000_000, 5))).toEqual(['kleinst', 'kleinst', 'klein'])
  })
  test('ab 2024 gelten die höheren Werte, vorher 350.000 € und 700.000 €', () => {
    const at = (start: string) => sizeClassOf([{ start, figures: f(400_000, 800_000, 5) }])[0]!.legal
    expect(at('2023-01-01')).toBe('klein')
    expect(at('2024-01-01')).toBe('kleinst')
  })
})

describe('Rückstellungen, § 253 Abs. 1, 2 HGB', () => {
  const base = { start: '2024-12-31', end: '2025-12-31', opening: 0, used: 0, due: null, rate: null, previous: null, yearly: false, tax: 'same' as const }
  test('bis ein Jahr ohne, darüber mit Abzinsung; Satz der Bundesbank', () => {
    expect(presentValue(10_000_00, 1, 2)).toBe(10_000_00)
    expect(presentValue(10_000_00, 5, 2)).toBe(9_057_31)
    // Bundesbank, Januar 2024, Restlaufzeit 1, 2 und 10 Jahre, 7-Jahresdurchschnitt.
    expect([1, 2, 10].map((n) => discountRate('2024-01-31', n).rate)).toEqual([1.03, 1.07, 1.53])
  })
  test('Anfang, Verbrauch, Auflösung, Zuführung, Ende gehen auf', () => {
    const r = provisionYear({ ...base, opening: 5_000_00, used: 4_200_00, need: 5_500_00, yearly: true })
    expect(r).toMatchObject({ opening: 5_000_00, used: 4_200_00, released: 800_00, added: 5_500_00, closing: 5_500_00 })
    const lawsuit = provisionYear({ ...base, opening: 10_000_00, used: 0, need: 7_000_00 })
    expect(lawsuit).toMatchObject({ released: 3_000_00, added: 0, closing: 7_000_00 })
  })
  test('Aufzinsung steht getrennt im Zinsergebnis, § 277 Abs. 5 HGB', () => {
    const first = provisionYear({ ...base, need: 10_000_00, due: '2030-12-30', rate: 2 })
    expect(first.closing).toBe(9_057_31)
    const second = provisionYear({ ...base, start: '2025-12-31', end: '2026-12-31', opening: 9_057_31, need: 10_000_00, due: '2030-12-30', rate: 2, previous: { need: 10_000_00, rate: 2 } })
    // 9.238,45 € (Rest vier Jahre) minus 9.057,31 € (fünf Jahre): alles Aufzinsung.
    expect(second.interest).toBe(181_14)
    expect(second.closing).toBe(9_238_45)
    expect(second.opening + second.added + second.interest - second.released).toBe(second.closing)
  })
  test('sinkt der Wert durch Zinssatz oder Laufzeit, ist das ein Ertrag aus Abzinsung und keine Auflösung', () => {
    const next = { ...base, start: '2025-12-31', end: '2026-12-31', opening: 9_057_31, due: '2030-12-30', previous: { need: 10_000_00, rate: 2 } }
    // 10.000 € in vier Jahren: 9.238,45 € zu 2 %, 8.884,87 € zu 3 %.
    const rate = provisionYear({ ...next, need: 10_000_00, rate: 3 })
    expect(rate).toMatchObject({ closing: 8_884_87, interest: 181_14, discount: 353_58, released: 0, added: 0 })
    // Von 10.000 € werden nur noch 6.000 € gebraucht: 4.000 € zu 3 % auf vier Jahre fallen weg.
    const less = provisionYear({ ...next, need: 6_000_00, rate: 3 })
    expect(less).toMatchObject({ closing: 5_330_92, interest: 181_14, discount: 353_58, released: 3_553_95, added: 0 })
    const more = provisionYear({ ...next, need: 11_000_00, rate: 1 })
    // Ein niedrigerer Satz erhöht den Wert: Zinsaufwand, nicht Zuführung.
    expect(more).toMatchObject({ closing: 10_570_78, interest: 181_14 + 371_35, discount: 0, released: 0, added: 960_98 })
    for (const r of [rate, less, more]) expect(r.opening - r.used - r.released - r.discount + r.added + r.interest).toBe(r.closing)
  })
  test('Verbrauch mitten in der Laufzeit nimmt seinen Anteil am Bedarf mit', () => {
    const r = provisionYear({ ...base, start: '2025-12-31', end: '2026-12-31', opening: 9_057_31, used: 4_528_65, need: 5_000_00, due: '2030-12-30', rate: 2, previous: { need: 10_000_00, rate: 2 } })
    expect(r).toMatchObject({ closing: 4_619_23, interest: 90_57, discount: 0, released: 0, added: 0 })
  })
  test('steuerlich 5,5 %, höchstens der Handelsbilanzwert; Drohverluste gar nicht (§ 6 Abs. 1 Nr. 3a, § 5 Abs. 4a EStG)', () => {
    expect(provisionYear({ ...base, need: 10_000_00, due: '2030-12-30', rate: 2, tax: 'discount' }).tax).toBe(7_651_34)
    expect(provisionYear({ ...base, need: 10_000_00, tax: 'none' }).tax).toBe(0)
  })
})

describe('Rechnungsabgrenzung, § 250 HGB', () => {
  test('Versicherung 1.200 € vom 01.10. bis 30.09.: neun Zwölftel gehören ins nächste Jahr', () => {
    const d = { amount: 1_200_00, start: '2025-10-01', end: '2026-09-30', byDay: false, booked: '2025-10-05' }
    expect(remainder(d, '2025-12-31')).toBe(900_00)
    expect(deferralChange(d, { start: '2025-01-01', end: '2025-12-31' })).toEqual({ opening: 0, closing: 900_00, change: 900_00 })
    expect(deferralChange(d, { start: '2026-01-01', end: '2026-12-31' })).toEqual({ opening: 900_00, closing: 0, change: -900_00 })
  })
  test('im Dezember für das nächste Jahr bezahlt: voll abgegrenzt; nach Tagen genau', () => {
    expect(remainder({ amount: 365_00, start: '2026-01-01', end: '2026-12-31', byDay: true }, '2025-12-31')).toBe(365_00)
    expect(remainder({ amount: 365_00, start: '2026-01-01', end: '2026-12-31', byDay: true }, '2026-01-31')).toBe(334_00)
    expect(remainder({ amount: 1_200_00, start: '2025-10-15', end: '2026-10-14', byDay: false }, '2025-12-31')).toBe(900_00)
  })
})

describe('Private Kfz-Nutzung, § 6 Abs. 1 Nr. 4 EStG', () => {
  const car = { listPrice: 45_678_00, drive: 'normal' as const, months: 12, commuteKm: 0, commuteDays: null, method: 'percent' as const, costs: 12_000_00, costsWithVat: 8_000_00, vatRate: 19 }
  test('1 % des abgerundeten Listenpreises je Monat, Umsatzsteuer auf 80 %', () => {
    expect(privateCar(car, '2024-05-01', 2025)).toMatchObject({ basis: 45_600_00, withdrawal: 5_472_00, vatBase: 4_377_60, vat: 831_74, capped: false })
  })
  test('Elektro bis 100.000 €: ein Viertel, Umsatzsteuer vom vollen Listenpreis', () => {
    expect(privateCar({ ...car, listPrice: 80_000_00, drive: 'electric' }, '2025-07-01', 2025)).toMatchObject({ basis: 20_000_00, withdrawal: 2_400_00, vatBase: 7_680_00 })
    expect(privateCar({ ...car, listPrice: 80_000_00, drive: 'electric' }, '2025-06-01', 2025).basis).toBe(40_000_00)
  })
  test('höchstens die Kosten des Fahrzeugs', () => {
    expect(privateCar({ ...car, costs: 4_000_00 }, '2024-05-01', 2025)).toMatchObject({ withdrawal: 4_000_00, capped: true })
    // The depreciation of an electric car counts for the cap only by its share (BMF of 5.11.2021, Rn. 13).
    expect(privateCar({ ...car, listPrice: 80_000_00, drive: 'electric', costs: 9_000_00, depreciation: 8_000_00 }, '2025-06-01', 2025)).toMatchObject({ withdrawal: 4_800_00, capped: false })
    expect(privateCar({ ...car, listPrice: 80_000_00, drive: 'electric', costs: 8_500_00, depreciation: 8_000_00 }, '2025-06-01', 2025)).toMatchObject({ withdrawal: 4_500_00, capped: true })
  })
  test('Fahrtenbuch: Anteil an den Kosten', () => {
    expect(privateCar({ ...car, method: 'logbook', km: { total: 20_000, private: 5_000, commute: 0 } }, '2024-05-01', 2025)).toMatchObject({ withdrawal: 3_000_00, vatBase: 2_000_00, vat: 380_00 })
  })
  test('Entfernungspauschale 0,30/0,38 € bis 2025, 0,38 € ab 2026 (§ 9 Abs. 1 Nr. 4 EStG)', () => {
    expect(distanceAllowance(25, 100, 2025)).toBe(790_00)
    expect(distanceAllowance(25, 100, 2026)).toBe(950_00)
  })
})

describe('Ergebnisverwendung', () => {
  const ug = { legalForm: 'ug', profit: 10_000_00, carried: 0, shareCapital: 1_000_00, reserves: 0 }
  test('UG: ein Viertel des um den Verlustvortrag geminderten Überschusses, § 5a Abs. 3 GmbHG', () => {
    expect(legalReserve(ug)).toBe(2_500_00)
    expect(legalReserve({ ...ug, carried: -4_000_00 })).toBe(1_500_00)
    expect(legalReserve({ ...ug, carried: 4_000_00 })).toBe(2_500_00)
    expect(legalReserve({ ...ug, carried: -12_000_00 })).toBe(0)
    expect(distributable({ ...ug, carried: 4_000_00 })).toBe(11_500_00)
  })
  test('AG: ein Zwanzigstel bis zu einem Zehntel des Grundkapitals, § 150 Abs. 2 AktG', () => {
    const ag = { legalForm: 'ag', profit: 200_000_00, carried: 0, shareCapital: 50_000_00, reserves: 0 }
    expect(legalReserve(ag)).toBe(5_000_00)
    expect(legalReserve({ ...ag, profit: 20_000_00 })).toBe(1_000_00)
    expect(legalReserve({ ...ag, reserves: 5_000_00 })).toBe(0)
  })
  test('AG: Vorstand und Aufsichtsrat stellen höchstens die Hälfte ein, nach gesetzlicher Rücklage und Verlustvortrag, § 58 Abs. 1 Satz 3, Abs. 2 AktG', () => {
    const ag = { legalForm: 'ag', profit: 200_000_00, carried: 0, shareCapital: 50_000_00, reserves: 0 }
    expect(boardLimit(ag)).toBe(97_500_00)
    expect(boardLimit({ ...ag, carried: -100_000_00 })).toBe(47_500_00)
    expect(boardLimit({ ...ag, carried: 30_000_00 })).toBe(97_500_00)
    expect(boardLimit({ ...ag, profit: -1_00 })).toBe(0)
  })
  test('Latente Steuern: 15 % KSt mit Soli und 14 % GewSt bei Hebesatz 400', () => {
    expect(deferredRate(15, 400, true)).toBeCloseTo(29.825, 6)
    expect(deferredRate(15, 400, false)).toBeCloseTo(14, 6)
  })
})
