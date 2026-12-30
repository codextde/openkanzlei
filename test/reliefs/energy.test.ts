import { describe, expect, test } from 'bun:test'
import { energyRelief, type Firm, type Quantity, reliefDeadline, usesOf } from '../../src/core/tax/reliefs/energy.ts'

const euro = (n: number) => Math.round(n * 100)
const q = (energy: Quantity['energy'], use: string, quantity: number, month: number | null = null): Quantity => ({ energy, use, quantity, month })
const relief = (id: string, year: number, firm: Firm, ...quantities: Quantity[]) => energyRelief({ year, firm, quantities }).find((r) => r.id === id)!

describe('§ 9b StromStG', () => {
  test('20 € je MWh, 250 € trägt der Betrieb selbst', () => {
    // 120 MWh × 20 € = 2.400 €
    for (const year of [2024, 2025, 2026]) expect(relief('9b', year, 'production', q('strom', 'betrieb', 120_000))).toMatchObject({ gross: euro(2_400), deducted: euro(250), amount: euro(2_150), form: '1453' })
  })
  test('erst über 250 €: 12.500 kWh reichen nicht', () => {
    expect(relief('9b', 2026, 'farm', q('strom', 'betrieb', 12_500)).amount).toBe(0)
    expect(relief('9b', 2026, 'farm', q('strom', 'betrieb', 12_501)).amount).toBe(2)
  })
  test('2027 nur 0,50 € je MWh (§ 16 Abs. 4 StromStG)', () => {
    expect(relief('9b', 2027, 'production', q('strom', 'betrieb', 500_000)).amount).toBe(0)
    expect(relief('9b', 2027, 'production', q('strom', 'betrieb', 600_000)).amount).toBe(euro(50))
  })
  test('nur Produzierendes Gewerbe, Land- und Forstwirtschaft; nicht für Fahrzeuge', () => {
    expect(relief('9b', 2026, 'other', q('strom', 'betrieb', 120_000))).toMatchObject({ amount: 0, reason: expect.stringContaining('Produzierende') })
    expect(energyRelief({ year: 2026, firm: 'production', quantities: [q('strom', 'mobil', 50_000)] })).toEqual([])
  })
})

describe('Prozesse, Wärme und Kraft-Wärme-Kopplung', () => {
  test('§ 9a StromStG: volle Steuer ohne Selbstbehalt, nur Produzierendes Gewerbe', () => {
    expect(relief('9a', 2026, 'production', q('strom', 'prozess', 100_000)).amount).toBe(euro(2_050))
    expect(relief('9a', 2027, 'production', q('strom', 'prozess', 100_000)).amount).toBe(euro(100))
    expect(relief('9a', 2026, 'farm', q('strom', 'prozess', 100_000)).amount).toBe(0)
  })
  test('§ 54 EnergieStG: ein Selbstbehalt für alle Energien', () => {
    // 200 MWh × 1,38 = 276,00; 5.000 l × 15,34 = 76,70; 2.000 kg × 15,15 = 30,30
    const r = relief('54', 2026, 'production', q('erdgas', 'heizen', 200_000), q('heizoel', 'heizen', 5_000), q('fluessiggas', 'heizen', 2_000))
    expect(r.rows.map((x) => x.amount)).toEqual([27_600, 7_670, 3_030])
    expect(r).toMatchObject({ gross: 38_300, amount: 13_300, form: '1118' })
  })
  test('§ 53a EnergieStG: 4,42 €, für Produzierendes Gewerbe beim Verheizen 4,96 €', () => {
    expect(relief('53a', 2025, 'other', q('erdgas', 'kwk', 100_000)).amount).toBe(euro(442))
    expect(relief('53a', 2025, 'production', q('erdgas', 'kwk', 100_000)).amount).toBe(euro(496))
    expect(relief('53a', 2025, 'production', q('erdgas', 'kwkmotor', 100_000)).amount).toBe(euro(442))
    expect(relief('53a', 2025, 'production', q('kohle', 'kwk', 1_000)).amount).toBe(euro(160))
    expect(relief('53a', 2025, 'other', q('kohle', 'kwk', 1_000))).toMatchObject({ amount: 0, reason: expect.any(String) })
  })
  test('§ 53 EnergieStG: volle Steuer für die Stromerzeugung ab 2026', () => {
    expect(relief('53', 2026, 'other', q('erdgas', 'stromerzeugung', 100_000)).amount).toBe(euro(550))
    expect(usesOf(2025).some((u) => u.id === 'stromerzeugung')).toBe(false)
  })
})

describe('§ 57 EnergieStG, Agrardiesel', () => {
  test('Satz nach Monat und Jahr', () => {
    expect(relief('57', 2024, 'farm', q('diesel', 'agrar', 1_000, 2), q('diesel', 'agrar', 1_000, 3)).rows.map((r) => r.amount)).toEqual([21_480, 12_888])
    expect(relief('57', 2025, 'farm', q('diesel', 'agrar', 10_000)).amount).toBe(euro(644.4))
    expect(relief('57', 2026, 'farm', q('diesel', 'agrar', 10_000)).amount).toBe(euro(2_148))
  })
  test('2024 nicht ohne Monat', () => {
    expect(() => energyRelief({ year: 2024, firm: 'farm', quantities: [q('diesel', 'agrar', 1_000)] })).toThrow('Monat')
  })
  test('unter 50 € keine Entlastung, darüber ohne Abzug', () => {
    expect(relief('57', 2025, 'farm', q('diesel', 'agrar', 775)).amount).toBe(0)
    expect(relief('57', 2025, 'farm', q('diesel', 'agrar', 776)).amount).toBe(5_001)
  })
  test('nur für Land- und Forstwirtschaft', () => {
    expect(relief('57', 2026, 'production', q('diesel', 'agrar', 10_000)).amount).toBe(0)
  })
})

describe('Fristen und Selbsterklärungen', () => {
  test('31. Dezember des folgenden Jahres', () => expect(reliefDeadline(2025)).toBe('2026-12-31'))
  test('Vordruck 1139 ab 10.000 €, bei § 53a immer, bei Agrardiesel nie', () => {
    // 512,5 MWh × 20 − 250 = 10.000
    expect(relief('9b', 2026, 'production', q('strom', 'betrieb', 512_500)).selfDeclaration).toBe(true)
    expect(relief('9b', 2026, 'production', q('strom', 'betrieb', 512_000)).selfDeclaration).toBe(false)
    expect(relief('53a', 2026, 'other', q('erdgas', 'kwk', 1_000)).selfDeclaration).toBe(true)
    expect(relief('57', 2026, 'farm', q('diesel', 'agrar', 100_000)).selfDeclaration).toBe(false)
  })
})
