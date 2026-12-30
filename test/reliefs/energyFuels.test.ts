import { describe, expect, test } from 'bun:test'
import { busUse, energyRelief, type Firm, needsMonth, type Quantity, type ReliefId, usesOf } from '../../src/core/tax/reliefs/energy.ts'

const euro = (n: number) => Math.round(n * 100)
const q = (energy: Quantity['energy'], use: string, quantity: number, month: number | null = null): Quantity => ({ energy, use, quantity, month })
const relief = (id: ReliefId, year: number, firm: Firm, ...quantities: Quantity[]) => energyRelief({ year, firm, quantities }).find((r) => r.id === id)!

describe('§§ 46 bis 48 EnergieStG', () => {
  test('§ 47 Abs. 1 Nr. 3 und 5: die gezahlte Steuer für Energie, die weder Kraft- noch Heizstoff ist', () => {
    // 10.000 l × 61,35 €/1.000 l = 613,50 €; 200 MWh × 5,50 € = 1.100 €; 3.000 GJ Kohle × 0,33 € = 990 €; 2.000 l Diesel × 470,40 € = 940,80 €
    expect(relief('47', 2027, 'other', q('heizoel', 'stoff', 10_000), q('erdgas', 'stoff', 200_000), q('kohle', 'stoff', 3_000), q('diesel', 'stoff', 2_000))).toMatchObject({ amount: euro(3_644.3), deducted: 0, law: '§ 47 Abs. 1 Nr. 3 bis 5 EnergieStG' })
  })
  test('§ 68 Abs. 1, 4: für Mai, Juni und Oktober bis Dezember 2026 zählen 330 € und 514,10 €', () => {
    // 1.000 l im April 470,40 €, im Mai 330,00 €, im Juli 470,40 €, im Oktober 330,00 €
    expect(relief('46', 2026, 'other', q('diesel', 'ausfuhr', 1_000, 4), q('diesel', 'ausfuhr', 1_000, 5), q('diesel', 'ausfuhr', 1_000, 7), q('diesel', 'ausfuhr', 1_000, 10)).amount).toBe(euro(1_600.8))
    expect(relief('46', 2026, 'other', q('benzin', 'ausfuhr', 1_000, 6), q('benzin', 'ausfuhr', 1_000, 9)).amount).toBe(euro(1_168.6))
    expect(needsMonth(2026, { energy: 'diesel', use: 'ausfuhr' })).toBe(true)
    expect(needsMonth(2027, { energy: 'diesel', use: 'ausfuhr' })).toBe(false)
  })
  test('§ 47 Abs. 1 Nr. 1 und 6: Aufnahme in ein Steuerlager, Einspeisung von Erdgas', () => {
    expect(relief('47lager', 2027, 'other', q('benzin', 'lager', 5_000)).amount).toBe(euro(3_272.5))
    expect(relief('47netz', 2027, 'other', q('erdgas', 'einspeisung', 100_000)).amount).toBe(euro(550))
  })
  test('§ 47a Abs. 2: feste Sätze für den Eigenverbrauch der Hersteller, nichts für Diesel aus den Monaten der Senkung', () => {
    // 1.000 l Heizöl 40,35 €, 1.000 kg Schweröl 10,00 €, 10 MWh Erdgas 49,60 €, 1.000 kg Flüssiggas 60,60 €, 100 GJ Kohle 16 €
    expect(relief('47a', 2027, 'production', q('heizoel', 'eigen', 1_000), q('schweroel', 'eigen', 1_000), q('erdgas', 'eigen', 10_000), q('fluessiggas', 'eigen', 1_000), q('kohle', 'eigen', 100)).amount).toBe(euro(176.55))
    expect(relief('47a', 2026, 'production', q('diesel', 'eigen', 1_000, 4), q('diesel', 'eigen', 1_000, 5)).amount).toBe(euro(140.4))
  })
  test('§ 48: vermischtes Gasöl bis auf den Satz für Heizöl', () => {
    // 470,40 − 61,35 = 409,05 €; in den Monaten der Senkung 330,00 − 61,35 = 268,65 €
    expect(relief('48', 2026, 'other', q('diesel', 'mischung', 1_000, 3), q('diesel', 'mischung', 1_000, 11)).amount).toBe(euro(677.7))
  })
})

describe('§ 49 EnergieStG, versteuerter Kraftstoff verheizt', () => {
  test('Abs. 1 bis 3: der Unterschied zum Heizstoff', () => {
    expect(relief('49', 2027, 'other', q('diesel', 'verheizt', 1_000)).amount).toBe(euro(409.05))
    // 31,80 − 5,50 = 26,30 € je MWh; 409,00 − 60,60 = 348,40 €; 654,50 − 61,35 = 593,15 €
    expect(relief('49', 2027, 'other', q('cng', 'verheizt', 10_000), q('autogas', 'verheizt', 1_000), q('benzin', 'verheizt', 1_000)).amount).toBe(euro(1_204.55))
    // 2026: 27,33 − 5,50 = 21,83 €
    expect(relief('49', 2026, 'other', q('cng', 'verheizt', 10_000)).amount).toBe(euro(218.3))
  })
  test('Abs. 4: erst ab 50 € im Kalenderjahr', () => {
    // 122 l × 409,05 € = 49,90 €
    expect(relief('49', 2027, 'other', q('diesel', 'verheizt', 122))).toMatchObject({ amount: 0, reason: expect.stringContaining('50 €') })
  })
})

describe('§ 51 EnergieStG, bestimmte Prozesse', () => {
  test('Abs. 1 Nr. 1: nur Produzierendes Gewerbe, die volle Steuer auf Heizstoffe', () => {
    // 1.000 MWh × 5,50 € = 5.500 €; 10.000 l × 61,35 € = 613,50 €; 1.000 kg × 25 € = 25 €
    expect(relief('51', 2027, 'production', q('erdgas', 'verfahren', 1_000_000), q('heizoel', 'verfahren', 10_000), q('schweroel', 'verfahren', 1_000))).toMatchObject({ amount: euro(6_138.5), form: '1115' })
    expect(relief('51', 2027, 'farm', q('erdgas', 'verfahren', 1_000_000))).toMatchObject({ amount: 0, reason: 'Nur für Produzierendes Gewerbe.' })
  })
  test('Abs. 1 Nr. 2: thermische Abfall- und Abluftbehandlung, jede Branche', () => {
    expect(relief('51abluft', 2027, 'other', q('erdgas', 'abluft', 1_000_000)).amount).toBe(euro(5_500))
  })
})

describe('§§ 52, 56 EnergieStG, Schiffe, Flugzeuge und Nahverkehr', () => {
  test('§ 52: Diesel und Heizöl der gewerblichen Schifffahrt, Flugkraftstoffe', () => {
    expect(relief('52', 2027, 'other', q('diesel', 'schiff', 1_000), q('heizoel', 'schiff', 1_000)).amount).toBe(euro(531.75))
    expect(relief('52', 2027, 'other', q('kerosin', 'flug', 1_000), q('flugbenzin', 'flug', 1_000)).amount).toBe(euro(1_375.5))
  })
  test('§ 56 Abs. 2: 54,02 € für Diesel und Benzin, 30,33 € für Flüssiggas, Erdgas nach Jahr', () => {
    expect(relief('56', 2027, 'other', q('diesel', 'nahverkehr', 100_000), q('autogas', 'nahverkehr', 1_000), q('cng', 'nahverkehr', 100_000)).amount).toBe(euro(5_402 + 30.33 + 236))
    expect(relief('56', 2025, 'other', q('cng', 'nahverkehr', 100_000)).amount).toBe(euro(164))
  })
  test('§ 68 Abs. 3: nichts für Diesel, der in den Monaten der Senkung bezogen wurde, für Benzin schon', () => {
    expect(relief('56', 2026, 'other', q('diesel', 'nahverkehr', 10_000, 4), q('diesel', 'nahverkehr', 10_000, 5), q('diesel', 'nahverkehr', 10_000, 12), q('benzin', 'nahverkehr', 10_000, 5)).amount).toBe(euro(1_080.4))
  })
  test('§ 102b Abs. 3 Nr. 1 EnergieStV gilt auch für getankten Diesel', () => {
    // 21.000,4 l aufgerundet 21.001; × 100 ÷ 60.000 km = 35,0017 → 35,002; × 48.000 km ÷ 100 = 16.800,96 → 16.801 l
    expect(busUse({ km: 60_000, lineKm: 48_000, total: 21_000.4 })).toEqual({ total: 21_001, average: 35.002, quantity: 16_801 })
  })
})

test('jede Verwendung kennt nur die Energien aus ihrem Paragrafen', () => {
  const uses = Object.fromEntries(usesOf(2027).map((u) => [u.id, u.energies]))
  expect(uses['flug']).toEqual(['kerosin', 'flugbenzin'])
  expect(uses['einspeisung']).toEqual(['erdgas', 'cng'])
  expect(uses['heizen']).toEqual(['erdgas', 'heizoel', 'fluessiggas'])
})
