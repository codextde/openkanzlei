import { describe, expect, test } from 'bun:test'
import { shipped, states } from '../../src/core/public/state.ts'
import { placeOf } from '../../src/core/public/state.ts'
import { ownVatAccounts, purchaseVat, salesVat, shareOf, taxed, taxInPayment, vatAccounts } from '../../src/core/public/vat.ts'
import { keyForCode } from '../../src/core/ledger/taxkeys.ts'

describe('Umsatzsteuer der Gemeinde, Rechnen', () => {
  test('Einnahme 119 € zu 19 %: 100 € Ertrag, 19 € Umsatzsteuer', () => {
    expect(taxed('UST19', 119_00)).toMatchObject({ tax: 19_00, cost: 100_00, parts: [{ taxKey: '3', amount: 119_00 }] })
    expect(taxed('UST7', -107_00)).toMatchObject({ tax: -7_00, cost: -100_00 })
    expect(taxed('SF', 50_00)).toMatchObject({ tax: 0, cost: 50_00 })
  })
  test('Rechnung 1.190 € mit 40 % Vorsteuerabzug (§ 15 Abs. 4 UStG): 76 € Vorsteuer, 1.114 € Aufwand', () => {
    expect(taxed('VST19', 1190_00, 40)).toEqual({ parts: [{ taxKey: '9', amount: 476_00 }, { taxKey: null, amount: 714_00 }], tax: 76_00, cost: 1114_00, whole: 190_00, deducted: 76_00 })
    expect(taxed('VST19', 1190_00, 0)).toMatchObject({ tax: 0, cost: 1190_00, whole: 190_00, deducted: 0 })
  })
  test('§ 13b UStG: die Steuer steht nicht in der Rechnung; ohne Abzug ist sie Aufwand', () => {
    expect(taxed('RC13B19', 1000_00, 25)).toMatchObject({ tax: 0, cost: 1142_50, whole: 190_00, deducted: 47_50, parts: [{ taxKey: '94', amount: 250_00 }, { taxKey: '95', amount: 750_00 }] })
  })
  test('jeder Fall hat einen Schlüssel, auch ohne Vorsteuerabzug', () => {
    for (const code of Object.keys({ ...salesVat, ...purchaseVat })) expect(keyForCode(code as never)).toBeTruthy()
    for (const code of ['RC13B19', 'RC13BEU19', 'IGE19', 'IGE7'] as const) expect(taxed(code, 100_00, 50).parts.map((p) => p.taxKey).filter(Boolean)).toHaveLength(2)
  })
  test('Teilzahlungen tragen zusammen genau die ganze Steuer', () => {
    const item = { amount: 100_00, tax: 15_97 }
    const parts = [33_33, 33_33, 33_34]
    let paid = 0
    expect(parts.map((p) => { const t = taxInPayment(item, paid, p); paid += p; return t }).reduce((a, b) => a + b)).toBe(15_97)
  })
  test('Anteil aus Fläche oder Zeit, auf zwei Stellen', () => {
    expect(shareOf(120, 900)).toBe(13.33)
    expect(shareOf(5, 0)).toBeNull()
    expect(shareOf(5, 4)).toBeNull()
  })
  test('jedes Land: Konten für die Umsatzsteuer stehen im Rahmen oder an freier Stelle mit Platz in der Bilanz', () => {
    for (const s of shipped) {
      const p = states[s]!
      const a = vatAccounts[s]!
      const has = (nr: string) => p.frame.some((x) => x.nr === nr)
      for (const { place } of ownVatAccounts) expect([s, place, placeOf([...p.balance.assets, ...p.balance.liabilities], a[place]) >= 0]).toEqual([s, place, true])
      for (const place of ['cost', 'capital', 'received', 'refunded', 'paid', 'remitted'] as const) expect([s, place, has(a[place])]).toEqual([s, place, true])
      expect(new Set(ownVatAccounts.map((x) => a[x.place])).size).toBe(5)
    }
  })
})
