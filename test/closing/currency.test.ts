import { beforeAll, describe, expect, test } from 'bun:test'
import { valueForeign } from '../../src/core/closing/currency.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { currencyLines } from '../../src/server/modules/closing/helpers/currency.ts'
import { saveWorkInput, scopeOf } from '../../src/server/modules/closing/helpers/frame.ts'
import { bookHelper, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { carryForward } from '../../src/server/modules/closing/service.ts'
import { balances, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const yearOf = (c: Client, name = '2026'): FiscalYear => fiscalYears(w.db, c.id).find((y) => y.name === name)!
const balance = (c: Client, account: string, book: 'hgb' | 'tax' = 'hgb', name = '2026') => balances(w.db, c.id, yearOf(c, name), { book }).get(account)?.balance ?? 0
const accountOf = (id: number) => w.db.value<string>('SELECT account FROM partners WHERE id = ?', [id])!
const drafts = (c: Client, name = '2026') => helperView(w.db, c, yearOf(c, name), 'currency').drafts.map((d) => [d.debit, d.credit, d.amount, d.book ?? 'all'])
const lines = (c: Client) => currencyLines(scopeOf(w.db, c, yearOf(c)), {}).lines

/** A customer owes 10,000 USD, booked at 1.25; we owe a supplier 5,000 USD, booked at 1.25. */
function trader() {
  const c = testClient(w.db)
  const customer = accountOf(savePartner(w.db, c, { kind: 'customer', name: 'Harbor Trading Inc.' }))
  const supplier = accountOf(savePartner(w.db, c, { kind: 'supplier', name: 'Lakeside Parts LLC' }))
  const usd = { currency: 'USD', fxRate: 1.25, taxKey: '40', dueDate: '2027-01-15' }
  const list: EntryInput[] = [
    { ...usd, date: '2026-11-10', amount: 8_000_00, fxAmount: 10_000_00, side: 'S', account: customer, contra: '8120', doc1: 'R1' },
    { ...usd, date: '2026-11-12', amount: 4_000_00, fxAmount: 5_000_00, side: 'H', account: supplier, contra: '3200', doc1: 'L1' },
  ]
  post(w.db, c.id, list)
  const rate = (value: number, name = '2026') => saveWorkInput(w.db, yearOf(c, name), 'currency', { rates: { USD: value } }, null)
  return { c, customer, supplier, rate }
}

describe('§ 256a HGB: Fremdwährung am Jahresende', () => {
  const item = { foreign: 10_000_00, cost: 8_000_00, lasting: true }
  test('bis ein Jahr: Stichtagskurs in beide Richtungen, steuerlich höchstens die Anschaffungskosten', () => {
    expect(valueForeign({ ...item, rate: 1, long: false })).toEqual({ closing: 10_000_00, hgb: 10_000_00, tax: 8_000_00 })
    expect(valueForeign({ ...item, rate: 1.6, long: false })).toEqual({ closing: 6_250_00, hgb: 6_250_00, tax: 6_250_00 })
  })
  test('über ein Jahr: nur der Verlust zählt (§ 253 Abs. 1 Satz 1, § 252 Abs. 1 Nr. 4 HGB)', () => {
    expect(valueForeign({ ...item, rate: 1, long: true }).hgb).toBe(8_000_00)
    expect(valueForeign({ ...item, rate: 1.6, long: true, lasting: false })).toEqual({ closing: 6_250_00, hgb: 6_250_00, tax: 8_000_00 })
  })
  test('Schulden: Höchstwert statt Niederstwert', () => {
    const debt = { foreign: -10_000_00, cost: -8_000_00, lasting: true }
    expect(valueForeign({ ...debt, rate: 1, long: true })).toEqual({ closing: -10_000_00, hgb: -10_000_00, tax: -10_000_00 })
    expect(valueForeign({ ...debt, rate: 1.6, long: true }).hgb).toBe(-8_000_00)
    expect(valueForeign({ ...debt, rate: 1.6, long: false })).toEqual({ closing: -6_250_00, hgb: -6_250_00, tax: -8_000_00 })
  })
})

describe('Abschlussbuchung Fremdwährung', () => {
  test('Verlust in beiden Bilanzen, Gewinn nur in der Handelsbilanz, Aufwand und Ertrag getrennt (§ 246 Abs. 2 HGB)', () => {
    const { c, rate } = trader()
    rate(1.6)
    expect(drafts(c)).toEqual([['2150', '1499', 1_750_00, 'all'], ['1659', '2660', 875_00, 'hgb']])
    bookHelper(w.db, c, yearOf(c), 'currency', null)
    expect([balance(c, '1499'), balance(c, '1659'), balance(c, '1659', 'tax')]).toEqual([-1_750_00, 875_00, 0])
    expect(bookHelper(w.db, c, yearOf(c), 'currency', null)).toBe(0)
  })

  test('Am ersten Tag des Folgejahres geht die Bewertung zurück, am Ende wird neu bewertet', () => {
    const { c, rate } = trader()
    rate(1.6)
    bookHelper(w.db, c, yearOf(c), 'currency', null)
    carryForward(w.db, c.id, yearOf(c).id)
    rate(1.6, '2027')
    bookHelper(w.db, c, yearOf(c, '2027'), 'currency', null)
    expect([balance(c, '1499', 'hgb', '2027'), balance(c, '2150', 'hgb', '2027'), balance(c, '1659', 'hgb', '2027'), balance(c, '1659', 'tax', '2027')]).toEqual([-1_750_00, 0, 875_00, 0])
    expect(w.db.all<{ date: string }>("SELECT DISTINCT date FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin LIKE 'closing:currency:back%'", [c.id, yearOf(c, '2027').id])).toEqual([{ date: '2027-01-01' }])
    // Nothing is left when the cost comes back at the end of the second year.
    rate(1.25, '2027')
    bookHelper(w.db, c, yearOf(c, '2027'), 'currency', null)
    expect([balance(c, '1499', 'hgb', '2027'), balance(c, '2150', 'hgb', '2027')]).toEqual([0, -1_750_00])
  })

  test('Teilzahlung: nur der offene Teil wird umgerechnet; Restlaufzeit über ein Jahr lässt keinen Gewinn zu', () => {
    const { c, customer, rate } = trader()
    post(w.db, c.id, [{ date: '2026-12-01', amount: 2_000_00, side: 'S', account: '1200', contra: customer, doc1: 'R1' }])
    rate(1)
    expect(lines(c).find((l) => l.account === customer)).toMatchObject({ foreign: 7_500_00, cost: 6_000_00 })
    w.db.run("UPDATE opItems SET dueDate = '2028-01-15' WHERE clientId = ? AND account = ?", [c.id, customer])
    expect(drafts(c)).toEqual([['2150', '1659', 1_000_00, 'all']])
  })

  test('Ein Eurokonto, von dem eine Rechnung in Dollar bezahlt wird, bleibt in Euro', () => {
    const { c, supplier } = trader()
    post(w.db, c.id, [{ date: '2026-01-02', amount: 9_000_00, side: 'S', account: '1200', contra: '0800' }, { date: '2026-12-20', amount: 4_000_00, fxAmount: 5_000_00, fxRate: 1.25, currency: 'USD', side: 'S', account: supplier, contra: '1200', doc1: 'L1' }])
    expect(lines(c).map((l) => l.name)).toEqual(['Harbor Trading Inc.'])
  })

  test('Fremdwährungskonto der Bank: Bestand aus den Buchungen oder laut Kontoauszug, Kurs der EZB vom letzten Bankarbeitstag', () => {
    const c = testClient(w.db)
    const usd = { currency: 'USD', fxRate: 1.25, taxKey: '40' }
    post(w.db, c.id, [{ ...usd, date: '2026-06-01', amount: 4_000_00, fxAmount: 5_000_00, side: 'S', account: '1210', contra: '8120' }, { ...usd, date: '2026-07-01', amount: 800_00, fxAmount: 1_000_00, side: 'H', account: '1210', contra: '4900' }])
    expect(drafts(c)).toEqual([])
    w.db.run("INSERT OR IGNORE INTO fxRates (currency, date, rate) VALUES ('USD', '2026-12-30', 1.6), ('USD', '2026-12-21', 1.1)")
    expect(lines(c)).toMatchObject([{ account: '1210', foreign: 4_000_00, cost: 3_200_00 }])
    expect(drafts(c)).toEqual([['2150', '1210', 700_00, 'all']])
    saveWorkInput(w.db, yearOf(c), 'currency', { accounts: [{ account: '1210', currency: 'USD', foreign: 4_800_00, due: null }] }, null)
    expect(drafts(c)).toEqual([['2150', '1210', 200_00, 'all']])
    bookHelper(w.db, c, yearOf(c), 'currency', null)
    carryForward(w.db, c.id, yearOf(c).id)
    saveWorkInput(w.db, yearOf(c, '2027'), 'currency', { rates: { USD: 1.6 }, accounts: [{ account: '1210', currency: 'USD', foreign: 4_800_00, due: null }] }, null)
    bookHelper(w.db, c, yearOf(c, '2027'), 'currency', null)
    expect([balance(c, '1210', 'hgb', '2027'), balance(c, '2150', 'hgb', '2027')]).toEqual([3_000_00, 0])
  })
})
