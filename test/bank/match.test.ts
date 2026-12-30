import { describe, expect, test } from 'bun:test'
import { hints } from '../../src/core/bank/hints.ts'
import { type MatchContext, type MatchItem, type MatchLine, mentions, proposeAll, sure } from '../../src/core/bank/match.ts'
import { nameSimilarity } from '../../src/core/bank/names.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'

const item = (entryId: number, account: string, name: string, open: number, doc1: string, date = '2026-11-02', kind: 'customer' | 'supplier' = 'customer'): MatchItem => ({ entryId, account, partnerId: entryId, name, kind, date, doc1, open, taxKey: kind === 'customer' ? '3' : '9', documentId: null })
const context = (over: Partial<MatchContext> = {}): MatchContext => ({
  items: [item(1, '10001', 'Hotel Goldener Adler KG', 119_000, '2026-101'), item(2, '10002', 'Wohnbau Hohenlohe eG', 238_000, '2026-102'), item(3, '10002', 'Wohnbau Hohenlohe eG', 50_000, '2026-103'), item(4, '70001', 'Holzgroßhandel Kocher GmbH', 100_000, 'RE48211', '2026-11-05', 'supplier')],
  partners: [
    { id: 1, account: '10001', name: 'Hotel Goldener Adler KG', iban: null, kind: 'customer', discountDays: null, discountPercent: null },
    { id: 2, account: '10002', name: 'Wohnbau Hohenlohe eG', iban: 'DE44999999990000010001', kind: 'customer', discountDays: 10, discountPercent: 2 },
    { id: 4, account: '70001', name: 'Holzgroßhandel Kocher GmbH', iban: null, kind: 'supplier', discountDays: 14, discountPercent: 2 },
  ],
  rules: [], own: [{ iban: 'DE02120300000000202051', name: 'Tagesgeld' }], payments: [], entries: [], past: [], accounts: { transit: '1360', fees: '4970' }, chart: 'skr03', deductsVat: true, ...over,
})
const line = (over: Partial<MatchLine>): MatchLine => ({ id: 1, date: '2026-11-20', amount: 0, name: null, iban: null, text: '', type: null, code: null, endToEndId: null, batchId: null, fee: 0, returned: false, parts: [], ...over })
const one = (tx: Partial<MatchLine>, over: Partial<MatchContext> = {}) => proposeAll([line(tx)], context(over)).get(1)

test('Belegnummer im Verwendungszweck, auch getrennt, ohne Buchstaben und umbrochen', () => {
  expect(mentions('RE 2026 / 101 danke', 'RE-2026-101')).toBeTrue()
  expect(mentions('Rechnung 2026-101', 'RE-2026-101')).toBeTrue()
  expect(mentions('Rg. RE-202 6-1101', 'RE-2026-1101')).toBeTrue()
  expect(mentions('2026-1011', '2026-101')).toBeFalse()
  expect(mentions('Kundennummer 12026101', '2026-101')).toBeFalse()
  expect(mentions('Miete 12', '12')).toBeFalse()
})

test('Namen: Rechtsform und abgeschnittene Namen stören nicht', () => {
  expect(nameSimilarity('HOTEL GOLDENER ADLER', 'Hotel Goldener Adler KG')).toBe(1)
  expect(nameSimilarity('Holzgrosshandel Koch', 'Holzgroßhandel Kocher GmbH')).toBe(1)
  expect(nameSimilarity('Hotel Post', 'Hotel Goldener Adler KG')).toBeLessThan(0.8)
})

describe('Offene Posten', () => {
  test('Nummer und Betrag: sicher', () => {
    expect(one({ amount: 119_000, name: 'Hotel Goldener Adler', text: 'RG 2026-101' })).toMatchObject({ kind: 'item', confidence: 0.99, lines: [{ amount: 119_000, contra: '10001', doc1: '2026-101', itemId: 1 }] })
  })
  test('Skonto 2 % in der Frist: 238.000 - 4.760', () => {
    const p = one({ amount: 233_240, date: '2026-11-11', text: 'Rechnung 2026-102 abzgl. Skonto' })!
    expect(p.lines[0]).toMatchObject({ amount: 233_240, discount: 4_760, taxKey: '3' })
    expect(p.confidence).toBeGreaterThanOrEqual(sure)
    expect(one({ amount: 233_240, date: '2026-12-11', text: 'Rechnung 2026-102' })!.confidence).toBeLessThan(sure)
  })
  test('Mehrere Rechnungen in einer Zahlung, mit und ohne Nummern', () => {
    expect(one({ amount: 288_000, text: '2026-102, 2026-103' })).toMatchObject({ kind: 'items', lines: [{ itemId: 2 }, { itemId: 3 }] })
    expect(one({ amount: 288_000, iban: 'DE44999999990000010001', text: 'Sammelzahlung' })).toMatchObject({ kind: 'items', confidence: 0.88 })
  })
  test('Teilzahlung und Überzahlung werden nicht als sicher angeboten', () => {
    expect(one({ amount: 50_000, text: 'Anzahlung auf 2026-101' })).toMatchObject({ kind: 'partial', lines: [{ amount: 50_000, itemId: 1 }] })
    const over = one({ amount: 120_000, text: '2026-101' })!
    expect(over.lines.map((l) => l.amount)).toEqual([119_000, 1_000])
    expect(over.confidence).toBeLessThan(sure)
  })
  test('Geldausgang trifft Lieferanten, Vorzeichen der Bank', () => {
    expect(one({ amount: -100_000, name: 'Holzgrosshandel Kocher', text: 'RE48211' })).toMatchObject({ lines: [{ amount: -100_000, contra: '70001' }] })
    expect(one({ amount: -119_000, text: '2026-101' })?.kind).not.toBe('item')
  })
  test('Ein Posten wird nicht zweimal angeboten', () => {
    const all = proposeAll([line({ id: 1, amount: 119_000, text: '2026-101' }), line({ id: 2, amount: 119_000, text: '2026-101', date: '2026-11-21' })], context())
    expect(all.get(1)!.lines[0]!.itemId).toBe(1)
    expect(all.get(2)?.lines.some((l) => l.itemId === 1) ?? false).toBeFalse()
  })
  test('PayPal: der Kunde hat voll bezahlt, die Gebühr wird abgeteilt', () => {
    expect(one({ amount: 116_000, fee: 3_000, text: '2026-101' })!.lines.map((l) => [l.contra, l.amount])).toEqual([['10001', 119_000], ['4970', -3_000]])
  })
  test('Sammler der Bank: jede Zahlung findet ihre Rechnung', () => {
    const part = (amount: number, text: string) => ({ amount, text, name: null, iban: null, endToEndId: null })
    const p = one({ amount: 169_000, parts: [part(119_000, '2026-101'), part(50_000, '2026-103')] })!
    expect(p.lines.map((l) => l.itemId)).toEqual([1, 3])
  })
})

test('Eigenes Konto geht über Geldtransit', () => {
  expect(one({ amount: -500_000, iban: 'DE02120300000000202051' })).toMatchObject({ kind: 'transfer', lines: [{ contra: '1360' }] })
})

test('Schon gebucht: verknüpfen statt noch einmal buchen', () => {
  const entries = [{ id: 7, date: '2026-11-19', amount: 119_000, contra: '10001', doc1: '2026-101', text: 'Zahlung Hotel' }]
  expect(one({ amount: 119_000, text: '2026-101' }, { entries })).toMatchObject({ kind: 'entry', entryId: 7 })
})

test('Rücklastschrift: Rechnung wieder offen, Entgelt extra', () => {
  const past = [{ date: '2026-11-10', amount: 53_500, iban: null, name: 'Erika Mustermann', endToEndId: 'RE-2026-1102', contra: '10009', taxKey: null, doc1: '2026-1102' }]
  expect(one({ amount: -53_800, fee: 300, returned: true, endToEndId: 'RE-2026-1102' }, { past })!.lines.map((l) => [l.contra, l.amount, l.doc1])).toEqual([['10009', -53_500, '2026-1102'], ['4970', -300, undefined]])
})

describe('Regeln', () => {
  const rule = { id: 5, iban: null, name: null, text: null, direction: null, minAmount: null, maxAmount: null, account: '4240', taxKey: '9', bookingText: 'Strom', cost1: null, cost2: null, source: 'user' as const, hits: 0 }
  test('eigene Regel vor gelernter, genauere vor allgemeiner', () => {
    const rules = [{ ...rule, name: 'Stadtwerke' }, { ...rule, id: 6, name: 'Stadtwerke', text: 'Wasser', account: '4250' }, { ...rule, id: 7, name: 'STADTWERKE HALL', source: 'learned' as const, account: '4900', hits: 9 }]
    expect(one({ amount: -9_900, name: 'Stadtwerke Hall', text: 'Abschlag' }, { rules })).toMatchObject({ kind: 'rule', ruleId: 5, lines: [{ contra: '4240', taxKey: '9', text: 'Strom' }] })
    expect(one({ amount: -9_900, name: 'Stadtwerke Hall', text: 'Abschlag Wasser' }, { rules })).toMatchObject({ ruleId: 6 })
    // Card payments carry the shop in the name only.
    expect(one({ amount: -9_640, name: 'ARAL Station', text: 'Kartenzahlung' }, { rules: [{ ...rule, text: 'aral' }] })).toMatchObject({ ruleId: 5 })
  })
  test('gelernt: nach dem zweiten Mal sicher', () => {
    const learned = (hits: number) => [{ ...rule, name: 'STADTWERKE HALL', source: 'learned' as const, hits }]
    expect(one({ amount: -9_900, name: 'Stadtwerke Hall' }, { rules: learned(1) })!.confidence).toBeLessThan(sure)
    expect(one({ amount: -9_900, name: 'Stadtwerke Hall' }, { rules: learned(2) })!.confidence).toBeGreaterThanOrEqual(sure)
  })
  test('jeden Monat gleich: Vorschlag aus den letzten beiden', () => {
    const past = ['2026-10-20', '2026-09-19'].map((date) => ({ date, amount: -61_166, iban: null, name: 'Autoleasing Süd', endToEndId: null, contra: '4570', taxKey: '9', doc1: null }))
    expect(one({ amount: -61_166, name: 'Autoleasing Süd' }, { past })).toMatchObject({ confidence: 0.96, reason: 'Wie am 20.10.2026 und 19.09.2026', lines: [{ contra: '4570', taxKey: '9' }] })
  })
})

test('Konten der Voreinstellungen gibt es in beiden Kontenrahmen', () => {
  for (const chart of ['skr03', 'skr04'] as const) {
    const known = new Set(standardChart(chart).map((a) => a.nr))
    expect(hints.map((h) => h.accounts[chart]).filter((nr) => !known.has(nr))).toEqual([])
  }
})
