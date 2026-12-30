import { describe, expect, test } from 'bun:test'
import { type Certificate, certificateGaps, emptyCertificate, questionsOf } from '../../src/core/tax/reliefs/certificate.ts'

const project = { title: 'Fahrplanprognose für Hafenfähren', start: '2026-02-01', end: '2027-06-30' }
const full = (p: Partial<Certificate> = {}): Certificate => ({
  ...emptyCertificate(), field: 'Informatik, Künstliche Intelligenz', goal: 'Ziel', state: 'Stand', work: 'Arbeiten', risk: 'Risiko', use: 'Neues Produkt', keywords: ['Prognose', 'Tide', 'Fähre'],
  packages: [{ title: 'Datenmodell', from: '2026-02', to: '2026-09', by: ['own'], months: 6, hours: 0 }],
  years: [{ year: 2026, pay: 4_800_000, science: 6, technical: 0, other: 0, ownHours: 0, material: 0, misc: 0, aidPay: 0, aidContracts: 0 }], ...p,
})
const gaps = (p: Partial<Certificate>, today = '2026-01-10') => certificateGaps(full(p), project, today)

describe('Antrag auf Bescheinigung (BSFZ, Hilfestellung vom 10.02.2026)', () => {
  test('vollständige Angaben haben keine Lücke', () => expect(gaps({})).toEqual([]))
  test('Fragen und Zeichen: 1.500, 500, 1.000 und 1.000, zusammen 4.000', () => {
    const own = questionsOf(full())
    expect(own.map((q) => q.limit)).toEqual([1_500, 500, 1_000, 1_000])
    expect(questionsOf(full({ cooperation: true })).map((q) => q.limit)).toEqual([500, 1_500, 500, 1_000, 1_000])
    expect(gaps({ state: 'x'.repeat(501) })).toEqual([expect.stringContaining('1 Zeichen zu lang')])
    expect(gaps({ risk: '' })).toHaveLength(1)
  })
  test('mindestens drei Schlagworte', () => expect(gaps({ keywords: ['Tide', 'Fähre'] })).toEqual([expect.stringContaining('drei Schlagworte')]))
  test('Arbeitspakete liegen in der Laufzeit und nennen jeden Beteiligten', () => {
    expect(gaps({ packages: [] })).toEqual([expect.stringContaining('Arbeitsplan')])
    expect(gaps({ packages: [{ title: 'Datenmodell', from: '2026-01', to: '2026-09', by: ['own'], months: 6, hours: 0 }] })).toEqual([expect.stringContaining('außerhalb der Laufzeit')])
    const partner = { id: 'a', name: 'Institut GmbH', kind: 'Unabhängiges Unternehmen', legalForm: 'GmbH', country: 'DE', address: 'Kaistraße 4, Kiel', unknown: false, work: 'Messreihen', costs: { 2026: 900_000, 2027: 0 } }
    expect(gaps({ contract: 'part', contractors: [partner] })).toEqual([expect.stringContaining('Institut GmbH')])
    expect(gaps({ contract: 'part', contractors: [] })).toEqual([expect.stringContaining('Auftragnehmer')])
  })
  test('Personalkosten und Personenmonate gehören im selben Jahr zusammen', () => {
    const year = full().years[0]!
    expect(gaps({ years: [{ ...year, science: 0 }] })).toHaveLength(2)
    expect(gaps({ years: [{ ...year, pay: 0 }] })).toHaveLength(2)
    expect(gaps({ years: [year, { ...year, year: 2027, pay: 0, science: 1 }] })).toEqual([expect.stringContaining('2027: Personalkosten')])
    expect(gaps({ years: [] })).toEqual([expect.stringContaining('Personal')])
    // The plan names 6 months, the table 5.
    expect(gaps({ years: [{ ...year, science: 5 }] })).toEqual([expect.stringContaining('Personenmonate')])
  })
  test('Wirtschaftsgüter über 800 € je Stück, angeschafft ab 2024', () => {
    const asset = { name: 'Messboje', maker: 'Nordsee', model: 'B2', count: 1, why: 'Misst die Tide', price: 80_000, year: 2026, packages: ['Datenmodell'] }
    expect(gaps({ assets: [asset] })).toEqual([expect.stringContaining('800 €')])
    expect(gaps({ assets: [{ ...asset, price: 80_001 }] })).toEqual([])
    expect(gaps({ assets: [{ ...asset, price: 80_001, year: 2023 }] })).toEqual([expect.stringContaining('2024')])
  })
  test('höchstens drei volle Jahre in die Zukunft', () => {
    expect(certificateGaps(full(), { ...project, end: '2029-12-31' }, '2026-01-10')).toEqual([])
    expect(certificateGaps(full(), { ...project, end: '2030-01-31' }, '2026-01-10')).toEqual([expect.stringContaining('drei')])
    expect(certificateGaps(full(), { ...project, end: null }, '2026-01-10')).toEqual([expect.stringContaining('Ende')])
  })
})
